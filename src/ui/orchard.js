import { app, $, esc, modal, toast, confirmBox, txtOn, fmt1, svgEl, plural } from "./util.js";
import { parseCoords, hav } from "../core/model.js";
import { fetchSite, siteKey } from "../core/site.js";
import { aspName, aspectColor } from "./catalog.js";

/* ---------- pomocné ---------- */
const cur = () => app.byOrch[app.orch] || null;
const geno = (o, treeId) => o.genotypes.find(g => g.tree === treeId);
// genotyp se jmenuje podle katalogu: Název – doplňující název
const nameOf = t => t ? t.short + (t.sub ? " – " + t.sub : "") : "?";
const labelOf = (o, treeId) => nameOf(app.byId[treeId]);
const cut = (s, n) => s && s.length > n ? s.slice(0, n - 1) + "…" : s || "";
async function saveOrch(id, patchFn, msg) {
  try { await app.repo.update("orchard", id, patchFn, app.user); app.hooks.dataChanged(new Set([id])); if (msg) toast(msg); return true; }
  catch (e) { console.error(e); toast("Uložení se nepodařilo: " + esc(e.message), "err"); return false; }
}
export function refreshOrchardOptions() {
  const s = $("mapOrch"), v = s.value;
  s.innerHTML = `<option value="">žádný</option>` + app.orchards.filter(o => !o.archived).map(o => `<option value="${o.id}">${esc(o.name)}</option>`).join("");
  s.value = app.byOrch[v] ? v : "";
}

/* ---------- vykreslení záložky ---------- */
export function renderOrchards() {
  const list = app.orchards.filter(o => !o.archived).sort((a, b) => a.name.localeCompare(b.name, "cs"));
  if (!app.byOrch[app.orch] && list.length) app.orch = list[0].id;
  $("orchList").innerHTML = list.map(o => {
    const n = o.rows.reduce((s, r) => s + r.positions.filter(p => p.tree).length, 0);
    return `<div class="oc${o.id === app.orch ? " on" : ""}" data-o="${o.id}"><b>${esc(o.name)}</b><span>${plural(o.genotypes.length, "genotyp", "genotypy", "genotypů")} · ${plural(n, "strom", "stromy", "stromů")}</span></div>`;
  }).join("") + (list.length ? "" : `<p class="muted" style="font-size:12.5px">Zatím není evidován žádný sad.</p>`);
  $("orchList").querySelectorAll("[data-o]").forEach(d => d.addEventListener("click", () => { app.orch = d.dataset.o; renderOrchards(); }));
  const o = cur(); const el = $("orchMain");
  if (!o) { el.innerHTML = `<div class="muted" style="padding:20px">Vyberte sad.</div>`; return; }
  const placed = o.rows.reduce((s, r) => s + r.positions.filter(p => p.tree).length, 0), total = o.rows.reduce((s, r) => s + r.positions.length, 0);
  el.innerHTML = `
    <div class="ohead"><div><h2>${esc(o.name)}</h2><div class="muted" style="font-size:12.5px">${esc(o.note || "")}</div>
      <div class="muted" style="font-size:12.5px;margin-top:4px">${plural(o.genotypes.length, "genotyp", "genotypy", "genotypů")} · ${placed} z ${plural(total, "pozice", "pozic", "pozic")} osazeno${o.altRange ? ` · ${o.altRange[0]}–${o.altRange[1]} m n. m.` : ""}${o.lat != null ? ` · ${o.lat.toFixed(5)} N, ${o.lon.toFixed(5)} E` : ""}</div></div>
      <div class="acts"><button class="btn" id="oMap">Na mapě</button>${app.readOnly ? "" : `<button class="btn" id="oEdit">Údaje sadu</button>`}</div></div>
    ${o.rows.length ? `<p class="muted" style="font-size:12.5px;margin:10px 0 0">Kliknutím na strom v plánu otevřete detail matečného stromu a zvýrazníte všechny jeho výsadby.</p>
    <div class="planwrap"><svg class="plan" id="plan"></svg></div>` : `<p class="muted" style="font-size:12.5px;margin:10px 0 0">Sad nemá plán výsadby.</p>`}
    <h3>Genotypy</h3><div id="oGone"></div><div class="scrollv" style="padding:0;overflow:auto"><table class="tbl" id="oTbl"></table></div>
    <h3>Stanoviště sadu vs. matečné stromy</h3><div id="oSite"></div>
    <h3>Nadmořská výška matečných stromů vs. sad</h3><p class="note muted" style="font-size:12.5px">${o.altRange ? `Zelený pás = nadmořská výška sadu (${o.altRange[0]}–${o.altRange[1]} m n. m.). ` : ""}Body nalevo pocházejí z nižších, teplejších poloh.</p>
    <svg id="oAlt" width="100%"></svg>
    <h3>Terén stanovišť matečných stromů</h3><p class="note muted" style="font-size:12.5px" id="oTerrNote"></p>
    <div class="charts" style="display:flex;gap:28px;flex-wrap:wrap"><figure style="margin:0"><svg id="oRose" width="380" height="380"></svg><figcaption class="muted" style="font-size:12px;max-width:380px">Růžice expozic: směr = kam svah stromu směřuje, vzdálenost od středu = sklon.</figcaption></figure>
      <figure style="margin:0"><svg id="oSun" width="440" height="380"></svg><figcaption class="muted" style="font-size:12px;max-width:440px">Oslunění vs. nadmořská výška: vlevo nahoře teplá a nízká stanoviště, vpravo dole chladnější.</figcaption></figure></div>`;
  $("oMap").onclick = () => { $("mapOrch").value = o.id; $("colorBy").value = "orch"; app.hooks.showTab("vMap"); app.hooks.redrawMap(); fitOrch(o); };
  $("oEdit")?.addEventListener("click", () => openOrchardForm(o));
  if (o.rows.length) drawPlan(o); renderGenoTable(o); renderSiteCmp(o); drawAltChart(o); drawTerr(o);
}
function fitOrch(o) {
  const pts = o.genotypes.map(g => app.byId[g.tree]).filter(t => t && t.has).map(t => [t.lat, t.lon]);
  if (o.lat != null) pts.push([o.lat, o.lon]);
  if (pts.length) setTimeout(() => app.hooks.fitPoints(pts), 80);
}

