// Checks the preset list, so a typo in places.js is caught before it reaches Chrome.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, PLACES, findPlace } from '../../extension/places.js';
import { MAX_ACCURACY, MIN_ACCURACY } from '../../extension/lib/settings.js';

const isTimeZone = (zone) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

const isLocale = (locale) => {
  try {
    return Intl.getCanonicalLocales(locale).length === 1;
  } catch {
    return false;
  }
};

test('there is at least one place', () => {
  assert.ok(PLACES.length > 0);
});

test('every place has a unique, simple id', () => {
  const ids = PLACES.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate id');
  for (const id of ids) assert.match(id, /^[a-z0-9]+(-[a-z0-9]+)*$/, id);
});

test('every place has a name and a badge code of at most 4 characters', () => {
  for (const place of PLACES) {
    assert.ok(place.name && place.name.trim(), `${place.id}: name`);
    assert.ok(place.short && place.short.length <= 4, `${place.id}: short`);
  }
});

test('every place has real coordinates', () => {
  for (const place of PLACES) {
    assert.ok(Number.isFinite(place.lat) && Math.abs(place.lat) <= 90, `${place.id}: lat`);
    assert.ok(Number.isFinite(place.lng) && Math.abs(place.lng) <= 180, `${place.id}: lng`);
  }
});

test('time zones and locales are valid where given', () => {
  assert.ok(isTimeZone(DEFAULTS.timezoneId), DEFAULTS.timezoneId);
  assert.ok(isLocale(DEFAULTS.locale), DEFAULTS.locale);
  for (const place of PLACES) {
    if (place.timezoneId) assert.ok(isTimeZone(place.timezoneId), `${place.id}: timezoneId`);
    if (place.locale) assert.ok(isLocale(place.locale), `${place.id}: locale`);
  }
});

test('the default accuracy is allowed', () => {
  assert.ok(DEFAULTS.accuracy >= MIN_ACCURACY && DEFAULTS.accuracy <= MAX_ACCURACY);
});

test('findPlace finds by id and returns null otherwise', () => {
  assert.equal(findPlace(PLACES[0].id), PLACES[0]);
  assert.equal(findPlace('atlantis'), null);
  assert.equal(findPlace(null), null);
});
