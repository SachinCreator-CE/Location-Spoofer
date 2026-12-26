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
 * that the browser already matches the place's time zone and locale.
 *
 * MV3 service workers are stopped when idle and started again on the next event,
 * so all state is read back from storage on start and every tab is brought back
 * in line with it (reconcileAll).
 */
import { PLACES, findPlace } from './places.js';
import { isEligibleUrl } from './lib/urls.js';
import { isGoogleUrl, isStaleUule } from './lib/google-location.js';
import { TabLock } from './lib/tab-lock.js';
import {
  ACCURACY_ERROR,
  DEFAULT_SETTINGS,
  cleanTabPlaces,
  desiredPlaceId as desiredPlaceIdFor,
  loadSettings,
  parseAccuracy,
  switchMode,
} from './lib/settings.js';

const PROTOCOL_VERSION = '1.3';
const BADGE_ON = '#15803d'; // green: this tab is getting the fake place
const BADGE_WAITING = '#6b7280'; // grey: set, starts on the next website opened in the tab

let settings = { ...DEFAULT_SETTINGS }; // see lib/settings.js
let tabPlaces = {}; // 'tab' mode: { [tabId]: placeId }
const attachedTabs = new Set(); // tabs this extension has a debugger session on
const appliedKey = new Map(); // tabId -> "placeId|accuracy" last sent to that tab
const tabLock = new TabLock(); // work on one tab runs in order

// ---------- state ----------

const ready = (async () => {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  const loaded = loadSettings(stored);
  settings = loaded.settings;
  if (loaded.changed) await saveSettings();
  const session = await chrome.storage.session.get('tabPlaces');
  tabPlaces = cleanTabPlaces(session.tabPlaces);
})();

// Runs every time the worker starts, so state is rebuilt after a restart too.
const started = (async () => {
  await ready;
  await reconcileAll();
})().catch(() => {});

function desiredPlaceId(tabId) {
  return desiredPlaceIdFor(settings, tabPlaces, tabId);
}

function placeKey(placeId) {
  return `${placeId}|${settings.accuracy}`;
}

function saveSettings() {
  return chrome.storage.local.set(settings);
}

function saveTabPlaces() {
  return chrome.storage.session.set({ tabPlaces });
}

