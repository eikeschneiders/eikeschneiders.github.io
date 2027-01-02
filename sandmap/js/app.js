/**
 * Sand Archive
 * ---------------------------------------------------------------------------
 * Reads data/sands.xlsx (or data/sands.csv as a fallback) in the browser and
 * drives four views:
 *   Explore    map + searchable list + detail drawer
 *   Countries  A–Z country cards
 *   Catalogue  sortable, filterable, exportable table
 *   Statistics KPIs, world coverage, charts, data-quality report
 *
 * Expected columns (case-insensitive):
 *   ID · Name · Lat · Long · Desc1 (continent) · Desc2 (note) · Country
 */
"use strict";

const SOURCES = ["data/sands.xlsx", "data/sands.csv"];
const LIST_CHUNK = 120;
const PAGE_SIZE = 100;
const UNASSIGNED = "Unassigned";
const OUTLIER_KM = 1500; // a sample this far from every other one in its country is flagged
const TOTAL_COUNTRIES = 195; // 193 UN members + Vatican City + Palestine

/* ==========================================================================
   Reference data
   ========================================================================== */

const SOVEREIGN = new Set(
  ("AF AL DZ AD AO AG AR AM AU AT AZ BS BH BD BB BY BE BZ BJ BT BO BA BW BR BN BG BF BI CV KH CM CA CF TD CL CN CO KM CG CD " +
   "CR CI HR CU CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FJ FI FR GA GM GE DE GH GR GD GT GN GW GY HT HN HU IS IN ID IR IQ " +
   "IE IL IT JM JP JO KZ KE KI KP KR KW KG LA LV LB LS LR LY LI LT LU MG MW MY MV ML MT MH MR MU MX FM MD MC MN ME MA MZ MM " +
   "NA NR NP NL NZ NI NE NG MK NO OM PK PW PA PG PY PE PH PL PT QA RO RU RW KN LC VC WS SM ST SA SN RS SC SL SG SK SI SB SO " +
   "ZA SS ES LK SD SR SE CH SY TJ TZ TH TL TG TO TT TN TR TM TV UG UA AE GB US UY UZ VU VA VE VN YE ZM ZW PS").split(" ")
);

/* Current ISO codes for territories; with SOVEREIGN these are the only codes the flag lookup accepts.
   (Intl.DisplayNames also answers for retired codes such as UK or FX, which have no flag image.) */
const TERRITORIES = new Set(
  ("AS AI AQ AW AX BL BM BQ BV CC CK CW CX EH FK FO GF GG GI GL GP GS GU HK HM IM IO JE KY MF MO MP MQ MS NC NF NU PF PM PN PR RE SH SJ SX TC TF TK UM VG VI WF YT").split(" ")
);

/* Names that Intl.DisplayNames spells differently from the spreadsheet */
const ISO_ALIASES = {
  "united kingdom": "gb", "france": "fr", "china": "cn", "peoples republic of china": "cn", "germany": "de",
  "italy": "it", "spain": "es", "united states": "us",
  "united states of america": "us", "usa": "us", "uk": "gb", "great britain": "gb", "england": "gb-eng",
  "scotland": "gb-sct", "wales": "gb-wls", "viet nam": "vn", "cape verde": "cv", "cabo verde": "cv",
  "congo": "cg", "dubai": "ae", "uae": "ae", "tasmania": "au", "beliz": "bz", "cote d ivoire": "ci",
  "ivory coast": "ci", "czech republic": "cz", "hong kong": "hk", "macau": "mo", "turkiye": "tr",
  "turkey": "tr", "myanmar": "mm", "burma": "mm", "palestine": "ps", "swaziland": "sz",
  "east timor": "tl", "russia": "ru", "macedonia": "mk", "north macedonia": "mk", "south korea": "kr",
  "north korea": "kp", "laos": "la", "syria": "sy", "iran": "ir", "bolivia": "bo", "venezuela": "ve",
  "tanzania": "tz", "moldova": "md", "brunei": "bn", "micronesia": "fm", "vatican city": "va",
  "saint martin": "mf", "st martin": "mf", "sint maarten": "sx", "sint marteen": "sx", "sint marten": "sx",
  "svalbard": "sj", "svalbart": "sj", "svalbard and jan mayen": "sj", "spitzbergen": "sj", "reunion": "re", "la reunion": "re"
};

/* Spelling fixes applied to the Country column */
const COUNTRY_FIXES = { "beliz": "Belize" };

/* Territories shown under their parent country (flag, counts, country filter). The ID still gets the territory's own
   Alpha-3 code (e.g. MNP 1), so it can't clash with the parent's numbering. Keys are lower-case without accents. */
const NORTHERN_MARIANAS = { country: "United States of America", idAs: "Northern Mariana Islands" };
const COUNTRY_MERGE = {
  "nordliche marianen": NORTHERN_MARIANAS,
  "northern mariana islands": NORTHERN_MARIANAS,
  "northern marianas": NORTHERN_MARIANAS
};

/** "american Samoa" → "American Samoa": use the standard spelling when the name only differs in case or accents */
function tidyCountryName(raw) {
  const iso = isoFor(raw), dn = regionNames("en");
  if (iso && !iso.includes("-") && dn) {
    try { const nm = dn.of(iso.toUpperCase()); if (nm && normName(nm) === normName(raw)) return nm; } catch (_) {}
  }
  return raw;
}

/* Olympic-ring colours per continent, as in the original map */
const CONTINENTS = {
  europe:  { label: "Europe",  color: "#0081C8" },
  america: { label: "Americas", color: "#EE334E" },
  asia:    { label: "Asia",    color: "#FCB131" },
  africa:  { label: "Africa",  color: "#1A1A1A", chartDark: "#8e98a1" },
  oceania: { label: "Oceania", color: "#00A651" },
  other:   { label: "Not yet classified", color: "#8a96a0" }
};

const STATUS_LABELS = {
  all: "All samples",
  mapped: "On the map",
  unmapped: "No usable coordinates",
  invalid: "Invalid coordinates",
  unassigned: "Country not set",
  outlier: "Location looks off",
  noalpha3: "ID has no Alpha-3 match",
  dup: "Duplicate ID",
  missing: "Marked as missing sand"
};

/* Keyless tile servers only: no API key or account needed */
const statusLabel = (k) => t(STATUS_LABELS[k]);

const BASEMAPS = {
  clean:   { url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", sub: "", max: 19, cls: "tiles-osm",
             attr: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' },
  terrain: { url: "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", sub: "abc", max: 17, cls: "tiles-topo",
             attr: 'Map data &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, SRTM | Style &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)' }
};

const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  shuffle: '<path d="M16 3h5v5"/><path d="M4 20 21 3"/><path d="M21 16v5h-5"/><path d="m15 15 6 6"/><path d="M4 4l5 5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  external: '<path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  download: '<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>',
  upload: '<path d="M12 16V5"/><path d="m7 10 5-5 5 5"/><path d="M5 20h14"/>',
  chevL: '<path d="m15 18-6-6 6-6"/>',
  chevR: '<path d="m9 18 6-6-6-6"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  pinoff: '<path d="M12 21s-6-5.3-6-11a6 6 0 0 1 12 0c0 5.7-6 11-6 11z"/><circle cx="12" cy="10" r="2"/><path d="M3 3l18 18"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  alert: '<path d="M12 4 2.5 20h19L12 4z"/><path d="M12 10v4M12 17.5v.01"/>',
  mapi: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14"/>',
  home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
  locate: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  printer: '<path d="M7 9V3h10v6"/><rect x="4" y="9" width="16" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  eyeoff: '<path d="M3 3l18 18"/><path d="M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 8.5 4.5 9.5 6a15 15 0 0 1-3 3.3M6.6 7.6A15 15 0 0 0 2.5 12C3.5 13.5 7 18 12 18c1.4 0 2.7-.3 3.9-.8"/>',
  flame: '<path d="M12 3c.6 3.6 5 5.6 5 10.2a5 5 0 0 1-10 0c0-2.2 1.1-3.6 2.2-4.6.2 1.6.9 2.4 1.9 2.6C11.4 8.6 10.8 6 12 3z"/>',
  radius: '<circle cx="12" cy="12" r="9" stroke-dasharray="3 3"/><circle cx="12" cy="12" r="2"/><path d="M12 12l6-5"/>',
  compare: '<rect x="3" y="5" width="7" height="14" rx="1.5"/><rect x="14" y="5" width="7" height="14" rx="1.5"/>',
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  skipL: '<path d="M6 5v14"/><path d="M19 5l-9 7 9 7z"/>',
  skipR: '<path d="M18 5v14"/><path d="M5 5l9 7-9 7z"/>',
  sparkle: '<path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"/>',
  swap: '<path d="M7 7h12l-3-3"/><path d="M17 17H5l3 3"/>',
  share: '<path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><path d="M5 12v8h14v-8"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c3.2 3 3.2 15 0 18M12 3c-3.2 3-3.2 15 0 18"/>'
};

/* ==========================================================================
   Small helpers
   ========================================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
/* ---- language ---- */
let LANG = "en";
const LOCALE = () => (LANG === "de" ? "de-DE" : "en-GB");
/** English text is the key; German lives in js/i18n.js. {name} placeholders are filled from vars. */
function t(en, vars) {
  let out = LANG === "de" && typeof DE !== "undefined" && DE[en] !== undefined ? DE[en] : en;
  if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
  return out;
}
const fmt = (n) => Number(n).toLocaleString(LOCALE());
const nf4 = (n) => Number(n).toLocaleString(LOCALE(), { minimumFractionDigits: 4, maximumFractionDigits: 4 });
const compass = () => (LANG === "de" ? { N: "N", S: "S", E: "O", W: "W" } : { N: "N", S: "S", E: "E", W: "W" });
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const isMobile = () => matchMedia("(max-width: 860px)").matches;

