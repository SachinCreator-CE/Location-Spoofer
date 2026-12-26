/*
 * Fake Location – background service worker.
 *
 * Attaches chrome.debugger to tabs and sends the same Chrome DevTools Protocol
 * command that DevTools → Sensors sends for location:
 *   Emulation.setGeolocationOverride
 * Websites then get the preset place through the normal browser location API
 * (navigator.geolocation), after the usual "Allow location" prompt.
 * Detaching the debugger removes the override.
 *
 * Time zone and locale: Chrome answers Emulation.setTimezoneOverride and
 * Emulation.setLocaleOverride from extensions with "only available to trusted
 * clients" (only DevTools itself may use them), so the popup instead checks
 * that the browser already matches DEFAULTS.timezoneId and DEFAULTS.locale.
 */
importScripts('places.js');

const PROTOCOL_VERSION = '1.3';
const BADGE_ON = '#15803d'; // green: this tab is getting the fake place
const BADGE_WAITING = '#6b7280'; // grey: set, starts on the next website opened in the tab

const DEFAULT_SETTINGS = {
  mode: 'all', // 'all' = every tab, 'tab' = tabs picked one by one
  enabled: false, // whether 'all' mode is switched on
  globalPlaceId: null, // the place 'all' mode uses
  accuracy: DEFAULTS.accuracy,
  settingsVersion: 2,
};

let settings = { ...DEFAULT_SETTINGS };
let tabPlaces = {}; // 'tab' mode: { [tabId]: placeId }, kept in storage.session
const attachedTabs = new Set(); // tabs this extension has a debugger session on
const appliedKey = new Map(); // tabId -> "placeId|accuracy" last sent to that tab
const tabLocks = new Map(); // tabId -> promise, so work on one tab runs in order

const ready = (async () => {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  settings = { ...DEFAULT_SETTINGS, ...stored };
  if ((stored.settingsVersion || 1) < 2) {
    // v1 shipped with a 150 m default, which many sites reject as too vague.
    if (settings.accuracy === 150) settings.accuracy = DEFAULTS.accuracy;
    settings.settingsVersion = 2;
    await chrome.storage.local.set(settings);
  }
  if (!findPlace(settings.globalPlaceId)) {
    settings.globalPlaceId = null;
    settings.enabled = false;
  }
  const session = await chrome.storage.session.get('tabPlaces');
  tabPlaces = session.tabPlaces || {};
  for (const [tabId, placeId] of Object.entries(tabPlaces)) {
    if (!findPlace(placeId)) delete tabPlaces[tabId];
  }
})();

// Runs every time the worker starts, so state is rebuilt after a restart too.
const started = (async () => {
  await ready;
  await reconcileAll();
})().catch(() => {});

// ---------- helpers ----------

function errorText(e) {
  return (e && e.message) || String(e);
}

function findPlace(id) {
  return PLACES.find((p) => p.id === id) || null;
}

function desiredPlaceId(tabId) {
  if (settings.mode === 'all') return settings.enabled ? settings.globalPlaceId : null;
  return tabPlaces[tabId] || null;
}

// Extensions can't touch chrome:// pages, other extensions or the Chrome Web Store.
function isEligibleUrl(url) {
  if (!url) return false;
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (!['http:', 'https:', 'file:'].includes(u.protocol)) return false;
  if (u.hostname === 'chromewebstore.google.com') return false;
  if (u.hostname === 'chrome.google.com' && u.pathname.startsWith('/webstore')) return false;
  return true;
}

function saveSettings() {
  return chrome.storage.local.set(settings);
}

function saveTabPlaces() {
  return chrome.storage.session.set({ tabPlaces });
}

function withTabLock(tabId, task) {
  const previous = tabLocks.get(tabId) || Promise.resolve();
  const run = previous.then(task);
  const settled = run.catch(() => {});
  tabLocks.set(tabId, settled);
  settled.then(() => {
    if (tabLocks.get(tabId) === settled) tabLocks.delete(tabId);
  });
  return run;
}

async function tabUrl(tabId) {
  try {
    const targets = await chrome.debugger.getTargets();
    const target = targets.find((t) => t.type === 'page' && t.tabId === tabId);
    return target ? target.url : undefined;
  } catch {
    return undefined;
  }
}

