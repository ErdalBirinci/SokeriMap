# Site Map

A private, installable body-map log for people with type 1 diabetes who use insulin injections, insulin pump infusion sets and/or CGM sensors.

Site Map helps you rotate sites, record what happened, and look back at your own patterns. It is a logging and visualization tool — **not a medical device** and not medical advice.

---

## Features

- **Front and back body map** with stable zone IDs, large tap targets and a full list alternative for keyboard and screen-reader users.
- **Three device types**: injection (pen or syringe), infusion set and CGM sensor. Choose any combination.
- **Fast logging**: tap a zone, confirm the time, save. Optional brand, adhesive, skin prep, notes, needle length and skin-concern flags.
- **Rested-site suggestions**: up to three zones ranked by days since last use, based only on your own log. Hidden, unresolved-flagged, active and resting zones are not suggested.
- **One-tap “Same side, next zone”** shortcut for frequent injections, plus a compact manual form.
- **Currently worn** list with live “day X of Y” counters, overdue banners and end reasons.
- **Optional local notifications** when a sensor or set reaches its nominal wear time (permission required; see limitations).
- **Heatmap** with 30 / 90 / 365-day and all-time windows, fixed count bands, patterns, numbers, a legend and a table alternative.
- **Descriptive analytics** with sample sizes everywhere:
  - wear time by zone (average, median, early-end rate)
  - early-end rate by adhesive and by brand
  - seasons (hemisphere-aware) and month-by-month view
  - skin-concern counts by zone and month
  - rotation evenness over the last 60 days
  - a Questions tab that jumps to the right chart
- **Data ownership**: JSON export/import with strict validation and a preview, merge or replace; CSV export; one-page printable summary; two-step delete-all.
- **Settings**: Turkish (default) or English, hemisphere, devices, nominal wear, minimum rest, visible zones, suggestion lists, notifications, theme (auto/light/dark), large text, reset defaults.
- **Installable PWA** with offline app shell, versioned cache and maskable icons.
- **No accounts, no analytics, no server, no network requests after load.**

---

## Privacy statement

All data stays on your device.

- Placements and settings are stored in **IndexedDB** when available, with a best-effort **localStorage** backup. If both are unavailable, the app runs in memory-only mode and warns you.
- There is no account, no cloud sync, no telemetry, no advertising and no third-party script.
- The Content-Security-Policy sets `connect-src 'none'`, so the app cannot send your data anywhere.
- Exported JSON and CSV files are created locally by your browser. You choose where they go.
- Clearing site data, uninstalling the PWA or using a private window can remove your log. Export a backup regularly.

---

## Safety disclaimer

**Site Map is not a medical device.** It does not diagnose lipohypertrophy or any other condition, does not interpret skin changes medically, does not recommend insulin doses and does not replace your diabetes care team.

- Site suggestions mean only “rested longest / least used recently in your own log”.
- Minimum rest periods are **defaults only**. Confirm your rotation plan with your diabetes care team.
- If you record a skin concern, the app shows a neutral reminder: *“Mention this to your diabetes care team.”* It never implies a diagnosis.
- Seek professional care for persistent lumps, redness, pain, infection signs or unexplained glucose variability.
- The app uses calm, non-judgmental language. Reusing a site is common; the log is there to help, not to judge.

---

## Run locally

No build step, npm install or server-side code is required to run the app.

Because the app uses ES modules and a service worker, open it through a local HTTP server rather than `file://`:

```bash
# Python 3
python -m http.server 8000 --bind 127.0.0.1

# or with Bun
bunx serve . --port 8000
```

Then open <http://127.0.0.1:8000/>.

Service workers require `http://localhost`, `http://127.0.0.1` or HTTPS. They do not work from `file://`.

### Run the self-tests

Open `tests.html` in the same local server, or run the pure-function tests with Node:

```bash
node --input-type=module -e "import('./tests.js')"
```

