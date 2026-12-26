# Fake Location

[![CI](https://github.com/SachinCreator-CE/Location-Spoofer/actions/workflows/ci.yml/badge.svg)](https://github.com/SachinCreator-CE/Location-Spoofer/actions/workflows/ci.yml)

A Chrome extension that gives websites one of your preset places whenever they ask the browser for your location. It
does what **DevTools → Sensors → Location** does, without opening DevTools: pick a place in the popup, and every site
(or just the current tab) gets it through the normal `navigator.geolocation` API.

It's useful for testing location-aware sites, such as store finders, delivery areas or maps, from places you aren't in.

## Features

- **All tabs** or **This tab** mode. In This tab mode, links and pop-ups opened from the tab keep its place, so two tabs
  can show two places side by side.
- A toolbar badge with the place's short code: green when the tab is getting the place, grey when it's set and starts
  on the next website opened in the tab.
- Adjustable **accuracy** (the uncertainty radius websites are told).
- Works with **Google Maps and Search**, which otherwise keep reusing the last location they saved for about an hour.
- Checks whether your time zone and browser language match the place, and says what to change if they don't.
- Survives browser restarts, extension reloads and Chrome stopping the idle service worker.

## How it works

```mermaid
sequenceDiagram
    participant Popup
    participant Worker as Service worker
    participant Tab
    participant Site as Website
    Popup->>Worker: selectPlace("kolar")
    Worker->>Tab: chrome.debugger.attach
    Worker->>Tab: Emulation.setGeolocationOverride(lat, lng, accuracy)
    Site->>Tab: navigator.geolocation.getCurrentPosition()
    Tab-->>Site: the preset place
```

- The service worker ([`extension/background.js`](extension/background.js)) attaches `chrome.debugger` to each tab
  that should get a place and sends the Chrome DevTools Protocol command
  [`Emulation.setGeolocationOverride`](https://chromedevtools.github.io/devtools-protocol/tot/Emulation/#method-setGeolocationOverride),
  the same one DevTools sends. Detaching removes the override.
- It attaches as early as possible, on `webNavigation.onBeforeNavigate`, so the override is normally in place before
  the page's scripts run, and again on `onCommitted` for tabs that were showing a Chrome page.
- Work on each tab goes through a small lock ([`lib/tab-lock.js`](extension/lib/tab-lock.js)) so attaching, sending
  commands and detaching never interleave on one tab.
- Manifest V3 service workers are stopped when idle and lose their memory. Settings are kept in
  `chrome.storage.local` (per-tab choices in `chrome.storage.session`), and on every start the worker reloads them and
  brings each open tab back in line.
- Google saves the location it last got in a `UULE` cookie. The worker decodes it
  ([`lib/google-location.js`](extension/lib/google-location.js)) and deletes it when it no longer matches the place
  that's set, so Google asks the browser again.

## Install

1. Get the code: clone this repository, or use **Code → Download ZIP** and unzip it somewhere you'll keep it (Chrome
   loads the extension from that folder, so don't delete it afterwards).
2. Go to `chrome://extensions` and switch on **Developer mode** (top right).
3. Click **Load unpacked** and choose the **`extension`** folder (the one with `manifest.json` in it).
4. For Incognito windows: click **Details** under Fake Location and turn on **Allow in Incognito**.
5. Click the puzzle-piece icon in the toolbar and pin **Fake Location**.

Requires Chrome 118 or later.

## Use

- Click the green pin and choose a place.
  - **All tabs**: every website in every tab gets that place.
  - **This tab**: only the current tab, plus links and pop-ups you open from it.
- If the page had already asked for your location, click **Reload page**.
- When a site asks to know your location, click **Allow**. It then gets the preset place.
- To stop, click **Turn off**, or **Cancel** on Chrome's "Fake Location started debugging this browser" bar.

## Changing the places

Open [`extension/places.js`](extension/places.js) in any text editor and change the list (id, name, short badge code,
latitude, longitude). Then click the reload arrow on Fake Location in `chrome://extensions`. `npm test` checks the list
for mistakes such as duplicate ids or impossible coordinates.

## Good to know

- Chrome shows the "started debugging this browser" bar whenever the extension is on. It's Chrome's own notice for the
  API this extension uses, and it can't be hidden.
- Only the location changes. Chrome lets only DevTools itself change the time zone and locale, so the popup instead
  shows whether your browser already matches (Asia/Kolkata and en-IN by default). To get en-IN, open
  `chrome://settings/languages`, add English (India) and move it to the top.
- Sites that work out your area from your IP address, instead of asking the browser, still see your real area. Changing
  that needs a VPN.
- Chrome's own pages (`chrome://…`) and the Chrome Web Store can't be changed by any extension.
- **Accuracy** (10 m by default) is the uncertainty radius websites are told. Smaller means more precise; some sites
  reject anything above about 50–100 m.
- Chrome stops the extension's background worker after about 30 seconds of inactivity. Tabs that already have the place
  keep it, but a page that asks for its location the very instant a brand-new tab opens can get there before the
  worker has woken up. Reloading the page fixes it.
- A page that already runs `watchPosition` and then asks `getCurrentPosition` for a brand-new fix may time out; this is
  how Chrome's location override behaves. Reloading the page fixes it.
- **Google Maps / Google Search:** after you switch places (or turn off), reload the Google tab. Maps reopens on the area
  you were last looking at; press **Your location** (the target button, bottom right) to jump to the new place.

## If a site still shows your real location

- Check that the badge on that tab is green, then reload the page.
- Check that the site is allowed to use location (click the icon to the left of the address bar).
- The site may be going by your IP address instead of asking the browser.

## Development

Requires Node.js 22 or later.

```sh
npm install
npm run check      # ESLint, Prettier check and unit tests
npm run test:e2e   # loads the extension in Chrome and checks real pages get the place
npm run format     # format everything with Prettier
```

The end-to-end test uses Chrome at `/usr/bin/google-chrome`; set `CHROME_PATH` to use another one. GitHub Actions runs
all of these on every push and pull request.

### Project structure

```
extension/                 the extension Chrome loads
├── manifest.json
├── background.js          service worker: Chrome events, debugger sessions, badge, popup messages
├── places.js              the preset places (edit this to change them)
├── lib/                   plain logic with no Chrome calls, unit tested
│   ├── settings.js        settings defaults, migration, mode switching, accuracy
│   ├── tab-lock.js        runs work on one tab in order
│   ├── google-location.js Google's UULE location cookie
│   ├── environment.js     time zone and language check
│   └── urls.js            which pages an extension may attach to
├── popup/                 the toolbar popup
└── icons/
test/
├── unit/                  node:test, no browser
└── e2e/                   Puppeteer + Chrome
```
