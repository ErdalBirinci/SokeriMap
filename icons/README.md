# SokeriMap icons

## Files

- `icon.svg` — source for the standard icon (rounded square, transparent corners). Used in the header and as the SVG favicon.
- `maskable.svg` — source for the maskable icon (full-bleed square, mark inside the central safe zone).
- `icon-180.png`, `icon-192.png`, `icon-512.png` — exported standard icons used by iOS and the web app manifest.
- `maskable-192.png`, `maskable-512.png` — exported maskable icons used by the web app manifest.

The exported PNG files in this folder were produced from the SVG sources with the same steps below. Keep the source SVGs as the master files.

## Export the PNG files again

### Option A — Inkscape (desktop)

1. Open `icon.svg` in Inkscape.
2. Choose **File → Export…**.
3. Set the export area to **Page**.
4. Set the width to `180` px, export as `icon-180.png`.
5. Repeat for `192` px → `icon-192.png` and `512` px → `icon-512.png`.
6. Open `maskable.svg` and export at `192` px → `maskable-192.png` and `512` px → `maskable-512.png`.

### Option B — Headless Chrome / Chromium

From this folder, run these commands (adjust the Chrome path for your system):

```bash
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"

"$CHROME" --headless=new --disable-gpu --hide-scrollbars --default-background-color=00000000 \
  --window-size=180,180 --screenshot=icon-180.png "file://$(pwd -W)/icon.svg"

"$CHROME" --headless=new --disable-gpu --hide-scrollbars --default-background-color=00000000 \
  --window-size=192,192 --screenshot=icon-192.png "file://$(pwd -W)/icon.svg"

"$CHROME" --headless=new --disable-gpu --hide-scrollbars --default-background-color=00000000 \
  --window-size=512,512 --screenshot=icon-512.png "file://$(pwd -W)/icon.svg"

"$CHROME" --headless=new --disable-gpu --hide-scrollbars \
  --window-size=192,192 --screenshot=maskable-192.png "file://$(pwd -W)/maskable.svg"

"$CHROME" --headless=new --disable-gpu --hide-scrollbars \
  --window-size=512,512 --screenshot=maskable-512.png "file://$(pwd -W)/maskable.svg"
```

### Option C — Any SVG editor

1. Open the SVG source.
2. Export the whole page (not the drawing bounds) at 180 × 180, 192 × 192 and 512 × 512 px as PNG.
3. Keep transparency for `icon-*.png`; keep the full teal background for `maskable-*.png`.

## Manifest rules

The manifest lists:

- `icon-192.png` and `icon-512.png` with `"purpose": "any"`.
- `maskable-192.png` and `maskable-512.png` with `"purpose": "maskable"`.
- `icon.svg` as an extra `"any"` icon.

If you replace an icon, keep the file names and sizes the same so the manifest, service worker cache list and iOS touch icon keep working.
