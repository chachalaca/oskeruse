// Detail husté oblasti: mapa s obrysem a stromy, ukazatele a grafy ve srovnání s celým katalogem nebo jinou oblastí.
import L from "leaflet";
import { app, $, esc, fmt1, plural, ramp, R_OBV, OBV_MAX, TYP_GROUPS, TYP_COL, svgEl, txtOn } from "./util.js";
import { denseAreas, DENS, OUTSIDE } from "../core/clusters.js";
import { siteKey } from "../core/site.js";
import { ageClass, ageLimits } from "./insights.js";
import { ripeLabel1 } from "../core/fruit.js";

let zMap = null, cmpKey = "", cmpAuto = true,  shapeCache = { trees: null, list: [] };
const NOW_Y = new Date().getFullYear(), FSEL = "__filtr";
const med = a => { const v = a.filter(x => x != null && isFinite(x)).sort((x, y) => x - y); return v.length ? (v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : null; };
const pct = (n, d) => d ? n / d : null;
const P = v => v == null ? "—" : Math.round(v * 100) + " %";
const live = t => ageClass(t) !== "gone";
const siteOf = t => { const s = t.rec.site; return s && s.key === siteKey(t) ? s : null; };
const okv = v => v && !v.err ? v : null;
const ASP = ["S", "SV", "V", "JV", "J", "JZ", "Z", "SZ"];

// obrysy oblastí s výchozím nastavením (vyhlazení 400 m) – spočítají se jednou po každé změně dat
function shapes() {
  if (shapeCache.trees !== app.trees) {
    const pts = app.trees.filter(t => !t.archived && t.has && t.cat !== "zaniklá");
    shapeCache = { trees: app.trees, list: denseAreas(pts, { smooth: DENS.smooth, pad: DENS.eps / 2 }) };
  }
  return shapeCache.list;
}
function shapeFor(ts) {
  const ids = new Set(ts.map(t => t.id)); let best = null, bn = 0;
  for (const a of shapes()) { const n = a.members.filter(m => ids.has(m.id)).length; if (n > bn) { bn = n; best = a; } }
  return best;
}
const zoneTrees = name => app.trees.filter(t => !t.archived && t.zone === name);
const allTrees = () => app.trees.filter(t => !t.archived);

/* ---------- ukazatele ---------- */
function stats(ts, shape) {
  const L_ = ts.filter(live), ob = L_.map(t => t.obv).filter(Boolean), ag = { young: 0, mature: 0, old: 0, unknown: 0, gone: 0 };
  ts.forEach(t => ag[ageClass(t)]++);
  const sites = L_.map(siteOf).filter(Boolean), cl = sites.map(s => okv(s.clim)).filter(Boolean), tr = sites.map(s => okv(s.terr)).filter(Boolean);
  const soils = {}; sites.forEach(s => { const so = okv(s.soil); if (so && so.typ) { const k = so.typ.split(" ")[0]; soils[k] = (soils[k] || 0) + 1; } });
  const asp = {}; tr.filter(r => r.slope >= 2).forEach(r => { const k = ASP[Math.round(r.aspect / 45) % 8]; asp[k] = (asp[k] || 0) + 1; });
  const hab = {}; L_.forEach(t => hab[t.tg || ""] = (hab[t.tg || ""] || 0) + 1);
  const years = L_.map(t => t.lastYear).filter(Boolean), fw = L_.filter(t => t.fruitW != null);
  const top = o => { const e = Object.entries(o).sort((a, b) => b[1] - a[1])[0]; return e ? e[0] : null; };
  const ripe = {}; L_.forEach(t => { if (t.ripe) { const m = Math.floor(t.ripe.from / 3); ripe[m] = (ripe[m] || 0) + 1; } });
  return {
    n: ts.length, live: L_.length, areaKm2: shape ? shape.areaKm2 : null, dens: shape ? L_.length / shape.areaKm2 : null,
    altMed: med(L_.map(t => t.alt)), altMin: Math.min(...L_.map(t => t.alt).filter(v => v != null)), altMax: Math.max(...L_.map(t => t.alt).filter(v => v != null)),
    obvMed: med(ob), obvMax: ob.length ? Math.max(...ob) : null, big: pct(ob.filter(v => v >= 200).length, L_.length),
    young: pct(ag.young, L_.length), mature: pct(ag.mature, L_.length), old: pct(ag.old, L_.length), unknown: pct(ag.unknown, L_.length), gone: pct(ag.gone, ts.length), ag,
    dmg: pct(L_.filter(t => t.st.includes("poškozená")).length, L_.length), poly: pct(L_.filter(t => t.poly).length, L_.length),
    growth: med(L_.map(t => t.growth)), lastMed: med(years), stale: pct(L_.filter(t => !t.lastYear || t.lastYear <= NOW_Y - 5).length, L_.length),
    fruitN: L_.filter(t => t.fruitW != null || t.fruitWidth != null || t.fruitLen != null || t.fruitSugar != null).length, fruitW: med(fw.map(t => t.fruitW)), fruitWid: med(L_.map(t => t.fruitWidth)), fruitLen: med(L_.map(t => t.fruitLen)), sugar: med(L_.map(t => t.fruitSugar)), ripeTop: top(ripe),
    photo: pct(L_.filter(t => t.photos.length).length, L_.length), named: L_.filter(t => t.sub && /^\p{Lu}/u.test(t.sub)).length, mem: L_.filter(t => t.st.includes("památná")).length,
    frost: med(cl.map(c => c.prob)), sun: med(tr.map(r => r.sun)), slope: med(tr.map(r => r.slope)), aspTop: top(asp), soilTop: top(soils), siteN: sites.length,
    hab, inOrch: L_.filter(t => app.orchards.some(o => !o.archived && o.genotypes.some(g => g.tree === t.id))).length,
  };
}
const MONTHS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
// [popis, hodnota → text, klíč pro porovnání, "vyšší je" lepší/horší/neutrální]
const ROWS = [
  ["Stromů (živých)", s => `${s.n} (${s.live})`, null],
  ["Rozloha", s => s.areaKm2 != null ? fmt1(s.areaKm2) + " km²" : "—", null],
  ["Hustota", s => s.dens != null ? Math.round(s.dens) + " stromů/km²" : "—", "dens"],
  ["Nadm. výška (medián)", s => s.altMed != null ? `${Math.round(s.altMed)} m <span class="muted">(${s.altMin}–${s.altMax})</span>` : "—", "altMed"],
  ["Obvod kmene (medián)", s => s.obvMed != null ? Math.round(s.obvMed) + " cm" : "—", "obvMed"],
  ["Největší obvod", s => s.obvMax != null ? Math.round(s.obvMax) + " cm" : "—", "obvMax"],
  ["Stromy s obvodem ≥ 200 cm", s => P(s.big), "big"],
  ["Mladé stromy", s => P(s.young), "young", 1],
  ["Staré stromy", s => P(s.old), "old"],
  ["Zaniklé / nenalezené", s => P(s.gone), "gone", -1],
  ["Poškozené", s => P(s.dmg), "dmg", -1],
  ["Polykormon / vícekmen", s => P(s.poly), "poly"],
  ["Přírůstek obvodu (medián)", s => s.growth != null ? fmt1(s.growth) + " cm/rok" : "—", "growth", 1],
  ["Naposledy měřeno (medián)", s => s.lastMed ? String(Math.round(s.lastMed)) : "—", "lastMed", 1],
  ["Neměřeno 5 a více let", s => P(s.stale), "stale", -1],
  ["Stromy se změřenými plody", s => String(s.fruitN), null],
  ["Šířka plodu (medián)", s => s.fruitWid != null ? fmt1(s.fruitWid) + " cm" : "—", "fruitWid", 1],
  ["Délka plodu (medián)", s => s.fruitLen != null ? fmt1(s.fruitLen) + " cm" : "—", "fruitLen", 1],
  ["Hmotnost plodu (medián)", s => s.fruitW != null ? fmt1(s.fruitW) + " g" : "—", "fruitW", 1],
  ["Cukernatost (medián)", s => s.sugar != null ? fmt1(s.sugar) + " °Bx" : "—", "sugar", 1],
  ["Nejčastější začátek zrání", s => s.ripeTop != null ? MONTHS[s.ripeTop] + "." : "—", null],
  ["S fotkou", s => P(s.photo), "photo", 1],
  ["Pojmenované / památné", s => `${s.named} / ${s.mem}`, null],
  ["Ve výsadbách (genotypy)", s => String(s.inOrch), null],
  ["Pozdní mrazy (let s mrazem po 20. 4.)", s => P(s.frost), "frost", -1],
  ["Oslunění (medián)", s => s.sun != null ? Math.round(s.sun) + " %" : "—", "sun"],
  ["Sklon (medián)", s => s.slope != null ? fmt1(s.slope) + "°" : "—", "slope"],
  ["Nejčastější expozice", s => s.aspTop || "—", null],
  ["Nejčastější půda", s => s.soilTop || "—", null],
];
// výrazný rozdíl: relativně ≥ 25 % (podíly: ≥ 8 procentních bodů)
function diff(a, b, k) {
  if (a[k] == null || b[k] == null) return 0;
  const share = ["big", "young", "old", "gone", "dmg", "poly", "stale", "photo", "frost"].includes(k);
  const d = a[k] - b[k];
  if (share) return Math.abs(d) >= .08 ? Math.sign(d) : 0;
  if (k === "lastMed") return Math.abs(d) >= 2 ? Math.sign(d) : 0;
  if (k === "fruitWid" || k === "fruitLen") return b[k] && Math.abs(d / b[k]) >= .1 ? Math.sign(d) : 0;
  return b[k] && Math.abs(d / b[k]) >= .25 ? Math.sign(d) : 0;
}

/* ---------- vykreslení ---------- */
export function openZone(name) { app.zoneSel = name; renderZone(); }
export function closeZone() { app.zoneSel = null; if (zMap) { zMap.remove(); zMap = null; } $("zoneView").hidden = true; $("locList").hidden = false; }
export function renderZone() {
  const name = app.zoneSel; if (!name) return closeZone();
  const ts = zoneTrees(name); if (!ts.length) return closeZone();
  $("locList").hidden = true; const el = $("zoneView"); el.hidden = false;
  const out = name === OUTSIDE, shape = out ? null : shapeFor(ts), S = stats(ts, shape);
  const others = [...new Set(allTrees().map(t => t.zone))].filter(z => z && z !== name && z !== OUTSIDE).sort((a, b) => a.localeCompare(b, "cs"));
  // výběr filtrem: při aktivním filtru je výchozím srovnáním (dokud uživatel nevybere jiné)
  const fAct = app.hooks.filterActive(), fTs = fAct ? app.hooks.filteredTrees() : null, inF = new Set((fTs || []).map(t => t.id));
  if (cmpKey === FSEL && !fAct) cmpKey = "";
  if (cmpAuto && fAct) cmpKey = FSEL;
  if (cmpKey && cmpKey !== FSEL && !others.includes(cmpKey)) cmpKey = "";
  const cTs = cmpKey === FSEL ? fTs : cmpKey ? zoneTrees(cmpKey) : allTrees(), C = stats(cTs, cmpKey && cmpKey !== FSEL ? shapeFor(cTs) : null), cName = cmpKey === FSEL ? "výběr filtrem" : cmpKey || "celý katalog";
  const mIn = fAct ? ts.filter(t => inF.has(t.id)).length : null;
  const places = Object.entries(ts.reduce((m, t) => (m[t.area] = (m[t.area] || 0) + 1, m), {})).sort((a, b) => b[1] - a[1]);
  const lim = ageLimits();
  el.innerHTML = `
    <div class="z-head"><button class="btn" id="zBack">← Všechny oblasti</button>
      <div style="flex:1;min-width:0"><h2>${esc(name)}</h2><div class="muted" style="font-size:12.5px">${esc(places.slice(0, 10).map(([p, n]) => `${p} ${n}`).join(" · "))}${places.length > 10 ? " …" : ""}</div></div>
      <button class="btn" id="zFilter" title="Vyfiltrovat stromy oblasti a zobrazit je na hlavní mapě">Na hlavní mapě</button></div>
    <div class="kpis">${[[S.n, "stromů"], [S.areaKm2 != null ? fmt1(S.areaKm2) + " km²" : "—", "rozloha"], [S.dens != null ? Math.round(S.dens) : "—", "stromů/km²"],
      [S.altMed != null ? Math.round(S.altMed) + " m" : "—", "medián nadm. výšky"], [S.obvMed != null ? Math.round(S.obvMed) + " cm" : "—", "medián obvodu"], [P(S.young), "mladých stromů"], ...(fAct ? [[`${mIn}/${S.n}`, "odpovídá filtru"]] : [])].map(([v, l]) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`).join("")}</div>
    <div id="zMap" class="z-map"></div>
    <div class="z-cmp"><label>Porovnat s <select id="zCmp"><option value="">celým katalogem</option>${fAct ? `<option value="${FSEL}"${cmpKey === FSEL ? " selected" : ""}>výběrem filtrem (${fTs.length} stromů)</option>` : ""}${others.map(z => `<option value="${esc(z)}"${z === cmpKey ? " selected" : ""}>${esc(z)}</option>`).join("")}</select></label>
      ${fAct ? `<span class="muted">Stromy mimo filtr jsou na mapě a v seznamu šedě.</span>` : ""}<span class="muted">Zvýrazněny jsou výrazné rozdíly (o čtvrtinu, u rozměrů plodů o 10 %, u podílů o 8 procentních bodů). Mladé &lt; ${lim.young} cm, staré ≥ ${lim.old} cm (nastavení v Poznatcích).</span></div>
    <ul class="ins-find" id="zFind"></ul>
    <h3>Ukazatele</h3><div class="z-tblwrap"><table class="tbl ins-tbl z-tbl"><tr><th></th><th class="num">${esc(name)}</th><th class="num">${esc(cName)}</th></tr>
        ${ROWS.map(([l, f, k, good]) => { const d = k ? diff(S, C, k) : 0, cls = !d ? "" : good ? (d === good ? " z-good" : " z-bad") : " z-diff";
          return `<tr><td>${l}</td><td class="num${cls}">${f(S)}${d ? (d > 0 ? " ▲" : " ▼") : ""}</td><td class="num muted">${f(C)}</td></tr>`; }).join("")}
      </table></div>
    <div class="z-grid">
      <div><h3>Obvod kmene</h3><p class="note muted">Podíl živých stromů v pásmech po 25 cm.</p><svg id="zObv" class="z-chart"></svg></div>
      <div><h3>Nadmořská výška</h3><p class="note muted">Podíl stromů v pásmech po 25 m.</p><svg id="zAlt" class="z-chart"></svg></div>
      <div><h3>Věková skladba</h3><svg id="zAge" class="z-chart"></svg></div>
      <div><h3>Typ stanoviště</h3><svg id="zHab" class="z-chart"></svg></div>
    </div>
    <h3>Plody</h3><p class="note muted">Průměr za strom ze všech pozorování (vážený počtem plodů); v závorce počet stromů s údajem.</p>
    <div class="z-grid">
      <div><h4>Šířka plodu</h4><svg id="zFwid" class="z-chart"></svg></div>
      <div><h4>Délka plodu</h4><svg id="zFlen" class="z-chart"></svg></div>
      <div><h4>Hmotnost plodu</h4><svg id="zFw" class="z-chart"></svg></div>
      <div><h4>Cukernatost</h4><svg id="zFsug" class="z-chart"></svg></div>
      <div><h4>Začátek zrání</h4><svg id="zFripe" class="z-chart"></svg></div>
    </div>
    <h3>Stromy v oblasti</h3><div class="ins-scroll"><table class="tbl ins-tbl" id="zTrees"></table></div>`;
  $("zBack").onclick = closeZone;
  $("zFilter").onclick = () => { app.hooks.setArea(name); app.hooks.showTab("vMap"); };
  $("zCmp").onchange = e => { cmpKey = e.target.value; cmpAuto = false; renderZone(); };
  findingsFor(name, S, C, cName);
  const pair = [["a", name, "#b5541c"], ["b", cName, "#8a9a6a"]];
  overlay($("zObv"), [ts, cTs].map(x => x.filter(live).map(t => t.obv).filter(Boolean)), 0, 400, 25, "cm", pair);
  overlay($("zAlt"), [ts, cTs].map(x => x.map(t => t.alt).filter(v => v != null)), Math.floor(Math.min(S.altMin, C.altMin) / 25) * 25, Math.ceil((Math.max(S.altMax, C.altMax) + 1) / 25) * 25, 25, "m", pair);
  stacked($("zAge"), [[name, S.ag], [cName, C.ag]], [["young", "mladé", "#7fb069"], ["mature", "střední", "#d9a441"], ["old", "staré", "#9b4a1f"], ["unknown", "bez obvodu", "#d6d0c4"], ["gone", "zaniklé", "#8c8c8c"]]);
  stacked($("zHab"), [[name, S.hab], [cName, C.hab]], TYP_GROUPS.map(g => [g[0], g[1], g[2]]));
  // plody: rozsah os ze společných dat, krok podle veličiny
  const fruit = (id, get, step, unit, opts) => { const v = [ts, cTs].map(x => x.filter(live).map(get).filter(x => x != null && isFinite(x))), all = v.flat();
    const lo = all.length ? Math.floor(Math.min(...all) / step) * step : 0, hi = all.length ? Math.floor(Math.max(...all) / step) * step + step : step;
    overlay($(id), v, lo, hi, step, unit, pair, opts); };
  fruit("zFwid", t => t.fruitWidth, .25, "cm"); fruit("zFlen", t => t.fruitLen, .25, "cm"); fruit("zFw", t => t.fruitW, 2, "g");
  fruit("zFsug", t => t.fruitSugar, 1, "°Bx"); fruit("zFripe", t => t.ripe ? t.ripe.from : null, 1, "", { cat: true, lab: ripeLabel1 });
  treeTable(ts, fAct ? inF : null);
  drawZoneMap(ts, shape, cmpKey && cmpKey !== FSEL ? shapeFor(cTs) : null, fAct ? inF : null);
}
function findingsFor(name, S, C, cName) {
  const f = [], cmp = (k, txtUp, txtDown, fmt = P) => { const d = diff(S, C, k); if (d) f.push(`${d > 0 ? txtUp : txtDown}: <b>${fmt(S[k])}</b> proti ${fmt(C[k])} (${esc(cName)}).`); };
  if (!S.ag.young && S.live >= 5) f.push(`<b>Bez zmlazení</b> – v oblasti není žádný mladý strom.`);
  cmp("old", "Víc starých stromů", "Méně starých stromů"); cmp("young", "Víc mladých stromů", "Méně mladých stromů");
  cmp("obvMed", "Mohutnější stromy (medián obvodu)", "Slabší stromy (medián obvodu)", v => v == null ? "—" : Math.round(v) + " cm");
  cmp("gone", "Víc zaniklých stromů", "Méně zaniklých stromů"); cmp("frost", "Častější pozdní mrazy", "Méně pozdních mrazů");
  cmp("fruitW", "Větší plody", "Menší plody", v => v == null ? "—" : fmt1(v) + " g"); cmp("stale", "Víc dlouho neměřených stromů", "Stromy měřené čerstvěji");
  cmp("dens", "Hustší výskyt", "Řidší výskyt", v => v == null ? "—" : Math.round(v) + "/km²");
  if (S.altMed != null && C.altMed != null && Math.abs(S.altMed - C.altMed) >= 40) f.push(`${S.altMed > C.altMed ? "Výš položená" : "Níž položená"} oblast: medián <b>${Math.round(S.altMed)} m</b> proti ${Math.round(C.altMed)} m (${esc(cName)}).`);
  { const share = (h, k) => { const n = Object.values(h).reduce((a, b) => a + b, 0); return n ? (h[k] || 0) / n : 0; };
    for (const [k, lab] of TYP_GROUPS) if (k && share(S.hab, k) - share(C.hab, k) >= .15) f.push(`Víc stromů typu <b>${esc(lab)}</b>: ${P(share(S.hab, k))} proti ${P(share(C.hab, k))} (${esc(cName)}).`); }
  if (S.fruitN === 0) f.push("U žádného stromu zatím nejsou změřené plody.");
  if (S.siteN < S.live) f.push(`Stanoviště (klima, terén, půda) zjištěno u ${S.siteN} z ${S.live} živých stromů.`);
  $("zFind").innerHTML = f.slice(0, 7).map(s => `<li>${s}</li>`).join("") || `<li>Oblast se od srovnání výrazně neliší.</li>`;
}
// dva překryté histogramy v procentech
// opts.lab = popisek hodnoty (osa, bublina); opts.cat = kategorie (popisek pod středem sloupce, např. třetiny měsíců)
function overlay(svg, series, lo, hi, step, unit, pair, opts = {}) {
  svg.innerHTML = ""; const W = 460, H = 190, l = 36, r = 8, t = 22, b = 26; svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const lab = opts.lab || (v => String(+v.toFixed(2)).replace(".", ","));
  pair.forEach(([, n, c], s) => { svgEl("rect", { x: l + s * 210, y: 4, width: 10, height: 10, fill: c }, svg); svgEl("text", { x: l + 14 + s * 210, y: 13, "font-size": 10.5, fill: "#2b2a25" }, svg).textContent = `${n.length > 24 ? n.slice(0, 23) + "…" : n} (${series[s].length})`; });
  if (!series.some(v => v.length) || !(hi > lo)) { svgEl("text", { x: W / 2, y: H / 2, "text-anchor": "middle", "font-size": 12, fill: "#9a937f" }, svg).textContent = "zatím žádná data"; return; }
  const nb = Math.max(1, Math.round((hi - lo) / step)), hs = series.map(v => { const h = new Array(nb).fill(0); v.forEach(x => h[Math.max(0, Math.min(nb - 1, Math.floor((x - lo) / step + 1e-9)))]++); return h.map(c => v.length ? c / v.length : 0); });
  const ym = Math.max(.05, ...hs.flat()), bw = (W - l - r) / nb, Y = v => H - b - v / ym * (H - t - b);
  for (let k = 0; k <= 4; k++) { const v = ym * k / 4; svgEl("line", { x1: l, x2: W - r, y1: Y(v), y2: Y(v), stroke: "#eee6d6" }, svg); svgEl("text", { x: l - 4, y: Y(v) + 3, "text-anchor": "end", "font-size": 9.5, fill: "#6f6a5e" }, svg).textContent = Math.round(v * 100) + " %"; }
  hs.forEach((h, s) => h.forEach((v, i) => { if (!v) return; const x = l + i * bw + (s ? bw * .45 : bw * .08); const rc = svgEl("rect", { x, y: Y(v), width: bw * .47, height: H - b - Y(v), fill: pair[s][2], opacity: s ? .75 : .9 }, svg);
    svgEl("title", {}, rc).textContent = `${pair[s][1]}: ${opts.cat ? lab(lo + i * step) : `${lab(lo + i * step)}–${lab(lo + (i + 1) * step)} ${unit}`} · ${Math.round(v * 100)} % (${Math.round(v * series[s].length)})`; }));
  const every = Math.max(1, Math.round(nb / (opts.cat ? 6 : 8)));
  for (let i = 0; i <= nb - (opts.cat ? 1 : 0); i += every) svgEl("text", { x: l + (i + (opts.cat ? .5 : 0)) * bw, y: H - b + 13, "text-anchor": "middle", "font-size": 9.5, fill: "#6f6a5e" }, svg).textContent = lab(lo + i * step);
  if (unit && !opts.cat) svgEl("text", { x: W - r, y: H - 2, "text-anchor": "end", "font-size": 9.5, fill: "#6f6a5e" }, svg).textContent = unit;
}
// vodorovné skládané pruhy (podíly) pro dvě skupiny
function stacked(svg, rows, keys) {
  svg.innerHTML = ""; const W = 460, rowH = 26, l = 120, r = 8, t = 6, H = t + rows.length * (rowH + 8) + 26; svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const leg = []; { let lx = l, ly = 0; keys.forEach(([, lab, c]) => { const txt = lab.replace(/^(\w) – /, "$1 "), w = 18 + txt.length * 6.1; if (lx + w > W - r) { lx = l; ly++; } leg.push({ x: lx, row: ly, txt, c }); lx += w; }); }
  const nLeg = leg.length ? leg[leg.length - 1].row + 1 : 0, H2 = t + rows.length * (rowH + 8) + nLeg * 15 + 8; svg.setAttribute("viewBox", `0 0 ${W} ${H2}`);
  rows.forEach(([n, obj], k) => {
    const tot = keys.reduce((s, [key]) => s + (obj[key] || 0), 0); let x = l; const y = t + k * (rowH + 8);
    svgEl("text", { x: l - 6, y: y + rowH / 2 + 4, "text-anchor": "end", "font-size": 11, fill: "#2b2a25" }, svg).textContent = n.length > 18 ? n.slice(0, 17) + "…" : n;
    keys.forEach(([key, lab, c]) => { const v = tot ? (obj[key] || 0) / tot : 0; if (!v) return; const w = v * (W - l - r);
      const rc = svgEl("rect", { x, y, width: w, height: rowH, fill: c }, svg); svgEl("title", {}, rc).textContent = `${lab}: ${obj[key]} (${Math.round(v * 100)} %)`;
      if (w > 26) svgEl("text", { x: x + w / 2, y: y + rowH / 2 + 4, "text-anchor": "middle", "font-size": 10, fill: txtOn(c), "pointer-events": "none" }, svg).textContent = Math.round(v * 100) + " %";
      x += w; });
  });
  const y0 = t + rows.length * (rowH + 8) + 10;
  leg.forEach(({ x, row, txt, c }) => { const y = y0 + row * 15; svgEl("rect", { x, y: y - 9, width: 10, height: 10, fill: c }, svg); svgEl("text", { x: x + 13, y, "font-size": 10, fill: "#2b2a25" }, svg).textContent = txt; });
}
let zSort = { k: "obv", dir: -1 };
let tblF = null;
function treeTable(ts, inF = tblF) {
  tblF = inF;
  const C = [["inv", "Inv. č.", t => t.invNum ?? 1e9], ["name", "Název", t => t.short], ["obv", "Obvod", t => t.obv ?? -1], ["alt", "N. m.", t => t.alt ?? -1],
    ["typ", "Typ", t => t.typ || "~"], ["fw", "Plod", t => t.fruitW ?? -1], ["last", "Měřeno", t => t.lastYear ?? 0]];
  const c = C.find(x => x[0] === zSort.k), arr = [...ts].sort((a, b) => { const va = c[2](a), vb = c[2](b); return (typeof va === "string" ? va.localeCompare(vb, "cs") : va - vb) * zSort.dir; });
  $("zTrees").innerHTML = `<tr>${C.map(([k, l]) => `<th data-zs="${k}" style="cursor:pointer">${l}${zSort.k === k ? (zSort.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr>` + arr.map(t => `<tr data-sel="${t.id}"${ageClass(t) === "gone" || (inF && !inF.has(t.id)) ? ' class="ins-dim"' : ""}${inF && !inF.has(t.id) ? ' title="Neodpovídá filtru"' : ""}>
    <td>${esc(t.invLbl)}</td><td class="wrap">${esc(t.short)}${t.sub ? ` <span class="sub">${esc(t.sub)}</span>` : ""}</td><td class="num">${t.obv ? Math.round(t.obv) + " cm" : "—"}</td><td class="num">${t.alt ?? "—"}</td>
    <td>${esc(t.typ || "—")}</td><td class="num">${t.fruitW != null ? fmt1(t.fruitW) + " g" : "—"}</td><td class="num">${t.lastYear || "—"}</td></tr>`).join("");
  $("zTrees").onclick = e => { const h = e.target.closest("[data-zs]"); if (h) { zSort = zSort.k === h.dataset.zs ? { k: zSort.k, dir: -zSort.dir } : { k: h.dataset.zs, dir: h.dataset.zs === "name" || h.dataset.zs === "inv" ? 1 : -1 }; treeTable(ts); return; }
    const r = e.target.closest("[data-sel]"); if (r) app.hooks.select(r.dataset.sel); };
}
function drawZoneMap(ts, shape, cmpShape, inF) {
  if (zMap) { zMap.remove(); zMap = null; }
  const geo = ts.filter(t => t.has); if (!geo.length) { $("zMap").innerHTML = `<div class="muted" style="padding:20px">Žádný strom oblasti nemá GPS.</div>`; return; }
  zMap = L.map("zMap", { zoomSnap: .5, preferCanvas: true, scrollWheelZoom: false });
  app.hooks.tileLayer($("mapset").value).addTo(zMap);
  if (cmpShape) L.polygon(cmpShape.shape, { color: "#6f7f4f", weight: 1.5, dashArray: "4 4", fillOpacity: .06, interactive: false }).addTo(zMap);
  const pg = shape ? L.polygon(shape.shape, { color: "#b5541c", weight: 2, dashArray: "6 4", fillColor: "#e08a3c", fillOpacity: .14, interactive: false }).addTo(zMap) : null;
  if (inF) geo.sort((a, b) => inF.has(a.id) - inF.has(b.id));
  for (const t of geo) {
    const gone = ageClass(t) === "gone", off = inF && !inF.has(t.id); // mimo filtr: šedě a průhledně
    L.circleMarker([t.lat, t.lon], { radius: t.obv ? 3 + Math.sqrt(t.obv) * .5 : 4, color: off ? "#b9b2a3" : gone ? "#777" : "#2b2a25", weight: gone ? 1.2 : .9, dashArray: gone ? "2 2" : null, fillColor: off ? "#e4dfd3" : gone ? "#ccc" : t.obv ? ramp(R_OBV, t.obv / OBV_MAX) : "#d6d0c4", fillOpacity: off ? .5 : .9, opacity: off ? .6 : 1 })
      .bindTooltip(`<b>${esc(t.invLbl)}</b> ${esc(t.short)}${t.sub ? ` <i>${esc(t.sub)}</i>` : ""}<br>${t.obv ? Math.round(t.obv) + " cm" : "obvod neuveden"} · ${t.alt ?? "?"} m n. m.`)
      .on("click", () => app.hooks.select(t.id)).addTo(zMap);
  }
  const b = pg ? pg.getBounds() : L.latLngBounds(geo.map(t => [t.lat, t.lon]));
  setTimeout(() => { if (zMap) { zMap.invalidateSize(); zMap.fitBounds(b, { padding: [20, 20] }); } }, 30);
}