/* ---------- plán sadu ---------- */
function drawPlan(o) {
  if (o.rows.some(r => r.positions.some(p => p.lat != null))) return drawFreePlan(o);
  const svg = $("plan"); svg.innerHTML = "";
  const COLW = 240, X0 = 110, nR = Math.max(1, o.rows.length), maxLen = Math.max(1, ...o.rows.map(r => r.positions.length));
  const gaps = (o.layout && o.layout.gaps) || [];
  const Y = i => 150 + i * 62 + 38 * gaps.filter(g => g.after < i).length;
  const W = X0 + nR * COLW - 20, H = Y(maxLen - 1) + 90;
  // plán se přizpůsobí šířce panelu (nejvýš skutečná velikost)
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.style.width = "100%"; svg.style.maxWidth = W + "px"; svg.style.minWidth = Math.min(W, 640) + "px"; svg.style.height = "auto";
  svgEl("rect", { x: 0, y: 0, width: W, height: H, fill: "#fffdf8" }, svg);
  const tt = svgEl("text", { x: W / 2, y: 34, "text-anchor": "middle", "font-size": 18, "font-weight": 600, fill: "#2b2a25" }, svg); tt.textContent = "Rozmístění genotypů (číslo = inv. č.)";
  const t2 = svgEl("text", { x: W / 2, y: 56, "text-anchor": "middle", "font-size": 13, fill: "#6f6a5e" }, svg); t2.textContent = "pozice = řada + číslo stromu";
  if (o.layout?.top) { const n = svgEl("text", { x: 40, y: 92, "font-size": 13, fill: "#2b2a25", "font-weight": 600 }, svg); n.textContent = o.layout.top; }
  gaps.forEach(g => {
    const y = Y(g.after) + 36; svgEl("rect", { x: 20, y, width: W - 40, height: 36, fill: "#f5e6c4", rx: 4 }, svg);
    if (g.label) { const tx = svgEl("text", { x: W / 2, y: y + 23, "text-anchor": "middle", "font-size": 12, fill: "#9a7a35" }, svg); tx.textContent = g.label; }
  });
  if (o.layout?.bottom) { const n = svgEl("text", { x: W - 160, y: H - 40, "font-size": 12, fill: "#b0861f" }, svg); n.textContent = o.layout.bottom; }
  const selTree = app.sel;
  o.rows.forEach((row, ri) => {
    const x = X0 + ri * COLW;
    svgEl("line", { x1: x, y1: 130, x2: x, y2: Y(Math.max(0, row.positions.length - 1)) + 20, stroke: "#e2dccd", "stroke-width": 2, "stroke-dasharray": "2 5" }, svg);
    const rl = svgEl("text", { x, y: H - 12, "text-anchor": "middle", "font-size": 14, "font-weight": 600, fill: "#2b2a25" }, svg);
    rl.textContent = row.label || "řada " + row.id;
    row.positions.forEach((p, i) => {
      const y = Y(i), t = p.tree ? app.byId[p.tree] : null, g = p.tree ? geno(o, p.tree) : null;
      const fill = g ? g.color : "#fff";
      const cls = ["pos"]; if (!p.tree) cls.push("empty"); if (selTree && p.tree === selTree) cls.push("hl"); else if (selTree && o.genotypes.some(x => x.tree === selTree)) cls.push("dim");
      const gr = svgEl("g", { class: cls.join(" "), tabindex: 0 }, svg);
      const ttl = svgEl("title", {}, gr); ttl.textContent = p.tree ? `${row.id}${i} · ${labelOf(o, p.tree)}${t ? ` (inv. č. ${t.invLbl})` : ""}${p.note ? " – " + p.note : ""}` : `${row.id}${i} · volná pozice`;
      svgEl("circle", { class: "c", cx: x, cy: y, r: 20, fill }, gr);
      const tn = svgEl("text", { x, y: y + 4, "text-anchor": "middle", "font-size": t && t.invLbl.length > 2 ? 11 : 12.5, "font-weight": 700, fill: p.tree ? txtOn(fill) : "#aaa", "pointer-events": "none" }, gr);
      tn.textContent = t ? t.invLbl : p.tree ? "?" : "";
      const nm = svgEl("text", { x: x + 30, y: y - 3, "font-size": 12.5, fill: p.tree ? "#2b2a25" : "#aaa" }, gr); nm.textContent = p.tree ? cut(t ? t.short : "?", 27) : "volná pozice";
      const cd = svgEl("text", { x: x + 30, y: y + 13, "font-size": 11.5, fill: "#6f6a5e" }, gr);
      cd.innerHTML = `<tspan font-weight="700" fill="#2b2a25">${row.id}${i}</tspan>${t && t.sub ? ` · <tspan font-style="italic">${esc(cut(t.sub, 24))}</tspan>` : ""}${p.note ? " · " + esc(p.note) : ""}`;
      gr.addEventListener("click", () => p.tree && app.hooks.select(p.tree));
    });
  });
}

