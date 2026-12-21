/**
 * Labels
 * ---------------------------------------------------------------------------
 * Prints jar labels on standard label sheets (or a custom grid). Each label has
 * the Alpha-3 ID, place, country, coordinates and a QR code that opens the
 * sample on this site. Printing uses the browser's print dialog, so "Save as
 * PDF" works too. The samples are whatever the filters currently select.
 */
"use strict";

const PAGES = { A4: [210, 297], Letter: [215.9, 279.4] };
const LABEL_PRESETS = [
  { id: "l7160", name: "Avery L7160 · 63.5 × 38.1 mm · 21 / A4", page: "A4", cols: 3, rows: 7, w: 63.5, h: 38.1, top: 15.1, left: 7.2, gx: 2.5, gy: 0 },
  { id: "l7163", name: "Avery L7163 · 99.1 × 38.1 mm · 14 / A4", page: "A4", cols: 2, rows: 7, w: 99.1, h: 38.1, top: 15.1, left: 4.7, gx: 2.5, gy: 0 },
  { id: "l7651", name: "Avery L7651 · 38.1 × 21.2 mm · 65 / A4", page: "A4", cols: 5, rows: 13, w: 38.1, h: 21.2, top: 10.7, left: 4.7, gx: 2.5, gy: 0 },
  { id: "a5160", name: "Avery 5160 · 66.7 × 25.4 mm · 30 / Letter", page: "Letter", cols: 3, rows: 10, w: 66.7, h: 25.4, top: 12.7, left: 4.8, gx: 3.2, gy: 0 },
  { id: "a5163", name: "Avery 5163 · 101.6 × 50.8 mm · 10 / Letter", page: "Letter", cols: 2, rows: 5, w: 101.6, h: 50.8, top: 12.7, left: 4.8, gx: 3.2, gy: 0 }
];
const MM = 96 / 25.4; // CSS pixels per millimetre