function icon(name) {
  return `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;
}

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

/** Lower-case, strip diacritics: "Türkiye" → "turkiye" */
function norm(str) {
  return String(str ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function normName(str) {
  return norm(str).replace(/[’']/g, " ").replace(/&/g, " and ").replace(/^the /, "")
    .replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), 1800);
}

async function copyText(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); } catch (_) {}
    ta.remove();
  }
  toast(okMsg || t("Copied"));
}

function downloadFile(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---- continents, flags, coordinates ---- */

function contKey(name) {
  const c = norm(name);
  if (/europ/.test(c)) return "europe";
  if (/americ|amerika/.test(c)) return "america";
  if (/asia|asien/.test(c)) return "asia";
  if (/africa|afrika/.test(c)) return "africa";
  if (/oceania|ozeania|ozeanien|australi/.test(c)) return "oceania";
  return "other";
}
/** "ozeania", "Oceania" and "Ozeanien" are all the same continent: use one name for grouping */
const CONT_CANON = { europe: "Europe", america: "America", asia: "Asia", africa: "Africa", oceania: "Oceania" };
const canonicalContinent = (name) => { const k = contKey(name); return k === "other" ? name : CONT_CANON[k]; };
function contLabelIn(name, lang) {
  const k = contKey(name);
  const en = k === "other" ? (name === UNASSIGNED ? CONTINENTS.other.label : name) : CONTINENTS[k].label;
  return lang === "de" && typeof DE !== "undefined" && DE[en] !== undefined ? DE[en] : en;
}
const contLabel = (name) => contLabelIn(name, LANG);
/* UI dots use a theme-aware colour (black Africa would vanish in dark mode); map pins use the raw Olympic colour */
const contColor = (name) => (contKey(name) === "africa" ? "var(--africa)" : CONTINENTS[contKey(name)].color);
const contPin = (name) => CONTINENTS[contKey(name)].color;
function contChartColor(name) {
  const c = CONTINENTS[contKey(name)];
  return document.documentElement.dataset.theme === "dark" && c.chartDark ? c.chartDark : c.color;
}

/* Country names come from the spreadsheet in English; German names come from the browser's region names. */
const DE_COUNTRY_SPECIAL = { dubai: "Dubai", tasmania: "Tasmanien", england: "England", scotland: "Schottland", wales: "Wales", "hong kong": "Hongkong", macau: "Macau" };
const regionNameCache = {};
function regionNames(lang) {
  if (!(lang in regionNameCache)) { try { regionNameCache[lang] = new Intl.DisplayNames([lang], { type: "region" }); } catch (_) { regionNameCache[lang] = null; } }
  return regionNameCache[lang];
}
function countryNameIn(c, lang) {
  if (c === UNASSIGNED) return lang === "de" ? "Noch nicht zugeordnet" : "Not yet assigned";
  if (lang !== "de") return c;
  const key = normName(c);
  if (DE_COUNTRY_SPECIAL[key]) return DE_COUNTRY_SPECIAL[key];
  const iso = isoFor(c), dn = regionNames("de");
  if (iso && dn) { try { const nm = dn.of(iso.split("-")[0].toUpperCase()); if (nm) return nm; } catch (_) {} }
  return c;
}
const countryLabel = (c) => countryNameIn(c, LANG);
/** Country text for one sample */
const sandCountry = (s) => (s.unassigned ? t("Country not set") : countryLabel(s.country));

let ISO_REV = null;
function isoFor(countryName) {
  if (!countryName || countryName === UNASSIGNED) return null;
  if (!ISO_REV) {
    ISO_REV = new Map();
    try {
      const dn = new Intl.DisplayNames(["en"], { type: "region" });
      for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        if (!SOVEREIGN.has(code) && !TERRITORIES.has(code)) continue; // skip retired / reserved codes
        let nm; try { nm = dn.of(code); } catch (_) { continue; }
        if (nm && nm !== code && !/unknown/i.test(nm)) ISO_REV.set(normName(nm), code.toLowerCase());
      }
    } catch (_) { /* Intl.DisplayNames unavailable: aliases only */ }
  }
  const key = normName(countryName);
  return ISO_ALIASES[key] || ISO_REV.get(key) || null;
}

function flagHtml(iso, size = "") {
  if (!iso) return `<span class="flag ph ${size}" aria-hidden="true"></span>`;
  const w = size === "lg" ? [80, 160] : [40, 80];
  return `<img class="flag ${size}" src="https://flagcdn.com/w${w[0]}/${iso}.png" srcset="https://flagcdn.com/w${w[1]}/${iso}.png 2x" alt="" loading="lazy" onerror="this.style.visibility='hidden'" width="${size === "lg" ? 30 : 20}" height="${size === "lg" ? 22 : 15}" />`;
}

function parseCoord(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v ?? "").trim();
  if (!s) return null;
  const n = Number(s.includes(".") ? s : s.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}
const fmtLat = (v) => `${nf4(Math.abs(v))}° ${v >= 0 ? compass().N : compass().S}`;
const fmtLng = (v) => `${nf4(Math.abs(v))}° ${v >= 0 ? compass().E : compass().W}`;

function haversine(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
/** Distances respect the km / miles switch on the Distance page */
function fmtKm(km) {
  const mi = S.unit === "mi";
  const v = mi ? km * 0.621371 : km;
  if (v < 1) return t(mi ? "under 1 mi" : "under 1 km");
  const unit = mi ? "mi" : "km";
  if (v < 10) return `${v.toLocaleString(LOCALE(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${unit}`;
  return `${fmt(Math.round(v))} ${unit}`;
}

const sandName = (s) => (s.unnamed ? t("Unnamed location") : s.name);

const idCompare = (a, b) => {
  if (!a.id && !b.id) return 0;
  if (!a.id) return 1;
  if (!b.id) return -1;
  return a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: "base" });
};

/* ==========================================================================
   State
   ========================================================================== */

const store = {
  get(k, d) { try { const v = localStorage.getItem("sandarchive." + k); return v === null ? d : JSON.parse(v); } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem("sandarchive." + k, JSON.stringify(v)); } catch (_) {} },
  del(k) { try { localStorage.removeItem("sandarchive." + k); } catch (_) {} }
};

const S = {
  corrections: store.get("corrections", {}),   // review fixes, keyed by sample key
  useCorrections: store.get("useCorrections", true),
  home: store.get("home", null),               // { lat, lng, label }
  unit: store.get("unit", "km"),
  rawRows: [], rowKeys: [], wb: null, sheetName: "", isLocal: false,
  all: [], mapped: [], byKey: new Map(),
  countries: new Map(), continents: new Map(),
  sorted: { id: [], name: [], country: [] },
  counts: {},
  filters: { q: "", continents: new Set(), country: "", status: "all" },
  sort: "id",
  filtered: [],
  view: "explore",
  selectedKey: null,
  listShown: LIST_CHUNK,
  cat: { col: "id", dir: 1, page: 1 },
  cv: { q: "", letter: "ALL", continent: "", sort: "az" },
  countryChartMode: "top",
  base: "clean",
  loaded: false,
  needFit: false,
  hashLock: "",
  charts: {},
  map: null, cluster: null, tile: null, selMarker: null, ring: null
};

/* ==========================================================================
   Loading & parsing
   ========================================================================== */

async function load() {
  const errors = [];
  for (const url of SOURCES) {
    try {
      const res = await fetch(url, { cache: "no-cache" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      ingest(await res.arrayBuffer(), url);
      return;
    } catch (err) {
      errors.push(`<code>${esc(url)}</code> (${esc(err.message)})`);
    }
  }
  S.failed = true;
  setLoadingFailed();
  showStatus(() =>
    t("Could not load the collection. Tried {list}.", { list: errors.join(t(" and ")) }) + " " +
    t("If you opened <code>index.html</code> straight from disk, serve the folder over HTTP (for example <code>python3 -m http.server</code>) or use the upload button in the top bar to preview a file."),
    true
  );
}

function ingest(buffer, name, { local = false } = {}) {
  let rows;
  try {
    const isCsv = /\.csv$/i.test(name);
    const wb = isCsv
      ? XLSX.read(new TextDecoder("utf-8").decode(buffer), { type: "string" })
      : XLSX.read(buffer, { type: "array" });
    S.sheetName = wb.Sheets["Sheet1"] ? "Sheet1" : wb.SheetNames[0];
    const sheet = wb.Sheets[S.sheetName];
    rows = XLSX.utils.sheet_to_json(sheet, { defval: "" });
    S.wb = wb;
    S.iso = parseIsoSheet(wb);
  } catch (err) {
    console.error(err);
    showStatus(() => t("Could not read <strong>{name}</strong>:", { name: esc(name) }) + " " + esc(err.message), true);
    return;
  }

  S.rawRows = rows;
  S.isLocal = local; // corrections belong to the published data, not to a local preview file
  buildDataset(rows, S.iso);
  S.filters = { q: "", continents: new Set(), country: "", status: "all" };
  S.selectedKey = null;
  S.loaded = true;

  S.failed = false;
  S.source = { name, local };
  if (!S.iso) showStatus(() => t("No Alpha-3 code sheet was found in the data file, so the original IDs are shown."), true);
  else if (local) showStatus(() => t("Previewing <strong>{name}</strong> from your computer. Reload the page to return to the published data.", { name: esc(name) }));
  else hideStatus();
  renderFooter();

  afterDataReady();
}

function renderFooter() {
  if (!S.source) return;
  const n = esc(S.source.name);
  $("#footer-source").innerHTML = S.source.local
    ? t("Previewing local file <code>{name}</code>", { name: n })
    : t("Data read from <code>{name}</code> · {n} rows", { name: n, n: fmt(S.all.length) });
}

function renderHeaderSub() {
  const el = $("#header-subtitle");
  if (S.failed) { el.textContent = t("Collection unavailable"); return; }
  if (!S.loaded) { el.textContent = t("Loading collection…"); return; }
  const real = [...S.countries.values()].filter((c) => c.name !== UNASSIGNED).length;
  el.textContent = t("{n} samples from {c} countries", { n: fmt(S.all.length), c: fmt(real) });
}

/* ---- Alpha-3 IDs -------------------------------------------------------
   IDs are shown as "<Alpha-3> <number>" (BR 5 becomes BRA 5). The code comes from the sample's country via the
   ISO sheet in the data workbook. Nothing in the data file is changed; this is display only. */

/* Prefixes that can't be read from the letters alone, for rows that have no country yet.
   Each was checked against the place names in the spreadsheet. */
const ID_PREFIX_FALLBACKS = {
  N: "NOR", S: "SWE", NEP: "NPL", TAN: "TZA", ROK: "KOR", SVA: "SJM", SP: "SGP",
  SL: "LCA", SR: "LKA", SD: "SWZ", SY: "SYC"
};

/** Finds the sheet with an "Alpha-3" column and returns lookup tables, or null if there is none. */
function parseIsoSheet(wb) {
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: "" });
    const hi = rows.findIndex((r) => r.some((c) => /alpha[-\s]?3/i.test(String(c))));
    if (hi < 0) continue;
    const head = rows[hi].map((c) => String(c).toLowerCase());
    const i3 = head.findIndex((c) => /alpha[-\s]?3/.test(c));
    const i2 = head.findIndex((c) => /alpha[-\s]?2/.test(c));
    const iN = head.findIndex((c) => /country|name/.test(c));
    const iso = { byA2: new Map(), byName: new Map(), a3: new Set(), sheet: name };
    for (const r of rows.slice(hi + 1)) {
      const a3 = String(r[i3]).trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(a3)) continue;
      iso.a3.add(a3);
      const a2 = i2 >= 0 ? String(r[i2]).trim().toUpperCase() : "";
      if (/^[A-Z]{2}$/.test(a2)) iso.byA2.set(a2, a3);
      if (iN >= 0) {
        const nm = normName(String(r[iN]).replace(/\s*\(.*?\)/g, ""));
        if (nm && !iso.byName.has(nm)) iso.byName.set(nm, a3);
      }
    }
    if (iso.a3.size) return iso;
  }
  return null;
}

function alpha3ForCountry(country, iso) {
  if (!iso || !country || country === UNASSIGNED) return null;
  const a2 = isoFor(country); // handles Dubai, Tasmania, "United Kingdom", Cape Verde and similar
  if (a2) { const a3 = iso.byA2.get(a2.split("-")[0].toUpperCase()); if (a3) return a3; }
  return iso.byName.get(normName(country.replace(/\s*\(.*?\)/g, ""))) || null;
}

function buildDataset(rows, iso) {
  S.rowKeys = [];
  const sands = [];
  const usedKeys = new Set();

  rows.forEach((row, i) => {
    const L = {};
    for (const k of Object.keys(row)) L[String(k).trim().toLowerCase()] = row[k];
    const get = (...keys) => { for (const k of keys) if (L[k] !== undefined && L[k] !== "") return L[k]; return ""; };

    let id = String(get("id")).trim();
    let name = String(get("name")).trim();
    const rawCountry = String(get("country")).trim();
    const rawCont = String(get("desc1", "continent")).trim();
    const notes = String(get("desc2", "notes", "note")).trim();
    const rawLat = get("lat", "latitude");
    const rawLng = get("long", "lng", "lon", "longitude");

    if (!id && !name && !rawCountry) return; // blank row

    // Rows without an ID often carry it at the start of the name ("NL 4 Zandvoort")
    if (!id) {
      const m = name.match(/^([A-Za-zÄÖÜäöü]{1,5}\s?\d+)\b/);
      if (m) id = m[1];
    }
    id = id.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();

    let key = id || `row-${i + 1}`;
    if (usedKeys.has(key)) { let n = 2; while (usedKeys.has(`${key}~${n}`)) n++; key = `${key}~${n}`; }
    usedKeys.add(key);
    S.rowKeys[i] = key;
    const corr = (S.useCorrections && !S.isLocal && S.corrections[key]) || null;
    if (corr && corr.hidden) return; // hidden on purpose from the Review page

    // Names frequently repeat the ID as a prefix; drop it from the display name
    if (id && name.toLowerCase().startsWith(id.toLowerCase())) {
      const rest = name.slice(id.length).replace(/^[\s,:–—-]+/, "").trim();
      if (rest) name = rest;
    }
    const unnamed = !name;
    if (unnamed) name = "Unnamed location"; // shown via sandName() so it can be translated

    // Coordinates
    let lat = parseCoord(rawLat), lng = parseCoord(rawLng);
    const hadCoordText = String(rawLat).trim() !== "" || String(rawLng).trim() !== "";
    let badCoords = false;
    if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) {
      badCoords = hadCoordText;
      lat = lng = null;
    }

    const orig = { lat: rawLat, lng: rawLng, country: rawCountry, continent: rawCont, latN: lat, lngN: lng };
    if (corr && corr.lat !== undefined && corr.lat !== null && corr.lng !== undefined && corr.lng !== null) {
      lat = Number(corr.lat); lng = Number(corr.lng); badCoords = false;
    }
    const merge = (!(corr && corr.country) && COUNTRY_MERGE[norm(rawCountry)]) || null;
    const country = (corr && corr.country) || (merge && merge.country) || COUNTRY_FIXES[norm(rawCountry)] || (rawCountry ? tidyCountryName(rawCountry) : "") || UNASSIGNED;
    const continent = canonicalContinent((corr && corr.continent) || rawCont || UNASSIGNED);
    const noSand = /fehlt/i.test(notes) || /fehlt\s+sand/i.test(name);

    sands.push({
      key, id, origId: id, name, unnamed, country, continent, notes, lat, lng, rowIndex: i, orig,
      idCountry: merge ? merge.idAs : country, territory: !!merge,
      corrected: !!(corr && (corr.lat != null || corr.country || corr.continent)),
      dismissed: !!(corr && corr.dismissed),
      hasCoords: lat !== null,
      badCoords,
      unassigned: country === UNASSIGNED,
      noSand,
      dupId: false,
      idUnconverted: false,
      issues: [],
      hay: ""
    });
  });

  // Alpha-3 display IDs
  if (iso) {
    // Most common country behind each ID prefix, used only for rows that have no country yet
    const tally = new Map();
    for (const s of sands) {
      const m = s.origId.match(/^([A-Za-zÄÖÜäöüß]+)/);
      if (!m || s.unassigned) continue;
      const p = m[1].toUpperCase();
      if (!tally.has(p)) tally.set(p, new Map());
      tally.get(p).set(s.country, (tally.get(p).get(s.country) || 0) + 1);
    }
    const prefixCountry = (p) => (tally.has(p) ? [...tally.get(p).entries()].sort((a, b) => b[1] - a[1])[0][0] : null);

    for (const s of sands) {
      const m = s.origId.match(/^([A-Za-zÄÖÜäöüß]+)[\s\-]*(.*)$/);
      if (!m) continue; // no ID, or no letters to convert
      const prefix = m[1].toUpperCase(), rest = m[2].trim();
      let a3 = null;
      if (!s.unassigned) a3 = alpha3ForCountry(s.idCountry || s.country, iso);
      else {
        a3 = ID_PREFIX_FALLBACKS[prefix] || null;
        if (!a3 && prefixCountry(prefix)) a3 = alpha3ForCountry(prefixCountry(prefix), iso);
        if (!a3 && iso.a3.has(prefix)) a3 = prefix;
        if (!a3 && iso.byA2.has(prefix)) a3 = iso.byA2.get(prefix);
      }
      if (a3) s.id = rest ? `${a3} ${rest}` : a3;
      else s.idUnconverted = true;
    }
  }
  for (const s of sands) {
    s.hay = norm([s.id, s.id.replace(/\s+/g, ""), s.origId, s.origId.replace(/\s+/g, ""), s.name, s.country, countryNameIn(s.country, "de"),
      contLabelIn(s.continent, "en"), contLabelIn(s.continent, "de"), s.notes].join(" "));
  }

  // Duplicate IDs
  const idCount = new Map();
  for (const s of sands) if (s.id) { const k = s.id.toLowerCase(); idCount.set(k, (idCount.get(k) || 0) + 1); }
  for (const s of sands) {
    if (s.id && idCount.get(s.id.toLowerCase()) > 1) s.dupId = true;
    if (!s.id) s.issues.push({ k: "noId" });
    if (s.dupId) s.issues.push({ k: "dup" });
    if (s.badCoords) s.issues.push({ k: "badCoords" });
    else if (!s.hasCoords) s.issues.push({ k: "noCoords" });
    if (s.unassigned) s.issues.push({ k: "noCountry" });
    if (s.noSand) s.issues.push({ k: "missing" });
  }

  S.all = sands;
  S.mapped = sands.filter((s) => s.hasCoords);
  S.byKey = new Map(sands.map((s) => [s.key, s]));

  // Indexes
  S.countries = new Map();
  S.continents = new Map();
  for (const s of sands) {
    if (!S.countries.has(s.country)) S.countries.set(s.country, { name: s.country, iso: isoFor(s.country), sands: [], contTally: new Map() });
    const c = S.countries.get(s.country);
    c.sands.push(s);
    c.contTally.set(s.continent, (c.contTally.get(s.continent) || 0) + 1);

    if (!S.continents.has(s.continent)) S.continents.set(s.continent, { name: s.continent, countries: new Set(), count: 0 });
    const k = S.continents.get(s.continent);
    k.count++;
    if (!s.unassigned) k.countries.add(s.country);
  }
  for (const c of S.countries.values()) {
    c.continent = [...c.contTally.entries()].sort((a, b) => b[1] - a[1])[0][0];
    c.sands.sort(idCompare);
  }

  detectOutliers();

  // Pre-sorted lists
  S.sorted.distance = [...sands];
  S.byId = new Map();
  for (const x of sands) if (x.id && !S.byId.has(x.id.toLowerCase())) S.byId.set(x.id.toLowerCase(), x);
  S.sorted.id = [...sands].sort(idCompare);
  S.sorted.name = [...sands].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || idCompare(a, b));
  sortCountryList();
  Home.updateDistances();

  // Counts for filter menus
  S.counts = {};
  for (const st of Object.keys(STATUS_LABELS)) S.counts[st] = sands.filter((s) => statusOk(s, st)).length;
}

function issueText(i) {
  switch (i.k) {
    case "noId": return t("No ID");
    case "dup": return t("This ID is used by more than one row");
    case "badCoords": return t("Coordinates are present but not usable");
    case "noCoords": return t("No coordinates yet");
    case "noCountry": return t("No country set yet");
    case "missing": return t("Marked as missing sand");
    case "outlier": return t("Far from the other samples in {country}; the nearest is {dist} away", { country: countryLabel(i.country), dist: fmtKm(i.km) });
    default: return "";
  }
}
function fixText(k) {
  return {
    swap: t("Latitude and longitude look swapped"),
    flipLng: t("The longitude sign looks flipped"),
    flipLat: t("The latitude sign looks flipped"),
    both: t("Both signs look flipped"),
    swapFlip: t("Latitude and longitude look swapped, with a flipped sign")
  }[k];
}

function sortCountryList() {
  S.sorted.country = [...S.all].sort((a, b) => countryLabel(a.country).localeCompare(countryLabel(b.country), LANG) || idCompare(a, b));
}

/**
 * Flags samples that sit far from every other sample of their own country, which
 * usually means a typo (missing minus sign, swapped lat/long). When a simple fix
 * lands the point next to other samples, that fix is offered as a suggestion.
 */
function detectOutliers() {
  for (const c of S.countries.values()) {
    if (c.name === UNASSIGNED) continue;
    const pts = c.sands.filter((s) => s.hasCoords);
    if (pts.length < 3) continue;
    for (const s of pts) {
      if (s.territory) continue; // overseas territories are expected to be far from the rest
      let nn = Infinity;
      for (const o of pts) if (o !== s) { const d = haversine(s, o); if (d < nn) nn = d; }
      if (nn > OUTLIER_KM) {
        s.outlier = true;
        s.outlierKm = nn;
        s.suggest = suggestFix(s);
        s.issues.push({ k: "outlier", country: c.name, km: Math.round(nn) });
      }
    }
  }
}

function suggestFix(s) {
  const { lat, lng } = s;
  const candidates = [
    [lng, lat, "swap"],
    [lat, -lng, "flipLng"],
    [-lat, lng, "flipLat"],
    [-lat, -lng, "both"],
    [-lng, lat, "swapFlip"],
    [lng, -lat, "swapFlip"]
  ].filter(([a, b]) => Math.abs(a) <= 90 && Math.abs(b) <= 180);

  const nearest = (a, b) => {
    let best = null;
    for (const o of S.mapped) {
      if (o === s) continue;
      const d = haversine({ lat: a, lng: b }, o);
      if (!best || d < best.d) best = { o, d };
    }
    return best;
  };
  // Is the sample's current position consistent with where it says it is? If another continent's samples are
  // nearest (or nothing is anywhere close), a coordinate typo is plausible. If it sits among its own continent's
  // samples, it is more likely just a remote place (e.g. one Amazon sample for Brazil) and we don't second-guess it.
  const here = nearest(lat, lng);
  const isolated = !here || here.d > 2500 || here.o.continent !== s.continent;

  let best = null;
  for (const [a, b, why] of candidates) {
    const nn = nearest(a, b);
    if (!nn || nn.d >= 400) continue;
    const plausible = nn.o.country === s.country || nn.o.continent === s.continent || isolated;
    if (plausible && (!best || nn.d < best.km)) best = { lat: a, lng: b, why, km: nn.d };
  }
  return best;
}

/* ==========================================================================
   Filtering
   ========================================================================== */

function statusOk(s, st) {
  switch (st) {
    case "mapped": return s.hasCoords;
    case "unmapped": return !s.hasCoords;
    case "invalid": return s.badCoords;
    case "unassigned": return s.unassigned;
    case "outlier": return s.outlier;
    case "noalpha3": return s.idUnconverted;
    case "dup": return s.dupId;
    case "missing": return s.noSand;
    default: return true;
  }
}

const filtersActive = () => {
  const f = S.filters;
  return !!(f.q.trim() || f.continents.size || f.country || f.status !== "all");
};

function applyFilters() {
  const f = S.filters;
  const tokens = norm(f.q).split(/\s+/).filter(Boolean);
  S.filtered = S.sorted[S.sort].filter((s) => {
    if (f.continents.size && !f.continents.has(s.continent)) return false;
    if (f.country && s.country !== f.country) return false;
    if (f.status !== "all" && !statusOk(s, f.status)) return false;
    for (const t of tokens) if (!s.hay.includes(t)) return false;
    return true;
  });
}

function onFiltersChanged({ fit = true } = {}) {
  S.listShown = LIST_CHUNK;
  S.cat.page = 1;
  applyFilters();
  syncFilterUI();
  renderList();
  renderResultMeta();
  updateMarkers();
  if (S.view === "catalogue") renderCatalogue();
  if (S.view === "labels") Labels.update();
  if (fit) fitToResults();
  syncHash();
}

function clearFilters() {
  S.filters = { q: "", continents: new Set(), country: "", status: "all" };
  onFiltersChanged();
}

function populateFilterMenus() {
  const countries = [...S.countries.values()].filter((c) => c.name !== UNASSIGNED)
    .sort((a, b) => a.name.localeCompare(b.name));
  countries.sort((a, b) => countryLabel(a.name).localeCompare(countryLabel(b.name), LANG));
  let countryOpts = `<option value="">${esc(t("All countries"))}</option>` +
    countries.map((c) => `<option value="${esc(c.name)}">${esc(countryLabel(c.name))} (${c.sands.length})</option>`).join("");
  if (S.countries.has(UNASSIGNED)) {
    countryOpts += `<option value="${UNASSIGNED}">${esc(countryLabel(UNASSIGNED))} (${S.countries.get(UNASSIGNED).sands.length})</option>`;
  }
  $$('select[data-f="country"]').forEach((sel) => (sel.innerHTML = countryOpts));

  const statusOpts = Object.entries(STATUS_LABELS)
    .filter(([k]) => k === "all" || S.counts[k] > 0)
    .map(([k]) => `<option value="${k}">${esc(statusLabel(k))}${k === "all" ? "" : ` (${fmt(S.counts[k])})`}</option>`).join("");
  $$('select[data-f="status"]').forEach((sel) => (sel.innerHTML = statusOpts));

  const contList = orderedContinents();
  const contOpts = `<option value="">${esc(t("All continents"))}</option>` +
    contList.map((c) => `<option value="${esc(c.name)}">${esc(contLabel(c.name))} (${fmt(c.count)})</option>`).join("");
  $$(".cont-sel").forEach((sel) => (sel.innerHTML = contOpts));

  const cvCont = $("#cv-continent");
  cvCont.innerHTML = `<option value="">${esc(t("All continents"))}</option>` +
    contList.filter((c) => c.countries.size).map((c) => `<option value="${esc(c.name)}">${esc(contLabel(c.name))}</option>`).join("");

  renderChips(contList);
  renderLegend(contList.filter((c) => S.mapped.some((s) => s.continent === c.name)));
}

function orderedContinents() {
  return [...S.continents.values()].sort((a, b) => (a.name === UNASSIGNED) - (b.name === UNASSIGNED) || b.count - a.count);
}

function renderChips(list) {
  $("#chips").innerHTML = list.map((c) =>
    `<button class="chip" data-cont="${esc(c.name)}" aria-pressed="false"><i class="dot" style="--c:${contColor(c.name)}"></i>${esc(contLabel(c.name))}<span class="n">${fmt(c.count)}</span></button>`
  ).join("");
}

function renderLegend(list) {
  $("#legend").innerHTML = list.map((c) =>
    `<div><span class="sw" style="--c:${contColor(c.name)}"></span>${esc(contLabel(c.name))}</div>`).join("");
}

function syncFilterUI() {
  const f = S.filters;
  $$("[data-f]").forEach((el) => {
    const k = el.dataset.f;
    if (k === "q") { if (document.activeElement !== el) el.value = f.q; }
    else el.value = k === "country" ? f.country : f.status;
  });
  $$(".chip").forEach((b) => b.setAttribute("aria-pressed", String(f.continents.has(b.dataset.cont))));

  $$(".cont-sel").forEach((cc) => {
    $$("option[data-multi]", cc).forEach((o) => o.remove());
    if (f.continents.size > 1) {
      const o = document.createElement("option");
      o.value = "__multi"; o.textContent = t("{n} continents", { n: f.continents.size }); o.dataset.multi = "1";
      cc.appendChild(o); cc.value = "__multi";
    } else cc.value = f.continents.size === 1 ? [...f.continents][0] : "";
  });

  $("#sort-explore").value = S.sort;
  const active = filtersActive();
  $("#clear-filters").hidden = !active;
  $$(".clear-filters-btn").forEach((b) => (b.hidden = !active));
}

function renderResultMeta() {
  const total = S.all.length, n = S.filtered.length;
  const onMap = S.filtered.reduce((a, s) => a + (s.hasCoords ? 1 : 0), 0);
  $("#result-meta").textContent = filtersActive()
    ? t("{n} of {total} samples, {m} on the map", { n: fmt(n), total: fmt(total), m: fmt(onMap) })
    : t("{total} samples, {m} on the map", { total: fmt(total), m: fmt(S.mapped.length) });
}

/* ==========================================================================
   Explore: list
   ========================================================================== */

function itemHtml(s) {
  const active = s.key === S.selectedKey ? " is-active" : "";
  const trail = s.noSand ? `<span class="badge">${esc(t("Sand missing"))}</span>`
    : !s.hasCoords ? `<span class="item-flag" title="${esc(t("No coordinates"))}">${icon("pinoff")}</span>` : "";
  const c = S.countries.get(s.country);
  return `<li><button class="item${active}" data-key="${esc(s.key)}">
    <span class="tag${s.id ? "" : " empty"}">${esc(s.id || t("no ID"))}</span>
    <span class="item-main">
      <span class="item-name">${esc(sandName(s))}</span>
      <span class="item-sub"><i class="dot" style="--c:${contColor(s.continent)}"></i>${flagHtml(c && c.iso)}<span>${esc(sandCountry(s))}</span></span>
    </span>${trail}
  </button></li>`;
}

function renderList() {
  const ol = $("#list");
  const items = S.filtered;
  if (!items.length) {
    ol.innerHTML = `<li class="empty-state"><strong>${esc(t("No samples match"))}</strong><span>${esc(t("Try a shorter search, or remove a filter."))}</span><button class="btn" id="empty-clear">${esc(t("Clear filters"))}</button></li>`;
    return;
  }
  const n = Math.min(S.listShown, items.length);
  let html = "";
  for (let i = 0; i < n; i++) html += itemHtml(items[i]);
  if (items.length > n) html += `<li class="more"><button class="btn" id="list-more">${esc(t("Show {n} more ({m} left)", { n: Math.min(LIST_CHUNK, items.length - n), m: fmt(items.length - n) }))}</button></li>`;
  ol.innerHTML = html;
}

function markActiveItem() {
  $$("#list .item.is-active").forEach((b) => b.classList.remove("is-active"));
  if (!S.selectedKey) return;
  const idx = S.filtered.findIndex((s) => s.key === S.selectedKey);
  if (idx >= S.listShown) { S.listShown = idx + 20; renderList(); }
  const el = $(`#list .item[data-key="${CSS.escape(S.selectedKey)}"]`);
  if (el) { el.classList.add("is-active"); el.scrollIntoView({ block: "nearest" }); }
}

function bindList() {
  const ol = $("#list");
  ol.addEventListener("click", (e) => {
    if (e.target.closest("#list-more")) { S.listShown += LIST_CHUNK; renderList(); return; }
    if (e.target.closest("#empty-clear")) { clearFilters(); return; }
    const b = e.target.closest("[data-key]");
    if (b) { selectSand(b.dataset.key); if (isMobile()) setPane("map"); }
  });
  ol.addEventListener("mouseover", (e) => {
    const b = e.target.closest("[data-key]");
    if (b) hoverRing(S.byKey.get(b.dataset.key));
  });
  ol.addEventListener("mouseleave", () => hoverRing(null));
}

/* ==========================================================================
   Explore: map
   ========================================================================== */

function ensureMap() {
  if (S.map) return;
  if (!window.L) {
    $("#map").innerHTML = `<div class="empty-state"><strong>${esc(t("The map library did not load"))}</strong><span>${esc(t("Check your connection and reload."))}</span></div>`;
    return;
  }
  S.map = L.map("map", { zoomControl: false, worldCopyJump: true, minZoom: 2, maxZoom: 19, preferCanvas: true, zoomSnap: 0.5 }).setView([25, 10], 2);
  S.zoomCtl = L.control.zoom({ position: "topleft" }).addTo(S.map);
  labelZoomButtons();

  S.cluster = L.markerClusterGroup({
    chunkedLoading: true, maxClusterRadius: 44, showCoverageOnHover: false, spiderfyOnMaxZoom: true,
    iconCreateFunction: (c) => {
      const n = c.getChildCount();
      const size = n < 10 ? 34 : n < 100 ? 42 : n < 500 ? 50 : 58;
      return L.divIcon({ html: `<span>${n}</span>`, className: "sand-cluster", iconSize: [size, size] });
    }
  });
  S.map.addLayer(S.cluster);
  S.map.on("click", (e) => { if (Tools.onMapClick(e)) return; if (S.selectedKey) closeDrawer(); });
  setBasemap();
  updateMarkers();
  Home.refreshMap();
  Tools.onMapReady();
}

function labelZoomButtons() {
  const z = S.zoomCtl;
  if (!z) return;
  for (const [btn, label] of [[z._zoomInButton, t("Zoom in")], [z._zoomOutButton, t("Zoom out")]]) {
    btn.title = label; btn.setAttribute("aria-label", label);
  }
}

function setBasemap() {
  if (!S.map) return;
  const cfg = BASEMAPS[S.base] || BASEMAPS.clean;
  if (S.tile) S.map.removeLayer(S.tile);
  S.tile = L.tileLayer(cfg.url, { attribution: cfg.attr, subdomains: cfg.sub || "abc", maxZoom: cfg.max, className: cfg.cls }).addTo(S.map);
  S.tile.bringToBack();
  $$("#basemap-seg button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.base === S.base)));
}

function makeMarker(s) {
  const m = L.circleMarker([s.lat, s.lng], {
    radius: 6.5, weight: 2, color: "#ffffff", opacity: 1,
    fillColor: contPin(s.continent), fillOpacity: 1, bubblingMouseEvents: false
  });
  m.bindTooltip(`<span class="tt-id">${esc(s.id)}</span>${esc(sandName(s))}`, { direction: "top", offset: [0, -6] });
  m.on("click", () => selectSand(s.key, { fly: false }));
  return m;
}

function updateMarkers() {
  if (!S.map) return;
  const layers = [];
  for (const s of S.filtered) {
    if (!s.hasCoords) continue;
    if (!s.marker) s.marker = makeMarker(s);
    layers.push(s.marker);
  }
  S.cluster.clearLayers();
  S.cluster.addLayers(layers);
  $("#map-empty").hidden = layers.length > 0;
  Tools.refreshHeat();
}

function drawerOffset() {
  return !isMobile() && S.selectedKey ? 370 : 50;
}

function fitToResults() {
  if (!S.map || S.view !== "explore") { S.needFit = true; return; }
  S.needFit = false;
  if (!filtersActive()) { S.map.flyTo([25, 10], 2, { duration: 0.6 }); return; }
  const pts = S.filtered.filter((s) => s.hasCoords).map((s) => [s.lat, s.lng]);
  if (!pts.length) return;
  S.map.flyToBounds(L.latLngBounds(pts), { paddingTopLeft: [50, 60], paddingBottomRight: [drawerOffset(), 50], maxZoom: 7, duration: 0.7 });
}

function flyToSand(s) {
  if (!S.map || !s.hasCoords) return;
  const z = S.map.getZoom() < 6 ? 9 : Math.max(S.map.getZoom(), 9);
  let pt = S.map.project([s.lat, s.lng], z);
  // Nudge the target so the pin isn't hidden behind the drawer
  if (isMobile()) pt = pt.add([0, Math.round(S.map.getSize().y * 0.2)]);
  else pt = pt.add([172, 0]);
  S.map.flyTo(S.map.unproject(pt, z), z, { duration: 0.8 });
}

function placeSelection(s) {
  if (!S.map) return;
  if (S.selMarker) { S.map.removeLayer(S.selMarker); S.selMarker = null; }
  if (S.suggestMarker) { S.map.removeLayer(S.suggestMarker); S.suggestMarker = null; }
  Home.drawLine(s);
  if (!s || !s.hasCoords) return;
  S.selMarker = L.marker([s.lat, s.lng], {
    icon: L.divIcon({ className: "", html: `<div class="sel-pin" style="--c:${contPin(s.continent)}"></div>`, iconSize: [28, 28], iconAnchor: [14, 14] }),
    interactive: false, keyboard: false, zIndexOffset: 1000
  }).addTo(S.map);
}

function showSuggestion(s) {
  if (!S.map || !s.suggest) return;
  if (S.suggestMarker) S.map.removeLayer(S.suggestMarker);
  const { lat, lng } = s.suggest;
  S.suggestMarker = L.circleMarker([lat, lng], { radius: 11, weight: 2.5, color: css("--accent"), dashArray: "4 4", fillColor: "#fff", fillOpacity: 0.85, interactive: false }).addTo(S.map);
  const z = 7;
  const pt = S.map.project([lat, lng], z).add(isMobile() ? [0, Math.round(S.map.getSize().y * 0.2)] : [172, 0]);
  S.map.flyTo(S.map.unproject(pt, z), z, { duration: 0.8 });
  toast(t("Dashed circle shows the suggested spot"));
}

function hoverRing(s) {
  if (!S.map) return;
  if (S.ring) { S.map.removeLayer(S.ring); S.ring = null; }
  if (!s || !s.hasCoords) return;
  S.ring = L.circleMarker([s.lat, s.lng], { radius: 13, weight: 2.5, color: css("--accent"), fill: false, interactive: false }).addTo(S.map);
}

function bindMapControls() {
  $$("#basemap-seg button").forEach((b) => b.addEventListener("click", () => {
    S.base = b.dataset.base;
    try { localStorage.setItem("sandarchive.base", S.base); } catch (_) {}
    setBasemap();
  }));
  $("#btn-fit").addEventListener("click", () => fitToResults());
}

/* ==========================================================================
   Explore: detail drawer
   ========================================================================== */

function selectSand(key, { fly = true } = {}) {
  const s = S.byKey.get(key);
  if (!s) return;
  if (Tools.interceptSelect(key)) return;
  S.selectedKey = key;
  const changed = S.view !== "explore";
  if (changed) { S.view = "explore"; applyView(); }
  showDrawer(s);
  placeSelection(s);
  markActiveItem();
  if (fly && s.hasCoords) setTimeout(() => flyToSand(s), changed ? 120 : 60);
  syncHash(changed);
}

function closeDrawer() {
  S.selectedKey = null;
  const d = $("#drawer");
  d.hidden = true; d.innerHTML = "";
  $("#view-explore").dataset.drawer = "closed";
  placeSelection(null);
  markActiveItem();
  syncHash();
}

function showDrawer(s) {
  const d = $("#drawer");
  const c = S.countries.get(s.country);
  const near = nearbySands(s, 4);
  const siblings = c ? c.sands : [];
  const idx = siblings.indexOf(s);
  const prev = idx > 0 ? siblings[idx - 1] : null;
  const next = idx >= 0 && idx < siblings.length - 1 ? siblings[idx + 1] : null;

  const coords = s.hasCoords
    ? `<dl class="d-coords"><div><dt>${esc(t("Latitude"))}</dt><dd>${fmtLat(s.lat)}</dd></div><div><dt>${esc(t("Longitude"))}</dt><dd>${fmtLng(s.lng)}</dd></div></dl>`
    : `<div class="d-nocoords">${icon("pinoff")}<span>${esc(s.badCoords ? t("The coordinates in the spreadsheet can’t be used, so this sample isn’t on the map.") : t("This sample has no coordinates yet, so it isn’t on the map."))}</span></div>`;

  const actions = s.hasCoords
    ? `<button class="btn" data-act="copy-coords">${icon("copy")}${esc(t("Copy coordinates"))}</button>
       <a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${s.lat},${s.lng}">${icon("external")}Google Maps</a>
       <a class="btn" target="_blank" rel="noopener" href="https://www.openstreetmap.org/?mlat=${s.lat}&mlon=${s.lng}#map=12/${s.lat}/${s.lng}">${icon("external")}OpenStreetMap</a>`
    : "";

  const issues = s.issues.filter((i) => i.k !== "noCoords" && i.k !== "badCoords");
  const fixHtml = s.suggest
    ? `<section class="d-fix"><h3>${esc(t("Possible fix"))}</h3><p>${t("{why}. Try {coords}, which is {dist} from the nearest other sample.", { why: esc(fixText(s.suggest.why)), coords: `<strong>${s.suggest.lat.toFixed(4)}, ${s.suggest.lng.toFixed(4)}</strong>`, dist: fmtKm(s.suggest.km) })}</p><div class="d-actions"><button class="btn" data-act="show-fix">${icon("fit")}${esc(t("Show that spot"))}</button><button class="btn" data-act="copy-fix">${icon("copy")}${esc(t("Copy"))}</button></div></section>` : "";
  const issuesHtml = issues.length
    ? `<section class="d-sec"><h3>${esc(t("Worth a look"))}</h3><ul class="d-issues">${issues.map((i) => `<li>${icon("alert")}<span>${esc(issueText(i))}</span></li>`).join("")}</ul></section>` : "";

  d.innerHTML = `
    <div class="d-scroll">
      ${Tools.ribbon(s)}
      <div class="d-top">
        <span class="tag big${s.id ? "" : " empty"}">${esc(s.id || t("no ID"))}</span>
        <button class="icon-btn" data-act="close" aria-label="${esc(t("Close details"))}">${icon("close")}</button>
      </div>
      <div>
        <h2 class="d-name">${esc(sandName(s))}</h2>
        <div class="d-where">
          <span class="country">${flagHtml(c && c.iso)}${esc(sandCountry(s))}</span>
          <span class="cont"><i class="dot" style="--c:${contColor(s.continent)}"></i>${esc(contLabel(s.continent))}</span>
        </div>
      </div>
      ${coords}
      ${Home.drawerHtml(s)}
      <div class="d-actions">${actions}<button class="btn" data-act="copy-link">${icon("link")}${esc(t("Copy link"))}</button><button class="btn" data-act="compare">${icon("compare")}${esc(t("Compare"))}</button></div>
      ${s.notes ? `<section class="d-sec"><h3>${esc(t("Note"))}</h3><p class="d-note">${esc(s.notes)}</p></section>` : ""}
      ${issuesHtml}
      ${fixHtml}
      ${near.length ? `<section class="d-sec"><h3>${esc(t("Nearest samples"))}</h3><ul class="nearby">${near.map(([o, km]) =>
        `<li><button data-key="${esc(o.key)}"><span class="tag">${esc(o.id || "–")}</span><span class="nm">${esc(sandName(o))}</span><span class="km">${fmtKm(km)}</span></button></li>`).join("")}</ul></section>` : ""}
    </div>
    <div class="d-foot">
      <button class="btn" data-key="${prev ? esc(prev.key) : ""}" ${prev ? "" : "disabled"} aria-label="${esc(t("Previous sample in {country}", { country: countryLabel(s.country) }))}">${icon("chevL")}${prev ? esc(prev.id || t("Previous")) : esc(t("Previous"))}</button>
      <span>${idx >= 0 ? esc(t("{i} of {n}", { i: fmt(idx + 1), n: fmt(siblings.length) })) : ""}</span>
      <button class="btn" data-key="${next ? esc(next.key) : ""}" ${next ? "" : "disabled"} aria-label="${esc(t("Next sample in {country}", { country: countryLabel(s.country) }))}">${next ? esc(next.id || t("Next")) : esc(t("Next"))}${icon("chevR")}</button>
    </div>`;
  d.hidden = false;
  d.querySelector(".d-scroll").scrollTop = 0;
  $("#view-explore").dataset.drawer = "open";
}

function nearbySands(s, n) {
  if (!s.hasCoords) return [];
  const arr = [];
  for (const o of S.mapped) if (o !== s) arr.push([o, haversine(s, o)]);
  arr.sort((a, b) => a[1] - b[1]);
  const seen = new Set([`${s.id}|${s.name}`]); // duplicate rows of the same sample shouldn't crowd the list
  const out = [];
  for (const [o, km] of arr) {
    const k = `${o.id}|${o.name}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push([o, km]);
    if (out.length === n) break;
  }
  return out;
}

function bindDrawer() {
  $("#drawer").addEventListener("click", (e) => {
    const act = e.target.closest("[data-act]");
    const s = S.byKey.get(S.selectedKey);
    if (act) {
      if (act.dataset.act === "close") closeDrawer();
      else if (act.dataset.act === "copy-coords" && s) copyText(`${s.lat}, ${s.lng}`, t("Coordinates copied"));
      else if (act.dataset.act === "copy-fix" && s && s.suggest) copyText(`${s.suggest.lat}, ${s.suggest.lng}`, t("Suggested coordinates copied"));
      else if (act.dataset.act === "show-fix" && s && s.suggest) showSuggestion(s);
      else if (act.dataset.act === "compare" && s) Tools.compareFromDrawer(s.key);
      else if (act.dataset.act === "copy-link" && s) copyText(location.href.split("#")[0] + `#/explore?sand=${encodeURIComponent(s.key)}`, t("Link copied"));
      return;
    }
    const b = e.target.closest("[data-key]");
    if (b && b.dataset.key) selectSand(b.dataset.key);
  });
}

function randomSand() {
  if (!S.mapped.length) return;
  const s = S.mapped[Math.floor(Math.random() * S.mapped.length)];
  selectSand(s.key);
  if (isMobile()) setPane("map");
}

function setPane(p) {
  $("#view-explore").dataset.pane = p;
  $$(".panetoggle button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.pane === p)));
  if (p === "map" && S.map) setTimeout(() => S.map.invalidateSize(), 30);
}

/* ==========================================================================
   Countries view
   ========================================================================== */

function renderCountries() {
  const { q, letter, continent, sort } = S.cv;
  const all = [...S.countries.values()].filter((c) => c.name !== UNASSIGNED);
  const max = Math.max(1, ...all.map((c) => c.sands.length));
  const initial = (c) => {
    const name = countryLabel(c.name).trim(), ch = name.charAt(0).toUpperCase();
    return LANG === "de" && "ÄÖÜ".includes(ch) ? ch : norm(name).charAt(0).toUpperCase();
  };

  // Letter strip
  const have = new Set(all.map(initial));
  let letters = `<button data-letter="ALL" aria-pressed="${letter === "ALL"}">${esc(t("All"))}</button>`;
  const alphabet = [];
  for (let i = 65; i <= 90; i++) {
    const L = String.fromCharCode(i);
    alphabet.push(L);
    if (LANG === "de" && L === "A") alphabet.push("Ä");
    if (LANG === "de" && L === "O") alphabet.push("Ö");
    if (LANG === "de" && L === "U") alphabet.push("Ü");
  }
  for (const L of alphabet) {
    letters += `<button data-letter="${L}" aria-pressed="${letter === L}" ${have.has(L) ? "" : "disabled"}>${L}</button>`;
  }
  $("#letters").innerHTML = letters;

  const nq = norm(q).trim();
  let list = all.filter((c) =>
    (letter === "ALL" || initial(c) === letter) &&
    (!continent || c.continent === continent) &&
    (!nq || norm(`${c.name} ${countryNameIn(c.name, "de")}`).includes(nq)));

  const byName = (a, b) => countryLabel(a.name).localeCompare(countryLabel(b.name), LANG);
  if (sort === "count") list.sort((a, b) => b.sands.length - a.sands.length || byName(a, b));
  else if (sort === "continent") list.sort((a, b) => contLabel(a.continent).localeCompare(contLabel(b.continent), LANG) || byName(a, b));
  else list.sort(byName);

  const biggest = all.reduce((a, b) => (b.sands.length > a.sands.length ? b : a), all[0]);
  $("#countries-lede").textContent =
    t("{n} countries and territories, from {x} samples in {name} down to a single jar. Pick one to see its sands on the map.", { n: fmt(all.length), x: fmt(biggest.sands.length), name: countryLabel(biggest.name) });

  let html = list.map((c) => `
    <button class="country-card" data-country="${esc(c.name)}">
      ${flagHtml(c.iso, "lg")}
      <span><span class="cname">${esc(countryLabel(c.name))}</span><span class="ccont"><i class="dot" style="--c:${contColor(c.continent)}"></i>${esc(contLabel(c.continent))}</span></span>
      <span class="cnum">${fmt(c.sands.length)}</span>
      <span class="bar"><i style="--c:${contColor(c.continent)};width:${Math.max(2, (c.sands.length / max) * 100)}%"></i></span>
    </button>`).join("");

  const un = S.countries.get(UNASSIGNED);
  if (un && letter === "ALL" && !continent && !nq) {
    html += `<button class="country-card unassigned" data-country="${UNASSIGNED}">
      ${flagHtml(null, "lg")}
      <span><span class="cname">${esc(countryLabel(UNASSIGNED))}</span><span class="ccont">${esc(t("Waiting for a country and coordinates"))}</span></span>
      <span class="cnum">${fmt(un.sands.length)}</span>
    </button>`;
  }
  if (!html) html = `<div class="empty-state no-results"><strong>${esc(t("No countries match"))}</strong><span>${esc(t("Try a different letter or clear the search."))}</span></div>`;
  $("#country-grid").innerHTML = html;
}

function bindCountries() {
  $("#cv-q").addEventListener("input", debounce((e) => { S.cv.q = e.target.value; S.cv.letter = "ALL"; renderCountries(); }, 100));
  $("#cv-continent").addEventListener("change", (e) => { S.cv.continent = e.target.value; renderCountries(); });
  $("#cv-sort").addEventListener("change", (e) => { S.cv.sort = e.target.value; renderCountries(); });
  $("#letters").addEventListener("click", (e) => {
    const b = e.target.closest("[data-letter]");
    if (b && !b.disabled) { S.cv.letter = b.dataset.letter; renderCountries(); }
  });
  $("#country-grid").addEventListener("click", (e) => {
    const b = e.target.closest("[data-country]");
    if (b) showCountryOnMap(b.dataset.country);
  });
}

function showCountryOnMap(country) {
  S.filters = { q: "", continents: new Set(), country, status: "all" };
  S.selectedKey = null;
  navigate("explore");
}

/* ==========================================================================
   Catalogue view
   ========================================================================== */

const COL_LABELS = { id: "ID", name: "Place", country: "Country", continent: "Continent", lat: "Latitude", lng: "Longitude" };

function catSorted() {
  const { col, dir } = S.cat;
  const arr = [...S.filtered];
  const num = (a, b) => (a === null) - (b === null) || (a - b) * dir; // nulls last
  const cmp = {
    id: (a, b) => idCompare(a, b) * dir,
    name: (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) * dir,
    country: (a, b) => countryLabel(a.country).localeCompare(countryLabel(b.country), LANG) * dir || idCompare(a, b),
    continent: (a, b) => contLabel(a.continent).localeCompare(contLabel(b.continent), LANG) * dir || idCompare(a, b),
    lat: (a, b) => (a.lat === null || b.lat === null ? (a.lat === null) - (b.lat === null) : (a.lat - b.lat) * dir),
    lng: (a, b) => (a.lng === null || b.lng === null ? (a.lng === null) - (b.lng === null) : (a.lng - b.lng) * dir)
  }[col];
  return arr.sort(cmp);
}

function renderCatalogue() {
  const rows = catSorted();
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  S.cat.page = Math.min(S.cat.page, pages);
  const start = (S.cat.page - 1) * PAGE_SIZE;
  const slice = rows.slice(start, start + PAGE_SIZE);

  $("#cat-lede").textContent = filtersActive()
    ? t("{n} of {total} samples match your filters.", { n: fmt(total), total: fmt(S.all.length) })
    : t("Every sample in the spreadsheet, {total} in all. Click a column to sort, or a row for details.", { total: fmt(S.all.length) });

  $$("#cat-table th[data-col]").forEach((th) => {
    const active = th.dataset.col === S.cat.col;
    if (active) th.setAttribute("aria-sort", S.cat.dir === 1 ? "ascending" : "descending"); else th.removeAttribute("aria-sort");
    th.innerHTML = `${esc(t(COL_LABELS[th.dataset.col]))}<span class="arr">${active ? (S.cat.dir === 1 ? "▲" : "▼") : "↕"}</span>`;
  });

  if (!slice.length) {
    $("#cat-body").innerHTML = `<tr><td colspan="8"><div class="empty-state"><strong>${esc(t("No samples match"))}</strong><span>${esc(t("Try a shorter search, or remove a filter."))}</span></div></td></tr>`;
  } else {
    $("#cat-body").innerHTML = slice.map((s) => {
      const c = S.countries.get(s.country);
      const warn = s.issues.length ? `<span class="warn" title="${esc(s.issues.map(issueText).join("; "))}">${icon("alert")}</span>` : "";
      return `<tr data-key="${esc(s.key)}">
        <td><span class="tag${s.id ? "" : " empty"}">${esc(s.id || t("no ID"))}</span></td>
        <td class="pname">${esc(sandName(s))}${warn}</td>
        <td><div class="ccell">${flagHtml(c && c.iso)}${esc(s.unassigned ? countryLabel(UNASSIGNED) : countryLabel(s.country))}</div></td>
        <td><div class="ccell"><i class="dot" style="--c:${contColor(s.continent)}"></i>${esc(contLabel(s.continent))}</div></td>
        <td class="num ${s.hasCoords ? "" : "muted"}">${s.hasCoords ? nf4(s.lat) : "–"}</td>
        <td class="num ${s.hasCoords ? "" : "muted"}">${s.hasCoords ? nf4(s.lng) : "–"}</td>
        <td class="note" title="${esc(s.notes)}">${esc(s.notes) || '<span class="muted">–</span>'}</td>
        <td class="act"><button class="pill-btn" data-key="${esc(s.key)}">${esc(s.hasCoords ? t("Show on map") : t("Details"))}</button></td>
      </tr>`;
    }).join("");
  }

  // Pager
  const from = total ? start + 1 : 0, to = Math.min(total, start + PAGE_SIZE);
  const cur = S.cat.page;
  const nums = [];
  for (let p = 1; p <= pages; p++) if (p === 1 || p === pages || Math.abs(p - cur) <= 1) nums.push(p);
  let pg = `<button data-page="${cur - 1}" ${cur === 1 ? "disabled" : ""} aria-label="${esc(t("Previous page"))}">${icon("chevL")}</button>`;
  let last = 0;
  for (const p of nums) {
    if (p - last > 1) pg += `<span aria-hidden="true">…</span>`;
    pg += `<button data-page="${p}" ${p === cur ? 'aria-current="page"' : ""}>${p}</button>`;
    last = p;
  }
  pg += `<button data-page="${cur + 1}" ${cur === pages ? "disabled" : ""} aria-label="${esc(t("Next page"))}">${icon("chevR")}</button>`;
  $("#pager").innerHTML = `<span>${esc(t("Showing {a}–{b} of {c}", { a: fmt(from), b: fmt(to), c: fmt(total) }))}</span>${pages > 1 ? `<div class="pages">${pg}</div>` : ""}`;
}

function bindCatalogue() {
  $("#cat-table thead").addEventListener("click", (e) => {
    const th = e.target.closest("th[data-col]");
    if (!th) return;
    if (S.cat.col === th.dataset.col) S.cat.dir *= -1; else { S.cat.col = th.dataset.col; S.cat.dir = 1; }
    S.cat.page = 1;
    renderCatalogue();
  });
  $("#cat-body").addEventListener("click", (e) => {
    const tr = e.target.closest("tr[data-key]");
    if (tr) selectSand(tr.dataset.key);
  });
  $("#pager").addEventListener("click", (e) => {
    const b = e.target.closest("[data-page]");
    if (!b || b.disabled) return;
    S.cat.page = Number(b.dataset.page);
    renderCatalogue();
    $(".table-card").scrollIntoView({ block: "start" });
  });
  $$(".cont-sel").forEach((sel) => sel.addEventListener("change", (e) => {
    S.filters.continents = e.target.value && e.target.value !== "__multi" ? new Set([e.target.value]) : (e.target.value === "__multi" ? S.filters.continents : new Set());
    onFiltersChanged({ fit: false });
  }));
  $$(".clear-filters-btn").forEach((b) => b.addEventListener("click", clearFilters));

  $("#export-csv").addEventListener("click", () => {
    const esc2 = (v) => { const t = String(v ?? ""); return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const lines = [["ID", "Original ID", "Name", "Country", "Continent", "Lat", "Long", "Note"].join(",")];
    for (const s of catSorted()) lines.push([s.id, s.origId, s.name, s.unassigned ? "" : s.country, contLabelIn(s.continent, "en"), s.lat ?? "", s.lng ?? "", s.notes].map(esc2).join(","));
    downloadFile(`sands${filtersActive() ? "-filtered" : ""}.csv`, "\ufeff" + lines.join("\r\n"), "text/csv;charset=utf-8");
    toast(t("Exported {n} samples", { n: fmt(S.filtered.length) }));
  });
  $("#export-geojson").addEventListener("click", () => {
    const features = S.filtered.filter((s) => s.hasCoords).map((s) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [s.lng, s.lat] },
      properties: { id: s.id, original_id: s.origId, name: s.name, country: s.unassigned ? null : s.country, continent: contLabelIn(s.continent, "en"), note: s.notes }
    }));
    downloadFile(`sands${filtersActive() ? "-filtered" : ""}.geojson`, JSON.stringify({ type: "FeatureCollection", features }, null, 2), "application/geo+json");
    toast(t("Exported {n} mapped samples", { n: fmt(features.length) }));
  });
}

/* ==========================================================================
   Statistics view
   ========================================================================== */

function destroyCharts() {
  Object.values(S.charts).forEach((c) => c && c.destroy());
  S.charts = {};
}

function chartDefaults() {
  const fam = getComputedStyle(document.body).fontFamily;
  Chart.defaults.font.family = fam;
  Chart.defaults.font.size = 12;
  Chart.defaults.color = css("--ink-2");
  Chart.defaults.borderColor = css("--line");
}

const valueLabels = {
  id: "valueLabels",
  afterDatasetsDraw(chart) {
    const meta = chart.getDatasetMeta(0);
    if (!meta || !meta.data) return;
    const { ctx } = chart;
    const horiz = chart.options.indexAxis === "y";
    ctx.save();
    ctx.fillStyle = css("--ink-2");
    ctx.font = `600 11px ${Chart.defaults.font.family}`;
    ctx.textBaseline = "middle";
    meta.data.forEach((bar, i) => {
      const v = chart.data.datasets[0].data[i];
      if (!v) return;
      if (horiz) { ctx.textAlign = "left"; ctx.fillText(v, bar.x + 6, bar.y); }
      else { ctx.textAlign = "center"; ctx.fillText(v, bar.x, bar.y - 8); }
    });
    ctx.restore();
  }
};

function renderStats() {
  if (!S.loaded || !window.Chart) return;
  destroyCharts();
  chartDefaults();
  renderLedger();
  renderCoverage();
  renderContinentChart();
  renderContinentCountriesChart();
  renderCountriesChart();
  renderBandChart("lat");
  renderBandChart("lng");
  renderEdges();
  renderQuality();
}

function renderLedger() {
  const real = [...S.countries.values()].filter((c) => c.name !== UNASSIGNED);
  const top = [...real].sort((a, b) => b.sands.length - a.sands.length)[0];
  const contCount = [...S.continents.values()].filter((c) => c.countries.size).length;
  const items = [
    { v: fmt(S.all.length), l: t("Samples"), s: t("{n} on the map", { n: fmt(S.mapped.length) }) },
    { v: fmt(real.length), l: t("Countries and territories"), s: t("across {n} continents", { n: contCount }) },
    { v: top ? fmt(top.sands.length) : "–", l: top ? countryLabel(top.name) : t("Largest country"), s: t("is the most sampled country") },
    { v: fmt(S.counts.unassigned || 0), l: t("Waiting for details"), s: t("no country or coordinates yet") }
  ];
  $("#ledger").innerHTML = items.map((i) => `<div><div class="v">${esc(i.v)}</div><div class="l">${esc(i.l)}</div><div class="s">${esc(i.s)}</div></div>`).join("");
}

function renderCoverage() {
  const got = new Set();
  for (const c of S.countries.values()) {
    if (!c.iso) continue;
    const base = c.iso.split("-")[0].toUpperCase();
    if (SOVEREIGN.has(base)) got.add(base);
  }
  const missing = [...SOVEREIGN].filter((c) => !got.has(c));
  const dn = regionNames(LANG === "de" ? "de" : "en");
  const nm = (c) => { try { return dn ? dn.of(c) : c; } catch (_) { return c; } };
  const names = missing.map((c) => ({ c, n: nm(c) })).sort((a, b) => a.n.localeCompare(b.n, LANG));
  const pct = Math.round((got.size / TOTAL_COUNTRIES) * 100);

  $("#coverage").innerHTML = `
    <div class="cov-top">
      <h2>${esc(t("World coverage"))}</h2>
      <span class="cov-num"><strong>${got.size}</strong> ${esc(t("of {total} countries, {pct}%", { total: TOTAL_COUNTRIES, pct }))}</span>
    </div>
    <div class="progress" role="progressbar" aria-valuenow="${got.size}" aria-valuemin="0" aria-valuemax="${TOTAL_COUNTRIES}" aria-label="${esc(t("Countries collected"))}"><i style="width:${(got.size / TOTAL_COUNTRIES) * 100}%"></i></div>
    <p class="fine">${esc(t("Counts sovereign states only. Territories such as Greenland or the Faroe Islands appear under Countries but not in this total."))}</p>
    <details>
      <summary>${esc(t("{n} countries still to collect", { n: names.length }))}</summary>
      <div class="missing">${names.map((x) => `<span>${flagHtml(x.c.toLowerCase())}${esc(x.n)}</span>`).join("")}</div>
    </details>`;
}

function renderContinentChart() {
  const list = orderedContinents();
  S.charts.continent = new Chart($("#ch-continent"), {
    type: "doughnut",
    data: {
      labels: list.map((c) => contLabel(c.name)),
      datasets: [{ data: list.map((c) => c.count), backgroundColor: list.map((c) => contChartColor(c.name)), borderColor: css("--surface"), borderWidth: 3 }]
    },
    options: {
      responsive: true, maintainAspectRatio: false, cutout: "62%",
      plugins: { legend: { position: isMobile() ? "bottom" : "right", labels: { usePointStyle: true, boxWidth: 8, padding: isMobile() ? 10 : 14 } } },
      onClick: (_, els) => {
        if (!els.length) return;
        const c = list[els[0].index];
        S.filters = { q: "", continents: new Set([c.name]), country: "", status: "all" };
        navigate("explore");
      },
      onHover: (e, els) => { e.native.target.style.cursor = els.length ? "pointer" : "default"; }
    }
  });
}

function renderContinentCountriesChart() {
  const list = orderedContinents().filter((c) => c.countries.size).sort((a, b) => b.countries.size - a.countries.size);
  S.charts.contCountries = new Chart($("#ch-cont-countries"), {
    type: "bar",
    data: {
      labels: list.map((c) => contLabel(c.name)),
      datasets: [{ data: list.map((c) => c.countries.size), backgroundColor: list.map((c) => contChartColor(c.name)), borderRadius: 4, maxBarThickness: 56 }]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      layout: { padding: { top: 18 } },
      plugins: { legend: { display: false } },
      scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { precision: 0 }, grace: "8%" } }
    },
    plugins: [valueLabels]
  });
}

