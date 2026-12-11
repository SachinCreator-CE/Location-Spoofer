# Fake Location

Gives one of your preset places to any website that asks Chrome for your location. It's the same thing DevTools → Sensors does, without opening DevTools.

## Install

1. Unzip this somewhere you'll keep it. Chrome loads the extension from this folder, so don't delete it afterwards.
2. Go to `chrome://extensions` and switch on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `fake-location` folder (the one with `manifest.json` in it).
4. For Incognito windows: click **Details** under Fake Location and turn on **Allow in Incognito**.
5. Click the puzzle-piece icon in the toolbar and pin **Fake Location**.

## Use

- Click the green pin and choose a place.
  - **All tabs**: every website in every tab gets that place.
  - **This tab**: only the current tab, plus links and pop-ups you open from it. Use two tabs to compare two places side by side.
- If the page had already asked for your location, click **Reload page**.
- When a site asks to know your location, click **Allow**. It then gets the preset place.
- The badge on the toolbar shows the place's short code. Green means it's on in this tab. Grey means it's set and starts when you open a website in that tab.
- To stop, click **Turn off**, or **Cancel** on Chrome's "Fake Location started debugging this browser" bar.

## Good to know

- Chrome shows the "started debugging this browser" bar whenever the extension is on. It's Chrome's own notice for the API this extension uses, and it can't be hidden.
- Only the location changes. Chrome lets only DevTools itself change the time zone and locale, so the popup instead shows whether your browser already matches Asia/Kolkata and en-IN. To get en-IN, open `chrome://settings/languages`, add English (India) and move it to the top.
- Sites that work out your area from your IP address, instead of asking the browser, still see your real area. Changing that needs a VPN.
- Chrome's own pages (`chrome://…`) and the Chrome Web Store can't be changed by any extension.
- **Accuracy** (10 m by default) is the uncertainty radius that websites are told. Smaller means more precise; some sites reject anything above about 50–100 m. Raise it if you want sites to treat the place as approximate.
- A page that already runs `watchPosition` and then asks `getCurrentPosition` for a brand-new fix may time out; this is how Chrome's location override behaves and no extension can change it. Reloading the page fixes it.
- **Google Maps / Google Search:** Google saves the last location it got in a cookie and reuses it for about an hour instead of asking again, even after a reload. When you switch places (or turn off), Fake Location deletes that saved location on Google tabs, so after a reload Google asks again and gets the new place. Maps reopens on the area you were last looking at; press **Your location** (the target button, bottom right) to jump to the new place.

## Changing the places

Open `places.js` in any text editor and change the list (name, short badge code, latitude, longitude). Then click the reload arrow on Fake Location in `chrome://extensions`.

## If a site still shows your real location

- Check that the badge on that tab is green, then reload the page.
- Check that the site is allowed to use location (click the icon to the left of the address bar).
- The site may be going by your IP address instead of asking the browser.