// nepravidelná výsadba: pozice mají vlastní souřadnice → plán v metrech, sever nahoře; layout.marks = orientační
// body (např. velký strom)
function drawFreePlan(o) {
  const svg = $("plan"); svg.innerHTML = "";
  const pos = o.rows.flatMap(r => r.positions.map((p, i) => ({ ...p, code: p.code || r.id + i }))).filter(p => p.lat != null);
  const marks = (o.layout?.marks || []).filter(m => m.lat != null);
  const all = [...pos, ...marks];
  const lat0 = all.reduce((s, p) => s + p.lat, 0) / all.length, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
  const xy = p => [(p.lon - all[0].lon) * kx, (p.lat - all[0].lat) * ky];
  const P = [...all.map(xy), ...marks.flatMap(m => { const [x, y] = xy(m), r = m.r || 0; return [[x - r, y - r], [x + r, y + r]]; })], xs = P.map(p => p[0]), ys = P.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const W = 820, PAD = 70, TOP = 105, sc = Math.min((W - 2 * PAD - 180) / Math.max(1, maxX - minX), 420 / Math.max(1, maxY - minY));
  const H = TOP + (maxY - minY) * sc + 90;
  const X = p => PAD + (xy(p)[0] - minX) * sc, Y = p => TOP + (maxY - xy(p)[1]) * sc;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.style.width = "100%"; svg.style.maxWidth = W + "px"; svg.style.minWidth = Math.min(W, 560) + "px"; svg.style.height = "auto";
  svgEl("rect", { x: 0, y: 0, width: W, height: H, fill: "#fffdf8" }, svg);
  const tt = svgEl("text", { x: W / 2, y: 34, "text-anchor": "middle", "font-size": 18, "font-weight": 600, fill: "#2b2a25" }, svg); tt.textContent = "Rozmístění genotypů (číslo = inv. č.)";
  const t2 = svgEl("text", { x: W / 2, y: 56, "text-anchor": "middle", "font-size": 13, fill: "#6f6a5e" }, svg); t2.textContent = "nepravidelná výsadba · sever nahoře" + (o.layout?.source ? " · " + o.layout.source : "");
  for (const m of marks) {
    svgEl("circle", { cx: X(m), cy: Y(m), r: Math.max(14, (m.r || 0) * sc), fill: "#cfe0b4", stroke: "#7d9a55", "stroke-width": 1.2, opacity: .85 }, svg);
    const n = svgEl("text", { x: X(m), y: Y(m) + 4, "text-anchor": "middle", "font-size": 12.5, "font-style": "italic", fill: "#3f5a1e" }, svg); n.textContent = m.label;
  }
  const selTree = app.sel;
  for (const p of pos) {
    const x = X(p), y = Y(p), t = p.tree ? app.byId[p.tree] : null, g = p.tree ? geno(o, p.tree) : null, fill = g ? g.color : "#fff";
    const cls = ["pos"]; if (!p.tree) cls.push("empty"); if (selTree && p.tree === selTree) cls.push("hl"); else if (selTree && o.genotypes.some(x => x.tree === selTree)) cls.push("dim");
    const gr = svgEl("g", { class: cls.join(" "), tabindex: 0 }, svg);
    const ttl = svgEl("title", {}, gr); ttl.textContent = `${p.code} · ${p.tree ? labelOf(o, p.tree) : "volná pozice"}${t ? ` (inv. č. ${t.invLbl})` : ""}${p.note ? " – " + p.note : ""}`;
    svgEl("circle", { class: "c", cx: x, cy: y, r: 20, fill }, gr);
    const tn = svgEl("text", { x, y: y + 4, "text-anchor": "middle", "font-size": t && t.invLbl.length > 2 ? 11 : 12.5, "font-weight": 700, fill: p.tree ? txtOn(fill) : "#aaa", "pointer-events": "none" }, gr);
    tn.textContent = t ? t.invLbl : p.tree ? "?" : "";
    const nm = svgEl("text", { x: x + 26, y: y - 3, "font-size": 12.5, fill: "#2b2a25" }, gr); nm.textContent = p.tree ? cut(t ? t.short : "?", 24) : "volná pozice";
    const cd = svgEl("text", { x: x + 26, y: y + 13, "font-size": 11.5, fill: "#6f6a5e" }, gr);
    cd.innerHTML = `<tspan font-weight="700" fill="#2b2a25">${p.code}</tspan>${t && t.sub ? ` · <tspan font-style="italic">${esc(cut(t.sub, 22))}</tspan>` : ""}${p.note ? " · " + esc(p.note) : ""}`;
    gr.addEventListener("click", () => p.tree && app.hooks.select(p.tree));
  }
  // měřítko a sever
  const step = [5, 10, 20, 50].find(m => m * sc >= 60) || 100, by = H - 30;
  svgEl("line", { x1: PAD, y1: by, x2: PAD + step * sc, y2: by, stroke: "#2b2a25", "stroke-width": 2 }, svg);
  const sl = svgEl("text", { x: PAD + step * sc / 2, y: by - 7, "text-anchor": "middle", "font-size": 11.5, fill: "#2b2a25" }, svg); sl.textContent = step + " m";
  svgEl("path", { d: `M30,${TOP + 6} l8,22 l-8,-6 l-8,6 z`, fill: "#2b2a25" }, svg);
  const nl = svgEl("text", { x: 30, y: TOP, "text-anchor": "middle", "font-size": 12, "font-weight": 700, fill: "#2b2a25" }, svg); nl.textContent = "S";
}