function renderCountriesChart() {
  const mode = S.countryChartMode;
  let list = [...S.countries.values()].filter((c) => c.name !== UNASSIGNED);
  const byName = (a, b) => countryLabel(a.name).localeCompare(countryLabel(b.name), LANG);
  if (mode === "alpha") list.sort(byName);
  else list.sort((a, b) => b.sands.length - a.sands.length || byName(a, b));
  if (mode === "top") list = list.slice(0, 15);

  const box = $("#ch-countries-box");
  box.style.height = `${Math.max(320, list.length * 26 + 40)}px`;
  if (S.charts.countries) S.charts.countries.destroy();
  S.charts.countries = new Chart($("#ch-countries"), {
    type: "bar",
    data: {
      labels: list.map((c) => countryLabel(c.name)),
      datasets: [{ data: list.map((c) => c.sands.length), backgroundColor: list.map((c) => contChartColor(c.continent)), borderRadius: 3, barPercentage: 0.78 }]
    },
    options: {
      indexAxis: "y", responsive: true, maintainAspectRatio: false,
      layout: { padding: { right: 36 } },
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => t("{n} samples", { n: fmt(ctx.parsed.x) }) } } },
      scales: {
        x: { beginAtZero: true, ticks: { precision: 0, maxTicksLimit: isMobile() ? 5 : 11 } },
        y: { grid: { display: false }, ticks: { autoSkip: false, font: { size: isMobile() ? 10 : 12 },
          // long names would eat the width of a phone screen; the tooltip still shows the full name
          callback(v) { const l = this.getLabelForValue(v); return isMobile() && l.length > 15 ? l.slice(0, 14) + "…" : l; } } }
      },
      onClick: (_, els) => { if (els.length) showCountryOnMap(list[els[0].index].name); },
      onHover: (e, els) => { e.native.target.style.cursor = els.length ? "pointer" : "default"; }
    },
    plugins: [valueLabels]
  });
}

