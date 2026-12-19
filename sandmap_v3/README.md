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