// ---------- Google's saved location ----------
// Google sites (Maps, Search) save the last location they got from the browser in a
// cookie named UULE and reuse it for about an hour instead of asking again, even
// after a reload. So after switching places Maps stayed on the old one. When the
// saved location isn't the current place, delete the cookie: Google then asks the
// browser again and gets the place that is set now.
const GOOGLE_HOST = /(^|\.)google\.(com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/i;

function isGoogleUrl(url) {
  try {
    return GOOGLE_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

// UULE looks like "j+" followed by base64 of [.., .., time, null, [lat*1e7, lng*1e7], ...].
function uuleLatLng(value) {
  try {
    const arr = JSON.parse(atob(value.slice(2).replace(/-/g, '+').replace(/_/g, '/')));
    const ll = Array.isArray(arr) ? arr.find((x) => Array.isArray(x) && x.length === 2 && x.every(Number.isFinite)) : null;
    return ll ? { lat: ll[0] / 1e7, lng: ll[1] / 1e7 } : null;
  } catch {
    return null;
  }
}

function samePoint(a, b) {
  return Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lng - b.lng) < 1e-4;
}

// place = the place now set, or null when faking is being switched off for this tab.
async function clearStaleGoogleLocation(tabId, url, place) {
  if (!url || !isGoogleUrl(url)) return;
  try {
    const { cookies } = await chrome.debugger.sendCommand({ tabId }, 'Network.getCookies', { urls: [url] });
    for (const c of cookies || []) {
      if (c.name !== 'UULE') continue;
      const at = uuleLatLng(c.value);
      const stale = place
        ? !at || !samePoint(at, place) // saved spot is not the place set now
        : at && PLACES.some((p) => samePoint(at, p)); // turning off: drop only a faked spot
      if (stale) {
        await chrome.debugger.sendCommand({ tabId }, 'Network.deleteCookies', { name: 'UULE', domain: c.domain, path: c.path });
      }
    }
  } catch {
    // Not attached or the tab went away; the next navigation tries again.
  }
}

// ---------- debugger sessions ----------

async function ensureAttached(tabId) {
  if (attachedTabs.has(tabId)) return;
  try {
    await chrome.debugger.attach({ tabId }, PROTOCOL_VERSION);
  } catch (e) {
    // "Already attached" means the session is ours (e.g. the worker restarted).
    if (!/already attached/i.test(errorText(e))) throw e;
  }
  attachedTabs.add(tabId);
}

async function sendCommand(tabId, method, params) {
  try {
    return await chrome.debugger.sendCommand({ tabId }, method, params);
  } catch (e) {
    if (!/not attached/i.test(errorText(e))) throw e;
    // The session went away under us: attach again and retry once.
    attachedTabs.delete(tabId);
    await ensureAttached(tabId);
    return chrome.debugger.sendCommand({ tabId }, method, params);
  }
}

function applyToTab(tabId, url) {
  return withTabLock(tabId, async () => {
    const place = findPlace(desiredPlaceId(tabId));
    if (!place) return { applied: false };

    const key = `${place.id}|${settings.accuracy}`;
    if (attachedTabs.has(tabId) && appliedKey.get(tabId) === key) {
      await clearStaleGoogleLocation(tabId, url || (await tabUrl(tabId)), place);
      await setBadge(tabId, place, true); // the override survives navigation; just refresh the badge
      return { applied: true };
    }

    await ensureAttached(tabId);
    await sendCommand(tabId, 'Emulation.setGeolocationOverride', {
      latitude: place.lat,
      longitude: place.lng,
      accuracy: settings.accuracy,
    });

    appliedKey.set(tabId, key);
    await clearStaleGoogleLocation(tabId, url || (await tabUrl(tabId)), place);
    await setBadge(tabId, place, true);
    return { applied: true };
  });
}

function detachTab(tabId, { force = false } = {}) {
  return withTabLock(tabId, async () => {
    if (attachedTabs.has(tabId)) await clearStaleGoogleLocation(tabId, await tabUrl(tabId), null);
    if (force || attachedTabs.has(tabId)) {
      try {
        await chrome.debugger.detach({ tabId });
      } catch {
        // Not attached any more – nothing to do.
      }
    }
    attachedTabs.delete(tabId);
    appliedKey.delete(tabId);
  });
}

// Bring one tab in line with the settings. `url` is the tab's address when known.
async function syncTab(tabId, url) {
  const place = findPlace(desiredPlaceId(tabId));
  if (!place) {
    await detachTab(tabId);
    await clearBadge(tabId);
    return { status: 'off' };
  }
  if (url !== undefined && !isEligibleUrl(url)) {
    await setBadge(tabId, place, false);
    return { status: 'waiting' };
  }
  try {
    await applyToTab(tabId, url);
    return { status: 'active' };
  } catch (e) {
    await setBadge(tabId, place, false);
    return { status: 'waiting', error: errorText(e) };
  }
}

// Bring every open tab in line with the settings.
async function reconcileAll() {
  await ready;
  let targets = [];
  try {
    targets = await chrome.debugger.getTargets();
  } catch {
    // ignore
  }
  const seen = new Set();
  const jobs = [];
  for (const t of targets) {
    if (t.type !== 'page' || !Number.isInteger(t.tabId) || t.tabId < 0 || seen.has(t.tabId)) continue;
    seen.add(t.tabId);
    const wanted = desiredPlaceId(t.tabId);
    if (!wanted && t.attached && !attachedTabs.has(t.tabId)) {
      // Possibly a session left over from before a restart. Harmless if it belongs to DevTools.
      jobs.push(detachTab(t.tabId, { force: true }));
    }
    jobs.push(syncTab(t.tabId, t.url));
  }
  for (const tabId of attachedTabs) {
    if (!seen.has(tabId)) jobs.push(detachTab(tabId));
  }
  await Promise.all(jobs);
}

// ---------- toolbar badge ----------

async function setBadge(tabId, place, active) {
  try {
    await chrome.action.setBadgeText({ tabId, text: (place.short || 'ON').slice(0, 4) });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: active ? BADGE_ON : BADGE_WAITING });
    await chrome.action.setBadgeTextColor({ tabId, color: '#ffffff' });
    await chrome.action.setTitle({
      tabId,
      title: active
        ? `Fake Location: ${place.name}`
        : `Fake Location: ${place.name} (starts when you open a website in this tab)`,
    });
  } catch {
    // The tab was closed.
  }
}