function errorText(e) {
  return (e && e.message) || String(e);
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

// ---------- Google's saved location (see lib/google-location.js) ----------

// place = the place now set, or null when faking is being switched off for this tab.
async function clearStaleGoogleLocation(tabId, url, place) {
  if (!url || !isGoogleUrl(url)) return;
  try {
    const { cookies } = await chrome.debugger.sendCommand({ tabId }, 'Network.getCookies', { urls: [url] });
    for (const cookie of cookies || []) {
      if (cookie.name !== 'UULE' || !isStaleUule(cookie.value, place, PLACES)) continue;
      await chrome.debugger.sendCommand({ tabId }, 'Network.deleteCookies', {
        name: 'UULE',
        domain: cookie.domain,
        path: cookie.path,
      });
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
  return tabLock.run(tabId, async () => {
    const place = findPlace(desiredPlaceId(tabId));
    if (!place) return { applied: false };

    const key = placeKey(place.id);
    if (!(attachedTabs.has(tabId) && appliedKey.get(tabId) === key)) {
      await ensureAttached(tabId);
      await sendCommand(tabId, 'Emulation.setGeolocationOverride', {
        latitude: place.lat,
        longitude: place.lng,
        accuracy: settings.accuracy,
      });
      appliedKey.set(tabId, key);
    }
    // The override survives navigation, so an already-applied tab only needs
    // Google's saved location checked and its badge refreshed.
    await clearStaleGoogleLocation(tabId, url || (await tabUrl(tabId)), place);
    await setBadge(tabId, place, true);
    return { applied: true };
  });
}

function detachTab(tabId, { force = false } = {}) {
  return tabLock.run(tabId, async () => {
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
    // No targets to look at.
  }
  const seen = new Set();
  const jobs = [];
  for (const target of targets) {
    const { tabId } = target;
    if (target.type !== 'page' || !Number.isInteger(tabId) || tabId < 0 || seen.has(tabId)) continue;
    seen.add(tabId);
    if (!desiredPlaceId(tabId) && target.attached && !attachedTabs.has(tabId)) {
      // Possibly a session left over from before a restart. Harmless if it belongs to DevTools.
      jobs.push(detachTab(tabId, { force: true }));
    }
    jobs.push(syncTab(tabId, target.url));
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
    status = attachedTabs.has(tabId) && appliedKey.get(tabId) === placeKey(placeId) ? 'active' : 'waiting';
  }
  const otherTabs = settings.mode === 'tab' ? Object.keys(tabPlaces).filter((k) => Number(k) !== tabId).length : 0;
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

const handlers = {
  getState() {},

  async selectPlace(msg, tabId, extra) {
    if (!findPlace(msg.placeId)) throw new Error('Unknown place.');
    if (settings.mode === 'all') {
      settings.enabled = true;
      settings.globalPlaceId = msg.placeId;
      await saveSettings();
      await reconcileAll();
      return;
    }
    if (tabId == null) throw new Error('There is no tab to apply it to.');
    tabPlaces[tabId] = msg.placeId;
    await saveTabPlaces();
    const result = await syncTab(tabId, await tabUrl(tabId));
    if (result.error) extra.error = `Couldn't switch this tab: ${result.error}`;
  },

  async setMode(msg, tabId) {
    const next = switchMode(settings, tabPlaces, msg.mode, tabId);
    if (next.settings === settings) return;
    settings = next.settings;
    tabPlaces = next.tabPlaces;
    await Promise.all([saveSettings(), saveTabPlaces()]);
    await reconcileAll();
  },

  async turnOff(msg, tabId) {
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
  },

  async setAccuracy(msg) {
    const accuracy = parseAccuracy(msg.value);
    if (accuracy === null) throw new Error(ACCURACY_ERROR);
    settings.accuracy = accuracy;
    await saveSettings();
    await reconcileAll();
  },
};

async function handleMessage(msg) {
  await ready;
  await started;
  const handler = Object.hasOwn(handlers, msg.type) ? handlers[msg.type] : null;
  if (!handler) throw new Error(`Unknown request: ${msg.type}`);
  const tabId = Number.isInteger(msg.tabId) ? msg.tabId : null;
  const extra = {};
  await handler(msg, tabId, extra);
  return stateFor(tabId, extra);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  handleMessage(msg).then(sendResponse, (e) => sendResponse({ ok: false, error: errorText(e) }));
  return true; // keep the channel open for the async reply
});

// ---------- keeping tabs in line ----------

// Run `task` once the settings are loaded, ignoring errors (tabs can close at any moment).
function whenReady(task) {
  ready.then(task).catch(() => {});
}

// Attach as early as possible when a tab starts loading a website…
chrome.webNavigation.onBeforeNavigate.addListener((d) => {
  if (d.frameId !== 0) return;
  whenReady(() => {
    if (desiredPlaceId(d.tabId) && isEligibleUrl(d.url)) return syncTab(d.tabId, d.url);
  });
});

// …and again once the page has committed (attaching can fail while the tab
// is still showing a Chrome page such as the New Tab page).
chrome.webNavigation.onCommitted.addListener((d) => {
  if (d.frameId !== 0) return;
  whenReady(() => {
    if (desiredPlaceId(d.tabId)) return syncTab(d.tabId, d.url);
  });
});

// Chrome clears per-tab badges on navigation, so put ours back.
chrome.webNavigation.onCompleted.addListener((d) => {
  if (d.frameId !== 0) return;
  whenReady(() => refreshBadge(d.tabId));
});

chrome.debugger.onDetach.addListener((source, reason) => {
  const { tabId } = source;
  if (!Number.isInteger(tabId)) return;
  attachedTabs.delete(tabId);
  appliedKey.delete(tabId);
  whenReady(async () => {
    if (reason === 'canceled_by_user') {
      // "Cancel" on Chrome's "started debugging this browser" bar switches everything off.
      if (settings.enabled || Object.keys(tabPlaces).length) {
        settings.enabled = false;
        tabPlaces = {};
        await Promise.all([saveSettings(), saveTabPlaces()]);
      }
      await clearBadge(tabId);
      return;
    }
    // The tab closed, or moved to a page extensions can't touch.
    // Keep the setting; it comes back on the next website.
    const place = findPlace(desiredPlaceId(tabId));
    if (place) await setBadge(tabId, place, false);
    else await clearBadge(tabId);
  });
});

// In 'This tab' mode, links and pop-ups opened from a faked tab keep its place.
// (A blank new tab from Ctrl+T doesn't fire this, so it stays normal.)
chrome.webNavigation.onCreatedNavigationTarget.addListener((d) => {
  whenReady(async () => {
    if (settings.mode !== 'tab') return;
    const placeId = tabPlaces[d.sourceTabId];
    if (!placeId || tabPlaces[d.tabId]) return;
    tabPlaces[d.tabId] = placeId;
    await saveTabPlaces();
    await syncTab(d.tabId, d.url);
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  attachedTabs.delete(tabId);
  appliedKey.delete(tabId);
  whenReady(async () => {
    if (!tabPlaces[tabId]) return;
    delete tabPlaces[tabId];
    await saveTabPlaces();
  });
});

// Chrome swaps in a new tab id, e.g. when a prerendered page is shown.
chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
  attachedTabs.delete(removedTabId);
  appliedKey.delete(removedTabId);
  whenReady(async () => {
    if (tabPlaces[removedTabId]) {
      tabPlaces[addedTabId] = tabPlaces[removedTabId];
      delete tabPlaces[removedTabId];
      await saveTabPlaces();
    }
    if (desiredPlaceId(addedTabId)) await syncTab(addedTabId);
  });
});

// After a browser restart or an extension reload, Chrome has dropped every
// session; put 'All tabs' mode back if it was on.
chrome.runtime.onStartup.addListener(() => {
  reconcileAll().catch(() => {});
});
chrome.runtime.onInstalled.addListener(() => {
  reconcileAll().catch(() => {});
});
