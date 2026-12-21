/**
 * Review
 * ---------------------------------------------------------------------------
 * A work queue for suspicious or incomplete rows. Fixes are stored in this
 * browser (localStorage), applied on top of the spreadsheet while viewing the
 * site, and can be exported as a CSV or as a corrected .xlsx, which leaves the
 * published data file untouched until you replace it yourself.
 */
"use strict";

const REVIEW_CATS = [
  ["outlier", "Location looks off", (s) => s.outlier],
  ["invalid", "Invalid coordinates", (s) => s.badCoords],
  ["nocoords", "No coordinates yet", (s) => !s.hasCoords && !s.badCoords],
  ["unassigned", "Country not set", (s) => s.unassigned],
  ["dup", "Duplicate IDs", (s) => s.dupId],
  ["missing", "Marked as missing sand", (s) => s.noSand],
  ["noalpha3", "ID has no Alpha-3 match", (s) => s.idUnconverted]
];
const SUBREGIONS = new Set(["dubai", "tasmania", "england", "scotland", "wales"]);
const RV_CHUNK = 150;

const Review = {
  state: { mode: "todo", cat: "outlier", q: "", key: null, shown: RV_CHUNK },
  map: null,
  pin: null,

  /* ---------- queue data ---------- */

  todoList(cat) {
    const test = REVIEW_CATS.find((c) => c[0] === cat)[2];
    return S.all.filter((s) => test(s) && !s.dismissed);
  },
  anyTodoCount() {
    const tests = REVIEW_CATS.map((c) => c[2]);
    return S.all.filter((s) => !s.dismissed && tests.some((f) => f(s))).length;
  },
  doneEntries() {
    return Object.entries(S.corrections).map(([key, c]) => ({ key, c, s: S.byKey.get(key) || null }));
  },

  summary(c) {
    const parts = [];
    if (c.hidden) parts.push(t("Hidden from the site"));
    if (c.lat != null && c.lng != null) parts.push(t("Moved to {coords}", { coords: `${Number(c.lat).toFixed(4)}, ${Number(c.lng).toFixed(4)}` }));
    if (c.country) parts.push(t("Country set to {c}", { c: countryLabel(c.country) }));
    if (c.continent) parts.push(t("Continent set to {c}", { c: contLabel(c.continent) }));
    if (!parts.length && c.dismissed) parts.push(t("Marked as reviewed"));
    return parts.join("; ");
  },

  /* ---------- page ---------- */

  render() {
    const root = $("#review-root");
    if (!root || !S.loaded) return;
    if (S.isLocal) {
      root.innerHTML = `<div class="empty-state big"><strong>${esc(t("Review isn’t available for a local preview"))}</strong><span>${esc(t("Corrections belong to the published data file. Reload the page to go back to it."))}</span></div>`;
      return;
    }
    const st = Review.state;
    if (!st.key && st.mode === "todo") { const first = Review.todoList(st.cat)[0]; if (first) st.key = first.key; }
    const nDone = Object.keys(S.corrections).length;
    const nTodo = Review.anyTodoCount();

    root.innerHTML = `
      <div class="card rv-bar">
        <div class="rv-progress"><strong>${fmt(nTodo)}</strong> ${esc(t("samples still need a look"))} <span class="sep">·</span> <strong>${fmt(nDone)}</strong> ${esc(t("reviewed or corrected"))}</div>
        <label class="check"><input type="checkbox" id="rv-apply" ${S.useCorrections ? "checked" : ""} /><span>${esc(t("Apply my corrections on this site"))}</span></label>
        <div class="rv-bar-actions">
          <button class="btn" id="rv-export-csv" ${nDone ? "" : "disabled"}>${icon("download")}${esc(t("Corrections (CSV)"))}</button>
          <button class="btn primary" id="rv-export-xlsx" ${nDone ? "" : "disabled"}>${icon("download")}${esc(t("Corrected spreadsheet (.xlsx)"))}</button>
          <button class="btn" id="rv-clear" ${nDone ? "" : "disabled"}>${icon("trash")}${esc(t("Clear all"))}</button>
        </div>
        <p class="fine">${esc(t("Your fixes are saved in this browser only. Download the corrected spreadsheet and replace data/sands.xlsx in your repository to make them permanent, then clear them here."))}</p>
      </div>
      <div class="rv-grid">
        <aside class="card rv-side">
          <div class="seg" id="rv-mode" role="group">
            <button data-mode="todo" aria-pressed="${st.mode === "todo"}">${esc(t("To review"))}</button>
            <button data-mode="done" aria-pressed="${st.mode === "done"}">${esc(t("Done"))} (${fmt(nDone)})</button>
          </div>
          <div class="chips" id="rv-cats"></div>
          <label class="search compact">${icon("search")}<input id="rv-q" type="search" value="${esc(st.q)}" placeholder="${esc(t("Filter this list"))}" aria-label="${esc(t("Filter this list"))}" /></label>
          <ol class="rv-list" id="rv-queue"></ol>
        </aside>
        <section class="card rv-editor" id="rv-editor"></section>
      </div>`;
    Review.renderQueue();
    Review.renderEditor();
  },

  renderQueue() {
    const st = Review.state;
    const cats = $("#rv-cats"), ol = $("#rv-queue");
    if (!cats || !ol) return;
    $$("#rv-mode button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === st.mode)));
    const nq = norm(st.q).trim();

    if (st.mode === "todo") {
      cats.hidden = false;
      cats.innerHTML = REVIEW_CATS.map(([k, label]) => {
        const n = Review.todoList(k).length;
        return `<button class="chip" data-cat="${k}" aria-pressed="${st.cat === k}">${esc(t(label))}<span class="n">${fmt(n)}</span></button>`;
      }).join("");
      let list = Review.todoList(st.cat);
      if (nq) list = list.filter((s) => s.hay.includes(nq));
      const slice = list.slice(0, st.shown);
      ol.innerHTML = slice.length
        ? slice.map((s) => Review.itemHtml(s)).join("") + (list.length > slice.length ? `<li class="more"><button class="btn" id="rv-more">${esc(t("Show {n} more ({m} left)", { n: Math.min(RV_CHUNK, list.length - slice.length), m: fmt(list.length - slice.length) }))}</button></li>` : "")
        : `<li class="empty-state"><strong>${esc(t("All clear"))}</strong><span>${esc(t("Nothing left to review in this group."))}</span></li>`;
    } else {
      cats.hidden = true;
      let list = Review.doneEntries();
      if (nq) list = list.filter((e) => norm(`${e.s ? e.s.hay : e.c.label || e.key}`).includes(nq));
      ol.innerHTML = list.length
        ? list.map((e) => Review.doneItemHtml(e)).join("")
        : `<li class="empty-state"><strong>${esc(t("Nothing here yet"))}</strong><span>${esc(t("Corrections and reviewed samples will show up here."))}</span></li>`;
    }
  },

  itemHtml(s) {
    const issue = s.issues.find((i) => i.k !== "noCoords" || !s.unassigned);
    return `<li><button class="rv-item${s.key === Review.state.key ? " is-active" : ""}" data-rv="${esc(s.key)}">
      <span class="tag${s.id ? "" : " empty"}">${esc(s.id || t("no ID"))}</span>
      <span class="item-main"><span class="item-name">${esc(sandName(s))}</span>
      <span class="item-sub"><span>${esc(sandCountry(s))}</span></span></span>
      ${s.corrected ? `<span class="item-flag" title="${esc(t("Corrected"))}">${icon("check")}</span>` : ""}
    </button></li>`;
  },

  doneItemHtml({ key, c, s }) {
    const name = s ? sandName(s) : c.label || key;
    return `<li class="rv-done"><button class="rv-item${key === Review.state.key ? " is-active" : ""}" data-rv="${esc(key)}" ${s ? "" : "disabled"}>
      <span class="tag${s && s.id ? "" : " empty"}">${esc(s ? s.id : key)}</span>
      <span class="item-main"><span class="item-name">${esc(name)}</span><span class="item-sub"><span>${esc(Review.summary(c))}</span></span></span>
    </button><button class="icon-btn" data-undo="${esc(key)}" title="${esc(t("Undo this correction"))}" aria-label="${esc(t("Undo this correction"))}">${icon("undo")}</button></li>`;
  },

  /* ---------- editor ---------- */

  countryOptions() {
    const out = new Map();
    for (const c of S.countries.values()) if (c.name !== UNASSIGNED) out.set(normName(c.name), c.name);
    const taken = new Set([...S.countries.values()].filter((c) => c.iso && !SUBREGIONS.has(normName(c.name))).map((c) => c.iso.split("-")[0]));
    const dn = regionNames("en");
    if (dn) for (const code of [...SOVEREIGN, ...TERRITORIES]) {
      if (taken.has(code.toLowerCase())) continue;
      let nm; try { nm = dn.of(code); } catch (_) { continue; }
      if (nm && !out.has(normName(nm))) out.set(normName(nm), nm);
    }
    return [...out.values()].map((v) => ({ value: v, label: countryLabel(v) })).sort((a, b) => a.label.localeCompare(b.label, LANG));
  },

  continentOptions() {
    const names = [...S.continents.keys()].filter((c) => c !== UNASSIGNED);
    for (const [k, nm] of [["europe", "Europe"], ["america", "America"], ["asia", "Asia"], ["africa", "Africa"], ["oceania", "Oceania"]]) {
      if (!names.some((n) => contKey(n) === k)) names.push(nm);
    }
    return names.map((n) => ({ value: n, label: contLabel(n) }));
  },

  /** Country suggested by the Alpha-3 prefix of the ID, for rows that have no country yet */
  countryFromId(s) {
    if (!s.unassigned || !S.iso) return null;
    const a3 = (s.id.split(" ")[0] || "").toUpperCase();
    if (!/^[A-Z]{3}$/.test(a3)) return null;
    const a2 = [...S.iso.byA2.entries()].find(([, v]) => v === a3);
    if (!a2) return null;
    const existing = [...S.countries.values()].find((c) => c.name !== UNASSIGNED && c.iso && c.iso.split("-")[0] === a2[0].toLowerCase() && !SUBREGIONS.has(normName(c.name)));
    if (existing) return existing.name;
    const dn = regionNames("en");
    try { return dn ? dn.of(a2[0]) : null; } catch (_) { return null; }
  },

  continentNear(lat, lng, self) {
    const near = S.mapped.filter((o) => o !== self && o.continent !== UNASSIGNED)
      .map((o) => [o, haversine({ lat, lng }, o)]).sort((a, b) => a[1] - b[1]).slice(0, 5);
    const tally = new Map();
    for (const [o] of near) tally.set(o.continent, (tally.get(o.continent) || 0) + 1);
    return [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
  },

  renderEditor() {
    const box = $("#rv-editor");
    if (!box) return;
    const s = S.byKey.get(Review.state.key);
    if (Review.map) { Review.map.remove(); Review.map = null; Review.pin = null; }
    if (!s) {
      box.innerHTML = `<div class="empty-state"><strong>${esc(t("Pick a sample"))}</strong><span>${esc(t("Choose a sample from the list to check it, fix its location or country, or mark it as reviewed."))}</span></div>`;
      return;
    }
    const c = S.countries.get(s.country);
    const corr = S.corrections[s.key];
    const countries = Review.countryOptions(), conts = Review.continentOptions();
    const curCountry = s.unassigned ? "" : s.country;
    const issues = s.issues.filter((i) => !(i.k === "noCoords" && s.unassigned));
    const fromId = Review.countryFromId(s);
    const twins = s.dupId ? S.all.filter((o) => o !== s && o.id === s.id) : [];

    box.innerHTML = `
      <div class="rv-head">
        <span class="tag big${s.id ? "" : " empty"}">${esc(s.id || t("no ID"))}</span>
        <div class="grow"><h2>${esc(sandName(s))}</h2>
          <div class="d-where"><span class="country">${flagHtml(c && c.iso)}${esc(sandCountry(s))}</span><span class="cont"><i class="dot" style="--c:${contColor(s.continent)}"></i>${esc(contLabel(s.continent))}</span></div>
        </div>
        <button class="btn" data-rv-explore="${esc(s.key)}">${icon("mapi")}${esc(t("Open on map"))}</button>
      </div>
      ${s.notes ? `<p class="d-note">${esc(s.notes)}</p>` : ""}
      ${issues.length ? `<ul class="d-issues">${issues.map((i) => `<li>${icon("alert")}<span>${esc(issueText(i))}</span></li>`).join("")}</ul>` : ""}
      ${s.suggest ? `<div class="d-fix"><h3>${esc(t("Possible fix"))}</h3><p>${t("{why}. Try {coords}, which is {dist} from the nearest other sample.", { why: esc(fixText(s.suggest.why)), coords: `<strong>${s.suggest.lat.toFixed(4)}, ${s.suggest.lng.toFixed(4)}</strong>`, dist: fmtKm(s.suggest.km) })}</p><button class="btn" id="rv-use-suggest">${esc(t("Use this location"))}</button></div>` : ""}
      ${fromId ? `<div class="d-fix"><h3>${esc(t("Country from the ID"))}</h3><p>${esc(t("The ID prefix points to {c}.", { c: countryLabel(fromId) }))}</p><button class="btn" id="rv-use-country" data-country="${esc(fromId)}">${esc(t("Use {c}", { c: countryLabel(fromId) }))}</button></div>` : ""}
      <div class="rv-form">
        <label><span>${esc(t("Latitude"))}</span><input id="rv-lat" inputmode="decimal" autocomplete="off" value="${s.hasCoords ? s.lat : ""}" placeholder="48.2487" /></label>
        <label><span>${esc(t("Longitude"))}</span><input id="rv-lng" inputmode="decimal" autocomplete="off" value="${s.hasCoords ? s.lng : ""}" placeholder="13.0095" /></label>
        <label><span>${esc(t("Country"))}</span><select id="rv-country"><option value="">${esc(t("Not set"))}</option>${countries.map((o) => `<option value="${esc(o.value)}" ${o.value === curCountry ? "selected" : ""}>${esc(o.label)}</option>`).join("")}</select></label>
        <label><span>${esc(t("Continent"))}</span><select id="rv-cont"><option value="">${esc(t("Not set"))}</option>${conts.map((o) => `<option value="${esc(o.value)}" ${o.value === s.continent ? "selected" : ""}>${esc(o.label)}</option>`).join("")}</select></label>
      </div>
      <div id="rv-map" class="rv-map" aria-label="${esc(t("Map for placing the sample"))}"></div>
      <p class="fine">${esc(t("Click the map or drag the pin to set the location. Grey dots are other samples from the same country."))}</p>
      ${twins.length ? `<div class="rv-twins"><h3>${esc(t("Other rows with this ID"))}</h3><ul class="nearby">${twins.map((o) => `<li><button data-rv="${esc(o.key)}"><span class="tag">${esc(o.id)}</span><span class="nm">${esc(sandName(o))}</span><span class="km">${o.hasCoords ? `${o.lat.toFixed(3)}, ${o.lng.toFixed(3)}` : "–"}</span></button></li>`).join("")}</ul></div>` : ""}
      ${corr && (corr.lat != null || corr.country || corr.continent) ? `<p class="fine">${esc(t("Original in the spreadsheet: {v}", { v: `${s.orig.lat === "" ? "–" : s.orig.lat}, ${s.orig.lng === "" ? "–" : s.orig.lng}, ${s.orig.country || "–"}` }))}</p>` : ""}
      <div class="rv-actions">
        <button class="btn primary" id="rv-save">${icon("check")}${esc(t("Save correction"))}</button>
        <button class="btn" id="rv-dismiss">${esc(t("Mark as reviewed"))}</button>
        ${s.dupId ? `<button class="btn" id="rv-hide">${icon("eyeoff")}${esc(t("Hide this row"))}</button>` : ""}
        ${corr ? `<button class="btn" id="rv-revert">${icon("undo")}${esc(t("Revert"))}</button>` : ""}
      </div>`;
    Review.initMap(s);
  },

  initMap(s) {
    const el = $("#rv-map");
    if (!el || !window.L) return;
    const map = Review.map = L.map(el, { worldCopyJump: true, minZoom: 1, maxZoom: 18 });
    const base = BASEMAPS.clean;
    L.tileLayer(base.url, { attribution: base.attr, maxZoom: 19, className: base.cls }).addTo(map);

    const c = S.countries.get(s.country);
    const mates = c && !s.unassigned ? c.sands.filter((o) => o !== s && o.hasCoords) : [];
    const pts = [];
    for (const o of mates.slice(0, 400)) {
      L.circleMarker([o.lat, o.lng], { radius: 3.5, weight: 1, color: "#fff", fillColor: "#8a96a0", fillOpacity: 0.9, interactive: false }).addTo(map);
      pts.push([o.lat, o.lng]);
    }
    if (s.hasCoords) {
      L.circleMarker([s.lat, s.lng], { radius: 9, weight: 3, color: css("--accent"), fill: false, interactive: false }).addTo(map);
      pts.push([s.lat, s.lng]);
    }
    if (s.suggest) {
      L.circleMarker([s.suggest.lat, s.suggest.lng], { radius: 10, weight: 2.5, color: css("--accent"), dashArray: "4 4", fillColor: "#fff", fillOpacity: 0.85, interactive: false }).addTo(map);
      pts.push([s.suggest.lat, s.suggest.lng]);
    }
    if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 9 });
    else if (pts.length === 1) map.setView(pts[0], 7);
    else map.setView([25, 10], 2);

    Review.placePin(s.hasCoords ? [s.lat, s.lng] : null);
    map.on("click", (e) => Review.setLatLng(e.latlng.lat, e.latlng.lng, true));
    setTimeout(() => map.invalidateSize(), 50);
  },

  placePin(ll) {
    if (!Review.map) return;
    if (!ll) { if (Review.pin) { Review.map.removeLayer(Review.pin); Review.pin = null; } return; }
    if (Review.pin) { Review.pin.setLatLng(ll); return; }
    Review.pin = L.marker(ll, {
      draggable: true, keyboard: false,
      icon: L.divIcon({ className: "", html: '<div class="rv-pin"></div>', iconSize: [22, 22], iconAnchor: [11, 11] })
    }).addTo(Review.map);
    Review.pin.on("dragend", () => { const p = Review.pin.getLatLng(); Review.setLatLng(p.lat, p.lng, false); });
  },

  /** Write coordinates into the form and keep the pin and the continent in step */
  setLatLng(lat, lng, movePin) {
    lat = Math.round(lat * 1e6) / 1e6; lng = Math.round((((lng + 180) % 360 + 360) % 360 - 180) * 1e6) / 1e6;
    $("#rv-lat").value = lat; $("#rv-lng").value = lng;
    if (movePin) Review.placePin([lat, lng]);
    const s = S.byKey.get(Review.state.key);
    if (s && !$("#rv-cont").value) { const cn = Review.continentNear(lat, lng, s); if (cn) $("#rv-cont").value = cn; }
  },

  /* ---------- actions ---------- */

  readForm(s) {
    const latS = $("#rv-lat").value.trim(), lngS = $("#rv-lng").value.trim();
    let lat = null, lng = null;
    if (latS || lngS) {
      lat = parseCoord(latS); lng = parseCoord(lngS);
      if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return { error: t("Enter a latitude between -90 and 90 and a longitude between -180 and 180.") };
    }
    return { lat, lng, country: $("#rv-country").value, continent: $("#rv-cont").value };
  },

  /** Stores the correction, rebuilds the data, and moves on to the next sample in the queue */
  commit(key, next) {
    store.set("corrections", S.corrections);
    rebuildFromRaw();
    Review.state.key = next && S.byKey.has(next) ? next : null;
    Review.render();
  },

  nextInQueue(key) {
    const st = Review.state;
    if (st.mode !== "todo") return null;
    const list = Review.todoList(st.cat);
    const i = list.findIndex((x) => x.key === key);
    return i >= 0 && list[i + 1] ? list[i + 1].key : (list[i - 1] ? list[i - 1].key : null);
  },

  save() {
    const key = Review.state.key, s = S.byKey.get(key);
    if (!s) return;
    const f = Review.readForm(s);
    if (f.error) { toast(f.error); return; }
    const corr = { ...(S.corrections[key] || {}) };
    delete corr.lat; delete corr.lng; delete corr.country; delete corr.continent;
    if (f.lat !== null && (f.lat !== s.orig.latN || f.lng !== s.orig.lngN)) { corr.lat = f.lat; corr.lng = f.lng; }
    if (f.country && f.country !== (s.orig.country || "")) corr.country = f.country;
    if (f.continent && f.continent !== (s.orig.continent || "")) corr.continent = f.continent;
    corr.dismissed = true; // saving counts as reviewed
    corr.label = `${s.id} ${sandName(s)}`.trim();
    const next = Review.nextInQueue(key);
    S.corrections[key] = corr;
    Review.commit(key, next);
    toast(t("Correction saved"));
  },

  dismiss() {
    const key = Review.state.key, s = S.byKey.get(key);
    if (!s) return;
    const next = Review.nextInQueue(key);
    S.corrections[key] = { ...(S.corrections[key] || {}), dismissed: true, label: `${s.id} ${sandName(s)}`.trim() };
    Review.commit(key, next);
    toast(t("Marked as reviewed"));
  },

  hide() {
    const key = Review.state.key, s = S.byKey.get(key);
    if (!s) return;
    const next = Review.nextInQueue(key);
    S.corrections[key] = { ...(S.corrections[key] || {}), hidden: true, dismissed: true, label: `${s.id} ${sandName(s)}`.trim() };
    Review.commit(key, next);
    toast(t("Row hidden from the site"));
  },

  revert(key) {
    delete S.corrections[key];
    Review.commit(key, Review.state.key === key ? key : Review.state.key);
  },

  exportCsv() {
    const q = (v) => { const x = String(v ?? ""); return /[",\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
    const lines = [["Original ID", "Name", "Old Lat", "Old Long", "New Lat", "New Long", "Old Country", "New Country", "Old Continent", "New Continent", "Hidden", "Reviewed"].join(",")];
    for (const [key, c] of Object.entries(S.corrections)) {
      const s = S.byKey.get(key);
      const row = S.rawRows.find((_, i) => S.rowKeys[i] === key) || {};
      const pick = (...ks) => { const k = Object.keys(row).find((x) => ks.includes(x.trim().toLowerCase())); return k ? row[k] : ""; };
      lines.push([key, s ? s.name : (c.label || ""), pick("lat", "latitude"), pick("long", "lng", "lon", "longitude"), c.lat ?? "", c.lng ?? "",
        pick("country"), c.country ?? "", pick("desc1", "continent"), c.continent ?? "", c.hidden ? "yes" : "", c.dismissed ? "yes" : ""].map(q).join(","));
    }
    downloadFile("sands-corrections.csv", "\ufeff" + lines.join("\r\n"), "text/csv;charset=utf-8");
  },

  /** Copy of the original workbook (all sheets) with the corrections applied to the data sheet. The published file is not touched. */
  exportXlsx() {
    if (!S.wb || !window.XLSX) return;
    const out = [];
    S.rawRows.forEach((row, i) => {
      const key = S.rowKeys[i], c = key ? S.corrections[key] : null;
      if (!c) { out.push(row); return; }
      if (c.hidden) return;
      const r = { ...row };
      const keyOf = (...ks) => Object.keys(r).find((x) => ks.includes(x.trim().toLowerCase()));
      if (c.lat != null && c.lng != null) {
        const kl = keyOf("lat", "latitude"), kg = keyOf("long", "lng", "lon", "longitude");
        if (kl) r[kl] = Number(c.lat); if (kg) r[kg] = Number(c.lng);
      }
      if (c.country) { const k = keyOf("country"); if (k) r[k] = c.country; }
      if (c.continent) { const k = keyOf("desc1", "continent"); if (k) r[k] = c.continent; }
      out.push(r);
    });
    const header = Object.keys(S.rawRows[0] || {});
    // Columns with no header in the original come back from the reader as "__EMPTY"; keep their header blank
    const build = (rows) => {
      const ws = XLSX.utils.json_to_sheet(rows, { header });
      header.forEach((h, c) => { if (/^__EMPTY/.test(h)) delete ws[XLSX.utils.encode_cell({ r: 0, c })]; });
      return ws;
    };
    S.wb.Sheets[S.sheetName] = build(out);
    XLSX.writeFile(S.wb, "sands-corrected.xlsx");
    // Restore the in-memory sheet so later exports start from the original rows again
    S.wb.Sheets[S.sheetName] = build(S.rawRows);
    toast(t("Corrected spreadsheet downloaded"));
  },

  bind() {
    const root = $("#review-root");
    root.addEventListener("click", (e) => {
      const st = Review.state;
      const mode = e.target.closest("[data-mode]");
      if (mode) { st.mode = mode.dataset.mode; st.shown = RV_CHUNK; Review.renderQueue(); return; }
      const cat = e.target.closest("[data-cat]");
      if (cat) { st.cat = cat.dataset.cat; st.shown = RV_CHUNK; Review.renderQueue(); return; }
      if (e.target.closest("#rv-more")) { st.shown += RV_CHUNK; Review.renderQueue(); return; }
      const undo = e.target.closest("[data-undo]");
      if (undo) { Review.revert(undo.dataset.undo); toast(t("Correction undone")); return; }
      const open = e.target.closest("[data-rv]");
      if (open && !open.disabled) { st.key = open.dataset.rv; Review.renderQueue(); Review.renderEditor(); return; }
      const ex = e.target.closest("[data-rv-explore]");
      if (ex) { selectSand(ex.dataset.rvExplore); return; }
      if (e.target.closest("#rv-save")) { Review.save(); return; }
      if (e.target.closest("#rv-dismiss")) { Review.dismiss(); return; }
      if (e.target.closest("#rv-hide")) { Review.hide(); return; }
      if (e.target.closest("#rv-revert")) { Review.revert(st.key); toast(t("Correction undone")); return; }
      if (e.target.closest("#rv-use-suggest")) {
        const s = S.byKey.get(st.key);
        if (s && s.suggest) { Review.setLatLng(s.suggest.lat, s.suggest.lng, true); if (Review.map) Review.map.setView([s.suggest.lat, s.suggest.lng], Math.max(Review.map.getZoom(), 6)); }
        return;
      }
      const uc = e.target.closest("#rv-use-country");
      if (uc) { $("#rv-country").value = uc.dataset.country; const c = S.countries.get(uc.dataset.country); if (c && !$("#rv-cont").value) $("#rv-cont").value = c.continent; return; }
      if (e.target.closest("#rv-export-csv")) { Review.exportCsv(); return; }
      if (e.target.closest("#rv-export-xlsx")) { Review.exportXlsx(); return; }
      if (e.target.closest("#rv-clear")) {
        if (confirm(t("Remove all saved corrections from this browser?"))) {
          S.corrections = {}; store.set("corrections", S.corrections); st.key = null;
          rebuildFromRaw(); Review.render(); toast(t("Corrections cleared"));
        }
      }
    });
    root.addEventListener("change", (e) => {
      if (e.target.id === "rv-apply") {
        S.useCorrections = e.target.checked; store.set("useCorrections", S.useCorrections);
        rebuildFromRaw(); Review.render();
        toast(S.useCorrections ? t("Corrections are applied") : t("Showing the spreadsheet as it is"));
      } else if (e.target.id === "rv-country") {
        const c = S.countries.get(e.target.value);
        if (c && !$("#rv-cont").value) $("#rv-cont").value = c.continent;
      } else if (e.target.id === "rv-lat" || e.target.id === "rv-lng") {
        const lat = parseCoord($("#rv-lat").value), lng = parseCoord($("#rv-lng").value);
        if (lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
          Review.placePin([lat, lng]);
          if (Review.map) Review.map.panTo([lat, lng]);
        }
      }
    });
    root.addEventListener("input", (e) => {
      if (e.target.id === "rv-q") { Review.state.q = e.target.value; Review.state.shown = RV_CHUNK; Review.renderQueue(); }
    });
  }
};