The tests cover rest-day ranking, hidden/flagged/active/resting exclusions, wear averages and medians, early-end rates, season mapping for both hemispheres, month mapping, concern counts, minimum sample sizes, import validation and merge/replace, migration, repair and demo generation.

### Run the end-to-end tests

The Playwright tests use a small local Node static server and Chromium. Install the dev dependency and browser once:

```bash
npm install
npx playwright install chromium
```

Then run:

```bash
npm run test:e2e
```

The suite covers onboarding, logging a sensor placement, ending a worn device, reloading offline, the two-step delete-all flow, JSON replace import, reminder notifications with mocked permission and a notification click that opens the worn view, and the landing page service worker and offline reload. Each test uses a fresh browser context and temporary data. The app itself still has no runtime dependencies.

### Open the landing page

Start a local server as described above and open <http://127.0.0.1:8000/landing.html>. The landing page introduces Site Map with a detailed feature tour, privacy and accessibility sections and an FAQ. It is available in Turkish, English, German, French, Spanish and Italian, opens in English by default, and works from a subfolder such as `/SiteMap/landing.html`. It also registers the shared service worker, so the landing page and the app open offline. The shared manifest lets the browser install the app.

---

## Deploy to GitHub Pages

1. Create a repository, for example `SiteMap`.
2. Put every file in the repository root (keep the `js/` and `icons/` folders).
3. Commit and push to the `main` branch.
4. In **Settings → Pages**, choose **Deploy from a branch**, branch `main`, folder `/ (root)`.
5. Open the app at <https://erdalbirinci.github.io/SiteMap/> or the landing page at <https://erdalbirinci.github.io/SiteMap/landing.html>.

All paths are relative (`./`, `js/...`, `icons/...`), so the app works from a subfolder such as `/SiteMap/`. No base-path configuration is needed.

If you use a custom domain, HTTPS is provided by GitHub Pages and is required for service worker installation.

### Update the cache after changing files

The service worker uses a versioned cache. When you change app files, bump the cache name in `sw.js`:

```js
const CACHE_NAME = 'sitemap-v1.0.7';
```

Also update `APP_VERSION` in `js/app.js` if you show the version in the UI. Old caches are deleted on activation.

---

## Install on Android

1. Open the deployed site in Chrome.
2. Tap the **⋮** menu.
3. Choose **Add to Home screen** / **Install app**.
4. Confirm. Site Map opens in its own window and works offline after the first successful load.

If the install prompt does not appear, make sure the site is served over HTTPS and that `manifest.json` and the 192/512 PNG icons load without errors.

## Install on iPhone or iPad

1. Open the deployed site in **Safari** (not Chrome on iOS).
2. Tap the **Share** button.
3. Choose **Add to Home Screen**.
4. Confirm.

iOS limitations:

- Service worker and offline caching work in Safari, but iOS can evict cached data under storage pressure.
- Notifications are not supported for home-screen web apps in the same way as native apps. The in-app banner always works; system notifications may not appear when the app is closed.
- Export a JSON backup before deleting the app or clearing Safari data.

---

## Icons

SVG sources:

- `icons/icon.svg` — standard icon with rounded square background
- `icons/maskable.svg` — full-bleed maskable icon with a safe zone

PNG exports included:

- `icons/icon-180.png` (Apple touch icon)
- `icons/icon-192.png`, `icons/icon-512.png`
- `icons/maskable-192.png`, `icons/maskable-512.png`

To re-export from the SVG sources:

**Inkscape**

```bash
inkscape icons/icon.svg --export-type=png --export-filename=icons/icon-512.png --export-width=512 --export-height=512
inkscape icons/icon.svg --export-type=png --export-filename=icons/icon-192.png --export-width=192 --export-height=192
inkscape icons/maskable.svg --export-type=png --export-filename=icons/maskable-512.png --export-width=512 --export-height=512
```

**Headless Chrome** (render an HTML wrapper with the SVG at the target size, then screenshot). Keep the maskable background full-bleed and the main mark inside the central safe zone. Verify the PNG dimensions before committing.

