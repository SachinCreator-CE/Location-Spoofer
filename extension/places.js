// Your preset places.
// To change them: edit this file, then click the reload arrow on
// Fake Location in chrome://extensions.
//
//   id     – any unique word (lowercase letters, digits, dashes)
//   name   – shown in the popup's status line
//   label  – optional shorter text for the place's button (name is used otherwise)
//   short  – up to 4 characters, shown on the toolbar badge
//   lat    – latitude in decimal degrees (north is positive)
//   lng    – longitude in decimal degrees (east is positive)
//   timezoneId, locale – optional per place; DEFAULTS is used otherwise
//
// Chrome lets only DevTools itself change time zone and locale, not extensions.
// So the popup checks that your browser already matches timezoneId and locale,
// and tells you what to change if it doesn't.

export const DEFAULTS = {
  timezoneId: 'Asia/Kolkata', // IST, UTC+05:30
  locale: 'en-IN',
  accuracy: 10, // metres reported to websites (smaller = more precise); you can change it in the popup
};

export const PLACES = [
  { id: 'malleshwaram', name: 'Malleshwaram', short: 'MLS', lat: 13.0027, lng: 77.5703 },
  { id: 'magadi-road', name: 'Magadi Road, Bengaluru', label: 'Magadi Road', short: 'MGD', lat: 12.974, lng: 77.5591 },
  { id: 'nelamangala', name: 'Nelamangala', short: 'NLM', lat: 13.098, lng: 77.3958 },
  { id: 'kolar', name: 'Kolar', short: 'KLR', lat: 13.1367, lng: 78.1292 },
  { id: 'chikkaballapur', name: 'Chikkaballapur', short: 'CBP', lat: 13.4355, lng: 77.7315 },
  { id: 'bagepalli', name: 'Bagepalli', short: 'BGP', lat: 13.7834, lng: 77.7967 },
  { id: 'gudibande', name: 'Gudibande', short: 'GDB', lat: 13.671, lng: 77.7041 },
  { id: 'hindupur', name: 'Hindupur', short: 'HDP', lat: 13.8281, lng: 77.4914 },
  { id: 'gowribidanur', name: 'Gowribidanur', short: 'GBD', lat: 13.6107, lng: 77.5174 },
];

// ---- Nothing below needs changing when you edit the list. ----

/** The place with this id, or null if there isn't one. */
export function findPlace(id) {
  return PLACES.find((place) => place.id === id) || null;
}