/* ---------- tabulka genotypů ---------- */
// řazení podle sloupce (klik na záhlaví); výchozí inv. č.
let gSort = { k: "inv", dir: 1 };
const G_COLS = [
  ["inv", "Inv. č.", x => x.t?.invNum ?? 1e9],
  ["name", "Matečný strom", x => x.t ? x.t.short : "~"],
  ["pos", "V sadu", x => -x.pos.length],
  ["ripe", "Zrání", x => x.t?.ripe ? x.t.ripe.from : 1e9],
  ["w", "Plod", x => x.t?.fruitW != null ? -x.t.fruitW : 1e9],
  ["sugar", "Cukr", x => x.t?.fruitSugar != null ? -x.t.fruitSugar : 1e9],
  ["obv", "Obvod", x => x.t?.obv ? -x.t.obv : 1e9],
  ["alt", "N. m.", x => x.t?.alt ?? 1e9],
  ["dist", "Od sadu", x => x.dist ?? 1e9],
];
const isGone = t => t && t.cat === "zaniklá";
function renderGenoTable(o) {
  const rows = o.genotypes.map(g => { const t = app.byId[g.tree]; return { g, t, dist: t && t.has && o.lat != null ? hav(o, t) : null,
    pos: o.rows.flatMap(r => r.positions.map((p, i) => ({ code: r.id + i, ...p }))).filter(p => p.tree === g.tree) }; });
  const col = G_COLS.find(c => c[0] === gSort.k) || G_COLS[0];
  rows.sort((a, b) => { const va = col[2](a), vb = col[2](b); return (typeof va === "string" ? va.localeCompare(vb, "cs") : va - vb) * gSort.dir || (a.t?.invNum ?? 1e9) - (b.t?.invNum ?? 1e9); });
  // genotypy, jejichž matečný strom zanikl – v sadu jsou jediné kopie
  const gone = rows.filter(x => isGone(x.t));
  $("oGone").innerHTML = gone.length ? `<div class="o-gone">🪦 <b>${plural(gone.length, "matečný strom zanikl", "matečné stromy zanikly", "matečných stromů zaniklo")}</b> – genotyp přežívá jen ve výsadbách: ${gone.map(x => `<a href="#" data-sel="${x.t.id}">${esc(nameOf(x.t))} (${esc(x.t.invLbl)})</a>`).join(", ")}</div>` : "";
  $("oGone").querySelectorAll("[data-sel]").forEach(a => a.onclick = e => { e.preventDefault(); app.hooks.select(a.dataset.sel); });
  const arrow = k => gSort.k === k ? (gSort.dir > 0 ? " ▲" : " ▼") : "";
  $("oTbl").innerHTML = `<thead><tr>${G_COLS.map(([k, l]) => `<th data-sort="${k}">${l}${arrow(k)}</th>`).join("")}</tr></thead><tbody>${rows.map(({ g, t, pos, dist }) => `
    <tr data-id="${g.tree}" class="${app.sel === g.tree ? "active" : ""}${isGone(t) ? " gone" : ""}"><td><span class="dot sm" style="background:${g.color};color:${txtOn(g.color)}">${esc(t ? t.invLbl : "?")}</span></td>
    <td>${t ? `${esc(t.short)}${t.sub ? ` <span class="sub">${esc(t.sub)}</span>` : ""}${isGone(t) ? ` <span class="o-badge" title="Matečný strom zanikl – genotyp je jen v sadu">zanikl</span>` : ""}` : `<span style="color:#a23b1b">strom chybí v katalogu</span>`}</td>
    <td title="${esc(pos.map(p => p.code).join(", "))}">${pos.length ? `${pos.length}× <span class="muted">${esc(pos.map(p => p.code).join(", "))}</span>` : "—"}</td>
    <td>${t?.zr ? esc(t.zr) : "—"}</td><td class="num">${t?.fruitW != null ? fmt1(t.fruitW) + " g" : "—"}</td><td class="num">${t?.fruitSugar != null ? fmt1(t.fruitSugar) + " °Bx" : "—"}</td>
    <td class="num">${t?.obv ? Math.round(t.obv) + " cm" : "—"}</td><td class="num">${t?.alt ?? "—"}</td>
    <td class="num">${dist != null ? fmt1(dist) + " km" : "—"}</td></tr>`).join("")}</tbody>`;
  $("oTbl").onclick = e => {
    const h = e.target.closest("th[data-sort]"); if (h) { gSort = gSort.k === h.dataset.sort ? { k: gSort.k, dir: -gSort.dir } : { k: h.dataset.sort, dir: 1 }; renderGenoTable(o); return; }
    const tr = e.target.closest("tr[data-id]"); if (tr && app.byId[tr.dataset.id]) app.hooks.select(tr.dataset.id);
  };
}