async function clearBadge(tabId) {
  try {
    await chrome.action.setBadgeText({ tabId, text: '' });
    await chrome.action.setTitle({ tabId, title: 'Fake Location' });
  } catch {
    // The tab was closed.
  }
}

async function refreshBadge(tabId) {
  const place = findPlace(desiredPlaceId(tabId));
  if (place) await setBadge(tabId, place, attachedTabs.has(tabId));
}

// ---------- popup messages ----------

function stateFor(tabId, extra = {}) {
  const placeId = tabId == null ? null : desiredPlaceId(tabId);
  let status = 'off';
  if (placeId) {
    const key = `${placeId}|${settings.accuracy}`;
    status = attachedTabs.has(tabId) && appliedKey.get(tabId) === key ? 'active' : 'waiting';
  }
  const otherTabs =
    settings.mode === 'tab' ? Object.keys(tabPlaces).filter((k) => Number(k) !== tabId).length : 0;
  return {
    ok: true,
    mode: settings.mode,
    enabled: settings.enabled,
    globalPlaceId: settings.globalPlaceId,
    accuracy: settings.accuracy,
    placeId,
    status,
    otherTabs,
    ...extra,
  };
}

async function handleMessage(msg) {
  await ready;
  await started;
  const tabId = Number.isInteger(msg.tabId) ? msg.tabId : null;
  let extra = {};

  switch (msg.type) {
    case 'getState':
      break;

    case 'selectPlace': {
      if (!findPlace(msg.placeId)) throw new Error('Unknown place.');
      if (settings.mode === 'all') {
        settings.enabled = true;
        settings.globalPlaceId = msg.placeId;
        await saveSettings();
        await reconcileAll();
      } else {
        if (tabId == null) throw new Error('There is no tab to apply it to.');
        tabPlaces[tabId] = msg.placeId;
        await saveTabPlaces();
        const result = await syncTab(tabId, await tabUrl(tabId));
        if (result.error) extra.error = `Couldn't switch this tab: ${result.error}`;
      }
      break;
    }

    case 'setMode': {
      if (msg.mode !== 'all' && msg.mode !== 'tab') throw new Error('Unknown mode.');
      if (msg.mode === settings.mode) break;
      if (msg.mode === 'tab') {
        // Keep the current tab on the place it had; other tabs go back to normal.
        const keep = settings.enabled ? settings.globalPlaceId : null;
        settings.mode = 'tab';
        settings.enabled = false;
        tabPlaces = keep && tabId != null ? { [tabId]: keep } : {};
      } else {
        // The current tab's place (if any) becomes the place for every tab.
        const carry = tabId != null ? tabPlaces[tabId] : null;
        settings.mode = 'all';
        settings.enabled = Boolean(carry);
        if (carry) settings.globalPlaceId = carry;
        tabPlaces = {};
      }
      await Promise.all([saveSettings(), saveTabPlaces()]);
      await reconcileAll();
      break;
    }

    case 'turnOff': {
      if (settings.mode === 'all' || msg.scope === 'all') {
        settings.enabled = false;
        tabPlaces = {};
        await Promise.all([saveSettings(), saveTabPlaces()]);
        await reconcileAll();
      } else if (tabId != null) {
        delete tabPlaces[tabId];
        await saveTabPlaces();
        await syncTab(tabId);
      }
      break;
    }

    case 'setAccuracy': {
      const value = Math.round(Number(msg.value));
      if (!Number.isFinite(value) || value < 1 || value > 100000) {
        throw new Error('Accuracy must be between 1 and 100000 metres.');
      }
      settings.accuracy = value;
      await saveSettings();
      await reconcileAll();
      break;
    }

    default:
      throw new Error(`Unknown request: ${msg.type}`);
  }

  return stateFor(tabId, extra);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  handleMessage(msg).then(sendResponse, (e) => sendResponse({ ok: false, error: errorText(e) }));
  return true; // keep the channel open for the async reply
});