function renderBandChart(axis) {
  const isLat = axis === "lat";
  const lo = isLat ? -90 : -180, hi = isLat ? 90 : 180;
  const dirs = compass();
  const pos = isLat ? dirs.N : dirs.E, neg = isLat ? dirs.S : dirs.W;
  const lab = (v) => (v === 0 ? "0°" : `${Math.abs(v)}°${v < 0 ? neg : pos}`);
  const bands = [];
  for (let d = lo; d < hi; d += 10) bands.push({ from: d, to: d + 10, n: 0 });
  for (const s of S.mapped) {
    const v = isLat ? s.lat : s.lng;
    const b = bands.find((x) => v >= x.from && (v < x.to || (x.to === hi && v <= hi)));
    if (b) b.n++;
  }
  S.charts[axis] = new Chart($(isLat ? "#ch-lat" : "#ch-lng"), {
    type: "bar",
    data: {
      labels: bands.map((b) => lab(b.from)),
      datasets: [{ data: bands.map((b) => b.n), backgroundColor: css(isLat ? "--sand" : "--chart-2"), borderRadius: 3, barPercentage: 0.9, categoryPercentage: 0.95 }]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      layout: { padding: { top: 16 } },
      plugins: { legend: { display: false }, tooltip: { callbacks: { title: (items) => { const b = bands[items[0].dataIndex]; return t("{a} to {b}", { a: lab(b.from), b: lab(b.to) }); }, label: (c) => t("{n} samples", { n: fmt(c.parsed.y) }) } } },
      scales: { x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: isMobile() ? 6 : 10 } }, y: { beginAtZero: true, ticks: { precision: 0 }, grace: "6%" } }
    },
    plugins: [valueLabels]
  });
}

