import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isEligibleUrl } from '../../extension/lib/urls.js';

test('ordinary websites and local files are eligible', () => {
  assert.equal(isEligibleUrl('https://maps.google.com/'), true);
  assert.equal(isEligibleUrl('http://127.0.0.1:8080/page'), true);
  assert.equal(isEligibleUrl('file:///home/me/test.html'), true);
});

test("Chrome's own pages and other extensions are not", () => {
  assert.equal(isEligibleUrl('chrome://settings/'), false);
  assert.equal(isEligibleUrl('chrome-extension://abcdefghijklmnop/popup.html'), false);
  assert.equal(isEligibleUrl('about:blank'), false);
  assert.equal(isEligibleUrl('devtools://devtools/bundled/inspector.html'), false);
});

test('the Chrome Web Store is not', () => {
  assert.equal(isEligibleUrl('https://chromewebstore.google.com/detail/x'), false);
  assert.equal(isEligibleUrl('https://chrome.google.com/webstore/category/extensions'), false);
  assert.equal(isEligibleUrl('https://chrome.google.com/intl/en/chrome/'), true);
});

test('missing or broken addresses are not', () => {
  assert.equal(isEligibleUrl(undefined), false);
  assert.equal(isEligibleUrl(''), false);
  assert.equal(isEligibleUrl('not a url'), false);
});
