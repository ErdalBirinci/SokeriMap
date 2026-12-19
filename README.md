<p align="center">
  <img src="icons/icon.svg" alt="SokeriMap app icon" width="96" height="96">
</p>

# SokeriMap

**A private, installable body-map log for people with type 1 diabetes who use insulin injections, insulin pump infusion sets and/or CGM sensors.**

SokeriMap helps you rotate sites, record what happened and look back at your own patterns. It is a logging and visualisation tool — **not a medical device** and not medical advice.

**Live site:** [Landing page](https://erdalbirinci.github.io/SokeriMap/) · [Open the app](https://erdalbirinci.github.io/SokeriMap/app.html)

- **Default language:** English
- **App languages:** English, Türkçe, Deutsch, Français, Español, Italiano
- **Landing page languages:** six, with the same language names
- **Installable PWA:** offline app shell, standalone display and maskable icons
- **No accounts, no analytics, no server and no runtime dependencies**

---

## Screenshots

### Landing page

<p align="center">
  <img src="docs/screenshots/landing.png" alt="SokeriMap landing page in English with the hero section, language menu and Open app button" width="920">
</p>

The root address is the landing page. Every **Open app** link goes to `app.html`.

### App screens

<table>
  <tr>
    <td align="center" width="33%">
      <img src="landing/app-map.png" alt="Body map screen with zone colours, device selector and rested site suggestions" width="230"><br>
      <sub><strong>Body map and rested sites</strong></sub>
    </td>
    <td align="center" width="33%">
      <img src="landing/app-worn.png" alt="Currently worn screen with day counters for an infusion set and a CGM sensor" width="230"><br>
      <sub><strong>Currently worn counters</strong></sub>
    </td>
    <td align="center" width="33%">
      <img src="landing/app-analytics.png" alt="Analytics screen showing average wear time by zone" width="230"><br>
      <sub><strong>Insights and wear time</strong></sub>
    </td>
  </tr>
</table>

---

## Features

- **Front and back body map** with stable zone IDs, large tap targets and a full list alternative for keyboard and screen-reader users.
- **Three device types:** injection (pen or syringe), infusion set and CGM sensor. Choose any combination.
- **Fast logging:** tap a zone, confirm the time and save. Optional brand, adhesive, skin prep, notes, needle length and skin-concern flags.
- **Rested-site suggestions:** up to three zones ranked by days since last use, based only on your own log. Hidden, unresolved-flagged, active and resting zones are not suggested.
- **One-tap “Same side, next zone”** shortcut for frequent injections, plus a compact manual form.
- **Currently worn** list with live “day X of Y” counters, overdue banners and end reasons.
- **Optional local notifications** when a sensor or set reaches its nominal wear time. Permission is required; see the limitations.
- **Heatmap** with 30 / 90 / 365-day and all-time windows, fixed count bands, patterns, numbers, a legend and a table alternative.
- **Descriptive analytics** with sample sizes everywhere:
  - wear time by zone (average, median, early-end rate)
  - early-end rate by adhesive and by brand
  - seasons (hemisphere-aware) and month-by-month view
  - skin-concern counts by zone and month
  - rotation evenness over the last 60 days
  - a Questions tab that jumps to the right chart
- **Data ownership:** JSON export/import with strict validation and a preview, merge or replace; a `.sokeri.json` export and import (format version 1.1) shared with the other Sokeri tools; CSV export; one-page printable summary; two-step delete-all.
- **Settings:** six languages, hemisphere, devices, nominal wear, minimum rest, visible zones, suggestion lists, notifications, theme (auto/light/dark), large text and reset defaults.
- **Installable PWA** with an offline app shell, versioned cache and maskable icons.
- **Privacy by design:** no accounts, no analytics, no server and no network requests after load.

---

## Languages

English is the default language for both the landing page and the app. All six languages are complete app translations and can be selected during onboarding or later in **Settings → Language**.

| Language | Code | App | Landing page |
| --- | --- | --- | --- |
| English | `en` | Default | Default |
| Türkçe | `tr` | Yes | Yes |
| Deutsch | `de` | Yes | Yes |
| Français | `fr` | Yes | Yes |
| Español | `es` | Yes | Yes |
| Italiano | `it` | Yes | Yes |

<p align="center">
  <img src="docs/screenshots/onboarding.png" alt="English onboarding screen with six language options: Türkçe, English, Deutsch, Français, Español and Italiano" width="300">
</p>

- The landing page language is stored separately in `sokerimap.landingLang`.
- The app language is part of the saved app state and is kept when you export or import a JSON backup.
- Dates, numbers and percentages use the locale of the selected app language. Turkish uses the `%42` percent format; the other languages use locale-aware `Intl` formatting.
- The `DELETE` confirmation word is intentional and stays `DELETE` in every language.

---

## Privacy statement

All data stays on your device.

- Placements and settings are stored in **IndexedDB** when available, with a best-effort **localStorage** backup. If both are unavailable, the app runs in memory-only mode and warns you.
- There is no account, no cloud sync, no telemetry, no advertising and no third-party script.
- The Content-Security-Policy sets `connect-src 'none'`, so the app cannot send your data anywhere.
- Exported JSON and CSV files are created locally by your browser. You choose where they go.
- Clearing site data, uninstalling the PWA or using a private window can remove your log. Export a backup regularly.
- The service worker caches only the local app shell and landing page assets. It does not contact an external server.

---

## Safety disclaimer

**SokeriMap is not a medical device.** It does not diagnose lipohypertrophy or any other condition, does not interpret skin changes medically, does not recommend insulin doses and does not replace your diabetes care team.

- Site suggestions mean only “rested longest / least used recently in your own log”.
- Minimum rest periods are **defaults only**. Confirm your rotation plan with your diabetes care team.
- If you record a skin concern, the app shows a neutral reminder: *“Mention this to your diabetes care team.”* It never implies a diagnosis.
- Seek professional care for persistent lumps, redness, pain, infection signs or unexplained glucose variability.
- The app uses calm, non-judgmental language. Reusing a site is common; the log is there to help, not to judge.

---

## Run locally

No build step is required to run the app. Because it uses ES modules and a service worker, open it through a local HTTP server rather than `file://`:

```bash
# Python 3
python -m http.server 8000 --bind 127.0.0.1

# or with Bun
bunx serve . --port 8000
```

Then open:

- **Landing page:** <http://127.0.0.1:8000/>
- **App:** <http://127.0.0.1:8000/app.html>

Service workers require `http://localhost`, `http://127.0.0.1` or HTTPS. They do not work from `file://`.

### App routes

The app uses hash routes, so it works from any subfolder without server rewrites.

| Route | View |
| --- | --- |
| `app.html#/map` | Body map, rested suggestions and heatmap |
| `app.html#/log` | Manual entry and quick injection |
| `app.html#/worn` | Active sensors and infusion sets, plus history |
| `app.html#/analytics` | Questions, sites, adhesives, seasons, skin and balance |
| `app.html#/settings` | Language, appearance, devices, zones, wear times, data and reset |

---

## Tests

### Pure-function self-tests

Open `tests.html` in a local server, or run the tests with Node:

```bash
npm test
# or directly:
node tests.js
```

The tests cover rest-day ranking, hidden/flagged/active/resting exclusions, wear averages and medians, early-end rates, season mapping for both hemispheres, month mapping, concern counts, minimum sample sizes, import validation and merge/replace, migration, repair and demo generation.

### End-to-end tests

The Playwright tests use a small local Node static server and Chromium. Install the dev dependency and browser once:

```bash
npm install
npx playwright install chromium
```

Then run:

```bash
npm run test:e2e
```

The suite covers onboarding and all six language buttons, logging a sensor placement, ending a worn device, offline app reload, the two-step delete-all flow, JSON replace import, reminder notifications with mocked permission and a notification click that opens the worn view, plus the root landing page service worker, offline reload and navigation into the app. Each test uses a fresh browser context and temporary data. The app itself still has no runtime dependencies.

---

## Deploy to GitHub Pages

The live site is published from the `main` branch root:

1. Put every file in the repository root and keep the `js/`, `icons/`, `landing/` and `docs/` folders.
2. Commit and push to the `main` branch.
3. In **Settings → Pages**, choose **Deploy from a branch**, branch `main`, folder `/ (root)`.
4. Open the landing page at <https://erdalbirinci.github.io/SokeriMap/> or the app at <https://erdalbirinci.github.io/SokeriMap/app.html>.

All paths are relative (`./`, `app.html`, `js/...`, `icons/...`), so the site works from a subfolder such as `/SokeriMap/`. No base-path configuration is needed.

`index.html` is the landing page. `app.html` is the app shell. The old `landing.html` address redirects to `./`, so existing links keep working.

If you use a custom domain, HTTPS is provided by GitHub Pages and is required for service worker installation.

### Update the cache after changing files

The service worker uses a versioned cache. When you change any cached file, bump the cache name in `sw.js`:

```js
const CACHE_NAME = 'sokerimap-v1.1.3';
```

Also update `APP_VERSION` in `js/app.js` and the package version when you release a new build. Old caches are deleted on activation. Add any new app files, locale files or screenshots to `APP_SHELL` in `sw.js` so they work offline.

---

## PWA and offline support

- **Manifest:** `manifest.json` starts at `./app.html`, uses scope `./`, runs in `standalone` display mode and declares normal and maskable icons.
- **Installed app:** the home-screen app opens `app.html` directly. The landing page shares the same scope and manifest, so installing from the landing page or from the app gives the same installed app.
- **Service worker:** `sw.js` serves the cache-first app shell, landing page, all six app and landing translations, styles, icons and landing screenshots. The current cache is `sokerimap-v1.1.3`.
- **Navigation fallback:** offline navigations that are not in the cache fall back to the landing page shell.
- **Notifications:** the page asks the service worker to show notifications. Permission is optional and only requested after a user action.

### Install on Android

1. Open the deployed site in Chrome. You can start from the landing page or from `/app.html`.
2. Tap the **⋮** menu.
3. Choose **Add to Home screen** / **Install app**.
4. Confirm. SokeriMap opens in its own window and works offline after the first successful load.

If the install prompt does not appear, make sure the site is served over HTTPS and that `manifest.json` and the 192/512 PNG icons load without errors.

### Install on iPhone or iPad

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

The manifest uses `#F7F6F2` as the theme/background colour and declares both `any` and `maskable` icons.

---

## Project structure

```
index.html          six-language landing page at the site root
app.html            app shell, CSP, manifest link
landing.html        redirect from the old landing URL to ./
landing.css         landing page styles
landing/            app screenshots used on the landing page
docs/screenshots/   screenshots used in this README
styles.css          responsive, dark, large-text and print styles
manifest.json       PWA manifest (start_url: ./app.html)
sw.js               cache-first service worker (sokerimap-v1.1.3)
js/
  app.js            controller, routing, views, dialogs, actions
  app-locales/      German, French, Spanish and Italian app dictionaries
  landing.js        landing page language switch, reveal effects and SW registration
  landing-i18n.js   landing language registry
  landing-locales/  landing translations (tr, en, de, fr, es, it)
  i18n.js           six-language app registry, helpers and formatters
  constants.js      shared constants and limits
  util.js           escaping, dates, cloning, suggestions
  zones.js          stable zone definitions and presets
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
  e2e/core-flows.spec.js    app browser end-to-end tests
  e2e/landing-pwa.spec.js   landing service worker and offline test
  static-server.mjs         local static server for the browser tests
LICENSE             MIT licence
```

---

## Data format

Export envelope:

```json
{
  "app": "SokeriMap",
  "exportVersion": 1,
  "schemaVersion": 1,
  "exportedAt": "2026-12-15T12:00:00.000Z",
  "settings": {},
  "placements": []
}
```

Each placement has a stable ID, device type, zone ID, ISO start/end times, optional end reason, brand, adhesive, skin prep, notes, needle length, concern flags and a demo marker. Injections are point records (`end` equals `start`, reason `completed`). Sensors and infusion sets are active while `end` is `null`.

Import is strict: wrong app name, unsupported schema version, duplicate IDs, invalid dates, unknown zones or invalid settings reject the file with a readable error list. Nothing is written until you confirm the preview. Supported language codes are `tr`, `en`, `de`, `fr`, `es` and `it`. Backups exported under the earlier app name `Site Map` are still accepted, and existing on-device logs saved under the old names are still read and are written under the new `sokerimap` storage keys on the next save.

### The shared `.sokeri.json` envelope

Settings → Data writes a second file beside the backup: **Export for other Sokeri tools** (`sokerimap-<date>.sokeri.json`). It follows the open `.sokeri.json` format, version 1.1, specified in the Sokeri Labs repository (`docs/format/sokeri-format.md`). The record array is `sites`:

```json
{
  "format": "sokeri",
  "version": "1.1",
  "generator": { "tool": "sokerimap", "version": "1.1.2" },
  "exportedAt": "2026-12-15T12:00:00.000Z",
  "units": { "glucose": "mmol/L", "insulin": "U", "carbohydrate": "g", "ketones": "mmol/L" },
  "subject": { "type": "self", "timeZone": "UTC" },
  "readings": [], "meals": [], "doses": [], "cycles": [], "notes": [],
  "sites": [
    {
      "id": "site-001", "device": "sensor", "zone": "abd-l-upper",
      "at": "2026-12-04T08:10:00Z", "end": "2026-12-14T08:10:00Z",
      "endedBecause": "completed", "brand": "Dexcom G7"
    }
  ]
}
```

**Choose a JSON file** reads both SokeriMap's own backup and a `.sokeri.json` file. `sites` become SokeriMap records through the same preview; `readings`, `meals`, `doses`, `cycles` and `notes` are ignored here, and a file that names another version or has no `sites` array is rejected with a readable reason. `subject.timeZone` is `UTC` because every time SokeriMap writes is already UTC.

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

### Landing page and navigation
- [ ] Open `/`; the landing page loads in English and the root URL stays `/`.
- [ ] Every **Open app** link goes to `app.html`.
- [ ] Switch the landing language through all six languages; headings, labels, alt text and the showcase region label change.
- [ ] `landing.html` redirects to `./`.
- [ ] Reload once online, switch to offline and reload; the landing page still opens in English.

### First run and onboarding
- [ ] The app opens at `app.html`, `html lang="en"` and the onboarding title is in English.
- [ ] Six language buttons are shown and fit on a 390 px wide screen.
- [ ] Switch through all six languages; the onboarding text and subtitle change.
- [ ] Finishing without the acknowledgement checkbox shows the English error and keeps the onboarding screen.
- [ ] Finishing after ticking the checkbox opens the map and saves the chosen language.

### Logging and worn devices
- [ ] Log an injection and a sensor from the map.
- [ ] Use “Same side, next zone” and undo the quick log.
- [ ] Confirm the sensor appears under **Worn** with a day counter.
- [ ] End the sensor with a reason; it moves to history.
- [ ] Check that an unresolved skin concern shows the neutral care-team message.

### Map and rotation
- [ ] Toggle front/back and switch between log and heatmap modes.
- [ ] Check zone list alternative and heatmap table.
- [ ] Hidden zones do not appear or get suggested.
- [ ] Resting, active and flagged zones are excluded from suggestions.
- [ ] Change language in Settings and confirm map labels, zone names and counts update.

### Analytics
- [ ] Load sample data and inspect all six tabs.
- [ ] The device context selector changes the Sites, Adhesive and Seasons tabs.
- [ ] Hemisphere switch changes season labels and counts.
- [ ] Questions tab jumps to the matching tab.
- [ ] Every chart has a visible text summary or equivalent table.

### Data
- [ ] Export JSON; the file downloads and contains settings and placements.
- [ ] Import the same JSON in merge mode: duplicates are skipped, nothing is lost.
- [ ] Import in replace mode: records and settings are replaced after confirmation.
- [ ] Import a file with language `de`, `fr`, `es` or `it`; the app uses that language after replace import.
- [ ] Export `.sokeri.json`, check that it names `format: "sokeri"` and `version: "1.1"`, then import it in replace mode: every record returns.
- [ ] Import an invalid file with language `ja`; a readable error list appears and no data changes.
- [ ] Export CSV; open it in a spreadsheet and check headers and rows.
- [ ] Print preview fits one page with the heatmap, key stats and recent records.
- [ ] Delete all data: the prompt asks you to type `DELETE`; after confirmation the app resets to English onboarding.
- [ ] Load sample data, then remove it in one tap; only demo records disappear.

### Offline and install
- [ ] After one online load, switch the browser to offline and reload `app.html`; the app shell and data still work.
- [ ] Open `/` online, then offline; the landing page loads and its **Open app** link opens the cached app.
- [ ] Service worker installs without errors; the old cache is removed after a version bump.
- [ ] Check the manifest in DevTools: `start_url` is `./app.html`, `display` is `standalone`, and 192/512 PNG icons load.
- [ ] Install on Android/iOS; the icon is correct and the app opens standalone at `app.html`.
- [ ] No network requests appear in DevTools after load (CSP `connect-src 'none'`).
- [ ] No console errors during onboarding, language switching, logging, analytics, import/export or print.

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
- English is the default app and landing language. Turkish, German, French, Spanish and Italian are full translations.
- The printable summary is a one-page A4 portrait layout.

---

## License

This project is released under the **MIT License**. See [LICENSE](LICENSE) for the full text.

Copyright © 2026 Erdal Birinci.

Playwright is used as a development dependency under the Apache-2.0 licence. It is not bundled with the app.
