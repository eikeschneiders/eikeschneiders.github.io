/**
 * Distance from home
 * ---------------------------------------------------------------------------
 * The visitor types an address (or shares their location). We find coordinates
 * with OpenStreetMap's Nominatim search (no API key), then show which sands are
 * closest, farthest and most "opposite". The location is kept only in this
 * browser (localStorage). Also draws a home pin and a great-circle line on the
 * Explore map, and adds a "distance from home" row to the sample drawer.
 */
"use strict";

/** Points along the shortest path between two places, with longitudes unwrapped so the line doesn't jump across the map */
function greatCircle(a, b, n = 64) {
  const r = Math.PI / 180;
  const p1 = a.lat * r, l1 = a.lng * r, p2 = b.lat * r, l2 = b.lng * r;
  const d = 2 * Math.asin(Math.sqrt(Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin((l2 - l1) / 2) ** 2));
  if (!(d > 1e-9) || Math.sin(d) < 1e-6) return [[a.lat, a.lng], [b.lat, b.lng]];
  const pts = [];
  let prev = null;
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
    const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
    const z = A * Math.sin(p1) + B * Math.sin(p2);
    const lat = Math.atan2(z, Math.sqrt(x * x + y * y)) / r;
    let lng = Math.atan2(y, x) / r;
    if (prev !== null) { while (lng - prev > 180) lng -= 360; while (lng - prev < -180) lng += 360; }
    prev = lng;
    pts.push([lat, lng]);
  }
  return pts;
}

