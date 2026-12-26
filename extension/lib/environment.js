// Chrome lets only DevTools change the time zone and locale, so the popup shows
// whether the browser already matches what the place should have.

import { DEFAULTS } from '../places.js';

// Old names Chrome may still report for a zone.
const ZONE_ALIASES = { 'Asia/Calcutta': 'Asia/Kolkata' };

const canonicalZone = (zone) => ZONE_ALIASES[zone] || zone;

/**
 * Compare the browser's time zone and language with what `place` wants.
 *
 * @param {object|null} place  a preset place, or null to use DEFAULTS
 * @param {{ timeZone: string, language: string }} browser  what the browser reports
 */
export function checkEnvironment(place, { timeZone, language }) {
  const wantTimeZone = (place && place.timezoneId) || DEFAULTS.timezoneId;
  const wantLanguage = (place && place.locale) || DEFAULTS.locale;
  return {
    timeZone,
    language,
    wantTimeZone,
    wantLanguage,
    timeZoneOk: canonicalZone(timeZone) === canonicalZone(wantTimeZone),
    languageOk: language.toLowerCase() === wantLanguage.toLowerCase(),
  };
}