/* ---------- stanoviště sadu vs. matečné stromy ---------- */
// Údaje o stanovišti sadu (klima Open-Meteo, terén DMR 5G, půda, BPEJ) se zjistí stejně jako u stromu a uloží se do sadu.
const O_PARTS = ["terr", "clim", "soil", "bpej", "geo"], oBusy = {};
const okv = v => v && !v.err ? v : null;
const treeSite = t => { const s = t && t.rec.site; return s && s.key === siteKey(t) ? s : null; };
async function ensureOrchSite(o, force) {
  if (o.lat == null || oBusy[o.id] || !navigator.onLine) return;
  const s = o.site && o.site.key === siteKey(o) ? o.site : null;
  if (s && !force && O_PARTS.every(p => s[p] && (!s[p].err || p !== "clim" || Date.now() - Date.parse(s.at || 0) < 6e5))) return;
  oBusy[o.id] = 1; renderSiteCmp(o);
  const cur = { ...(s || {}) }; O_PARTS.forEach(p => { if (cur[p] && cur[p].err) delete cur[p]; });
  const alt = o.altRange ? Math.round((o.altRange[0] + o.altRange[1]) / 2) : null;
  const S = await fetchSite({ lat: o.lat, lon: o.lon, alt }, cur, null, O_PARTS);
  delete oBusy[o.id];
  const site = { key: siteKey(o), at: new Date().toISOString(), ...S };
  if (app.readOnly) { o.site = site; } else await saveOrch(o.id, () => ({ site }));
  if (cur_() && cur_().id === o.id) renderSiteCmp(app.byOrch[o.id]);
}
const cur_ = () => cur();
// hrubé pořadí kvality půdy (hloubka, živiny, vláha) 5 = nejlepší; první shoda platí
const SOIL_RANK = [
  [/^kambizem rankerová/, 2], // mělká – i když bohatá na živiny
  [/^(černozem|černice|hnědozem(?! oglejená)|fluvizem(?! glejová))/, 5],
  [/^(pararendzina|luvizem)|^kambizem .*eutrofní/, 4],
  [/^kambizem (modální|luvická|pelická)|mesobazická|^hnědozem oglejená|^regozem karbonátová|^rendzina/, 3],
  [/^kambizem|^regozem|^ranker kambický|^fluvizem glejová/, 2],
  [/^(ranker|litozem|glej|pseudoglej|stagnoglej|podzol|kryptopodzol|organozem|antropozem)/, 1],
];
const soilRank = typ => { if (!typ) return null; const r = SOIL_RANK.find(([re]) => re.test(typ)); return r ? r[1] : null; };
const pct = v => v == null ? "—" : Math.round(v * 100) + " %";
const dayLbl = n => { if (n == null) return "—"; const d = new Date(Date.UTC(2025, 0, 1) + (Math.round(n) - 1) * 864e5); return `${d.getUTCDate()}. ${d.getUTCMonth() + 1}.`; };
function renderSiteCmp(o) {
  const el = $("oSite"); if (!el) return;
  if (o.lat == null) { el.innerHTML = `<p class="muted" style="font-size:12.5px">Sad nemá GPS – doplňte ji v Údajích sadu.</p>`; return; }
  const S = o.site && o.site.key === siteKey(o) ? o.site : null, busy = oBusy[o.id];
  const oc = okv(S?.clim), ot = okv(S?.terr), os = okv(S?.soil), ob = okv(S?.bpej);
  const items = o.genotypes.map(g => ({ g, t: app.byId[g.tree] })).filter(x => x.t).map(x => { const s = treeSite(x.t); return { ...x, c: okv(s?.clim), r: okv(s?.terr), so: okv(s?.soil), b: okv(s?.bpej) }; });
  const missing = items.filter(x => !x.c && x.t.has).length;
  const head = !S ? `<p class="muted" style="font-size:12.5px">${busy ? "Zjišťuji klima, terén a půdu v místě sadu…" : `Stanoviště sadu zatím není zjištěné. ${app.readOnly ? "" : `<a href="#" id="oSiteGo" style="color:var(--accent)">Zjistit</a>`}`}</p>` : `
    <dl class="kv o-site">
      <dt>Pozdní mrazy</dt><dd>${oc ? `mráz po 20. 4. v <b>${pct(oc.prob)}</b> let, poslední mrazový den v průměru <b>${dayLbl(oc.last)}</b>` : `<span class="muted">${S.clim?.err ? "nezjištěno (" + esc(S.clim.err) + ")" : "—"}</span>`}</dd>
      <dt>Srážky</dt><dd>${oc?.precip != null ? `<b>${Math.round(oc.precip)} mm</b> za rok` : "—"} <span class="muted">(${oc ? `průměr ${oc.years} let, Open-Meteo` : ""})</span></dd>
      <dt>Terén</dt><dd>${ot ? `${Math.round(ot.elev)} m n. m. · sklon ${fmt1(ot.slope)}° · ${aspName(ot, true)} · ${esc(ot.pos)} · oslunění <b>${Math.round(ot.sun)} %</b>` : "—"}</dd>
      <dt>Půda</dt><dd>${os ? esc(os.typ || "—") + (soilRank(os.typ) != null ? ` <b>${soilRank(os.typ)}/5</b>` : "") + (os.substrat ? ` <span class="muted">(${esc(os.substrat)})</span>` : "") : "—"}${ob ? ` · BPEJ ${esc(ob.kod)} <span class="muted">${esc(ob.krTxt || "")}</span>` : ""}</dd>
    </dl>${busy ? `<p class="muted" style="font-size:12px">doplňuji…</p>` : ""}`;
  // rozdíl proti sadu: mráz (+ = v sadu mrzne častěji), srážky (− = v sadu sušeji), oslunění, výška; upozornění jen na horší podmínky v sadu
  const rows = items.map(x => {
    const dF = oc && x.c && x.c.prob != null && oc.prob != null ? oc.prob - x.c.prob : null, dP = oc && x.c && x.c.precip != null && oc.precip != null ? oc.precip - x.c.precip : null;
    const dE = ot && x.r ? ot.elev - x.r.elev : null, dS = ot && x.r ? ot.sun - x.r.sun : null;
    const warn = []; if (dF != null && dF >= .2) warn.push("v sadu častější pozdní mrazy"); if (dP != null && dP <= -100) warn.push("v sadu sušeji");
 if (dS != null && dS <= -15) warn.push("v sadu méně slunce");
    const sO = soilRank(os?.typ), sM = soilRank(x.so?.typ);
    if (sO != null && sM != null && sO < sM) warn.push(`v sadu horší půda (${sO}/5 proti ${sM}/5)`);
    return { ...x, dF, dP, dE, dS, sM, warn, score: Math.abs(dF || 0) * 3 + Math.abs(dP || 0) / 150 + Math.abs(dE || 0) / 150 + Math.abs(dS || 0) / 30 };
  }).sort((a, b) => b.score - a.score);
  const sgn = (v, f) => v == null ? "—" : (v > 0 ? "+" : v < 0 ? "−" : "±") + f(Math.abs(v));
  const cls = (v, bad) => v == null ? "" : bad(v) ? ' class="num o-bad"' : ' class="num"';
  el.innerHTML = head + (S ? `
    <p class="note muted" style="font-size:12.5px">Jak moc se domov genotypu liší od sadu. Seřazeno od největšího rozdílu; <span class="o-bad">červeně</span> = podmínky v sadu horší než doma.
      Mráz = podíl let s mrazem po 20. 4. (${CLIM_TXT}). Půda = hrubé pořadí kvality podle půdního typu (hloubka, živiny, vláha): 5 černozem, hnědozem, fluvizem · 4 pararendzina, eutrofní kambizem · 3 kambizem · 2 mělká / kyselá kambizem, regozem · 1 ranker, glej, pseudoglej.${missing ? ` Klima chybí u ${missing} matečných stromů${app.readOnly ? "" : ` – <a href="#" id="oSiteTrees" style="color:var(--accent)">doplnit</a>`}.` : ""}</p>
    <div class="o-cmp"><svg id="oClim" width="100%"></svg></div>
    <div class="scrollv" style="padding:0;overflow:auto"><table class="tbl ins-tbl" id="oCmp"><thead><tr><th>Inv. č.</th><th>Matečný strom</th><th>Mráz doma</th><th>Δ mráz</th><th>Srážky doma</th><th>Δ srážky</th><th>Δ výška</th><th>Δ oslunění</th><th>Půda doma</th><th>Pozor</th></tr></thead><tbody>
    ${rows.map(x => `<tr data-id="${x.t.id}" class="${app.sel === x.t.id ? "active" : ""}"><td><span class="dot sm" style="background:${x.g.color};color:${txtOn(x.g.color)}">${esc(x.t.invLbl)}</span></td>
      <td>${esc(x.t.short)}${x.t.sub ? ` <span class="sub">${esc(x.t.sub)}</span>` : ""}</td>
      <td class="num">${x.c ? pct(x.c.prob) : "—"}</td><td${cls(x.dF, v => v >= .2)}>${sgn(x.dF, v => Math.round(v * 100) + " %")}</td>
      <td class="num">${x.c?.precip != null ? Math.round(x.c.precip) + " mm" : "—"}</td><td${cls(x.dP, v => v <= -100)}>${sgn(x.dP, v => Math.round(v) + " mm")}</td>
      <td class="num">${sgn(x.dE, v => Math.round(v) + " m")}</td><td${cls(x.dS, v => v <= -15)}>${sgn(x.dS, v => Math.round(v) + " %")}</td>
      <td>${x.so ? esc(x.so.typ || "—") + (x.sM != null ? ` <span class="muted">${x.sM}/5</span>` : "") : "—"}</td><td>${x.warn.map(w => `<span class="o-warn">${esc(w)}</span>`).join(" ")}</td></tr>`).join("")}
    </tbody></table></div>` : "");
  $("oSiteGo")?.addEventListener("click", e => { e.preventDefault(); ensureOrchSite(o, true); });
  $("oSiteTrees")?.addEventListener("click", async e => { e.preventDefault(); e.target.textContent = "zjišťuji…"; for (const x of items.filter(x => !x.c && x.t.has)) await app.hooks.ensureSite(x.t); renderOrchards(); });
  $("oCmp")?.addEventListener("click", e => { const tr = e.target.closest("tr[data-id]"); if (tr) app.hooks.select(tr.dataset.id); });
  if (S && oc) drawClimChart(o, oc, items);
  if (!busy && !app.readOnly && (!S || O_PARTS.some(p => !S[p]))) ensureOrchSite(o);
}
const CLIM_TXT = "Open-Meteo 2011–2025, teplota přepočtená na nadmořskou výšku";
// mráz × srážky: matečné stromy jako body, sad jako hvězda
function drawClimChart(o, oc, items) {
  const svg = $("oClim"); svg.innerHTML = "";
  const pts = items.filter(x => x.c && x.c.prob != null && x.c.precip != null);
  const W = Math.max(420, svg.clientWidth || 640), H = 300, l = 56, r = 16, tp = 16, bt = 40;
  svg.setAttribute("height", H); svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const ps = pts.map(x => x.c.precip).concat(oc.precip ?? []), fs = pts.map(x => x.c.prob).concat(oc.prob ?? []);
  const x0 = Math.floor((Math.min(...ps) - 20) / 50) * 50, x1 = Math.ceil((Math.max(...ps) + 20) / 50) * 50, y1 = Math.min(1, Math.ceil((Math.max(...fs) + .05) * 10) / 10);
  const X = v => l + (v - x0) / (x1 - x0 || 1) * (W - l - r), Y = v => tp + (1 - v / (y1 || 1)) * (H - tp - bt);
  for (let v = x0; v <= x1; v += 50) { svgEl("line", { x1: X(v), x2: X(v), y1: tp, y2: H - bt, stroke: "#eee6d6" }, svg); const t = svgEl("text", { x: X(v), y: H - bt + 15, "text-anchor": "middle", "font-size": 10.5, fill: "#6f6a5e" }, svg); t.textContent = v; }
  for (let v = 0; v <= y1 + 1e-9; v += .1) { svgEl("line", { x1: l, x2: W - r, y1: Y(v), y2: Y(v), stroke: "#eee6d6" }, svg); const t = svgEl("text", { x: l - 6, y: Y(v) + 4, "text-anchor": "end", "font-size": 10.5, fill: "#6f6a5e" }, svg); t.textContent = Math.round(v * 100) + " %"; }
  const xl = svgEl("text", { x: (l + W - r) / 2, y: H - 6, "text-anchor": "middle", "font-size": 11.5, fill: "#2b2a25" }, svg); xl.textContent = "roční srážky, mm";
  const yl = svgEl("text", { x: 12, y: (tp + H - bt) / 2, "text-anchor": "middle", "font-size": 11.5, fill: "#2b2a25", transform: `rotate(-90 12 ${(tp + H - bt) / 2})` }, svg); yl.textContent = "let s mrazem po 20. 4.";
  if (oc.precip != null && oc.prob != null) {
    svgEl("line", { x1: X(oc.precip), x2: X(oc.precip), y1: tp, y2: H - bt, stroke: "#4f6b2c", "stroke-dasharray": "4 3", opacity: .6 }, svg);
    svgEl("line", { x1: l, x2: W - r, y1: Y(oc.prob), y2: Y(oc.prob), stroke: "#4f6b2c", "stroke-dasharray": "4 3", opacity: .6 }, svg);
  }
  for (const x of pts) {
    const sel = app.sel === x.t.id, gr = svgEl("g", { style: "cursor:pointer" }, svg); gr.addEventListener("click", () => app.hooks.select(x.t.id));
    const tt = svgEl("title", {}, gr); tt.textContent = `${nameOf(x.t)}: mráz ${pct(x.c.prob)} let, ${Math.round(x.c.precip)} mm`;
    svgEl("circle", { cx: X(x.c.precip), cy: Y(x.c.prob), r: sel ? 10 : 8, fill: x.g.color, stroke: sel ? "#d9481c" : "#333", "stroke-width": sel ? 3 : 1 }, gr);
    const n = svgEl("text", { x: X(x.c.precip), y: Y(x.c.prob) + 3, "text-anchor": "middle", "font-size": 7, "font-weight": 700, fill: txtOn(x.g.color), "pointer-events": "none" }, gr); n.textContent = x.t.invLbl;
  }
  if (oc.precip != null && oc.prob != null) {
    const cx = X(oc.precip), cy = Y(oc.prob), star = [...Array(10)].map((_, k) => { const a = Math.PI / 5 * k - Math.PI / 2, rr = k % 2 ? 6 : 14; return `${cx + Math.cos(a) * rr},${cy + Math.sin(a) * rr}`; }).join(" ");
    svgEl("polygon", { points: star, fill: "#4f6b2c", stroke: "#fff", "stroke-width": 1.5 }, svg);
    const t = svgEl("text", { x: cx + 16, y: cy - 8, "font-size": 12, "font-weight": 700, fill: "#4f6b2c" }, svg); t.textContent = "sad";
  }
}