The manifest uses `#F7F6F2` as the theme/background color and declares both `any` and `maskable` icons.

---

## Project structure

```
index.html          app shell, CSP, manifest link
landing.html        six-language landing page
landing.css         landing page styles
landing/            app screenshots used on the landing page
styles.css          responsive, dark, large-text and print styles
manifest.json       PWA manifest
sw.js               cache-first service worker
js/
  app.js            controller, routing, views, dialogs, actions
  landing.js        landing page language switch and reveal effects
  landing-i18n.js   landing language registry
  landing-locales/  landing translations (tr, en, de, fr, es, it)
  constants.js      shared constants and limits
  util.js           escaping, dates, cloning, suggestions
  zones.js          stable zone definitions and presets
  i18n.js           Turkish and English strings + formatters
  rotation.js       rest days, ranking, heatmap, evenness, day counters
  analytics.js      wear, group, season, month and concern statistics
  schema.js         defaults, validation, migration, import/export
  storage.js        IndexedDB + localStorage fallback
  map.js            hand-written inline SVG body map
  charts.js         hand-written inline SVG charts
  demo.js           deterministic 90-day sample data
  icons.js          inline SVG icon set
icons/              SVG sources, PNG exports, export notes
tests.html          browser test runner
tests.js            pure-function tests
playwright.config.js Playwright test configuration
tests/
  e2e/core-flows.spec.js  browser end-to-end tests
  static-server.mjs       local static server for the browser tests
```

---

## Data format

Export envelope:

```json
{
  "app": "Site Map",
  "exportVersion": 1,
  "schemaVersion": 1,
  "exportedAt": "2026-12-15T12:00:00.000Z",
  "settings": {},
  "placements": []
}
```

Each placement has a stable ID, device type, zone ID, ISO start/end times, optional end reason, brand, adhesive, skin prep, notes, needle length, concern flags and a demo marker. Injections are point records (`end` equals `start`, reason `completed`). Sensors and infusion sets are active while `end` is `null`.

Import is strict: wrong app name, unsupported schema version, duplicate IDs, invalid dates, unknown zones or invalid settings reject the file with a readable error list. Nothing is written until you confirm the preview.

---

## Known limitations

- **Background notifications are not guaranteed.** Browsers may delay, suppress or stop notifications when the app is closed. The in-app banner is the reliable reminder. There is no push server, by design.
- **iOS** restricts web-app notifications and can evict offline caches. Install from Safari and keep a JSON backup.
- **Data is per browser profile and per origin.** A different browser, private window or cleared site data will not see the same log. Use export/import to move data.
- **No medical interpretation.** The app reports counts, averages, medians and rates from your log. It does not diagnose, score risk or recommend treatment.
- **Small samples are hidden from charts.** Groups with fewer than three ended placements show “Not enough data yet” instead of a misleading chart.
- **Clock changes** can affect day counters and “rest days”. The app clamps negative intervals and ignores future-dated starts in counts, but a manually changed device clock can still shift day numbers.
- **Storage can be unavailable.** Private browsing, blocked storage or quota limits may force memory-only mode. The app warns you; export before closing.
- **CSV is for sharing, not restoring.** Use JSON for a complete backup.
- **No automatic sync or multi-device merge.** Merge is manual and ID-based.

---

## Manual QA checklist

Use a fresh browser profile or clear site data before starting.

### First run and onboarding
- [ ] App opens in Turkish by default; the onboarding acknowledgement is required.
- [ ] Switching to English updates all visible strings, including dialogs and analytics.
- [ ] The safety acknowledgement cannot be skipped; after accepting, the bottom navigation appears.
- [ ] Reload keeps the acknowledged state.

