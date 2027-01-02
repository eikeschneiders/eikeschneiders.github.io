/**
 * Map tools (Explore)
 * ---------------------------------------------------------------------------
 *   Density   heat-map layer instead of pins (needs leaflet.heat)
 *   Radius    click the map, see every sand within a chosen distance
 *   Compare   pick two sands, see them side by side and the distance between
 *   Tour      the map flies through a handful of interesting sands
 *   Daily     the site opens on a "sand of the day"
 * Radius, Compare and Tour are modes (one at a time); Density is an overlay.
 */
"use strict";

const Tools = {
  mode: null, // "radius" | "compare" | "tour" | null
  heatOn: store.get("heat", false),
  heat: null,
  radius: { center: null, km: 500, circle: null, pin: null },
  cmp: { keys: [], line: null, pins: [] },
  tour: { stops: [], i: 0, playing: false, timer: null },
  dailyKey: null,

  /* ---------- helpers ---------- */

  pool() { return S.mapped.filter((s) => !s.suggest && s.id); },
  isNarrow() { return isMobile(); },
  panel(id) { return $("#" + id); },

  /* ---------- modes ---------- */

  setMode(m) {
    if (Tools.mode === m) m = null;
    if (Tools.mode === "radius") Tools.endRadius();
    if (Tools.mode === "compare") Tools.endCompare();
    if (Tools.mode === "tour") Tools.endTour();
    Tools.mode = m;
    const view = $("#view-explore");
    if (m) view.dataset.tool = m; else delete view.dataset.tool;
    $$("#tool-stack [data-tool]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tool === m)));
    if (m && S.selectedKey) closeDrawer();
    if (m === "radius") Tools.startRadius();
    if (m === "compare") Tools.startCompare();
    if (m === "tour") Tools.startTour();
  },

  /** Called by selectSand(): in compare mode a click adds to the comparison; in tour mode it ends the tour. */
  interceptSelect(key) {
    if (S.view !== "explore") return false;
    if (Tools.mode === "compare") { Tools.compareAdd(key); return true; }
    if (Tools.mode === "tour") Tools.setMode(null);
    return false;
  },

  onMapClick(e) {
    if (Tools.mode === "radius") { Tools.setCenter(e.latlng.lat, e.latlng.lng); return true; }
    return false;
  },

  onEscape() {
    if (Tools.mode) { Tools.setMode(null); return true; }
    return false;
  },

  /* ---------- density ---------- */

  /** Zoomed out, hundreds of points overlap (so the scale must be high); zoomed in, single sands should still glow */
  heatMax(z) { return z <= 4 ? 6 : Math.max(1.5, 6 - (z - 4) * 1.1); },
  tuneHeat() { if (Tools.heat && S.map) Tools.heat.setOptions({ max: Tools.heatMax(S.map.getZoom()) }); },

  refreshHeat() {
    const btn = $("#tool-heat");
    if (btn) btn.setAttribute("aria-pressed", String(Tools.heatOn));
    $("#view-explore").toggleAttribute("data-heat", Tools.heatOn);
    if (!S.map || !S.cluster) return;
    if (!Tools.heatOn || typeof L.heatLayer !== "function") {
      if (Tools.heat) { S.map.removeLayer(Tools.heat); Tools.heat = null; }
      if (!S.map.hasLayer(S.cluster)) S.map.addLayer(S.cluster);
      return;
    }
    const pts = S.filtered.filter((s) => s.hasCoords).map((s) => [s.lat, s.lng, 1]);
    if (Tools.heat) Tools.heat.setLatLngs(pts);
    else {
      Tools.heat = L.heatLayer(pts, {
        radius: 20, blur: 16, maxZoom: 6, max: Tools.heatMax(S.map.getZoom()), minOpacity: 0.28,
        gradient: { 0.0: "#f5e6bd", 0.3: "#ebc26a", 0.55: "#e08a3c", 0.8: "#c4452a", 1.0: "#7b1d28" }
      }).addTo(S.map);
      S.map.on("zoomend", Tools.tuneHeat);
    }
    if (S.map.hasLayer(S.cluster)) S.map.removeLayer(S.cluster);
  },

  toggleHeat() {
    if (typeof L.heatLayer !== "function") { toast(t("The heat-map library didn’t load.")); return; }
    Tools.heatOn = !Tools.heatOn;
    store.set("heat", Tools.heatOn);
    Tools.refreshHeat();
  },

  /* ---------- radius search ---------- */

  radiusOptions() {
    const mi = S.unit === "mi";
    const vals = mi ? [5, 10, 25, 50, 100, 250, 500, 1000, 2500] : [10, 25, 50, 100, 250, 500, 1000, 2500, 5000];
    return vals.map((v) => ({ label: `${fmt(v)} ${mi ? "mi" : "km"}`, km: v / (mi ? 0.621371 : 1) }));
  },

  startRadius() {
    if (!Tools.radius.km) Tools.radius.km = 500;
    Tools.renderRadius();
  },

  endRadius() {
    const r = Tools.radius;
    if (S.map) { if (r.circle) S.map.removeLayer(r.circle); if (r.pin) S.map.removeLayer(r.pin); }
    r.circle = r.pin = null; r.center = null;
    const p = Tools.panel("radius-panel"); p.hidden = true; p.innerHTML = "";
  },

  setCenter(lat, lng, fit = true) {
    Tools.radius.center = { lat, lng };
    Tools.drawRadius(fit);
    Tools.renderRadius();
  },

  drawRadius(fit) {
    const r = Tools.radius;
    if (!S.map || !r.center) return;
    if (r.circle) S.map.removeLayer(r.circle);
    r.circle = L.circle([r.center.lat, r.center.lng], { radius: r.km * 1000, color: css("--accent"), weight: 2.5, fillColor: css("--accent"), fillOpacity: 0.1, interactive: false }).addTo(S.map);
    if (r.pin) r.pin.setLatLng([r.center.lat, r.center.lng]);
    else {
      r.pin = L.marker([r.center.lat, r.center.lng], {
        draggable: true, keyboard: false, zIndexOffset: 800,
        icon: L.divIcon({ className: "", html: '<div class="rad-pin"></div>', iconSize: [22, 22], iconAnchor: [11, 11] })
      }).addTo(S.map);
      r.pin.on("dragend", () => { const p = r.pin.getLatLng(); Tools.setCenter(p.lat, p.lng, false); });
    }
    if (fit) S.map.fitBounds(r.circle.getBounds(), { paddingTopLeft: [Tools.isNarrow() ? 30 : 360, 40], paddingBottomRight: [30, Tools.isNarrow() ? 280 : 40], maxZoom: 12 });
  },

  inRadius() {
    const r = Tools.radius;
    return S.filtered.filter((s) => s.hasCoords).map((s) => ({ s, d: haversine(r.center, s) }))
      .filter((x) => x.d <= r.km).sort((a, b) => a.d - b.d);
  },

  renderRadius() {
    const p = Tools.panel("radius-panel"), r = Tools.radius;
    p.hidden = false;
    const head = `<div class="mp-head"><strong>${icon("radius")}${esc(t("Radius search"))}</strong><span class="grow"></span><button class="icon-btn" data-act="rad-close" aria-label="${esc(t("Close"))}">${icon("close")}</button></div>`;
    if (!r.center) {
      p.innerHTML = head + `<p class="mp-hint">${esc(t("Click anywhere on the map to see the sands around that spot."))}</p>` +
        (S.home ? `<button class="btn" data-act="rad-home">${icon("home")}${esc(t("Use my home"))}</button>` : "");
      return;
    }
    const opts = Tools.radiusOptions();
    const best = opts.reduce((a, b) => (Math.abs(b.km - r.km) < Math.abs(a.km - r.km) ? b : a));
    const res = Tools.inRadius();
    const countries = new Set(res.filter((x) => !x.s.unassigned).map((x) => x.s.country));
    const shown = res.slice(0, 60);
    p.innerHTML = head + `
      <label class="mp-field"><span>${esc(t("Radius"))}</span>
        <select id="rad-km">${opts.map((o) => `<option value="${o.km}" ${o === best ? "selected" : ""}>${esc(o.label)}</option>`).join("")}</select></label>
      <p class="mp-count"><strong>${fmt(res.length)}</strong> ${esc(t("sands within {r}", { r: best.label }))}</p>
      <p class="fine">${esc(t("{n} countries", { n: fmt(countries.size) }))}${filtersActive() ? " · " + esc(t("within your current filters")) : ""}</p>
      ${shown.length ? `<ul class="mini-list mp-list">${shown.map((x) => `<li><button data-sand="${esc(x.s.key)}">
          <span class="tag${x.s.id ? "" : " empty"}">${esc(x.s.id || t("no ID"))}</span>
          <span class="ml-main"><strong>${esc(sandName(x.s))}</strong><span>${esc(sandCountry(x.s))}</span></span>
          <span class="ml-dist">${esc(fmtKm(x.d))}</span></button></li>`).join("")}</ul>
        ${res.length > shown.length ? `<p class="fine">${esc(t("Showing the nearest {n}.", { n: shown.length }))}</p>` : ""}` : `<p class="mp-hint">${esc(t("No sands in this circle. Try a bigger radius."))}</p>`}
      <div class="mp-actions">${S.home ? `<button class="btn" data-act="rad-home">${icon("home")}${esc(t("Use my home"))}</button>` : ""}<button class="btn" data-act="rad-reset">${esc(t("Pick another spot"))}</button></div>`;
  },

  /* ---------- compare ---------- */

  startCompare() {
    Tools.cmp.keys = Tools.cmp.keys.filter((k) => S.byKey.has(k));
    Tools.renderCompare();
    Tools.drawCompare(false);
  },

  endCompare() {
    const c = Tools.cmp;
    if (S.map) { if (c.line) S.map.removeLayer(c.line); c.pins.forEach((m) => S.map.removeLayer(m)); }
    c.line = null; c.pins = []; c.keys = [];
    const p = Tools.panel("compare-panel"); p.hidden = true; p.innerHTML = "";
  },

  compareAdd(key) {
    const c = Tools.cmp;
    c.keys = c.keys.filter((k) => k !== key);
    c.keys.push(key);
    if (c.keys.length > 2) c.keys.shift();
    Tools.renderCompare();
    Tools.drawCompare(true);
  },

  /** From the detail panel's "Compare" button */
  compareFromDrawer(key) {
    if (Tools.mode !== "compare") Tools.setMode("compare");
    Tools.compareAdd(key);
  },

  drawCompare(fit) {
    const c = Tools.cmp;
    if (!S.map) return;
    if (c.line) { S.map.removeLayer(c.line); c.line = null; }
    c.pins.forEach((m) => S.map.removeLayer(m)); c.pins = [];
    const ss = c.keys.map((k) => S.byKey.get(k)).filter(Boolean);
    ss.forEach((s, i) => {
      if (!s.hasCoords) return;
      c.pins.push(L.marker([s.lat, s.lng], {
        keyboard: false, zIndexOffset: 1000,
        icon: L.divIcon({ className: "", html: `<div class="cmp-pin">${i === 0 ? "A" : "B"}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] })
      }).addTo(S.map));
    });
    if (ss.length === 2 && ss.every((s) => s.hasCoords)) {
      c.line = L.polyline(greatCircle(ss[0], ss[1]), { color: css("--accent"), weight: 3, dashArray: "7 8", opacity: 0.9, interactive: false }).addTo(S.map);
      // leave room for the panel at the bottom so neither pin hides behind it
      if (fit) S.map.fitBounds(c.line.getBounds(), { paddingTopLeft: [70, 70], paddingBottomRight: [70, Tools.isNarrow() ? 360 : 310], maxZoom: 12 });
    } else if (fit && ss.length && ss[ss.length - 1].hasCoords) {
      const s = ss[ss.length - 1];
      S.map.flyTo([s.lat, s.lng], Math.max(S.map.getZoom(), 6), { duration: 0.7 });
    }
  },

  renderCompare() {
    const p = Tools.panel("compare-panel"), c = Tools.cmp;
    p.hidden = false;
    const ss = [0, 1].map((i) => S.byKey.get(c.keys[i]) || null);
    const both = ss[0] && ss[1] && ss[0].hasCoords && ss[1].hasCoords;
    const dist = both ? haversine(ss[0], ss[1]) : null;
    const col = (s, i) => {
      const L = i === 0 ? "A" : "B";
      if (!s) return `<div class="cmp-col empty"><span class="cmp-letter">${L}</span><p>${esc(t("Pick a sand on the map or in the list."))}</p></div>`;
      const ctry = S.countries.get(s.country);
      const home = S.home && s.hasCoords ? fmtKm(haversine(S.home, s)) : "–";
      return `<div class="cmp-col">
        <div class="cmp-top"><span class="cmp-letter">${L}</span><span class="tag${s.id ? "" : " empty"}">${esc(s.id || t("no ID"))}</span></div>
        <h3>${esc(sandName(s))}</h3>
        <dl>
          <div><dt>${esc(t("Country"))}</dt><dd>${flagHtml(ctry && ctry.iso)}${esc(sandCountry(s))}</dd></div>
          <div><dt>${esc(t("Continent"))}</dt><dd><i class="dot" style="--c:${contColor(s.continent)}"></i>${esc(contLabel(s.continent))}</dd></div>
          <div><dt>${esc(t("Latitude"))}</dt><dd>${s.hasCoords ? fmtLat(s.lat) : "–"}</dd></div>
          <div><dt>${esc(t("Longitude"))}</dt><dd>${s.hasCoords ? fmtLng(s.lng) : "–"}</dd></div>
          ${S.home ? `<div><dt>${esc(t("From home"))}</dt><dd>${esc(home)}</dd></div>` : ""}
          ${s.notes ? `<div><dt>${esc(t("Note"))}</dt><dd class="cmp-note">${esc(s.notes)}</dd></div>` : ""}
        </dl>
        <button class="link" data-act="cmp-open" data-key="${esc(s.key)}">${esc(t("Open details"))}</button>
      </div>`;
    };
    p.innerHTML = `
      <div class="mp-head"><strong>${icon("compare")}${esc(t("Compare"))}</strong>
        <span class="grow"></span>
        <button class="icon-btn" data-act="cmp-swap" ${c.keys.length === 2 ? "" : "disabled"} title="${esc(t("Swap"))}" aria-label="${esc(t("Swap"))}">${icon("swap")}</button>
        <button class="icon-btn" data-act="cmp-clear" ${c.keys.length ? "" : "disabled"} title="${esc(t("Start over"))}" aria-label="${esc(t("Start over"))}">${icon("undo")}</button>
        <button class="icon-btn" data-act="cmp-close" aria-label="${esc(t("Close"))}">${icon("close")}</button></div>
      <div class="cmp-dist ${both ? "" : "off"}">${both
        ? `<span class="cmp-big">${esc(fmtKm(dist))}</span><span>${esc(t("apart"))}</span>` +
          (ss[0].country === ss[1].country && !ss[0].unassigned ? `<span class="cmp-chip">${esc(t("same country"))}</span>` : "") +
          (ss[0].continent === ss[1].continent ? `<span class="cmp-chip">${esc(t("same continent"))}</span>` : "")
        : esc(c.keys.length < 2 ? t("Choose two sands to see how far apart they are.") : t("One of these has no coordinates, so there is no distance."))}</div>
      <div class="cmp-grid">${col(ss[0], 0)}${col(ss[1], 1)}</div>`;
  },

  /* ---------- tour ---------- */

  buildTour() {
    const pool = Tools.pool();
    if (!pool.length) return [];
    const by = (fn, dir) => pool.reduce((a, b) => (dir * (fn(b) - fn(a)) > 0 ? b : a));
    const first = pool.reduce((a, b) => (b.rowIndex < a.rowIndex ? b : a));
    // loneliest: the sand whose nearest neighbour is the furthest away
    let lone = null;
    for (const s of pool) {
      let nn = Infinity;
      for (const o of pool) if (o !== s) { const d = haversine(s, o); if (d < nn) nn = d; }
      if (!lone || nn > lone.d) lone = { s, d: nn };
    }
    const stops = [
      { s: first, title: t("Oldest ID"), text: t("The first entry in the catalogue.") },
      { s: by((s) => s.lat, 1), title: t("Northernmost sand"), text: t("Furthest towards the North Pole.") },
      { s: by((s) => s.lng, 1), title: t("Easternmost sand"), text: t("Furthest east on the map.") },
      { s: by((s) => s.lat, -1), title: t("Southernmost sand"), text: t("Furthest towards the South Pole.") },
      { s: by((s) => s.lng, -1), title: t("Westernmost sand"), text: t("Furthest west on the map.") },
      { s: lone.s, title: t("The loneliest sand"), text: t("The nearest other sample is {dist} away.", { dist: fmtKm(lone.d) }) }
    ];
    if (S.home) {
      const arr = pool.filter((s) => s.dist != null).sort((a, b) => a.dist - b.dist);
      if (arr.length) {
        stops.push({ s: arr[0], title: t("Closest to home"), text: t("Only {dist} from your home.", { dist: fmtKm(arr[0].dist) }) });
        stops.push({ s: arr[arr.length - 1], title: t("Farthest from home"), text: t("{dist} from your home.", { dist: fmtKm(arr[arr.length - 1].dist) }) });
      }
    }
    const seen = new Set();
    return stops.filter((x) => (seen.has(x.s.key) ? false : seen.add(x.s.key)));
  },

  startTour() {
    const T = Tools.tour;
    T.stops = Tools.buildTour();
    if (!T.stops.length) { Tools.setMode(null); return; }
    T.i = 0; T.playing = true;
    Tools.goStop(0);
  },

  endTour() {
    const T = Tools.tour;
    clearTimeout(T.timer); T.timer = null; T.playing = false;
    placeSelection(null);
    const p = Tools.panel("tour-card"); p.hidden = true; p.innerHTML = "";
  },

  goStop(i) {
    const T = Tools.tour;
    clearTimeout(T.timer);
    T.i = Math.max(0, Math.min(T.stops.length - 1, i));
    const st = T.stops[T.i], s = st.s;
    Tools.renderTour();
    placeSelection(s);
    if (S.map && s.hasCoords) {
      const z = 6;
      let pt = S.map.project([s.lat, s.lng], z);
      if (Tools.isNarrow()) pt = pt.add([0, Math.round(S.map.getSize().y * 0.18)]);
      S.map.flyTo(S.map.unproject(pt, z), z, { duration: 3, easeLinearity: 0.2 });
    }
    if (T.playing) T.timer = setTimeout(() => { if (T.i < T.stops.length - 1) Tools.goStop(T.i + 1); else { T.playing = false; Tools.renderTour(); } }, 7600);
  },

  renderTour() {
    const T = Tools.tour, p = Tools.panel("tour-card");
    const st = T.stops[T.i], s = st.s, c = S.countries.get(s.country);
    const last = T.i === T.stops.length - 1 && !T.playing;
    p.hidden = false;
    p.innerHTML = `
      <div class="mp-head"><span class="tc-step">${esc(t("Stop {i} of {n}", { i: T.i + 1, n: T.stops.length }))}</span><span class="grow"></span>
        <button class="icon-btn" data-act="tour-close" aria-label="${esc(t("Stop the tour"))}" title="${esc(t("Stop the tour"))}">${icon("close")}</button></div>
      <h3 class="tc-title">${esc(st.title)}</h3>
      <p class="tc-text">${esc(st.text)}</p>
      <div class="tc-who"><span class="tag${s.id ? "" : " empty"}">${esc(s.id || t("no ID"))}</span><strong>${esc(sandName(s))}</strong></div>
      <div class="tc-where"><i class="dot" style="--c:${contColor(s.continent)}"></i>${flagHtml(c && c.iso)}<span>${esc(sandCountry(s))}</span></div>
      <div class="tc-dots">${T.stops.map((_, k) => `<button class="${k === T.i ? "on" : ""}" data-act="tour-go" data-i="${k}" aria-label="${esc(t("Stop {i} of {n}", { i: k + 1, n: T.stops.length }))}"></button>`).join("")}</div>
      <div class="tc-ctrl">
        <button class="icon-btn" data-act="tour-prev" ${T.i === 0 ? "disabled" : ""} aria-label="${esc(t("Previous"))}">${icon("skipL")}</button>
        <button class="btn primary" data-act="tour-play">${icon(T.playing ? "pause" : "play")}${esc(T.playing ? t("Pause") : last ? t("Replay") : t("Play"))}</button>
        <button class="icon-btn" data-act="tour-next" ${T.i === T.stops.length - 1 ? "disabled" : ""} aria-label="${esc(t("Next"))}">${icon("skipR")}</button>
        <span class="grow"></span>
        <button class="btn" data-act="tour-open" data-key="${esc(s.key)}">${esc(t("Open details"))}</button>
      </div>`;
  },

  /* ---------- sand of the day ---------- */

  dailySand() {
    const pool = S.sorted.id.filter((s) => s.hasCoords && !s.suggest && s.id);
    const n = pool.length;
    if (!n) return null;
    const now = new Date();
    const day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
    const gcd = (a, b) => (b ? gcd(b, a % b) : a);
    // A step that shares no factor with n visits every sand once before any repeats
    let step = Math.max(1, Math.round(n * 0.6180339887));
    while (gcd(step, n) !== 1) step++;
    return pool[(day * step) % n];
  },

  showDaily() {
    const s = Tools.dailySand();
    if (!s) return;
    if (Tools.mode) Tools.setMode(null);
    Tools.dailyKey = s.key;
    if (S.view !== "explore") navigate("explore");
    selectSand(s.key);
  },

  /** Open on today's sand unless the visitor arrived with a specific link or filters */
  maybeDaily() {
    if (S.view !== "explore" || S.selectedKey || filtersActive() || /\?/.test(location.hash)) return;
    const s = Tools.dailySand();
    if (!s) return;
    Tools.dailyKey = s.key;
    selectSand(s.key);
  },

  ribbon(s) {
    if (!s || s.key !== Tools.dailyKey) return "";
    const date = new Date().toLocaleDateString(LOCALE(), { weekday: "long", day: "numeric", month: "long" });
    return `<div class="d-ribbon">${icon("sparkle")}<span><strong>${esc(t("Sand of the day"))}</strong> · ${esc(date)}</span></div>`;
  },

  /* ---------- lifecycle ---------- */

  onMapReady() { Tools.refreshHeat(); },

  refreshLanguage() {
    if (Tools.mode === "radius") Tools.renderRadius();
    if (Tools.mode === "compare") Tools.renderCompare();
    if (Tools.mode === "tour") Tools.renderTour();
  },

  /** Data was rebuilt (e.g. a correction): drop anything that no longer exists */
  onDataChanged() {
    if (Tools.mode === "compare") { Tools.cmp.keys = Tools.cmp.keys.filter((k) => S.byKey.has(k)); Tools.renderCompare(); Tools.drawCompare(false); }
    if (Tools.mode === "radius" && Tools.radius.center) Tools.renderRadius();
    Tools.refreshHeat();
  },

  bind() {
    $("#tool-stack").innerHTML = [
      ["heat", "flame", "Density heat map"], ["radius", "radius", "Radius search"], ["compare", "compare", "Compare two sands"],
      ["tour", "play", "Take a tour"], ["daily", "sparkle", "Sand of the day"]
    ].map(([k, ic, label]) => `<button class="tool" id="tool-${k}" data-tool="${k}" aria-pressed="false" title="${label}" aria-label="${label}">${icon(ic)}</button>`).join("");

    $("#tool-stack").addEventListener("click", (e) => {
      const b = e.target.closest("[data-tool]");
      if (!b || !S.loaded) return;
      const k = b.dataset.tool;
      if (k === "heat") Tools.toggleHeat();
      else if (k === "daily") Tools.showDaily();
      else Tools.setMode(k);
    });

    const onPanel = (e) => {
      const a = e.target.closest("[data-act]");
      const sand = e.target.closest("[data-sand]");
      if (sand) { selectSand(sand.dataset.sand); return; }
      if (!a) return;
      const act = a.dataset.act;
      if (act === "rad-close" || act === "cmp-close" || act === "tour-close") Tools.setMode(null);
      else if (act === "rad-reset") { const r = Tools.radius; if (S.map) { if (r.circle) S.map.removeLayer(r.circle); if (r.pin) S.map.removeLayer(r.pin); } r.circle = r.pin = null; r.center = null; Tools.renderRadius(); }
      else if (act === "rad-home" && S.home) Tools.setCenter(S.home.lat, S.home.lng);
      else if (act === "cmp-swap") { Tools.cmp.keys.reverse(); Tools.renderCompare(); Tools.drawCompare(false); }
      else if (act === "cmp-clear") { Tools.cmp.keys = []; Tools.renderCompare(); Tools.drawCompare(false); }
      else if (act === "cmp-open" || act === "tour-open") { const k = a.dataset.key; Tools.setMode(null); selectSand(k); }
      else if (act === "tour-prev") Tools.goStop(Tools.tour.i - 1);
      else if (act === "tour-next") Tools.goStop(Tools.tour.i + 1);
      else if (act === "tour-go") Tools.goStop(Number(a.dataset.i));
      else if (act === "tour-play") {
        const T = Tools.tour;
        if (T.playing) { T.playing = false; clearTimeout(T.timer); Tools.renderTour(); }
        else { T.playing = true; Tools.goStop(T.i === T.stops.length - 1 ? 0 : T.i); }
      }
    };
    ["radius-panel", "compare-panel", "tour-card"].forEach((id) => Tools.panel(id).addEventListener("click", onPanel));
    Tools.panel("radius-panel").addEventListener("change", (e) => {
      if (e.target.id === "rad-km") { Tools.radius.km = Number(e.target.value); Tools.drawRadius(true); Tools.renderRadius(); }
    });
  }
};
