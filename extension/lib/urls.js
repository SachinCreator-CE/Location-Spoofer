/**
 * Whether the extension can attach to a tab showing this address. Extensions can't
 * touch Chrome's own pages, other extensions or the Chrome Web Store.
 */
export function isEligibleUrl(url) {
  if (!url) return false;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (!['http:', 'https:', 'file:'].includes(parsed.protocol)) return false;
  if (parsed.hostname === 'chromewebstore.google.com') return false;
  if (parsed.hostname === 'chrome.google.com' && parsed.pathname.startsWith('/webstore')) return false;
  return true;
}