// ---------- keeping tabs in line ----------

// Attach as early as possible when a tab starts loading a website…
chrome.webNavigation.onBeforeNavigate.addListener((d) => {
  if (d.frameId !== 0) return;
  ready
    .then(() => {
      if (desiredPlaceId(d.tabId) && isEligibleUrl(d.url)) return syncTab(d.tabId, d.url);
    })
    .catch(() => {});
});

// …and again once the page has committed (attaching can fail while the tab
// is still showing a Chrome page such as the New Tab page).
chrome.webNavigation.onCommitted.addListener((d) => {
  if (d.frameId !== 0) return;
  ready
    .then(() => {
      if (desiredPlaceId(d.tabId)) return syncTab(d.tabId, d.url);
    })
    .catch(() => {});
});

// Chrome clears per-tab badges on navigation, so put ours back.
chrome.webNavigation.onCompleted.addListener((d) => {
  if (d.frameId !== 0) return;
  ready.then(() => refreshBadge(d.tabId)).catch(() => {});
});

chrome.debugger.onDetach.addListener((source, reason) => {
  const tabId = source.tabId;
  if (!Number.isInteger(tabId)) return;
  attachedTabs.delete(tabId);
  appliedKey.delete(tabId);
  ready
    .then(async () => {
      if (reason === 'canceled_by_user') {
        // "Cancel" on Chrome's "started debugging this browser" bar switches everything off.
        if (settings.enabled || Object.keys(tabPlaces).length) {
          settings.enabled = false;
          tabPlaces = {};
          await Promise.all([saveSettings(), saveTabPlaces()]);
        }
        await clearBadge(tabId);
      } else {
        // The tab closed, or moved to a page extensions can't touch.
        // Keep the setting; it comes back on the next website.
        const place = findPlace(desiredPlaceId(tabId));
        if (place) await setBadge(tabId, place, false);
        else await clearBadge(tabId);
      }
    })
    .catch(() => {});
});

// In 'This tab' mode, links and pop-ups opened from a faked tab keep its place.
// (A blank new tab from Ctrl+T doesn't fire this, so it stays normal.)
chrome.webNavigation.onCreatedNavigationTarget.addListener((d) => {
  ready
    .then(async () => {
      if (settings.mode !== 'tab') return;
      const placeId = tabPlaces[d.sourceTabId];
      if (!placeId || tabPlaces[d.tabId]) return;
      tabPlaces[d.tabId] = placeId;
      await saveTabPlaces();
      await syncTab(d.tabId, d.url);
    })
    .catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  attachedTabs.delete(tabId);
  appliedKey.delete(tabId);
  ready
    .then(async () => {
      if (tabPlaces[tabId]) {
        delete tabPlaces[tabId];
        await saveTabPlaces();
      }
    })
    .catch(() => {});
});

chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
  attachedTabs.delete(removedTabId);
  appliedKey.delete(removedTabId);
  ready
    .then(async () => {
      if (tabPlaces[removedTabId]) {
        tabPlaces[addedTabId] = tabPlaces[removedTabId];
        delete tabPlaces[removedTabId];
        await saveTabPlaces();
      }
      if (desiredPlaceId(addedTabId)) await syncTab(addedTabId);
    })
    .catch(() => {});
});

// After a browser restart or an extension reload, Chrome has dropped every
// session; put 'All tabs' mode back if it was on.
chrome.runtime.onStartup.addListener(() => {
  reconcileAll().catch(() => {});
});
chrome.runtime.onInstalled.addListener(() => {
  reconcileAll().catch(() => {});
});