function renderEdges() {
  const pool = S.mapped.filter((s) => !s.suggest); // leave out points that look like typos
  if (!pool.length) { $("#edges").innerHTML = ""; return; }
  const by = (fn, dir) => pool.reduce((a, b) => (dir * (fn(b) - fn(a)) > 0 ? b : a));
  const rows = [
    [t("Northernmost"), by((s) => s.lat, 1), "lat"],
    [t("Southernmost"), by((s) => s.lat, -1), "lat"],
    [t("Easternmost"), by((s) => s.lng, 1), "lng"],
    [t("Westernmost"), by((s) => s.lng, -1), "lng"]
  ];
  $("#edges").innerHTML = rows.map(([dir, s, kind]) => {
    const val = kind === "lat" ? fmtLat(s.lat) : fmtLng(s.lng);
    return `<li><button class="edge" data-key="${esc(s.key)}"><span class="dir">${esc(dir)}</span><span class="what"><strong>${esc(sandName(s))}</strong><span>${esc(sandCountry(s))}, ${val}</span></span>${icon("chevR")}</button></li>`;
  }).join("");
}

function renderQuality() {
  const rows = [
    ["unassigned", "Country not set", "Rows waiting for a country, continent and coordinates."],
    ["unmapped", "No usable coordinates", "These samples can’t appear on the map."],
    ["outlier", "Location looks off", "Far from every other sample in its country, so the coordinates may have a typo."],
    ["invalid", "Invalid coordinates", "Something is entered, but it isn’t a valid latitude and longitude."],
    ["noalpha3", "ID has no Alpha-3 match", "The ID prefix couldn’t be converted to an Alpha-3 code, so the original ID is shown."],
    ["dup", "Duplicate IDs", "The same ID appears on more than one row."],
    ["missing", "Marked as missing sand", "Notes containing “FEHLT”."]
  ];
  $("#quality").innerHTML = rows.filter(([st]) => st !== "noalpha3" || S.counts.noalpha3 > 0).map(([st, title, desc]) => {
    const n = S.counts[st] || 0;
    return `<li><span class="qn ${n ? "" : "ok"}">${fmt(n)}</span><span class="what"><strong>${esc(t(title))}</strong><span>${esc(t(desc))}</span></span>${n ? `<button class="pill-btn" data-status="${st}">${esc(t("View"))}</button>` : ""}</li>`;
  }).join("");
}

