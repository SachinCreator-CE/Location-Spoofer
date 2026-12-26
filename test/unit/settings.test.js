import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../../extension/places.js';
import {
  DEFAULT_SETTINGS,
  MAX_ACCURACY,
  SETTINGS_VERSION,
  cleanTabPlaces,
  desiredPlaceId,
  loadSettings,
  parseAccuracy,
  switchMode,
} from '../../extension/lib/settings.js';

describe('loadSettings', () => {
  test('first run gets the defaults and nothing to save', () => {
    const { settings, changed } = loadSettings({ settingsVersion: SETTINGS_VERSION });
    assert.deepEqual(settings, DEFAULT_SETTINGS);
    assert.equal(changed, false);
  });

  test('version 1 settings with the old 150 m default move to the new default', () => {
    const { settings, changed } = loadSettings({ accuracy: 150 });
    assert.equal(settings.accuracy, DEFAULTS.accuracy);
    assert.equal(settings.settingsVersion, SETTINGS_VERSION);
    assert.equal(changed, true);
  });

  test('a custom accuracy survives the migration', () => {
    assert.equal(loadSettings({ accuracy: 75 }).settings.accuracy, 75);
  });

  test('a place that was removed from the list is switched off', () => {
    const { settings, changed } = loadSettings({
      settingsVersion: SETTINGS_VERSION,
      mode: 'all',
      enabled: true,
      globalPlaceId: 'atlantis',
    });
    assert.equal(settings.globalPlaceId, null);
    assert.equal(settings.enabled, false);
    assert.equal(changed, true);
  });

  test('a valid saved place is kept', () => {
    const stored = { settingsVersion: SETTINGS_VERSION, mode: 'all', enabled: true, globalPlaceId: 'kolar' };
    const { settings, changed } = loadSettings(stored);
    assert.equal(settings.globalPlaceId, 'kolar');
    assert.equal(settings.enabled, true);
    assert.equal(changed, false);
  });
});

test('cleanTabPlaces drops places that no longer exist', () => {
  assert.deepEqual(cleanTabPlaces({ 1: 'kolar', 2: 'atlantis' }), { 1: 'kolar' });
  assert.deepEqual(cleanTabPlaces(undefined), {});
});

describe('desiredPlaceId', () => {
  const all = { ...DEFAULT_SETTINGS, mode: 'all', enabled: true, globalPlaceId: 'kolar' };

  test("'all' mode gives every tab the global place while it is on", () => {
    assert.equal(desiredPlaceId(all, {}, 7), 'kolar');
    assert.equal(desiredPlaceId({ ...all, enabled: false }, {}, 7), null);
  });

  test("'tab' mode gives only the picked tabs a place", () => {
    const tab = { ...all, mode: 'tab', enabled: false };
    assert.equal(desiredPlaceId(tab, { 7: 'nelamangala' }, 7), 'nelamangala');
    assert.equal(desiredPlaceId(tab, { 7: 'nelamangala' }, 8), null);
  });
});

describe('switchMode', () => {
  const allOn = { ...DEFAULT_SETTINGS, mode: 'all', enabled: true, globalPlaceId: 'kolar' };
  const tabMode = { ...DEFAULT_SETTINGS, mode: 'tab', enabled: false, globalPlaceId: 'kolar' };

  test("to 'tab': the current tab keeps the place every tab had", () => {
    const next = switchMode(allOn, {}, 'tab', 5);
    assert.equal(next.settings.mode, 'tab');
    assert.equal(next.settings.enabled, false);
    assert.deepEqual(next.tabPlaces, { 5: 'kolar' });
  });

  test("to 'tab' while off: no tab gets a place", () => {
    const next = switchMode({ ...allOn, enabled: false }, {}, 'tab', 5);
    assert.deepEqual(next.tabPlaces, {});
  });

  test("to 'all': the current tab's place goes to every tab", () => {
    const next = switchMode(tabMode, { 5: 'nelamangala', 6: 'kolar' }, 'all', 5);
    assert.equal(next.settings.mode, 'all');
    assert.equal(next.settings.enabled, true);
    assert.equal(next.settings.globalPlaceId, 'nelamangala');
    assert.deepEqual(next.tabPlaces, {});
  });

  test("to 'all' from a tab without a place: stays off", () => {
    const next = switchMode(tabMode, { 6: 'nelamangala' }, 'all', 5);
    assert.equal(next.settings.enabled, false);
    assert.equal(next.settings.globalPlaceId, 'kolar');
  });

  test('the same mode changes nothing', () => {
    const tabPlaces = {};
    const next = switchMode(allOn, tabPlaces, 'all', 5);
    assert.equal(next.settings, allOn);
    assert.equal(next.tabPlaces, tabPlaces);
  });

  test('does not change the objects it was given', () => {
    const settings = { ...allOn };
    const tabPlaces = { 5: 'kolar' };
    switchMode(settings, tabPlaces, 'tab', 5);
    assert.deepEqual(settings, allOn);
    assert.deepEqual(tabPlaces, { 5: 'kolar' });
  });

  test('refuses an unknown mode', () => {
    assert.throws(() => switchMode(allOn, {}, 'sideways', 5), /Unknown mode/);
  });
});

test('parseAccuracy accepts whole metres in range and rejects the rest', () => {
  assert.equal(parseAccuracy(10), 10);
  assert.equal(parseAccuracy('42'), 42);
  assert.equal(parseAccuracy(12.6), 13);
  assert.equal(parseAccuracy(MAX_ACCURACY), MAX_ACCURACY);
  for (const bad of [0, -5, MAX_ACCURACY + 1, '', 'ten', null, undefined, NaN, Infinity]) {
    assert.equal(parseAccuracy(bad), null, String(bad));
  }
});