/* ---------- grafy ---------- */
function drawAltChart(o) {
  const svg = $("oAlt"); svg.innerHTML = "";
  const ts = o.genotypes.map(g => ({ g, t: app.byId[g.tree] })).filter(x => x.t && x.t.alt != null).sort((a, b) => b.t.alt - a.t.alt);
  const W = svg.clientWidth || 700, rowH = 24, top = 28, left = 190, right = 40, H = top + ts.length * rowH + 30;
  svg.setAttribute("height", H);
  const alts = ts.map(x => x.t.alt).concat(o.altRange || []);
  const x0 = Math.floor((Math.min(...alts, 200) - 20) / 25) * 25, x1 = Math.ceil((Math.max(...alts, 300) + 20) / 25) * 25;
  const sx = a => left + (a - x0) / (x1 - x0) * (W - left - right);
  for (let a = x0; a <= x1; a += 25) { svgEl("line", { x1: sx(a), x2: sx(a), y1: top - 6, y2: H - 24, stroke: "#eee6d6" }, svg); const t = svgEl("text", { x: sx(a), y: H - 8, "text-anchor": "middle", "font-size": 11, fill: "#6f6a5e" }, svg); t.textContent = a; }
  if (o.altRange) { svgEl("rect", { x: sx(o.altRange[0]), y: top - 6, width: Math.max(2, sx(o.altRange[1]) - sx(o.altRange[0])), height: H - top - 18, fill: "rgba(79,107,44,.18)" }, svg);
    const ol = svgEl("text", { x: sx((o.altRange[0] + o.altRange[1]) / 2), y: top - 12, "text-anchor": "middle", "font-size": 11, fill: "#4f6b2c", "font-weight": 600 }, svg); ol.textContent = "sad"; }
  ts.forEach(({ g, t }, k) => {
    const y = top + k * rowH + rowH / 2, sel = app.sel === t.id;
    const gr = svgEl("g", { style: "cursor:pointer" }, svg); gr.addEventListener("click", () => app.hooks.select(t.id));
    const lb = svgEl("text", { x: left - 10, y: y + 4, "text-anchor": "end", "font-size": 12, fill: sel ? "#d9481c" : "#2b2a25", "font-weight": sel ? 700 : 400 }, gr); lb.textContent = `${nameOf(t)} (${t.invLbl})`;
    svgEl("line", { x1: sx(x0), x2: sx(t.alt), y1: y, y2: y, stroke: "#d8d0bd", "stroke-width": 1.5 }, gr);
    svgEl("circle", { cx: sx(t.alt), cy: y, r: 7, fill: g.color, stroke: sel ? "#d9481c" : "#333", "stroke-width": sel ? 3 : 1 }, gr);
    const v = svgEl("text", { x: sx(t.alt) + 12, y: y + 4, "font-size": 11, fill: "#6f6a5e" }, gr); v.textContent = t.alt + " m";
  });
}
function drawTerr(o) {
  const items = o.genotypes.map(g => ({ g, t: app.byId[g.tree] })).filter(x => x.t).map(x => ({ ...x, r: x.t.rec.site && x.t.rec.site.key === `${x.t.lat},${x.t.lon}` && x.t.rec.site.terr && !x.t.rec.site.terr.err ? x.t.rec.site.terr : null }));
  const have = items.filter(x => x.r).length;
  $("oTerrNote").innerHTML = `Sklon a expozice z digitálního modelu reliéfu (DMR 5G). Údaje se zjišťují při prvním otevření detailu stromu a ukládají se do katalogu – zjištěno u ${have} z ${items.length} genotypů.${have < items.length && !app.readOnly ? ` <a href="#" id="oTerrLoad" style="color:var(--accent)">Zjistit u zbývajících</a>` : ""}`;
  $("oTerrLoad")?.addEventListener("click", async e => {
    e.preventDefault(); e.target.textContent = "zjišťuji…";
    for (const x of items.filter(x => !x.r && x.t.has)) await app.hooks.ensureSite(x.t);
    renderOrchards();
  });
  const SLOPE_MAX = 25, rose = $("oRose"); rose.innerHTML = "";
  const Wr = 380, c = Wr / 2, R = 150, rr = s => Math.min(1, s / SLOPE_MAX) * R;
  [5, 10, 15, 20, 25].forEach(s => { svgEl("circle", { cx: c, cy: c, r: rr(s), fill: "none", stroke: "#e7e0d0" }, rose); const t = svgEl("text", { x: c + 3, y: c - rr(s) - 2, "font-size": 9.5, fill: "#9a937f" }, rose); t.textContent = s + "°"; });
  ["S", "SV", "V", "JV", "J", "JZ", "Z", "SZ"].forEach((l, k) => { const a = k * Math.PI / 4; svgEl("line", { x1: c, y1: c, x2: c + Math.sin(a) * R, y2: c - Math.cos(a) * R, stroke: "#eee6d6" }, rose); const t = svgEl("text", { x: c + Math.sin(a) * (R + 16), y: c - Math.cos(a) * (R + 16) + 4, "text-anchor": "middle", "font-size": 12, "font-weight": 700, fill: "#6f6a5e" }, rose); t.textContent = l; });
  const dot = (svg, x, y, { g, t, r }, tip) => {
    const sel = app.sel === t.id, gr = svgEl("g", { style: "cursor:pointer" }, svg); gr.addEventListener("click", () => app.hooks.select(t.id));
    const tt = svgEl("title", {}, gr); tt.textContent = tip;
    svgEl("circle", { cx: x, cy: y, r: sel ? 9 : 7, fill: g.color, stroke: sel ? "#d9481c" : "#333", "stroke-width": sel ? 3 : 1 }, gr);
    const n = svgEl("text", { x, y: y + 3, "text-anchor": "middle", "font-size": 7, "font-weight": 700, fill: txtOn(g.color), "pointer-events": "none" }, gr); n.textContent = t.invLbl;
  };
  items.filter(x => x.r).forEach(x => { const a = x.r.aspect * Math.PI / 180, d = x.r.slope < 2 ? 0 : rr(x.r.slope); dot(rose, c + Math.sin(a) * d, c - Math.cos(a) * d, x, `${nameOf(x.t)}: ${fmt1(x.r.slope)}°, ${aspName(x.r, true)}`); });
  const sc = $("oSun"); sc.innerHTML = "";
  const w = 440, h = 380, l = 60, rt = 16, tp = 14, bt = 40;
  const els = items.filter(x => x.r).map(x => x.r.elev); const xs = [Math.floor((Math.min(...els, 200) - 10) / 25) * 25, Math.ceil((Math.max(...els, 300) + 10) / 25) * 25], ys = [50, 150];
  const X = v => l + (v - xs[0]) / (xs[1] - xs[0]) * (w - l - rt), Y = v => tp + (1 - (v - ys[0]) / (ys[1] - ys[0])) * (h - tp - bt);
  for (let v = xs[0]; v <= xs[1]; v += 25) { svgEl("line", { x1: X(v), x2: X(v), y1: tp, y2: h - bt, stroke: "#eee6d6" }, sc); const t = svgEl("text", { x: X(v), y: h - bt + 15, "text-anchor": "middle", "font-size": 10.5, fill: "#6f6a5e" }, sc); t.textContent = v; }
  for (let v = 50; v <= 150; v += 25) { svgEl("line", { x1: l, x2: w - rt, y1: Y(v), y2: Y(v), stroke: v === 100 ? "#cfc6b0" : "#eee6d6", "stroke-dasharray": v === 100 ? "4 3" : null }, sc); const t = svgEl("text", { x: l - 6, y: Y(v) + 4, "text-anchor": "end", "font-size": 10.5, fill: "#6f6a5e" }, sc); t.textContent = v + " %"; }
  const xl = svgEl("text", { x: (l + w - rt) / 2, y: h - 6, "text-anchor": "middle", "font-size": 11.5, fill: "#2b2a25" }, sc); xl.textContent = "nadmořská výška (DMR 5G), m";
  const yl = svgEl("text", { x: 12, y: (tp + h - bt) / 2, "text-anchor": "middle", "font-size": 11.5, fill: "#2b2a25", transform: `rotate(-90 12 ${(tp + h - bt) / 2})` }, sc); yl.textContent = "oslunění vůči rovině";
  items.filter(x => x.r).forEach(x => dot(sc, X(x.r.elev), Y(Math.max(50, Math.min(150, x.r.sun))), x, `${nameOf(x.t)}: ${Math.round(x.r.elev)} m, oslunění ${Math.round(x.r.sun)} %`));
}