const Labels = {
  st: Object.assign({
    preset: "l7160", page: "A4",
    custom: { cols: 3, rows: 8, w: 70, h: 36, top: 8, left: 0, gx: 0, gy: 0 },
    place: true, country: true, coords: true, note: false, qr: true,
    guides: false, scale: 100, skip: 0, copies: 1, baseUrl: ""
  }, store.get("labels", {})),
  qrCache: new Map(),

  save() { store.set("labels", Labels.st); },

  baseUrl() { return (Labels.st.baseUrl || location.href.split("#")[0]).trim(); },

  /** Sheet geometry in mm for the chosen preset or custom grid */
  geometry() {
    const st = Labels.st;
    const p = LABEL_PRESETS.find((x) => x.id === st.preset);
    const g = p ? { ...p } : { page: st.page, ...st.custom };
    for (const k of ["cols", "rows"]) g[k] = Math.max(1, Math.min(k === "cols" ? 12 : 40, Math.round(Number(g[k]) || 1)));
    for (const k of ["w", "h"]) g[k] = Math.max(10, Math.min(250, Number(g[k]) || 10));
    for (const k of ["top", "left", "gx", "gy"]) g[k] = Math.max(0, Math.min(100, Number(g[k]) || 0));
    const [pw, ph] = PAGES[g.page] || PAGES.A4;
    g.pw = pw; g.ph = ph;
    g.fits = g.left + g.cols * g.w + (g.cols - 1) * g.gx <= pw + 0.5 && g.top + g.rows * g.h + (g.rows - 1) * g.gy <= ph + 0.5;
    return g;
  },

  qrSvg(text) {
    if (typeof qrcode !== "function") return "";
    if (Labels.qrCache.has(text)) return Labels.qrCache.get(text);
    let svg = "";
    try {
      const qr = qrcode(0, "M");
      qr.addData(text); qr.make();
      svg = qr.createSvgTag({ cellSize: 1, margin: 0, scalable: true });
      svg = svg.replace(/<svg([^>]*?)\swidth="[^"]*"/, "<svg$1").replace(/<svg([^>]*?)\sheight="[^"]*"/, "<svg$1");
    } catch (_) { svg = ""; }
    Labels.qrCache.set(text, svg);
    return svg;
  },

  coord(v, pos, neg) {
    const d = compass();
    return `${Math.abs(v).toFixed(3)}° ${v >= 0 ? d[pos] : d[neg]}`;
  },

  labelHtml(s, g) {
    const st = Labels.st;
    const dim = `width:${g.w}mm;height:${g.h}mm;`;
    if (!s) return `<div class="lb" style="${dim}"></div>`;
    const sc = st.scale / 100;
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const idPt = clamp(g.h * 0.42, 9, 24) * sc, namePt = clamp(g.h * 0.24, 6.5, 12) * sc, smallPt = clamp(g.h * 0.17, 5.5, 9) * sc;
    const qrMm = st.qr ? Math.min(g.h * 0.62, g.w * 0.34) : 0;
    const lines = g.h < 28 ? 2 : g.h < 45 ? 3 : 5;
    const link = `${Labels.baseUrl()}#/explore?sand=${encodeURIComponent(s.key)}`;
    const qr = st.qr ? Labels.qrSvg(link) : "";
    const where = st.country ? sandCountry(s) : "";
    const coords = st.coords && s.hasCoords ? `${Labels.coord(s.lat, "N", "S")}  ${Labels.coord(s.lng, "E", "W")}` : "";
    return `<div class="lb${st.guides ? " g" : ""}" style="${dim}--qr:${qrMm}mm;--lines:${lines}">
      <div class="lb-text">
        <div class="lb-id" style="font-size:${idPt.toFixed(1)}pt">${esc(s.id || "–")}</div>
        ${st.place ? `<div class="lb-name" style="font-size:${namePt.toFixed(1)}pt">${esc(sandName(s))}</div>` : ""}
        <div class="lb-meta" style="font-size:${smallPt.toFixed(1)}pt">
          ${where ? `<div>${esc(where)}</div>` : ""}
          ${coords ? `<div class="lb-co">${esc(coords)}</div>` : ""}
          ${st.note && s.notes ? `<div class="lb-note">${esc(s.notes)}</div>` : ""}
        </div>
      </div>
      ${qr ? `<div class="lb-qr">${qr}</div>` : ""}
    </div>`;
  },

  pageHtml(cells, g) {
    return `<div class="lp" style="width:${g.pw}mm;height:${g.ph}mm;padding:${g.top}mm 0 0 ${g.left}mm">
      <div class="lp-grid" style="grid-template-columns:repeat(${g.cols},${g.w}mm);grid-auto-rows:${g.h}mm;column-gap:${g.gx}mm;row-gap:${g.gy}mm">
      ${cells.map((s) => Labels.labelHtml(s, g)).join("")}</div></div>`;
  },

  /** Samples to print, repeated per copy and shifted by the number of labels to skip on a used sheet */
  cells(g) {
    const st = Labels.st;
    const items = S.filtered.flatMap((s) => Array(Math.max(1, Math.min(50, Math.round(Number(st.copies) || 1)))).fill(s));
    const list = [...Array(Math.max(0, Math.min(g.cols * g.rows - 1, Math.round(Number(st.skip) || 0)))).fill(null), ...items];
    return { list, per: g.cols * g.rows, count: items.length, pages: Math.max(1, Math.ceil(list.length / (g.cols * g.rows))) };
  },

  /* ---------- page ---------- */

  render() {
    const root = $("#labels-root");
    if (!root || !S.loaded) return;
    const st = Labels.st, c = st.custom;
    const isCustom = st.preset === "custom";
    const num = (id, label, val, extra = "") => `<label><span>${esc(label)}</span><input type="number" id="${id}" value="${val}" step="any" ${extra} /></label>`;
    const chk = (id, label, on) => `<label class="check"><input type="checkbox" id="${id}" ${on ? "checked" : ""} /><span>${esc(label)}</span></label>`;

    root.innerHTML = `
      <div class="lb-layout">
        <div class="card lb-controls">
          <h2>${esc(t("Label sheet"))}</h2>
          <label class="field"><span>${esc(t("Format"))}</span>
            <select id="lb-preset">${LABEL_PRESETS.map((p) => `<option value="${p.id}" ${st.preset === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
            <option value="custom" ${isCustom ? "selected" : ""}>${esc(t("Custom grid"))}</option></select></label>
          ${isCustom ? `<div class="lb-custom">
            <label><span>${esc(t("Paper"))}</span><select id="lb-page"><option value="A4" ${st.page === "A4" ? "selected" : ""}>A4</option><option value="Letter" ${st.page === "Letter" ? "selected" : ""}>Letter</option></select></label>
            ${num("lb-c-cols", t("Columns"), c.cols)}${num("lb-c-rows", t("Rows"), c.rows)}
            ${num("lb-c-w", t("Label width (mm)"), c.w)}${num("lb-c-h", t("Label height (mm)"), c.h)}
            ${num("lb-c-top", t("Top margin (mm)"), c.top)}${num("lb-c-left", t("Left margin (mm)"), c.left)}
            ${num("lb-c-gx", t("Gap between columns (mm)"), c.gx)}${num("lb-c-gy", t("Gap between rows (mm)"), c.gy)}
          </div>` : ""}

          <h2>${esc(t("What goes on a label"))}</h2>
          <div class="lb-checks">
            <label class="check"><input type="checkbox" checked disabled /><span>${esc(t("ID"))}</span></label>
            ${chk("lb-place", t("Place name"), st.place)}${chk("lb-country", t("Country"), st.country)}
            ${chk("lb-coords", t("Coordinates"), st.coords)}${chk("lb-note", t("Note"), st.note)}
            ${chk("lb-qr", t("QR code"), st.qr)}
          </div>
          ${st.qr ? `<label class="field"><span>${esc(t("QR code opens this address"))}</span><input type="text" id="lb-base" value="${esc(Labels.baseUrl())}" spellcheck="false" /></label>
            <p class="fine">${esc(t("Use the address of your published site, so the codes keep working when the labels are on the jars."))}</p>` : ""}

          <h2>${esc(t("Printing"))}</h2>
          <div class="lb-nums">
            <label><span>${esc(t("Copies of each"))}</span><input type="number" id="lb-copies" min="1" max="50" value="${st.copies}" /></label>
            <label><span>${esc(t("Skip first labels"))}</span><input type="number" id="lb-skip" min="0" value="${st.skip}" /></label>
            <label><span>${esc(t("Text size"))} <b id="lb-scale-v">${st.scale}%</b></span><input type="range" id="lb-scale" min="70" max="140" step="5" value="${st.scale}" /></label>
          </div>
          ${chk("lb-guides", t("Show cut guides (good for a test print on plain paper)"), st.guides)}
          <div class="lb-summary" id="lb-summary" aria-live="polite"></div>
          <button class="btn primary big" id="lb-print">${icon("printer")}${esc(t("Print labels"))}</button>
          <p class="fine">${esc(t("In the print dialog choose “Actual size” or 100%, and turn off headers and footers. To make a PDF, pick “Save as PDF” as the printer."))}</p>
        </div>
        <div class="lb-preview-wrap"><div id="lb-preview" class="lb-preview"></div></div>
      </div>`;
    Labels.update();
  },

  update() {
    const box = $("#lb-preview"), sum = $("#lb-summary");
    if (!box || !sum) return;
    const g = Labels.geometry(), cx = Labels.cells(g);
    const empty = !S.filtered.length;
    sum.innerHTML = empty
      ? `<span class="warn-text">${esc(t("No samples match your filters, so there is nothing to print."))}</span>`
      : `<strong>${esc(t("{n} labels on {p} pages", { n: fmt(cx.count), p: fmt(cx.pages) }))}</strong> <span>${esc(t("{k} per page", { k: g.cols * g.rows }))}</span>` +
        (g.fits ? "" : `<span class="warn-text">${esc(t("This grid doesn’t fit on the paper."))}</span>`) +
        (Labels.st.qr && typeof qrcode !== "function" ? `<span class="warn-text">${esc(t("The QR code library didn’t load."))}</span>` : "");
    $("#lb-print").disabled = empty;

    const shown = Math.min(2, cx.pages);
    let html = "";
    for (let p = 0; p < shown; p++) html += `<div class="lp-holder"><div class="lp-scale">${Labels.pageHtml(cx.list.slice(p * cx.per, (p + 1) * cx.per), g)}</div></div>`;
    if (cx.pages > shown) html += `<p class="fine">${esc(t("Preview shows the first {n} pages of {total}.", { n: shown, total: fmt(cx.pages) }))}</p>`;
    box.innerHTML = html;
    Labels.fit();
  },

  /** Scale the real-size page to fit the preview column */
  fit() {
    $$("#lb-preview .lp-holder").forEach((h) => {
      const sc = h.firstElementChild, page = sc.firstElementChild;
      const pw = parseFloat(page.style.width) * MM, ph = parseFloat(page.style.height) * MM;
      const k = Math.min(1, (h.clientWidth || pw) / pw);
      sc.style.transform = `scale(${k})`;
      h.style.height = `${ph * k}px`;
    });
  },

  print() {
    const sheet = $("#print-sheet");
    if (!sheet || !S.filtered.length) return;
    toast(t("Preparing labels…"));
    setTimeout(() => {
      const g = Labels.geometry(), cx = Labels.cells(g);
      let html = "";
      for (let p = 0; p < cx.pages; p++) html += Labels.pageHtml(cx.list.slice(p * cx.per, (p + 1) * cx.per), g);
      sheet.innerHTML = html;
      let style = $("#print-page-style");
      if (!style) { style = document.createElement("style"); style.id = "print-page-style"; document.head.appendChild(style); }
      style.textContent = `@page { size: ${g.pw}mm ${g.ph}mm; margin: 0; }`;
      window.print();
    }, 60);
  },

  bind() {
    const root = $("#labels-root");
    const st = Labels.st;
    const num = (v, d) => (Number.isFinite(Number(v)) && v !== "" ? Number(v) : d);
    const apply = (e) => {
      const id = e.target.id;
      if (!id || !id.startsWith("lb-")) return;
      if (id === "lb-preset") { st.preset = e.target.value; Labels.save(); Labels.render(); return; }
      if (id === "lb-page") st.page = e.target.value;
      else if (id.startsWith("lb-c-")) st.custom[id.slice(5)] = num(e.target.value, st.custom[id.slice(5)]);
      else if (id === "lb-place") st.place = e.target.checked;
      else if (id === "lb-country") st.country = e.target.checked;
      else if (id === "lb-coords") st.coords = e.target.checked;
      else if (id === "lb-note") st.note = e.target.checked;
      else if (id === "lb-guides") st.guides = e.target.checked;
      else if (id === "lb-qr") { st.qr = e.target.checked; Labels.save(); Labels.render(); return; }
      else if (id === "lb-base") st.baseUrl = e.target.value;
      else if (id === "lb-copies") st.copies = num(e.target.value, 1);
      else if (id === "lb-skip") st.skip = num(e.target.value, 0);
      else if (id === "lb-scale") { st.scale = num(e.target.value, 100); const v = $("#lb-scale-v"); if (v) v.textContent = `${st.scale}%`; }
      Labels.save();
      Labels.update();
    };
    root.addEventListener("input", apply);
    root.addEventListener("change", apply);
    root.addEventListener("click", (e) => { if (e.target.closest("#lb-print")) Labels.print(); });
    window.addEventListener("resize", debounce(() => Labels.fit(), 100));
    window.addEventListener("afterprint", () => { const s = $("#print-sheet"); if (s) s.innerHTML = ""; });
  }
};
