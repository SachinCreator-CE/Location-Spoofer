// Fake Location – popup. PLACES and DEFAULTS come from places.js.

const els = {
  pill: document.getElementById('pill'),
  status: document.getElementById('status'),
  places: document.getElementById('places'),
  accuracy: document.getElementById('accuracy'),
  envTz: document.getElementById('env-tz'),
  envLang: document.getElementById('env-lang'),
  envHint: document.getElementById('env-hint'),
  openLanguages: document.getElementById('open-languages'),
  off: document.getElementById('off'),
  reload: document.getElementById('reload'),
  others: document.getElementById('others'),
  othersText: document.getElementById('others-text'),
  offAll: document.getElementById('off-all'),
  error: document.getElementById('error'),
  modeButtons: [...document.querySelectorAll('[data-mode]')],
};

const ZONE_ALIASES = { 'Asia/Calcutta': 'Asia/Kolkata' };

let tabId = null;
let state = null;
let queue = Promise.resolve(); // requests run one after another, in click order

function findPlace(id) {
  return PLACES.find((p) => p.id === id) || null;
}

function bold(text) {
  const b = document.createElement('b');
  b.textContent = text;
  return b;
}

function span(text, className) {
  const s = document.createElement('span');
  s.textContent = text;
  if (className) s.className = className;
  return s;
}

function showError(message) {
  els.error.textContent = message || '';
  els.error.hidden = !message;
}

async function send(message) {
  const reply = await chrome.runtime.sendMessage({ ...message, tabId });
  if (!reply || reply.ok === false) {
    throw new Error((reply && reply.error) || 'The extension did not answer. Try reopening this popup.');
  }
  return reply;
}

function run(message) {
  queue = queue.then(async () => {
    showError('');
    document.body.classList.add('busy');
    try {
      state = await send(message);
      render();
      if (state.error) showError(state.error);
    } catch (e) {
      showError(e.message);
    } finally {
      document.body.classList.remove('busy');
    }
  });
  return queue;
}

function coords(place) {
  return `${place.lat.toFixed(4)}, ${place.lng.toFixed(4)}`;
}

function buildList() {
  for (const place of PLACES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'place';
    button.dataset.id = place.id;
    button.title = `${place.name}: ${coords(place)}`;
    button.setAttribute('aria-pressed', 'false');
    button.append(span(place.label || place.name, 'name'));
    button.addEventListener('click', () => run({ type: 'selectPlace', placeId: place.id }));
    els.places.append(button);
  }
}

// Chrome lets only DevTools change time zone and locale, so show whether the
// browser already matches what the place should have.
function renderEnv(place) {
  const wantTz = (place && place.timezoneId) || DEFAULTS.timezoneId;
  const wantLang = (place && place.locale) || DEFAULTS.locale;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const lang = navigator.language;
  const tzOk = (ZONE_ALIASES[tz] || tz) === (ZONE_ALIASES[wantTz] || wantTz);
  const langOk = lang.toLowerCase() === wantLang.toLowerCase();

  els.envTz.replaceChildren(tzOk ? span(`${tz} ✓`, 'ok') : span(`${tz} (want ${wantTz})`, 'warn'));
  els.envLang.replaceChildren(langOk ? span(`${lang} ✓`, 'ok') : span(`${lang} (want ${wantLang})`, 'warn'));

  const parts = [];
  if (!tzOk) parts.push("set your computer's time zone to ", span(wantTz, 'code'));
  if (!tzOk && !langOk) parts.push(' and ');
  if (!langOk) parts.push('put ', span(wantLang, 'code'), ' first in Chrome’s languages');
  els.envHint.hidden = parts.length === 0;
  els.envHint.replaceChildren(...(parts.length ? ["Extensions can't change these. To match, ", ...parts, '.'] : []));
  els.openLanguages.hidden = langOk;
}

function render() {
  const s = state;
  const place = findPlace(s.placeId);
  const allTabs = s.mode === 'all';

  for (const b of els.modeButtons) b.setAttribute('aria-checked', String(b.dataset.mode === s.mode));
  for (const b of els.places.querySelectorAll('.place')) {
    b.setAttribute('aria-pressed', String(b.dataset.id === s.placeId));
  }

  els.pill.className = 'pill';
  if (!place) {
    els.pill.textContent = 'Off';
    els.status.textContent = allTabs
      ? 'Websites see your real location. Pick a place to use it in every tab.'
      : 'This tab uses your real location. Pick a place to use it here.';
  } else if (s.status === 'active') {
    els.pill.textContent = 'On';
    els.pill.classList.add('on');
    els.status.replaceChildren(
      'Websites that ask for your location now get ',
      bold(place.name),
      ' ',
      span(`(${coords(place)})`, 'coords'),
      allTabs ? ', in every tab.' : ', in this tab.',
    );
  } else {
    els.pill.textContent = 'Waiting';
    els.pill.classList.add('waiting');
    els.status.replaceChildren(
      bold(place.name),
      allTabs
        ? ' is on for every website. This page is a Chrome page, which extensions can’t change.'
        : ' is set for this tab. It starts when you open a website here.',
    );
  }

  if (document.activeElement !== els.accuracy) els.accuracy.value = s.accuracy;
  renderEnv(place || findPlace(s.globalPlaceId));

  els.off.hidden = !place;
  els.off.textContent = allTabs ? 'Turn off' : 'Turn off here';
  els.reload.hidden = !(place && s.status === 'active');

  const others = allTabs ? 0 : s.otherTabs;
  els.others.hidden = others === 0;
  els.othersText.textContent = `On in ${others} other tab${others === 1 ? '' : 's'}.`;
}

for (const button of els.modeButtons) {
  button.addEventListener('click', () => {
    if (state && button.dataset.mode !== state.mode) run({ type: 'setMode', mode: button.dataset.mode });
  });
}

els.accuracy.addEventListener('change', () => {
  const value = Math.round(Number(els.accuracy.value));
  if (!Number.isFinite(value) || value < 1 || value > 100000) {
    showError('Accuracy must be between 1 and 100000 metres.');
    if (state) els.accuracy.value = state.accuracy;
    return;
  }
  if (state && value === state.accuracy) return;
  run({ type: 'setAccuracy', value });
});

els.off.addEventListener('click', () =>
  run({ type: 'turnOff', scope: state && state.mode === 'all' ? 'all' : 'tab' }),
);
els.offAll.addEventListener('click', () => run({ type: 'turnOff', scope: 'all' }));

els.reload.addEventListener('click', async () => {
  if (tabId == null) return;
  await chrome.tabs.reload(tabId);
  window.close();
});

els.openLanguages.addEventListener('click', () => {
  chrome.tabs.create({ url: 'chrome://settings/languages' });
});

(async () => {
  buildList();
  renderEnv(null);
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tab ? tab.id : null;
  } catch {
    tabId = null;
  }
  await run({ type: 'getState' });
})();
