// Settings and the rules for changing them. Everything here is plain data in,
// plain data out: the service worker does the storing and the Chrome calls.
//
// settings   – kept in chrome.storage.local:
//   mode           'all' = every tab, 'tab' = tabs picked one by one
//   enabled        whether 'all' mode is switched on
//   globalPlaceId  the place 'all' mode uses
//   accuracy       metres reported to websites
// tabPlaces  – 'tab' mode only, { [tabId]: placeId }, kept in chrome.storage.session

import { DEFAULTS, findPlace } from '../places.js';

export const SETTINGS_VERSION = 2;

export const DEFAULT_SETTINGS = Object.freeze({
  mode: 'all',
  enabled: false,
  globalPlaceId: null,
  accuracy: DEFAULTS.accuracy,
  settingsVersion: SETTINGS_VERSION,
});

export const MIN_ACCURACY = 1;
export const MAX_ACCURACY = 100000;
export const ACCURACY_ERROR = `Accuracy must be between ${MIN_ACCURACY} and ${MAX_ACCURACY} metres.`;

/**
 * Settings read from storage, filled in with defaults and brought up to date.
 * `changed` says whether the result should be written back.
 */
export function loadSettings(stored = {}) {
  const settings = { ...DEFAULT_SETTINGS, ...stored };
  let changed = false;
  if ((stored.settingsVersion || 1) < SETTINGS_VERSION) {
    // v1 shipped with a 150 m default, which many sites reject as too vague.
    if (settings.accuracy === 150) settings.accuracy = DEFAULTS.accuracy;
    settings.settingsVersion = SETTINGS_VERSION;
    changed = true;
  }
  if (!findPlace(settings.globalPlaceId)) {
    // The place was removed from places.js since it was picked.
    changed ||= settings.globalPlaceId !== null || settings.enabled;
    settings.globalPlaceId = null;
    settings.enabled = false;
  }
  return { settings, changed };
}

/** Per-tab places without any place that no longer exists. */
export function cleanTabPlaces(tabPlaces = {}) {
  return Object.fromEntries(Object.entries(tabPlaces).filter(([, placeId]) => findPlace(placeId)));
}

/** The id of the place a tab should get, or null for its real location. */
export function desiredPlaceId(settings, tabPlaces, tabId) {
  if (settings.mode === 'all') return settings.enabled ? settings.globalPlaceId : null;
  return tabPlaces[tabId] || null;
}

/**
 * Switch between 'all' and 'tab' mode, keeping what the current tab had:
 * - to 'tab': the current tab keeps the place every tab had; other tabs go back to normal.
 * - to 'all': the current tab's place (if any) becomes the place for every tab.
 */
export function switchMode(settings, tabPlaces, mode, tabId) {
  if (mode !== 'all' && mode !== 'tab') throw new Error('Unknown mode.');
  if (mode === settings.mode) return { settings, tabPlaces };

  if (mode === 'tab') {
    const keep = settings.enabled ? settings.globalPlaceId : null;
    return {
      settings: { ...settings, mode: 'tab', enabled: false },
      tabPlaces: keep && tabId != null ? { [tabId]: keep } : {},
    };
  }

  const carry = tabId != null ? tabPlaces[tabId] : null;
  return {
    settings: {
      ...settings,
      mode: 'all',
      enabled: Boolean(carry),
      globalPlaceId: carry || settings.globalPlaceId,
    },
    tabPlaces: {},
  };
}

/** A whole number of metres within the allowed range, or null. */
export function parseAccuracy(value) {
  const metres = Math.round(Number(value));
  return Number.isFinite(metres) && metres >= MIN_ACCURACY && metres <= MAX_ACCURACY ? metres : null;
}
