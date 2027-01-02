# Sand Archive

Static site (GitHub Pages friendly). Reads `data/sands.xlsx` (or `data/sands.csv`) in the browser.

Columns: `ID, Name, Lat, Long, Desc1 (continent), Desc2 (note), Country`.

To update the site, replace `data/sands.xlsx` and push. No build step.
Local preview: `python3 -m http.server` inside this folder, then open http://localhost:8000.

Shareable links: `#/explore?sand=AL%201`, `#/explore?country=Italy`, `#/catalogue?status=outlier`.
Shortcuts: `/` search, `R` random sample, `Esc` close details.

## Alpha-3 IDs
IDs are displayed as `<ISO Alpha-3> <number>` (e.g. `BR 5` is shown as `BRA 5`). The data file is never changed.
- The code is taken from each sample's **Country** via the Alpha-3 table in the workbook's second sheet.
- Rows with no country yet use their ID prefix: first the `ID_PREFIX_FALLBACKS` list in `js/app.js`
  (for prefixes like `N`, `S`, `SL`, `SD` that can't be read from the letters), then the prefix as an Alpha-3/Alpha-2 code.
- Search still finds samples by their original ID. CSV/GeoJSON exports contain both the Alpha-3 ID and the original ID.

## Pages
- **Explore / Countries / Catalogue / Statistics**: browse the collection.
- **Distance**: a visitor enters an address (looked up with OpenStreetMap's free Nominatim search, no API key) or shares their
  location, and sees the closest and farthest sands, nearest per continent, distance charts and more. The location is stored
  only in the visitor's browser. Once set, Explore also shows a home pin, a great-circle line and a distance sort.
- **Review**: a work queue for suspicious or incomplete rows. Fixes are kept in the browser (localStorage) and can be exported as a
  CSV or as a corrected copy of the workbook (`sands-corrected.xlsx`). The published `data/sands.xlsx` is never modified; replace it
  yourself with the corrected file, then use "Clear all" on the Review page.
- **Labels**: prints jar labels (Avery L7160 / L7163 / L7651 / 5160 / 5163 or a custom grid) with a QR code that opens the sample.
  Use the browser's print dialog (choose 100% / actual size; "Save as PDF" works too). Set the QR address to your published site.
  QR codes link by the original spreadsheet ID and also work with the Alpha-3 ID.

## Data handling notes (display only; the data file is never changed)
- Continent spellings are merged ("ozeania", "Oceania", "Ozeanien" are all Oceania).
- Northern Mariana Islands ("nördliche marianen") are shown under the United States (US flag, counted and filtered as US).
  Their ID uses the territory's own Alpha-3 code (MNP 1) so it can't clash with USA numbering. See `COUNTRY_MERGE` in `js/app.js`.
- Country names that only differ in case or accents are tidied ("american Samoa" → "American Samoa").

## Map tools (Explore)
The button column on the left of the map:
- **Density**: heat-map of where the collection is concentrated (replaces the pins while on; respects your filters).
- **Radius search**: click the map, pick a radius, see the sands inside the circle (drag the centre pin to move it).
- **Compare**: pick two sands on the map or in the list; shows both side by side with the distance between them.
  Also reachable from the "Compare" button in a sand's detail panel.
- **Take a tour**: the map flies through oldest ID (first entry in the spreadsheet), northernmost, easternmost, southernmost,
  westernmost, the loneliest sand and, if a home is set, closest and farthest from home.
- **Sand of the day**: the site opens on a featured sand that changes every day (every sand comes up once before any repeats).
  Not used when arriving via a link or with filters.

## Share image (Distance page)
After entering an address, "Create share image" makes a 1080 × 1350 picture (closest / farthest sand, map of dots, totals).
It can be downloaded, shared (on devices that support it), or copied. The address is never drawn on it; the city is optional.

Libraries loaded from CDNs: Leaflet, markercluster, leaflet.heat, Chart.js, SheetJS, qrcode-generator.