function bindStats() {
  $("#country-chart-seg").addEventListener("click", (e) => {
    const b = e.target.closest("[data-mode]");
    if (!b) return;
    S.countryChartMode = b.dataset.mode;
    $$("#country-chart-seg button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    chartDefaults();
    renderCountriesChart();
  });
  $("#edges").addEventListener("click", (e) => {
    const b = e.target.closest("[data-key]");
    if (b) selectSand(b.dataset.key);
  });
  $("#quality").addEventListener("click", (e) => {
    const b = e.target.closest("[data-status]");
    if (!b) return;
    S.filters = { q: "", continents: new Set(), country: "", status: b.dataset.status };
    navigate("catalogue");
  });
}

/* ==========================================================================
   Routing (hash based, so links are shareable on GitHub Pages)
   ========================================================================== */

const VIEWS = ["explore", "countries", "catalogue", "stats", "distance", "review", "labels"];

function stateToHash() {
  const p = new URLSearchParams();
  const f = S.filters;
  if (f.q.trim()) p.set("q", f.q.trim());
  if (f.continents.size) p.set("continent", [...f.continents].join("|"));
  if (f.country) p.set("country", f.country);
  if (f.status !== "all") p.set("status", f.status);
  if (S.selectedKey && S.view === "explore") p.set("sand", S.selectedKey);
  const qs = p.toString();
  return `#/${S.view}${qs ? "?" + qs : ""}`;
}

function hashToState() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, qs = ""] = raw.split("?");
  S.view = VIEWS.includes(path) ? path : "explore";
  const p = new URLSearchParams(qs);
  S.filters = {
    q: p.get("q") || "",
    continents: new Set((p.get("continent") || "").split("|").filter((c) => c && S.continents.has(c))),
    country: S.countries.has(p.get("country")) ? p.get("country") : "",
    status: Object.keys(STATUS_LABELS).includes(p.get("status")) ? p.get("status") : "all"
  };
  const sand = p.get("sand");
  const found = sand ? (S.byKey.get(sand) || S.byId.get(sand.toLowerCase())) : null;
  S.selectedKey = found ? found.key : null;
}