/* ---------- formuláře ---------- */
function openOrchardForm(r) {
  const m = modal(`<div class="mhead"><h3>Údaje sadu</h3><button class="btn icon" data-close>✕</button></div>
    <div class="mbody"><form class="form" id="of">
      <label class="full">Název<input name="name" value="${esc(r.name)}" required placeholder="např. Oskerušový sad Košťálov"></label>
      <label>Obec / místo<input name="place" value="${esc(r.place || "")}"></label>
      <label>Nadmořská výška sadu (m)<input name="alt" value="${r.altRange ? r.altRange.join("–") : ""}" placeholder="např. 295–305"></label>
      <label class="full">GPS středu sadu<span class="row2"><input name="gps" value="${r.lat != null ? `${r.lat}, ${r.lon}` : ""}" style="flex:3"><button type="button" class="btn" id="ofPick">📍 v mapě</button></span></label>
      <label class="full">Popis<textarea name="note">${esc(r.note || "")}</textarea></label>
    </form></div>
    <div class="mfoot"><button class="btn danger left" id="ofArch">Vyřadit sad</button><button class="btn" data-close>Zrušit</button><button class="btn primary" id="ofSave">Uložit</button></div>`, { wide: true });
  const f = m.el.querySelector("#of");
  m.el.querySelector("#ofPick").onclick = async () => { m.wrap.style.display = "none"; const p = await app.hooks.pickOnMap(); m.wrap.style.display = ""; if (p) f.gps.value = `${p.lat}, ${p.lon}`; };
  m.el.querySelector("#ofArch").addEventListener("click", async () => {
    if (!await confirmBox(`Vyřadit sad „${esc(r.name)}“? Soubor zůstane ve složce katalogu.`, "Vyřadit", true)) return;
    if (await saveOrch(r.id, () => ({ archived: true }), "Sad vyřazen.")) { m.close(); app.orch = null; renderOrchards(); }
  });
  m.el.querySelector("#ofSave").onclick = async () => {
    const name = f.name.value.trim(); if (!name) { toast("Zadejte název sadu.", "err"); return; }
    const g = parseCoords(f.gps.value); if (f.gps.value.trim() && !g) { toast("Souřadnice se nepodařilo přečíst.", "err"); return; }
    const altM = f.alt.value.match(/(\d+)\D+(\d+)/) || f.alt.value.match(/(\d+)/);
    const altRange = altM ? [+altM[1], +(altM[2] || altM[1])] : null;
    const v = { name, place: f.place.value.trim() || null, note: f.note.value.trim() || null, lat: g ? g.lat : null, lon: g ? g.lon : null, altRange };
    if (await saveOrch(r.id, () => v, "Uloženo.")) m.close();
  };
}
export function initOrchards() { app.hooks.renderOrchards = renderOrchards; }
