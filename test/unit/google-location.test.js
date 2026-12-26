import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isGoogleUrl, isStaleUule, samePoint, uuleLatLng } from '../../extension/lib/google-location.js';

// Build a UULE value the way Google does: "j+" + URL-safe base64 of a JSON array
// that holds [lat * 1e7, lng * 1e7].
function uule(lat, lng, extra = 'x') {
  const json = JSON.stringify([1, 2, Date.now() * 1000, null, [Math.round(lat * 1e7), Math.round(lng * 1e7)], extra]);
  return 'j+' + btoa(json).replace(/\+/g, '-').replace(/\//g, '_');
}

const kolar = { id: 'kolar', lat: 13.1367, lng: 78.1292 };
const nelamangala = { id: 'nelamangala', lat: 13.098, lng: 77.3958 };
const places = [kolar, nelamangala];

test('recognises Google sites in different countries', () => {
  for (const url of [
    'https://www.google.com/maps',
    'https://google.co.in/search?q=x',
    'https://www.google.com.au/',
    'https://maps.google.de/',
  ]) {
    assert.equal(isGoogleUrl(url), true, url);
  }
});

test('does not mistake other sites for Google', () => {
  for (const url of ['https://notgoogle.com/', 'https://google.example.com/', 'https://example.com/?google.com', 'x']) {
    assert.equal(isGoogleUrl(url), false, url);
  }
});

test('reads the point saved in a UULE value', () => {
  const point = uuleLatLng(uule(13.1367, 78.1292));
  assert.ok(Math.abs(point.lat - 13.1367) < 1e-7);
  assert.ok(Math.abs(point.lng - 78.1292) < 1e-7);
});

test('reads values whose base64 uses the URL-safe characters', () => {
  // Runs of "~" and "?" always encode to "+" and "/", which URL-safe base64 writes as "-" and "_".
  const value = uule(13.1367, 78.1292, '~~~~~?????');
  assert.match(value, /-/);
  assert.match(value, /_/);
  const point = uuleLatLng(value);
  assert.ok(Math.abs(point.lat - 13.1367) < 1e-7);
});

test('returns null for values it cannot read', () => {
  assert.equal(uuleLatLng('a+cm9sZToxIHByb2R1Y2VyOjEy'), null); // old text format
  assert.equal(uuleLatLng('j+' + btoa('{"not":"an array"}')), null);
  assert.equal(uuleLatLng('j+' + btoa('[1, 2, 3]')), null);
  assert.equal(uuleLatLng('j+%%%'), null);
});

test('samePoint allows about ten metres of difference', () => {
  assert.equal(samePoint(kolar, { lat: 13.13675, lng: 78.12925 }), true);
  assert.equal(samePoint(kolar, { lat: 13.1377, lng: 78.1292 }), false);
});

test('while a place is set, any other saved spot is stale', () => {
  assert.equal(isStaleUule(uule(kolar.lat, kolar.lng), kolar, places), false);
  assert.equal(isStaleUule(uule(nelamangala.lat, nelamangala.lng), kolar, places), true);
  assert.equal(isStaleUule('unreadable', kolar, places), true);
});

test('when turning off, only a spot this extension faked is dropped', () => {
  assert.equal(isStaleUule(uule(kolar.lat, kolar.lng), null, places), true);
  assert.equal(isStaleUule(uule(28.6139, 77.209), null, places), false); // a real spot elsewhere
  assert.equal(isStaleUule('unreadable', null, places), false);
});
