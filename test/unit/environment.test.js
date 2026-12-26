import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkEnvironment } from '../../extension/lib/environment.js';
import { DEFAULTS } from '../../extension/places.js';

test('matches when the browser already has the default zone and language', () => {
  const env = checkEnvironment(null, { timeZone: DEFAULTS.timezoneId, language: DEFAULTS.locale });
  assert.equal(env.timeZoneOk, true);
  assert.equal(env.languageOk, true);
});

test("treats Chrome's old Asia/Calcutta name as Asia/Kolkata", () => {
  const env = checkEnvironment({ timezoneId: 'Asia/Kolkata' }, { timeZone: 'Asia/Calcutta', language: 'en-IN' });
  assert.equal(env.timeZoneOk, true);
});

test('compares languages without caring about case', () => {
  assert.equal(checkEnvironment(null, { timeZone: 'Asia/Kolkata', language: 'en-in' }).languageOk, true);
});

test('reports what to change when the browser does not match', () => {
  const env = checkEnvironment(null, { timeZone: 'Europe/London', language: 'en-GB' });
  assert.equal(env.timeZoneOk, false);
  assert.equal(env.languageOk, false);
  assert.equal(env.wantTimeZone, DEFAULTS.timezoneId);
  assert.equal(env.wantLanguage, DEFAULTS.locale);
});

test("a place's own zone and locale win over the defaults", () => {
  const place = { timezoneId: 'Asia/Dubai', locale: 'ar-AE' };
  const env = checkEnvironment(place, { timeZone: 'Asia/Dubai', language: 'ar-AE' });
  assert.equal(env.timeZoneOk, true);
  assert.equal(env.languageOk, true);
});