function syncHash(push = false) {
  if (!S.loaded) return;
  const h = stateToHash();
  if (h === location.hash) return;
  S.hashLock = h;
  if (push) history.pushState(null, "", h); else history.replaceState(null, "", h);
}

function navigate(view) {
  S.view = view;
  if (view !== "explore") S.selectedKey = null;
  S.needFit = view === "explore" && !S.selectedKey;
  applyAll();
  syncHash(true);
}

function applyView() {
  const v = S.view;
  document.body.dataset.view = v;
  $$(".view").forEach((el) => (el.hidden = el.id !== `view-${v}`));
  $$(".tabs a").forEach((a) => (a.dataset.view === v ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  if (v !== "explore" && Tools.mode) Tools.setMode(null);
  const bar = $(".tabs"), act = $(".tabs a[aria-current]");
  if (bar && act && bar.scrollWidth > bar.clientWidth) bar.scrollTo({ left: act.offsetLeft - (bar.clientWidth - act.offsetWidth) / 2, behavior: "smooth" });
  if (!S.loaded) return;

  if (v === "explore") {
    ensureMap();
    requestAnimationFrame(() => {
      if (S.map) {
        S.map.invalidateSize();
        if (S.needFit) fitToResults();
      }
    });
  }
  if (v === "countries") renderCountries();
  if (v === "catalogue") renderCatalogue();
  if (v === "stats") renderStats();
  if (v === "distance") Home.renderPage();
  if (v === "review") Review.render();
  if (v === "labels") Labels.render();
  if (v !== "explore") window.scrollTo(0, 0);
}

/** Re-render everything from state (initial load, hash change, navigation) */
function applyAll() {
  S.listShown = LIST_CHUNK;
  applyFilters();
  syncFilterUI();
  renderList();
  renderResultMeta();
  applyView();
  updateMarkers();

  if (S.selectedKey) {
    const s = S.byKey.get(S.selectedKey);
    showDrawer(s);
    placeSelection(s);
    markActiveItem();
  } else {
    const d = $("#drawer");
    d.hidden = true; d.innerHTML = "";
    $("#view-explore").dataset.drawer = "closed";
    placeSelection(null);
  }
}

/** Re-run the data build from the stored rows, e.g. after a correction, without losing the current view */
function rebuildFromRaw() {
  buildDataset(S.rawRows, S.iso);
  renderHeaderSub();
  populateFilterMenus();
  applyFilters();
  syncFilterUI();
  renderList();
  renderResultMeta();
  updateMarkers();
  const sel = S.byKey.get(S.selectedKey);
  if (sel) { showDrawer(sel); placeSelection(sel); } else if (S.selectedKey) closeDrawer();
  Home.updateSortOption();
  Home.refreshMap();
  Tools.onDataChanged();
}

function afterDataReady() {
  renderHeaderSub();
  populateFilterMenus();
  hashToState();
  S.needFit = S.view === "explore" && filtersActive() && !S.selectedKey;
  applyAll();
  const sel = S.byKey.get(S.selectedKey);
  if (sel && sel.hasCoords) setTimeout(() => flyToSand(sel), 400);
  Tools.maybeDaily();
}

function setLoadingFailed() {
  renderHeaderSub();
  $("#list").innerHTML = `<li class="empty-state"><strong>${esc(t("No data loaded"))}</strong><span>${esc(t("See the message above for details."))}</span></li>`;
}

function showStatus(content, isError = false) {
  const bar = $("#status-bar");
  S.statusFn = typeof content === "function" ? content : () => content;
  bar.innerHTML = S.statusFn();
  bar.classList.toggle("error", isError);
  bar.hidden = false;
}
function hideStatus() { $("#status-bar").hidden = true; S.statusFn = null; }

/* ==========================================================================
   Theme
   ========================================================================== */

function setTheme(t, persist = true) {
  document.documentElement.dataset.theme = t;
  if (persist) { try { localStorage.setItem("sandarchive.theme", t); } catch (_) {} }
  $("#btn-theme").innerHTML = icon(t === "dark" ? "sun" : "moon");
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.content = t === "dark" ? "#111d24" : "#fbfbf8";
  if (S.base === "clean") setBasemap();
  if (S.loaded && S.view === "stats") renderStats();
}

/* ==========================================================================
   Language
   ========================================================================== */

/* Containers that JavaScript fills in itself; they are re-rendered through t() instead of being walked */
const DYNAMIC = "#list, #drawer, #country-grid, #cat-body, #pager, #ledger, #coverage, #edges, #quality, #chips, #legend, #letters, " +
  "#footer-source, #header-subtitle, #countries-lede, #cat-lede, #result-meta, #status-bar, #toast, #map, " +
  "select[data-f], .cont-sel, #cv-continent, #cat-table thead th[data-col], #distance-root, #review-root, #labels-root, #print-sheet, #radius-panel, #compare-panel, #tour-card, #share-dialog";

/** Translate the static HTML in place. Original English is remembered, so switching back is lossless. */
function translateStatic() {
  const attrs = ["placeholder", "aria-label", "title"];
  document.querySelectorAll("body *").forEach((el) => {
    if (el.matches("script, style") || (el.parentElement && el.parentElement.closest(DYNAMIC))) return;
    for (const a of attrs) {
      if (!el.hasAttribute(a)) continue;
      el.__en = el.__en || {};
      if (!(a in el.__en)) el.__en[a] = el.getAttribute(a);
      el.setAttribute(a, t(el.__en[a]));
    }
  });
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      const el = n.parentElement;
      if (!el || el.closest("script, style") || el.closest(DYNAMIC)) return NodeFilter.FILTER_REJECT;
      return n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    }
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    if (n.__en === undefined) n.__en = n.nodeValue;
    const key = n.__en.trim();
    n.nodeValue = n.__en.replace(key, () => t(key));
  }
  const meta = document.querySelector('meta[name="description"]');
  if (meta) {
    if (meta.__en === undefined) meta.__en = meta.content;
    meta.content = t(meta.__en);
  }
}