### Logging
- [ ] Log an injection in two or three taps from the Log tab.
- [ ] The “Same side, next zone” shortcut logs a sensible zone and shows a confirmation.
- [ ] Log a sensor and an infusion set; both appear in **Currently worn** with “day X of Y”.
- [ ] Optional fields (brand, adhesive, prep, notes, needle length, concerns) save and reload.
- [ ] A flagged zone shows the neutral “Mention this to your diabetes care team.” message.
- [ ] Edit a record; changes persist after reload.
- [ ] Delete a record; confirmation appears and the record disappears.
- [ ] End a sensor/set with each reason; the history shows actual wear and reason.

### Map and rotation
- [ ] Front/back toggle works on a narrow screen; both maps show side by side on a wide screen.
- [ ] Recommended zones show numbered badges and are announced in the accessible list.
- [ ] Hidden zones disappear from the map and the list.
- [ ] Resting zones are muted/dashed but still selectable.
- [ ] Heatmap windows 30/90/365/all update counts, legend and table.
- [ ] Keyboard: Tab reaches zones, Enter/Space selects a zone, focus is visible.
- [ ] Screen reader: zone labels include state, last use and use counts.

### Analytics
- [ ] With no data, every tab shows a friendly empty state.
- [ ] Load sample data from Settings; charts and tables appear.
- [ ] Groups with fewer than three records show “Not enough data yet”.
- [ ] Sensor/infusion context selector changes the Sites, Adhesive and Seasons tabs.
- [ ] Hemisphere switch changes season labels and counts.
- [ ] Questions tab jumps to the matching tab.
- [ ] Every chart has a visible text summary or equivalent table.

### Data
- [ ] Export JSON; the file downloads and contains settings and placements.
- [ ] Import the same JSON in merge mode: duplicates are skipped, nothing is lost.
- [ ] Import in replace mode: records and settings are replaced after confirmation.
- [ ] Import an invalid file: a readable error list appears and no data changes.
- [ ] Export CSV; open it in a spreadsheet and check headers and rows.
- [ ] Print preview fits one page with the heatmap, key stats and recent records.
- [ ] Delete all data requires two confirmations and leaves an empty app.
- [ ] Load sample data, then remove it in one tap; only demo records disappear.

### Offline and install
- [ ] After one online load, switch the browser to offline and reload; the app shell and data still work.
- [ ] Service worker installs without errors; old caches are removed after a version bump.
- [ ] Install on Android/iOS; the icon is correct and the app opens standalone.
- [ ] No network requests appear in DevTools after load (CSP `connect-src 'none'`).
- [ ] No console errors during onboarding, logging, analytics, import/export or print.

### Accessibility and display
- [ ] Light, dark and auto themes have readable contrast.
- [ ] Large-text mode increases text without clipping controls.
- [ ] Reduced-motion preference removes non-essential animation.
- [ ] All primary buttons are at least 48 px high; map zones are at least 44 px after scaling.
- [ ] The app works at 320 px width and at desktop width.
- [ ] Focus returns to the trigger after closing a dialog.

---

## Assumptions

- “Ended early” means any end reason other than `completed`; “other” also counts as early.
- A skin concern excludes its zone from suggestions for **all** device types until it is marked resolved.
- Injections are point-in-time records; sensors and sets are interval records.
- The default adult preset shows 18 zones; calves are optional and off by default.
- Minimum rest periods are user-configurable defaults, not clinical guidance.
- Sample-size minimum is three ended placements per group.
- The app is designed for one user and one browser profile; multi-user or multi-device sync is out of scope.
- Turkish is the default language; English is a full translation.
- The printable summary is a one-page A4 portrait layout.

---

## Suggested next steps

1. **Add a guided skin-check reminder** that asks about a flagged zone after a set number of days and records resolution without interpreting the skin.
2. **Add a “site diary” photo attachment** stored locally in IndexedDB, with explicit privacy warnings and export support.
3. **Add trend comparisons** (last 30 vs previous 30 days) with confidence caveats and the same minimum-sample rules.
4. **Add a clinician share sheet** that exports a de-identified PDF/CSV bundle with a chosen date range.
5. **Add browser tests for import/export** and an accessibility audit in CI.
