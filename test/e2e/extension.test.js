// End-to-end test: loads the unpacked extension in Chrome and checks that web pages
// get the preset place through navigator.geolocation.
//
// The test page reports what it got to a local server instead of being read through
// Puppeteer, because a page that Puppeteer has its own debugging session on doesn't
// pick up the extension's geolocation override.
//
// Run with: npm run test:e2e   (CHROME_PATH=/path/to/chrome to choose the browser)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.resolve(process.env.EXT_DIR || path.join(ROOT, '../../extension'));
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const POPUP = JSON.parse(readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8')).action.default_popup;

const QUIET_PAGE = '<!doctype html><title>quiet</title><p>No location request here.</p>';
const ASK_PAGE = `<!doctype html><title>ask</title><script>
  const id = new URLSearchParams(location.search).get('id');
  const send = (body) => fetch('/report?id=' + id, { method: 'POST', body: JSON.stringify(body) });
  navigator.geolocation.getCurrentPosition(
    (p) => send({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
    (e) => send({ error: e.code }),
    { timeout: 4000, maximumAge: 0 },
  );
</script>`;

const reports = new Map(); // report id -> function that receives the page's result
const popupErrors = [];
let browser, server, origin, popup, siteTab;
let nextId = 1;

function waitForReport(id) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no location report for ${id}`)), 8000);
    reports.set(id, (value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

// Open the page that asks for the location in `tabId` and return what it got. The tab
// is brought to the front because Chrome holds back location requests from hidden tabs.
async function locationIn(tabId) {
  const id = String(nextId++);
  const result = waitForReport(id);
  await popup.evaluate((t, url) => chrome.tabs.update(t, { url, active: true }), tabId, `${origin}/ask?id=${id}`);
  return result;
}

function ask(message) {
  return popup.evaluate((m) => chrome.runtime.sendMessage(m), message);
}

function newTab() {
  return popup.evaluate(async (url) => (await chrome.tabs.create({ url, active: false })).id, `${origin}/`);
}

const near = (pos, lat, lng) => Math.abs(pos.lat - lat) < 1e-6 && Math.abs(pos.lng - lng) < 1e-6;

before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/report') {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        reports.get(url.searchParams.get('id'))?.(JSON.parse(body));
        res.end('ok');
      });
      return;
    }
    res.setHeader('content-type', 'text/html');
    res.end(url.pathname === '/ask' ? ASK_PAGE : QUIET_PAGE);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;

  browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    pipe: true,
    defaultViewport: null,
    enableExtensions: [EXT_DIR],
    args: ['--no-sandbox'],
    // Keep Puppeteer off the test pages (see the note at the top).
    targetFilter: (target) => !(target.type() === 'page' && target.url().startsWith('http')),
  });
  const worker = await browser.waitForTarget((t) => t.type() === 'service_worker', { timeout: 10000 });
  const extensionId = new URL(worker.url()).host;
  await browser.defaultBrowserContext().overridePermissions(origin, ['geolocation']);

  popup = await browser.newPage();
  popup.on('pageerror', (error) => popupErrors.push(error.message));
  popup.on('console', (message) => message.type() === 'error' && popupErrors.push(message.text()));
  await popup.goto(`chrome-extension://${extensionId}/${POPUP}`);
  await popup.waitForSelector('button.place');
  siteTab = await newTab();
});

after(async () => {
  await browser?.close();
  server?.close();
});

test('popup lists every preset place and starts switched off', async () => {
  const count = await popup.$$eval('button.place', (buttons) => buttons.length);
  assert.ok(count >= 1);
  assert.equal(await popup.$eval('#pill', (el) => el.textContent), 'Off');
});

test('all tabs: a site gets the place picked in the popup', async () => {
  await popup.click('button.place[data-id="kolar"]');
  await popup.waitForFunction(
    () => document.querySelector('button.place[data-id="kolar"]').getAttribute('aria-pressed') === 'true',
  );
  const pos = await locationIn(siteTab);
  assert.ok(near(pos, 13.1367, 78.1292), JSON.stringify(pos));
  assert.equal(pos.accuracy, 10);
});

test('all tabs: a tab opened afterwards gets the place too', async () => {
  const tab = await newTab();
  const pos = await locationIn(tab);
  assert.ok(near(pos, 13.1367, 78.1292), JSON.stringify(pos));
});

// Chrome stops an idle extension service worker after about 30 seconds. The debugger
// sessions stay, but the worker's memory is gone: it must rebuild its state from
// storage and take its sessions back.
test('after Chrome stops the idle service worker, it picks up where it left off', async () => {
  const session = await popup.createCDPSession();
  await session.send('ServiceWorker.enable');
  await session.send('ServiceWorker.stopAllWorkers');
  await session.detach();

  const tab = await newTab();
  // Wait until the restarted worker has caught up. (A page that asks for its location
  // the instant a brand-new tab opens can beat the worker waking up; see the README.)
  const state = await ask({ type: 'getState', tabId: tab });
  assert.equal(state.globalPlaceId, 'kolar');
  assert.equal(state.status, 'active');

  assert.ok(near(await locationIn(tab), 13.1367, 78.1292), 'new tab');
  assert.ok(near(await locationIn(siteTab), 13.1367, 78.1292), 'tab that already had the place');
});

test('a new accuracy reaches the site', async () => {
  const state = await ask({ type: 'setAccuracy', value: 42 });
  assert.equal(state.accuracy, 42);
  const pos = await locationIn(siteTab);
  assert.equal(pos.accuracy, 42);
  await ask({ type: 'setAccuracy', value: 10 });
});

test('this tab: the chosen tab gets its own place', async () => {
  await ask({ type: 'setMode', mode: 'tab', tabId: siteTab });
  const state = await ask({ type: 'selectPlace', placeId: 'nelamangala', tabId: siteTab });
  assert.equal(state.mode, 'tab');
  assert.equal(state.status, 'active');
  const pos = await locationIn(siteTab);
  assert.ok(near(pos, 13.098, 77.3958), JSON.stringify(pos));
});

test('bad requests are refused', async () => {
  assert.equal((await ask({ type: 'selectPlace', placeId: 'nowhere', tabId: siteTab })).ok, false);
  assert.equal((await ask({ type: 'setAccuracy', value: 0 })).ok, false);
  assert.equal((await ask({ type: 'setMode', mode: 'sideways' })).ok, false);
  assert.equal((await ask({ type: 'launchRockets' })).ok, false);
});

test('the popup logged no errors', () => {
  assert.deepEqual(popupErrors, []);
});

// Last, because a real location request can leave Chrome's location service busy.
test('turning off gives the site its real location again', async () => {
  const state = await ask({ type: 'turnOff', scope: 'all', tabId: siteTab });
  assert.equal(state.status, 'off');
  const pos = await locationIn(siteTab);
  assert.ok(pos.error !== undefined || !near(pos, 13.098, 77.3958), JSON.stringify(pos));
});
