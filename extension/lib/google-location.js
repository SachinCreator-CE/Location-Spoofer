// Google's saved location.
//
// Google sites (Maps, Search) save the last location they got from the browser in a
// cookie named UULE and reuse it for about an hour instead of asking again, even
// after a reload. So after switching places, Maps stayed on the old one. When the
// saved location isn't the current place, the worker deletes the cookie: Google then
// asks the browser again and gets the place that is set now.

const GOOGLE_HOST = /(^|\.)google\.(com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/i;

/** Whether the address belongs to a Google site that may keep a UULE cookie. */
export function isGoogleUrl(url) {
  try {
    return GOOGLE_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * The point saved in a UULE cookie value, or null if it can't be read.
 * The value is "j+" followed by URL-safe base64 of a JSON array that holds
 * [lat * 1e7, lng * 1e7] somewhere inside it.
 */
export function uuleLatLng(value) {
  try {
    const json = atob(value.slice(2).replace(/-/g, '+').replace(/_/g, '/'));
    const parts = JSON.parse(json);
    if (!Array.isArray(parts)) return null;
    const pair = parts.find((x) => Array.isArray(x) && x.length === 2 && x.every(Number.isFinite));
    return pair ? { lat: pair[0] / 1e7, lng: pair[1] / 1e7 } : null;
  } catch {
    return null;
  }
}

/** Whether two points are the same to about 10 metres. */
export function samePoint(a, b) {
  return Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lng - b.lng) < 1e-4;
}

/**
 * Whether a UULE cookie should be deleted.
 *
 * @param {string} value  the cookie's value
 * @param {object|null} place  the place now set, or null when faking is switched off
 * @param {object[]} places  every preset place
 */
export function isStaleUule(value, place, places) {
  const saved = uuleLatLng(value);
  if (place) return !saved || !samePoint(saved, place); // the saved spot is not the place set now
  return Boolean(saved) && places.some((p) => samePoint(saved, p)); // turning off: drop only a faked spot
}