const Home = {
  state: { q: "", busy: false, geoBusy: false, error: "", results: [], tab: "near" },
  marker: null,
  line: null,
  chart: null,

  /* ---------- data ---------- */

  /** Mapped samples, minus the ones that look like coordinate typos (they would distort "farthest") */
  pool() { return S.mapped.filter((s) => !s.suggest); },

  updateDistances() {
    for (const s of S.all) s.dist = S.home && s.hasCoords ? haversine(S.home, s) : null;
    S.sorted.distance = [...S.all].sort((a, b) => (a.dist === null) - (b.dist === null) || a.dist - b.dist || idCompare(a, b));
  },

  setHome(h) {
    S.home = h;
    store.set("home", h);
    Home.afterChange();
  },

  clearHome() {
    S.home = null;
    store.del("home");
    Home.state.results = [];
    Home.afterChange();
  },

  afterChange() {
    Home.updateDistances();
    Home.updateSortOption();
    Home.refreshMap();
    if (S.sort === "distance") onFiltersChanged({ fit: false });
    const sel = S.byKey.get(S.selectedKey);
    if (sel) { showDrawer(sel); placeSelection(sel); }
    if (S.view === "distance") Home.renderPage();
  },

  /* ---------- Explore map integration ---------- */

  updateSortOption() {
    const sel = $("#sort-explore");
    if (!sel) return;
    let opt = sel.querySelector('option[value="distance"]');
    if (S.home) {
      if (!opt) { opt = document.createElement("option"); opt.value = "distance"; sel.appendChild(opt); }
      opt.textContent = t("Sort: Distance from home");
    } else {
      if (opt) opt.remove();
      if (S.sort === "distance") { S.sort = "id"; sel.value = "id"; if (S.loaded) onFiltersChanged({ fit: false }); }
    }
  },

  refreshMap() {
    if (!S.map) return;
    if (Home.marker) { S.map.removeLayer(Home.marker); Home.marker = null; }
    if (!S.home) return;
    Home.marker = L.marker([S.home.lat, S.home.lng], {
      icon: L.divIcon({ className: "", html: `<div class="home-pin">${icon("home")}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] }),
      zIndexOffset: 900, keyboard: false
    }).addTo(S.map);
    Home.marker.bindTooltip(esc(t("Your home")), { direction: "top", offset: [0, -14] });
  },

  drawLine(s) {
    if (!S.map) return;
    if (Home.line) { S.map.removeLayer(Home.line); Home.line = null; }
    if (!S.home || !s || !s.hasCoords) return;
    Home.line = L.polyline(greatCircle(S.home, s), { color: css("--accent"), weight: 2.5, dashArray: "6 7", opacity: 0.85, interactive: false }).addTo(S.map);
  },

  drawerHtml(s) {
    if (!S.home || !s.hasCoords) return "";
    return `<div class="d-home">${icon("home")}<span>${esc(t("{dist} from home", { dist: fmtKm(haversine(S.home, s)) }))}</span></div>`;
  },

  /* ---------- finding the address ---------- */

  async search() {
    const st = Home.state;
    const q = st.q.trim();
    if (!q || st.busy) return;
    st.busy = true; st.error = ""; st.results = [];
    Home.renderPage();
    try {
      const url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&accept-language=" + (LANG === "de" ? "de" : "en") + "&q=" + encodeURIComponent(q);
      const res = await fetch(url, { headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const list = await res.json();
      st.results = list.map((x) => ({ lat: Number(x.lat), lng: Number(x.lon), label: String(x.display_name || q) }))
        .filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng));
      if (!st.results.length) st.error = t("No place found. Try adding the country.");
      else if (st.results.length === 1) { Home.pick(0); return; }
    } catch (e) {
      st.error = t("The address search isn’t available right now. Check your connection, or use your location instead.");
    }
    st.busy = false;
    Home.renderPage();
  },

  pick(i) {
    const r = Home.state.results[i];
    if (!r) return;
    const label = r.label.split(",").slice(0, 3).join(",").trim();
    Home.state.results = []; Home.state.busy = false; Home.state.error = "";
    // Rounded to about 100 m: plenty for distances, and kinder to privacy
    Home.setHome({ lat: Math.round(r.lat * 1000) / 1000, lng: Math.round(r.lng * 1000) / 1000, label });
  },

  locate() {
    const st = Home.state;
    if (!navigator.geolocation) { st.error = t("Your browser can’t share a location. Type an address instead."); Home.renderPage(); return; }
    st.geoBusy = true; st.error = ""; Home.renderPage();
    navigator.geolocation.getCurrentPosition(
      (p) => {
        st.geoBusy = false;
        Home.setHome({ lat: Math.round(p.coords.latitude * 1000) / 1000, lng: Math.round(p.coords.longitude * 1000) / 1000, label: t("My current location") });
      },
      () => { st.geoBusy = false; st.error = t("Couldn’t get your location. You can type an address instead."); Home.renderPage(); },
      { timeout: 12000, maximumAge: 600000 }
    );
  },

  /* ---------- numbers ---------- */

  compute() {
    const H = S.home;
    const pool = Home.pool();
    const arr = pool.map((s) => ({ s, d: s.dist })).sort((a, b) => a.d - b.d);
    const anti = { lat: -H.lat, lng: ((H.lng + 180 + 540) % 360) - 180 };
    let opp = null;
    for (const s of pool) { const d = haversine(anti, s); if (!opp || d < opp.d) opp = { s, d }; }

    const ds = arr.map((x) => x.d);
    const median = ds.length ? (ds.length % 2 ? ds[(ds.length - 1) / 2] : (ds[ds.length / 2 - 1] + ds[ds.length / 2]) / 2) : 0;
    const mean = ds.length ? ds.reduce((a, b) => a + b, 0) / ds.length : 0;

    const mi = S.unit === "mi";
    const thresholds = mi ? [50, 250, 500, 2500] : [100, 500, 1000, 5000];
    const within = thresholds.map((t0) => ({ lim: t0, n: arr.filter((x) => x.d <= t0 / (mi ? 0.621371 : 1)).length }));

    const byCont = new Map();
    for (const x of arr) if (!byCont.has(x.s.continent)) byCont.set(x.s.continent, x);
    // "Your" continent is taken to be where the closest sand is; then find the nearest one from somewhere else
    const homeCont = arr[0] ? arr[0].s.continent : null;
    const otherCont = arr.find((x) => x.s.continent !== homeCont && x.s.continent !== UNASSIGNED) || null;

    const byCountry = new Map();
    for (const x of arr) if (!x.s.unassigned && !byCountry.has(x.s.country)) byCountry.set(x.s.country, x);
    const countries = [...byCountry.values()];

    return { arr, closest: arr[0], farthest: arr[arr.length - 1], otherCont, homeCont, opp, anti, median, mean, within, byCont, countries, excluded: S.mapped.length - pool.length, mi };
  },

  /* ---------- page ---------- */

  sandCard(x, label, extraHtml = "") {
    const s = x.s;
    const c = S.countries.get(s.country);
    return `<article class="hero-card">
      <div class="hc-label">${esc(label)}</div>
      <div class="hc-dist">${esc(fmtKm(x.d))}</div>
      <div class="hc-who"><span class="tag${s.id ? "" : " empty"}">${esc(s.id || t("no ID"))}</span><strong>${esc(sandName(s))}</strong></div>
      <div class="hc-where"><i class="dot" style="--c:${contColor(s.continent)}"></i>${flagHtml(c && c.iso)}<span>${esc(sandCountry(s))}</span></div>
      ${extraHtml}
      <button class="btn" data-sand="${esc(s.key)}">${icon("mapi")}${esc(t("Show on map"))}</button>
    </article>`;
  },

  renderPage() {
    const root = $("#distance-root");
    if (!root || !S.loaded) return;
    const st = Home.state;

    const unitSeg = `<div class="seg" id="unit-seg" role="group" aria-label="${esc(t("Distance unit"))}">
      <button data-unit="km" aria-pressed="${S.unit === "km"}">${esc(t("Kilometres"))}</button>
      <button data-unit="mi" aria-pressed="${S.unit === "mi"}">${esc(t("Miles"))}</button></div>`;

    const cands = st.results.length > 1
      ? `<div class="cands"><p>${esc(t("Which one do you mean?"))}</p><ul>${st.results.map((r, i) => `<li><button data-cand="${i}">${icon("locate")}<span>${esc(r.label)}</span></button></li>`).join("")}</ul></div>` : "";

    const homeNow = S.home
      ? `<div class="home-now">${icon("home")}<span class="hn-label">${esc(t("Home"))}</span><strong>${esc(S.home.label)}</strong>
         <button class="link" id="home-forget">${esc(t("Forget my location"))}</button></div>` : "";

    const head = `
      <div class="dist-top"><div class="grow"></div>${S.home && S.mapped.length ? `<button class="btn" id="share-open">${icon("share")}${esc(t("Create share image"))}</button>` : ""}${unitSeg}</div>
      <div class="card home-card">
        <form class="home-form" id="home-form" autocomplete="off">
          <label class="search">${icon("search")}
            <input id="home-q" type="search" value="${esc(st.q)}" placeholder="${esc(t("Address, city or postcode"))}" aria-label="${esc(t("Where do you live?"))}" />
          </label>
          <button class="btn primary" type="submit" ${st.busy ? "disabled" : ""}>${esc(st.busy ? t("Searching…") : t("Find"))}</button>
          <button class="btn" type="button" id="home-geo" ${st.geoBusy ? "disabled" : ""}>${icon("locate")}${esc(st.geoBusy ? t("Locating…") : t("Use my location"))}</button>
        </form>
        ${st.error ? `<p class="form-error" role="alert">${esc(st.error)}</p>` : ""}
        ${cands}
        ${homeNow}
        <p class="fine">${esc(t("Your address is sent to OpenStreetMap’s Nominatim search to find its coordinates. Your location is stored only in this browser."))}</p>
      </div>`;

    if (!S.home) {
      root.innerHTML = head + `<div class="empty-state big"><strong>${esc(t("Where do you live?"))}</strong><span>${esc(t("Enter an address to see which sands are closest to home, which travelled furthest, and more."))}</span></div>`;
      return;
    }
    if (!S.mapped.length) { root.innerHTML = head; return; }

    const R = Home.compute();
    const heroes = `<div class="hero-grid">
      ${Home.sandCard(R.closest, t("Closest to home"))}
      ${Home.sandCard(R.farthest, t("Farthest from home"))}
      ${R.otherCont ? Home.sandCard(R.otherCont, t("Nearest from another continent")) : ""}
    </div>
    <div class="antipode">${icon("globe")}<span>${esc(t("The exact opposite side of the Earth from home is at {coords}. The nearest sand to it is {name}, {dist} away from that spot.", { coords: `${R.anti.lat.toFixed(1)}, ${R.anti.lng.toFixed(1)}`, name: `${R.opp.s.id} ${sandName(R.opp.s)}`, dist: fmtKm(R.opp.d) }))}</span>
      <button class="link" data-sand="${esc(R.opp.s.key)}">${esc(t("Show on map"))}</button></div>`;

    const unit = R.mi ? "mi" : "km";
    const ledger = `<div class="ledger">
      ${R.within.map((w) => `<div><div class="v">${fmt(w.n)}</div><div class="l">${esc(t("Within {d}", { d: `${fmt(w.lim)} ${unit}` }))}</div><div class="s">${esc(t("{p}% of the collection", { p: Math.round((w.n / R.arr.length) * 100) }))}</div></div>`).join("")}
      <div><div class="v">${esc(fmtKm(R.median).replace(/ (km|mi)$/, ""))}</div><div class="l">${esc(t("Median distance"))}</div><div class="s">${esc(unit)}</div></div>
      <div><div class="v">${esc(fmtKm(R.mean).replace(/ (km|mi)$/, ""))}</div><div class="l">${esc(t("Average distance"))}</div><div class="s">${esc(unit)}</div></div>
    </div>`;

    const conts = [...R.byCont.values()].sort((a, b) => a.d - b.d);
    const contCards = `<div class="card"><h2>${esc(t("Nearest sand on each continent"))}</h2>
      <ul class="mini-list">${conts.map((x) => `<li><button data-sand="${esc(x.s.key)}">
        <i class="dot" style="--c:${contColor(x.s.continent)}"></i>
        <span class="ml-main"><strong>${esc(contLabel(x.s.continent))}</strong><span>${esc(x.s.id)} · ${esc(sandName(x.s))}</span></span>
        <span class="ml-dist">${esc(fmtKm(x.d))}</span></button></li>`).join("")}</ul></div>`;

    const cs = R.countries;
    const nearC = cs.slice(0, 5), farC = cs.slice(-5).reverse();
    const cRow = (x) => { const c = S.countries.get(x.s.country); return `<li><button data-sand="${esc(x.s.key)}">${flagHtml(c && c.iso)}<span class="ml-main"><strong>${esc(countryLabel(x.s.country))}</strong></span><span class="ml-dist">${esc(fmtKm(x.d))}</span></button></li>`; };
    const countryCards = `<div class="card"><h2>${esc(t("Countries by distance"))}</h2>
      <h3 class="sub">${esc(t("Nearest"))}</h3><ul class="mini-list">${nearC.map(cRow).join("")}</ul>
      <h3 class="sub">${esc(t("Farthest"))}</h3><ul class="mini-list">${farC.map(cRow).join("")}</ul></div>`;

    const list = Home.listHtml(R);
    const listCard = `<div class="card wide"><div class="card-head"><h2>${esc(t("Closest and farthest ten"))}</h2>
      <div class="seg" id="dist-tab" role="group"><button data-tab="near" aria-pressed="${st.tab === "near"}">${esc(t("Closest 10"))}</button><button data-tab="far" aria-pressed="${st.tab === "far"}">${esc(t("Farthest 10"))}</button></div></div>
      <ol class="rank" id="dist-list">${list}</ol></div>`;

    const chartCard = `<div class="card wide"><h2>${esc(t("How far away the sands are"))}</h2><div class="chart-box"><canvas id="ch-dist"></canvas></div></div>`;
    const note = R.excluded ? `<p class="fine">${esc(t("{n} samples with suspicious coordinates are left out of these numbers. See Review.", { n: R.excluded }))}</p>` : "";

    root.innerHTML = head + heroes + ledger + `<div class="stats-grid">${contCards}${countryCards}${listCard}${chartCard}</div>` + note;
    Home.drawChart(R);
  },

  listHtml(R) {
    const rows = Home.state.tab === "near" ? R.arr.slice(0, 10) : R.arr.slice(-10).reverse();
    const max = R.farthest.d || 1;
    return rows.map((x, i) => `<li><button data-sand="${esc(x.s.key)}">
      <span class="rk">${i + 1}</span>
      <span class="tag">${esc(x.s.id || "–")}</span>
      <span class="rk-main"><strong>${esc(sandName(x.s))}</strong><span>${esc(sandCountry(x.s))}</span></span>
      <span class="rk-bar"><i style="width:${Math.max(2, (x.d / max) * 100)}%"></i></span>
      <span class="rk-dist">${esc(fmtKm(x.d))}</span></button></li>`).join("");
  },

  drawChart(R) {
    if (Home.chart) { Home.chart.destroy(); Home.chart = null; }
    const canvas = $("#ch-dist");
    if (!canvas || !window.Chart) return;
    chartDefaults();
    const band = R.mi ? 500 : 1000;                 // band width in the chosen unit
    const bandKm = band / (R.mi ? 0.621371 : 1);
    const maxD = R.farthest.d;
    const n = Math.max(1, Math.ceil(maxD / bandKm));
    const counts = new Array(n).fill(0);
    for (const x of R.arr) counts[Math.min(n - 1, Math.floor(x.d / bandKm))]++;
    const unit = R.mi ? "mi" : "km";
    const labels = counts.map((_, i) => `${fmt(i * band)}–${fmt((i + 1) * band)}`);
    Home.chart = new Chart(canvas, {
      type: "bar",
      data: { labels, datasets: [{ data: counts, backgroundColor: css("--chart-2"), borderRadius: 3, barPercentage: 0.9, categoryPercentage: 0.95 }] },
      options: {
        responsive: true, maintainAspectRatio: false, layout: { padding: { top: 16 } },
        plugins: { legend: { display: false }, tooltip: { callbacks: { title: (it) => `${it[0].label} ${unit}`, label: (c) => t("{n} samples", { n: fmt(c.parsed.y) }) } } },
        scales: { x: { grid: { display: false }, ticks: { maxRotation: 60, autoSkip: true, maxTicksLimit: isMobile() ? 6 : 12 }, title: { display: true, text: unit } }, y: { beginAtZero: true, ticks: { precision: 0 }, grace: "6%" } }
      },
      plugins: [valueLabels]
    });
  },


  /* ---------- share image ---------- */

  shareOpts: { city: false },

  caption(R) {
    return t("My closest sand is {a} from home; my farthest is {b} away.", { a: fmtKm(R.closest.d), b: fmtKm(R.farthest.d) }) +
      " " + location.href.split("#")[0];
  },

  /** Draws the 1080 × 1350 picture. Only canvas drawing, no map tiles, so the image can be exported. */
  async drawShare(canvas) {
    const R = Home.compute();
    const W = 1080, H = 1350;
    canvas.width = W; canvas.height = H;
    const x = canvas.getContext("2d");
    try { await Promise.all([document.fonts.load('400 100px "Instrument Serif"'), document.fonts.load('600 30px "Instrument Sans"'), document.fonts.load('400 30px "Instrument Sans"')]); } catch (_) {}
    const serif = '"Instrument Serif", Georgia, serif', sans = '"Instrument Sans", system-ui, sans-serif';
    const INK = "#10222b", PAPER = "#f1ece0", MUTED = "#9bb0b6", SAND = "#e0b96c", TEAL = "#7fc8d4";

    x.fillStyle = INK; x.fillRect(0, 0, W, H);

    // brand
    x.save(); x.translate(60, 56); x.scale(2, 2);
    x.fillStyle = SAND; x.fill(new Path2D("M8 0h16a8 8 0 0 1 8 8v16a8 8 0 0 1-8 8H8a8 8 0 0 1-8-8V8a8 8 0 0 1 8-8z"));
    x.fillStyle = INK; x.fill(new Path2D("M4 22c4-6 7-6 10-2s7 3 14-6v14H4z"));
    x.restore();
    x.fillStyle = PAPER; x.font = `400 50px ${serif}`; x.textBaseline = "alphabetic";
    x.fillText(t("Sand Archive"), 142, 106);

    x.fillStyle = MUTED; x.font = `600 38px ${sans}`;
    x.fillText(t("How far are the sands from me?"), 60, 206);
    if (Home.shareOpts.city && S.home) {
      x.fillStyle = SAND; x.font = `500 32px ${sans}`;
      x.fillText(t("Measured from {city}", { city: S.home.label.split(",")[0].trim() }), 60, 252);
    }

    // world of dots
    const mx = 60, my = 290, mw = 960, mh = 480;
    x.save();
    x.beginPath(); x.rect(mx, my, mw, mh); x.clip();
    x.fillStyle = "rgba(255,255,255,0.045)"; x.fillRect(mx, my, mw, mh);
    const px = (lng) => mx + ((((lng + 180) % 360) + 360) % 360) / 360 * mw;
    const py = (lat) => my + ((90 - lat) / 180) * mh;
    x.lineWidth = 1;
    for (let g = -150; g <= 150; g += 30) { x.strokeStyle = "rgba(255,255,255,0.07)"; x.beginPath(); x.moveTo(px(g), my); x.lineTo(px(g), my + mh); x.stroke(); }
    for (let g = -60; g <= 60; g += 30) { x.strokeStyle = g === 0 ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.07)"; x.beginPath(); x.moveTo(mx, py(g)); x.lineTo(mx + mw, py(g)); x.stroke(); }
    x.fillStyle = "rgba(224,185,108,0.55)";
    for (const sd of S.mapped) { x.beginPath(); x.arc(px(sd.lng), py(sd.lat), 2.6, 0, Math.PI * 2); x.fill(); }

    const arc = (target, color) => {
      const pts = greatCircle(S.home, target, 90);
      x.strokeStyle = color; x.lineWidth = 4; x.lineCap = "round"; x.beginPath();
      let prevX = null;
      pts.forEach(([la, lo], i) => {
        const X = px(lo), Y = py(la);
        if (i === 0 || (prevX !== null && Math.abs(X - prevX) > mw / 2)) x.moveTo(X, Y); else x.lineTo(X, Y);
        prevX = X;
      });
      x.stroke();
      x.fillStyle = color; x.strokeStyle = INK; x.lineWidth = 4;
      x.beginPath(); x.arc(px(target.lng), py(target.lat), 11, 0, Math.PI * 2); x.fill(); x.stroke();
    };
    arc(R.closest.s, TEAL);
    arc(R.farthest.s, SAND);
    x.fillStyle = "#fff"; x.strokeStyle = INK; x.lineWidth = 4;
    x.beginPath(); x.arc(px(S.home.lng), py(S.home.lat), 14, 0, Math.PI * 2); x.fill(); x.stroke();
    x.fillStyle = INK; x.beginPath(); x.arc(px(S.home.lng), py(S.home.lat), 5, 0, Math.PI * 2); x.fill();
    x.restore();

    // two big numbers, shrunk together until both fit their column
    const colW = 450;
    const d1 = fmtKm(R.closest.d), d2 = fmtKm(R.farthest.d);
    let size = 132;
    do { x.font = `400 ${size}px ${serif}`; size -= 4; } while (size > 60 && (x.measureText(d1).width > colW || x.measureText(d2).width > colW));
    size += 4;

    const wrap = (text, maxW, maxLines) => {
      const words = text.split(/\s+/), lines = []; let cur = "";
      for (const w of words) {
        const test = cur ? cur + " " + w : w;
        if (x.measureText(test).width > maxW && cur) { lines.push(cur); cur = w; } else cur = test;
      }
      if (cur) lines.push(cur);
      if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = lines[maxLines - 1].replace(/.{0,2}$/, "…"); }
      return lines;
    };
    const block = (bx, label, dist, item, color) => {
      const sd = item.s;
      x.fillStyle = MUTED; x.font = `600 30px ${sans}`; x.fillText(label, bx, 846);
      x.fillStyle = color; x.font = `400 ${size}px ${serif}`; x.fillText(dist, bx, 846 + size * 0.95);
      let y = 846 + size * 0.95 + 58;
      x.fillStyle = PAPER; x.font = `700 32px ${sans}`;
      const idW = x.measureText((sd.id || "") + "  ").width;
      x.fillText(sd.id || "", bx, y);
      x.font = `400 32px ${sans}`;
      const lines = wrap(sandName(sd), colW - idW, 2);
      lines.forEach((ln, i) => { x.fillText(ln, bx + idW, y + i * 40); });
      y += (lines.length - 1) * 40 + 44;
      x.fillStyle = MUTED; x.font = `400 28px ${sans}`;
      x.fillText(sandCountry(sd), bx, y);
    };
    block(60, t("Closest sand"), d1, R.closest, TEAL);
    block(570, t("Farthest sand"), d2, R.farthest, SAND);

    // footer
    x.strokeStyle = "rgba(255,255,255,0.12)"; x.lineWidth = 2; x.beginPath(); x.moveTo(60, 1176); x.lineTo(W - 60, 1176); x.stroke();
    const w3 = R.within[2];
    x.fillStyle = PAPER; x.font = `500 30px ${sans}`;
    x.fillText(t("{n} samples from {c} countries", { n: fmt(S.all.length), c: fmt([...S.countries.values()].filter((c) => c.name !== UNASSIGNED).length) }), 60, 1230);
    x.fillStyle = MUTED; x.font = `400 28px ${sans}`;
    x.fillText(`${fmt(w3.n)} ${t("sands within {r}", { r: `${fmt(w3.lim)} ${R.mi ? "mi" : "km"}` })}`, 60, 1274);
    x.textAlign = "right";
    x.fillText((location.host + location.pathname).replace(/\/index\.html$/, "").replace(/\/$/, "") || location.host, W - 60, 1274);
    x.textAlign = "left";
  },

  async openShare() {
    if (!S.home || !S.mapped.length) return;
    let dlg = $("#share-dialog");
    if (!dlg) {
      dlg = document.createElement("dialog");
      dlg.id = "share-dialog"; dlg.className = "share-dialog";
      document.body.appendChild(dlg);
      dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
      dlg.addEventListener("click", (e) => Home.onShareClick(e));
      dlg.addEventListener("change", (e) => { if (e.target.id === "share-city") { Home.shareOpts.city = e.target.checked; Home.drawShare($("#share-canvas")); } });
    }
    const canShareFiles = typeof navigator.canShare === "function" && typeof File === "function";
    dlg.innerHTML = `
      <div class="sd-head"><strong>${esc(t("Share your distances"))}</strong><button class="icon-btn" data-act="sd-close" aria-label="${esc(t("Close"))}">${icon("close")}</button></div>
      <canvas id="share-canvas" aria-label="${esc(t("Preview of the share image"))}"></canvas>
      <label class="check"><input type="checkbox" id="share-city" ${Home.shareOpts.city ? "checked" : ""} /><span>${esc(t("Show my city on the image"))}</span></label>
      <p class="fine">${esc(t("Your address is never put on the image. Showing your city is optional."))}</p>
      <div class="sd-actions">
        <button class="btn primary" data-act="sd-download">${icon("download")}${esc(t("Download image"))}</button>
        ${canShareFiles ? `<button class="btn" data-act="sd-share">${icon("share")}${esc(t("Share"))}</button>` : ""}
        ${typeof ClipboardItem === "function" ? `<button class="btn" data-act="sd-copyimg">${icon("copy")}${esc(t("Copy image"))}</button>` : ""}
        <button class="btn" data-act="sd-copytext">${icon("copy")}${esc(t("Copy caption"))}</button>
      </div>`;
    if (!dlg.open) dlg.showModal();
    await Home.drawShare($("#share-canvas"));
  },

  async onShareClick(e) {
    const a = e.target.closest("[data-act]");
    if (!a) return;
    const act = a.dataset.act, canvas = $("#share-canvas");
    if (act === "sd-close") { $("#share-dialog").close(); return; }
    if (act === "sd-copytext") { copyText(Home.caption(Home.compute()), t("Caption copied")); return; }
    const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
    if (!blob) return;
    if (act === "sd-download") {
      const url = URL.createObjectURL(blob), link = document.createElement("a");
      link.href = url; link.download = "sand-distances.png"; document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else if (act === "sd-share") {
      const file = new File([blob], "sand-distances.png", { type: "image/png" });
      try {
        if (navigator.canShare({ files: [file] })) await navigator.share({ files: [file], text: Home.caption(Home.compute()) });
        else toast(t("Sharing isn’t supported here. Use Download instead."));
      } catch (_) { /* cancelled */ }
    } else if (act === "sd-copyimg") {
      try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); toast(t("Image copied")); }
      catch (_) { toast(t("Couldn’t copy the image. Use Download instead.")); }
    }
  },

  bind() {
    const root = $("#distance-root");
    root.addEventListener("submit", (e) => { if (e.target.id === "home-form") { e.preventDefault(); Home.search(); } });
    root.addEventListener("input", (e) => { if (e.target.id === "home-q") Home.state.q = e.target.value; });
    root.addEventListener("click", (e) => {
      const unit = e.target.closest("[data-unit]");
      if (unit) {
        S.unit = unit.dataset.unit; store.set("unit", S.unit);
        Home.renderPage();
        const sel = S.byKey.get(S.selectedKey); if (sel) showDrawer(sel);
        return;
      }
      const cand = e.target.closest("[data-cand]");
      if (cand) { Home.pick(Number(cand.dataset.cand)); return; }
      if (e.target.closest("#home-geo")) { Home.locate(); return; }
      if (e.target.closest("#share-open")) { Home.openShare(); return; }
      if (e.target.closest("#home-forget")) { Home.clearHome(); toast(t("Location forgotten")); return; }
      const tab = e.target.closest("[data-tab]");
      if (tab) {
        Home.state.tab = tab.dataset.tab;
        $$("#dist-tab button").forEach((b) => b.setAttribute("aria-pressed", String(b === tab)));
        $("#dist-list").innerHTML = Home.listHtml(Home.compute());
        return;
      }
      const sand = e.target.closest("[data-sand]");
      if (sand) selectSand(sand.dataset.sand);
    });
  }
};