function setLang(lang, { persist = true } = {}) {
  LANG = lang === "de" ? "de" : "en";
  document.documentElement.lang = LANG === "de" ? "de" : "en-GB";
  if (persist) { try { localStorage.setItem("sandarchive.lang", LANG); } catch (_) {} }
  const sel = $("#lang-select");
  if (sel) sel.value = LANG;
  translateStatic();
  labelZoomButtons();
  renderHeaderSub();
  renderFooter();
  if (S.statusFn && !$("#status-bar").hidden) $("#status-bar").innerHTML = S.statusFn();
  if (S.loaded) refreshLanguage();
}

/** Re-render everything that contains words, names or numbers */
function refreshLanguage() {
  sortCountryList();
  populateFilterMenus();
  applyFilters();
  syncFilterUI();
  renderList();
  renderResultMeta();
  if (S.view === "countries") renderCountries();
  if (S.view === "catalogue") renderCatalogue();
  if (S.view === "stats") renderStats();
  if (S.view === "distance") Home.renderPage();
  if (S.view === "review") Review.render();
  if (S.view === "labels") Labels.render();
  Home.updateSortOption();
  Tools.refreshLanguage();
  const sel = S.byKey.get(S.selectedKey);
  if (sel) showDrawer(sel);
}

function detectLang() {
  try { const l = localStorage.getItem("sandarchive.lang"); if (l === "de" || l === "en") return l; } catch (_) {}
  return /^de\b/i.test(navigator.language || "") ? "de" : "en";
}

/* ==========================================================================
   Wiring
   ========================================================================== */

function bindGlobal() {
  // Generic filter controls (search boxes and selects in Explore and Catalogue)
  const onQ = debounce(() => onFiltersChanged({ fit: true }), 160);
  $$("[data-f]").forEach((el) => {
    const k = el.dataset.f;
    if (k === "q") {
      el.addEventListener("input", () => { S.filters.q = el.value; $$('[data-f="q"]').forEach((o) => { if (o !== el) o.value = el.value; }); onQ(); });
    } else {
      el.addEventListener("change", () => { S.filters[k] = el.value; onFiltersChanged({ fit: k === "country" || S.view === "explore" }); });
    }
  });

  $("#chips").addEventListener("click", (e) => {
    const b = e.target.closest("[data-cont]");
    if (!b) return;
    const set = S.filters.continents;
    set.has(b.dataset.cont) ? set.delete(b.dataset.cont) : set.add(b.dataset.cont);
    onFiltersChanged();
  });
  $("#clear-filters").addEventListener("click", clearFilters);
  $("#sort-explore").addEventListener("change", (e) => { S.sort = e.target.value; onFiltersChanged({ fit: false }); });

  $(".panetoggle").addEventListener("click", (e) => { const b = e.target.closest("[data-pane]"); if (b) setPane(b.dataset.pane); });

  $("#lang-select").addEventListener("change", (e) => setLang(e.target.value));
  $("#btn-random").innerHTML = icon("shuffle");
  $("#btn-random").addEventListener("click", randomSand);
  $("#btn-fit").innerHTML = icon("fit");
  $("#btn-theme").addEventListener("click", () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));
  $$("[data-icon]").forEach((el) => (el.innerHTML = icon(el.dataset.icon)));

  $("#file-input").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => ingest(ev.target.result, file.name, { local: true });
    reader.readAsArrayBuffer(file);
    e.target.value = "";
  });
  $("#btn-upload").addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("#file-input").click(); } });

  window.addEventListener("hashchange", () => {
    if (!S.loaded || location.hash === S.hashLock) return;
    hashToState();
    S.needFit = S.view === "explore" && !S.selectedKey;
    applyAll();
    const sel = S.byKey.get(S.selectedKey);
    if (sel && sel.hasCoords) setTimeout(() => flyToSand(sel), 150);
  });

  // Tabs keep your current filters; the logo starts fresh
  $$(".tabs a").forEach((a) => a.addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    if (S.loaded) navigate(a.dataset.view);
  }));
  $("#brand-home").addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    if (!S.loaded) return;
    S.filters = { q: "", continents: new Set(), country: "", status: "all" };
    S.selectedKey = null;
    navigate("explore");
  });

  document.addEventListener("keydown", (e) => {
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName);
    if (e.key === "Escape") {
      if (typing) { document.activeElement.blur(); return; }
      if (Tools.onEscape()) return;
      if (S.selectedKey) closeDrawer();
    } else if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (e.key === "/") {
        const el = S.view === "catalogue" ? $("#q-cat") : S.view === "explore" ? $("#q-explore") : S.view === "countries" ? $("#cv-q") : S.view === "labels" ? $("#q-labels") : S.view === "review" ? $("#rv-q") : S.view === "distance" ? $("#home-q") : null;
        if (el) { e.preventDefault(); if (isMobile() && S.view === "explore") setPane("list"); el.focus(); el.select(); }
      } else if (e.key === "r" || e.key === "R") randomSand();
    }
  });
}

document.addEventListener("DOMContentLoaded", () => {
  try { const b = localStorage.getItem("sandarchive.base"); if (b && ["clean", "terrain"].includes(b)) S.base = b; } catch (_) {}
  setTheme(document.documentElement.dataset.theme || "light", false);
  LANG = detectLang();

  bindGlobal();
  bindList();
  bindMapControls();
  bindDrawer();
  bindCountries();
  bindCatalogue();
  bindStats();
  Home.bind();
  Review.bind();
  Labels.bind();
  Tools.bind();

  // Show the right view right away; data fills in when it arrives
  const first = location.hash.replace(/^#\/?/, "").split("?")[0];
  S.view = VIEWS.includes(first) ? first : "explore";
  applyView();
  setLang(LANG, { persist: false });
  $("#list").innerHTML = '<li class="skeleton"></li>'.repeat(9);
  load();
});
