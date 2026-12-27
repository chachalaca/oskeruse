// Poznatky: analytické přehledy počítané živě z dat katalogu (přepočítají se při každé změně dat i filtru).
//   1) přírůstek obvodu a odhad stáří   2) obnova hustých oblastí (věková skladba)   3) vliv nadmořské výšky
//   4) stanoviště: kde oskeruše rostou ve srovnání s okolím   5) vlastnosti plodů z poznámek   6) na čem závisí objem plodu (insvol.js)
import { app, $, esc, fmt1, plural, svgEl, ramp, R_ALT, toast } from "./util.js";
import { setArea, showTab, select, fitAll } from "./catalog.js";
import { fetchSite } from "../core/site.js";
import { fruitTraits, fruitScore, TRAITS, RIPE_ORDER, ripeLabel1 } from "../core/fruit.js";
import { OUTSIDE } from "../core/clusters.js";
import { renderVolume } from "./insvol.js";

const AX = "#6f6a5e", GRID = "#eee6d6", INK = "#2b2a25";
const CLS = [["young", "mladé", "#2e8b57"], ["mature", "středně staré", "#d9a441"], ["old", "staré", "#8a3b1f"], ["unknown", "bez měření", "#cfc8b8"], ["gone", "zaniklé", "#8d8a82"]];
const CLS_COL = Object.fromEntries(CLS.map(c => [c[0], c[2]])), CLS_LBL = Object.fromEntries(CLS.map(c => [c[0], c[1]]));
const NOW_Y = new Date().getFullYear();

// nastavení (drží se mezi překresleními)
const S = { gap: 3, youngT: 40, oldT: 120, minN: 5, locSort: "n", band: 50, establishedOnly: false, ageObv: 200, siteVar: "slope", fruitTrait: "", fruitNotInOrch: false, cMinW: 0, cMinSize: 0, cMinSugar: 0, cRipe: "", cSort: "idx", cNotOrch: false };

/* ---------- statistika ---------- */
const sorted = a => [...a].sort((x, y) => x - y);
function quant(a, q) { if (!a.length) return null; const s = sorted(a), p = (s.length - 1) * q, i = Math.floor(p); return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (p - i); }
const median = a => quant(a, .5);
function ranks(xs) { const o = xs.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]), r = new Array(xs.length); for (let i = 0; i < o.length;) { let j = i; while (j + 1 < o.length && o[j + 1][0] === o[i][0]) j++; for (let k = i; k <= j; k++) r[o[k][1]] = (i + j) / 2; i = j + 1; } return r; }
function spearman(xs, ys) {
  if (xs.length < 5) return null; const rx = ranks(xs), ry = ranks(ys), n = xs.length, mx = (n - 1) / 2;
  let num = 0, dx = 0, dy = 0; for (let i = 0; i < n; i++) { num += (rx[i] - mx) * (ry[i] - mx); dx += (rx[i] - mx) ** 2; dy += (ry[i] - mx) ** 2; }
  return dx && dy ? num / Math.sqrt(dx * dy) : null;
}
const pct = (a, n) => n ? Math.round(a / n * 100) : 0;
const f1 = v => v == null ? "—" : fmt1(v);
function corrWord(r) { if (r == null) return "nelze určit (málo dat)"; const a = Math.abs(r), s = a < .1 ? "žádná" : a < .3 ? "slabá" : a < .5 ? "střední" : "silná"; return `${s}${a >= .1 ? (r > 0 ? " kladná" : " záporná") : ""} (ρ = ${r.toFixed(2).replace(".", ",")})`; }

/* ---------- třídy stromů ---------- */
// věková třída podle nastavení v Poznatcích (mladé < youngT cm nebo stav mladá, staré ≥ oldT cm)
export const ageClass = t => cls(t);
export const ageLimits = () => ({ young: S.youngT, old: S.oldT });
function cls(t) {
  if (t.st.includes("zaniklá")) return "gone"; // nenalezený strom se řadí podle posledního obvodu
  if (t.st.includes("mladá") || (t.obv && t.obv < S.youngT)) return "young";
  if (!t.obv) return "unknown";
  return t.obv >= S.oldT ? "old" : "mature";
}
// přírůstek: první a poslední datované přesné měření, stejný počet kmenů, odstup ≥ S.gap let
function growthOf(t) {
  const ok = t.meas.filter(m => m.eq && m.year && !m.approx);
  if (ok.length < 2) return null;
  const a = ok[0], b = ok[ok.length - 1], dy = b.year - a.year;
  if (dy < S.gap || (a.stems || []).length !== (b.stems || []).length) return null;
  return { t, a, b, dy, rate: (b.eq - a.eq) / dy };
}
const plausible = g => g.rate >= -1 && g.rate <= 6;
const suspicious = g => g.rate < 0 || g.rate > 3;

/* ---------- grafy ---------- */
// svislé sloupce s rozpětím (kvartily) – items: {label, v, lo, hi, n, dim, tip}
function rangeBars(svg, items, yMax, yStep, yLabel, xLabel, color) {
  const W = 520, H = 260, l = 46, r = 10, t = 14, b = 50; svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.innerHTML = "";
  const Y = v => t + (1 - v / yMax) * (H - t - b);
  for (let v = 0; v <= yMax + 1e-9; v += yStep) { svgEl("line", { x1: l, x2: W - r, y1: Y(v), y2: Y(v), stroke: v ? GRID : "#cfc6b0" }, svg); svgEl("text", { x: l - 6, y: Y(v) + 4, "text-anchor": "end", "font-size": 11, fill: AX }, svg).textContent = String(+v.toFixed(2)).replace(".", ","); }
  const bw = (W - l - r) / Math.max(1, items.length);
  items.forEach((it, i) => {
    const x = l + i * bw, cx = x + bw / 2, w = Math.min(46, bw * .62), g = svgEl("g", { "data-tip": it.tip, opacity: it.dim ? .45 : 1 }, svg);
    svgEl("rect", { x, y: t, width: bw, height: H - t - b, fill: "transparent" }, g);
    if (it.v != null) {
      const y = Y(Math.min(yMax, it.v));
      svgEl("path", { d: `M${cx - w / 2},${Y(0)}V${y + 3}a3,3 0 0 1 3,-3H${cx + w / 2 - 3}a3,3 0 0 1 3,3V${Y(0)}Z`, fill: color }, g);
      if (it.lo != null && it.hi != null) { const y1 = Y(Math.min(yMax, it.hi)), y0 = Y(Math.max(0, it.lo)); svgEl("path", { d: `M${cx},${y0}V${y1}M${cx - 5},${y0}H${cx + 5}M${cx - 5},${y1}H${cx + 5}`, stroke: INK, "stroke-width": 1.3, fill: "none" }, g); }
    }
    svgEl("text", { x: cx, y: H - b + 15, "text-anchor": "middle", "font-size": 11, fill: AX }, g).textContent = it.label;
    svgEl("text", { x: cx, y: H - b + 28, "text-anchor": "middle", "font-size": 10, fill: AX, opacity: .8 }, g).textContent = "n=" + it.n;
  });
  svgEl("text", { x: (l + W - r) / 2, y: H - 1, "text-anchor": "middle", "font-size": 11.5, fill: INK }, svg).textContent = xLabel;
  svgEl("text", { x: 12, y: (t + H - b) / 2, "text-anchor": "middle", "font-size": 11.5, fill: INK, transform: `rotate(-90 12 ${(t + H - b) / 2})` }, svg).textContent = yLabel;
}
// 100% skládané sloupce – items: {label, parts:{cls:n}, n, dim}
function stack100(svg, items, keys, xLabel) {
  const W = 520, H = 260, l = 46, r = 10, t = 14, b = 50; svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.innerHTML = "";
  const Y = v => t + (1 - v) * (H - t - b);
  for (let v = 0; v <= 1.0001; v += .25) { svgEl("line", { x1: l, x2: W - r, y1: Y(v), y2: Y(v), stroke: v ? GRID : "#cfc6b0" }, svg); svgEl("text", { x: l - 6, y: Y(v) + 4, "text-anchor": "end", "font-size": 11, fill: AX }, svg).textContent = Math.round(v * 100) + " %"; }
  const bw = (W - l - r) / Math.max(1, items.length);
  items.forEach((it, i) => {
    const x = l + i * bw, w = Math.min(46, bw * .62), x0 = x + (bw - w) / 2;
    const g = svgEl("g", { opacity: it.dim ? .45 : 1, "data-tip": `<b>${esc(it.label)}</b> · ${it.n} stromů<br>` + keys.filter(k => it.parts[k]).map(k => `<span style="color:${CLS_COL[k]}">■</span> ${CLS_LBL[k]}: ${it.parts[k]} (${pct(it.parts[k], it.n)} %)`).join("<br>") }, svg);
    svgEl("rect", { x, y: t, width: bw, height: H - t - b, fill: "transparent" }, g);
    let acc = 0; keys.forEach(k => { const v = it.n ? (it.parts[k] || 0) / it.n : 0; if (!v) return; svgEl("rect", { x: x0, y: Y(acc + v), width: w, height: Y(acc) - Y(acc + v), fill: CLS_COL[k], stroke: "#fffdf8", "stroke-width": 1 }, g); acc += v; });
    svgEl("text", { x: x + bw / 2, y: H - b + 15, "text-anchor": "middle", "font-size": 11, fill: AX }, g).textContent = it.label;
    svgEl("text", { x: x + bw / 2, y: H - b + 28, "text-anchor": "middle", "font-size": 10, fill: AX, opacity: .8 }, g).textContent = "n=" + it.n;
  });
  svgEl("text", { x: (l + W - r) / 2, y: H - 1, "text-anchor": "middle", "font-size": 11.5, fill: INK }, svg).textContent = xLabel;
}
// vodorovný skládaný proužek pro řádek tabulky
function stripSVG(parts, n, keys, W = 120, H = 14) {
  let x = 0; const segs = keys.map(k => { const w = n ? (parts[k] || 0) / n * W : 0; const s = w ? `<rect x="${x.toFixed(1)}" y="0" width="${w.toFixed(1)}" height="${H}" fill="${CLS_COL[k]}"/>` : ""; x += w; return s; }).join("");
  return `<svg width="${W}" height="${H}" style="display:block;border-radius:3px;overflow:hidden;background:#f1ece0">${segs}</svg>`;
}
const legend = keys => `<div class="ins-lg">${keys.map(k => `<span><i style="background:${CLS_COL[k]}"></i>${CLS_LBL[k]}</span>`).join("")}</div>`;
const kpis = arr => `<div class="kpis">${arr.map(([v, l]) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`).join("")}</div>`;
const findings = arr => arr.filter(Boolean).length ? `<ul class="ins-find">${arr.filter(Boolean).map(s => `<li>${s}</li>`).join("")}</ul>` : "";
const treeLink = t => `<a href="#" data-sel="${t.id}">${esc(t.invLbl)} · ${esc(t.short)}</a>`;

/* ======================= 1) PŘÍRŮSTEK ======================= */
const G_CLASSES = [[0, 50], [50, 100], [100, 150], [150, Infinity]];
function growthModel(use) {
  const all = use.map(g => g.rate), med = median(all);
  const cls = G_CLASSES.map(([lo, hi]) => { const r = use.filter(g => g.a.eq >= lo && g.a.eq < hi).map(g => g.rate); return { lo, hi, n: r.length, med: median(r), q1: quant(r, .25), q3: quant(r, .75) }; });
  // pro odhad stáří: medián třídy, při málo datech celkový medián; záporné/nulové nahradit celkovým
  const rateFor = c => (c.n >= 3 && c.med > 0.05 ? c.med : med);
  const age = (girth, scale = 1) => {
    if (!(med > 0)) return null; let y = 0;
    for (const c of cls) { const seg = Math.max(0, Math.min(girth, c.hi) - c.lo); if (seg > 0) y += seg / (rateFor(c) * scale); }
    return y;
  };
  return { med, q1: quant(all, .25), q3: quant(all, .75), cls, age };
}
function renderGrowth(T) {
  const el = $("insGrowth");
  const pairs = T.map(growthOf).filter(Boolean), use = pairs.filter(plausible), odd = pairs.filter(suspicious).sort((a, b) => a.rate - b.rate);
  if (use.length < 3) { el.innerHTML = `<p class="muted">Pro výpočet přírůstku je potřeba alespoň 3 stromy změřené opakovaně s odstupem ≥ ${S.gap} roky. Vybraný soubor jich má ${use.length}.</p>`; return; }
  const M = growthModel(use), rho = spearman(use.map(g => g.a.eq), use.map(g => g.rate));
  const ageMed = M.age(S.ageObv), ageSlow = M.age(S.ageObv, M.q1 / M.med), ageFast = M.age(S.ageObv, M.q3 / M.med);
  const big = [...T].filter(t => t.obv && !t.st.includes("zaniklá")).sort((a, b) => b.obv - a.obv)[0];
  const cMin = M.cls.find(c => c.n >= 3), cMax = [...M.cls].reverse().find(c => c.n >= 3);
  el.innerHTML = kpis([[f1(M.med) + " cm", "medián přírůstku obvodu za rok"], [`${f1(M.q1)}–${f1(M.q3)}`, "u poloviny stromů (cm/rok)"], [use.length, "stromů s opakovaným měřením"], [use.filter(g => g.dy >= 10).length, "z toho s odstupem ≥ 10 let"]]) +
    findings([
      `Obvod kmene typicky přirůstá o <b>${f1(M.med)} cm za rok</b> (průměr ze ${plural(use.length, "stromu", "stromů", "stromů")} měřených opakovaně).`,
      cMin && cMax && cMin !== cMax ? `Mladší stromy rostou rychleji: při obvodu ${cMin.lo}–${isFinite(cMin.hi) ? cMin.hi : "…"} cm ${f1(cMin.med)} cm/rok, nad ${cMax.lo} cm už ${f1(cMax.med)} cm/rok. Souvislost obvodu a přírůstku: ${corrWord(rho)}.` : null,
      big && M.age(big.obv) ? `Nejmohutnější strom ve výběru (${treeLink(big)}, ${Math.round(big.obv)} cm) by při těchto rychlostech mohl být starý zhruba <b>${Math.round(M.age(big.obv) / 10) * 10} let</b>.` : null,
      odd.length ? `${plural(odd.length, "strom má", "stromy mají", "stromů má")} podezřelý přírůstek (pokles nebo více než 3 cm/rok) – viz tabulka níže; nejspíš jiná výška měření nebo poškození kmene.` : null,
    ]) +
    `<div class="charts"><figure><h4>Přírůstek podle velikosti stromu</h4><p class="note">Medián ročního přírůstku obvodu podle obvodu při prvním měření; svislá čárka = rozpětí prostřední poloviny stromů.</p><svg id="insGrowthC"></svg></figure>
    <figure><h4>Odhad stáří podle obvodu</h4><p class="note">Sečte se doba růstu po jednotlivých velikostních třídách (rychlosti z předchozího grafu). Hrubý odhad – stromy v lese a na chudé půdě rostou pomaleji.</p>
      <div class="ins-age"><label>Obvod kmene <input type="number" id="insAgeObv" min="10" max="600" step="10" value="${S.ageObv}"> cm</label>
      <div class="ins-age-r"><b>≈ ${ageMed ? Math.round(ageMed) : "—"} let</b><span>pomalý růst ${ageSlow ? Math.round(ageSlow) : "—"} · rychlý růst ${ageFast ? Math.round(ageFast) : "—"} let</span></div></div>
      <svg id="insAgeC"></svg></figure></div>` +
    (odd.length ? `<h4>Měření ke kontrole</h4><p class="note">Pokles obvodu nebo přírůstek přes 3 cm/rok. Kliknutím otevřete detail stromu.</p>
      <table class="tbl ins-tbl"><tr><th>Strom</th><th>Hustá oblast</th><th class="num">První měření</th><th class="num">Poslední měření</th><th class="num">cm/rok</th></tr>
      ${odd.map(g => `<tr data-sel="${g.t.id}"><td>${esc(g.t.invLbl)} · ${esc(g.t.short)}</td><td>${g.t.zone && g.t.zone !== OUTSIDE ? esc(g.t.zone) : ""}</td><td class="num">${Math.round(g.a.eq)} cm (${g.a.year})</td><td class="num">${Math.round(g.b.eq)} cm (${g.b.year})</td><td class="num" style="color:${g.rate < 0 ? "#b3261e" : INK}">${f1(g.rate)}</td></tr>`).join("")}</table>` : "");
  rangeBars($("insGrowthC"), M.cls.map(c => ({ label: isFinite(c.hi) ? `${c.lo}–${c.hi}` : `${c.lo}+`, v: c.med, lo: c.q1, hi: c.q3, n: c.n, dim: c.n < 5,
    tip: `<b>obvod ${c.lo}${isFinite(c.hi) ? "–" + c.hi : "+"} cm</b><br>${c.n} stromů${c.n ? `<br>medián ${f1(c.med)} cm/rok<br>polovina stromů ${f1(c.q1)}–${f1(c.q3)}` : ""}${c.n < 5 ? "<br><i>málo dat</i>" : ""}` })),
    Math.max(2, Math.ceil(Math.max(...M.cls.map(c => c.q3 || 0)) * 2) / 2), .5, "přírůstek obvodu (cm/rok)", "obvod při prvním měření (cm)", "#4f6b2c");
  ageCurve($("insAgeC"), M);
  $("insAgeObv").addEventListener("change", e => { const v = +e.target.value; if (v > 0) { S.ageObv = v; renderGrowth(T); } });
}
function ageCurve(svg, M) {
  const W = 520, H = 200, l = 46, r = 12, t = 10, b = 34, gMax = 400;
  const pts = []; for (let g = 0; g <= gMax; g += 10) pts.push([g, M.age(g), M.age(g, M.q1 / M.med), M.age(g, M.q3 / M.med)]);
  const yMax = Math.ceil(Math.max(...pts.map(p => p[2] || 0)) / 100) * 100 || 100;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.innerHTML = "";
  const X = g => l + g / gMax * (W - l - r), Y = a => t + (1 - a / yMax) * (H - t - b);
  for (let a = 0; a <= yMax; a += yMax > 400 ? 100 : 50) { svgEl("line", { x1: l, x2: W - r, y1: Y(a), y2: Y(a), stroke: a ? GRID : "#cfc6b0" }, svg); svgEl("text", { x: l - 6, y: Y(a) + 4, "text-anchor": "end", "font-size": 11, fill: AX }, svg).textContent = a; }
  for (let g = 0; g <= gMax; g += 50) svgEl("text", { x: X(g), y: H - b + 15, "text-anchor": "middle", "font-size": 11, fill: AX }, svg).textContent = g;
  svgEl("path", { d: "M" + pts.map(p => `${X(p[0])},${Y(p[3])}`).join("L") + "L" + [...pts].reverse().map(p => `${X(p[0])},${Y(p[2])}`).join("L") + "Z", fill: "rgba(79,107,44,.16)" }, svg);
  svgEl("path", { d: "M" + pts.map(p => `${X(p[0])},${Y(p[1])}`).join("L"), stroke: "#4f6b2c", "stroke-width": 2.2, fill: "none" }, svg);
  const a = M.age(S.ageObv); if (a != null && S.ageObv <= gMax) { svgEl("circle", { cx: X(S.ageObv), cy: Y(Math.min(yMax, a)), r: 5, fill: "#d9481c", stroke: "#fff", "stroke-width": 1.5 }, svg); }
  svgEl("text", { x: (l + W - r) / 2, y: H - 2, "text-anchor": "middle", "font-size": 11.5, fill: INK }, svg).textContent = "obvod kmene (cm)";
  svgEl("text", { x: 12, y: (t + H - b) / 2, "text-anchor": "middle", "font-size": 11.5, fill: INK, transform: `rotate(-90 12 ${(t + H - b) / 2})` }, svg).textContent = "odhad stáří (roky)";
  pts.forEach(p => svgEl("rect", { x: X(p[0]) - 5, y: t, width: 10, height: H - t - b, fill: "transparent", "data-tip": `<b>${p[0]} cm</b><br>≈ ${Math.round(p[1])} let<br><span style="opacity:.75">${Math.round(p[3])}–${Math.round(p[2])} let</span>` }, svg));
}

/* ======================= 2) LOKALITY ======================= */
const LOC_KEYS = ["young", "mature", "old", "unknown", "gone"];
function renderLocs(T) {
  const el = $("insLoc");
  const by = {}; T.forEach(t => { if (t.zone && t.zone !== "mimo husté oblasti") (by[t.zone] = by[t.zone] || []).push(t); });
  const locs = Object.entries(by).map(([a, ts]) => {
    const parts = {}; ts.forEach(t => { const c = cls(t); parts[c] = (parts[c] || 0) + 1; });
    const live = ts.length - (parts.gone || 0), years = ts.flatMap(t => t.meas.map(m => m.year).filter(Boolean));
    return { a, ts, n: ts.length, parts, live, youngP: live ? (parts.young || 0) / live : 0, oldP: live ? (parts.old || 0) / live : 0,
      dmg: ts.filter(t => t.st.includes("poškozená")).length, med: median(ts.map(t => t.obv).filter(Boolean)), last: years.length ? Math.max(...years) : null };
  });
  const L = locs.filter(l => l.n >= S.minN);
  const noYoung = L.filter(l => !l.parts.young && l.live >= S.minN), stale = L.filter(l => !l.last || l.last <= NOW_Y - 5);
  const tot = {}; T.forEach(t => { const c = cls(t); tot[c] = (tot[c] || 0) + 1; });
  const liveAll = T.length - (tot.gone || 0);
  const SORT = { n: (a, b) => b.n - a.n, old: (a, b) => b.oldP - a.oldP || b.n - a.n, young: (a, b) => b.youngP - a.youngP || b.n - a.n, last: (a, b) => (a.last || 0) - (b.last || 0) || b.n - a.n, name: (a, b) => a.a.localeCompare(b.a, "cs") };
  L.sort(SORT[S.locSort]);
  const worst = [...noYoung].sort((a, b) => b.n - a.n).slice(0, 4);
  const best = [...L].filter(l => l.parts.young).sort((a, b) => (b.parts.young || 0) - (a.parts.young || 0)).slice(0, 4);
  el.innerHTML = kpis([[`${pct(tot.young || 0, liveAll)} %`, "mladých stromů (z žijících)"], [`${pct(tot.old || 0, liveAll)} %`, `starých stromů (≥ ${S.oldT} cm)`], [`${noYoung.length} z ${L.length}`, `oblastí (≥ ${S.minN} stromů) bez mladých stromů`], [stale.length, `lokalit neměřených ${NOW_Y - 5} a dříve`]]) +
    findings([
      `Ve výběru je ${tot.young || 0} mladých, ${tot.mature || 0} středně starých a ${tot.old || 0} starých stromů${tot.gone ? `, ${tot.gone} zaniklých` : ""}. Na jeden mladý strom připadá ${tot.young ? f1((tot.old || 0) / tot.young) : "∞"} starých.`,
      worst.length ? `Bez zmlazení (žádný mladý strom): ${worst.map(l => `<a href="#" data-area="${esc(l.a)}">${esc(l.a)}</a> (${l.n})`).join(", ")}${noYoung.length > worst.length ? ` a ${noYoung.length - worst.length} dalších` : ""}.` : null,
      best.length ? `Nejvíc mladých stromů: ${best.map(l => `<a href="#" data-area="${esc(l.a)}">${esc(l.a)}</a> (${l.parts.young})`).join(", ")}.` : null,
      `Pozor: chybějící mladé stromy mohou znamenat i to, že se při průzkumu nezapisovaly.`,
    ]) +
    `<div class="ins-ctl"><label>Oblasti s alespoň <select id="insMinN">${[2, 3, 5, 8, 10, 15].map(v => `<option${v === S.minN ? " selected" : ""}>${v}</option>`).join("")}</select> stromy</label>
      <label>Řadit <select id="insLocSort">${[["n", "dle počtu stromů"], ["old", "dle podílu starých"], ["young", "dle podílu mladých"], ["last", "nejdéle neměřené"], ["name", "dle názvu"]].map(([k, l]) => `<option value="${k}"${k === S.locSort ? " selected" : ""}>${l}</option>`).join("")}</select></label>
      ${legend(LOC_KEYS)}</div>
    <div class="ins-scroll"><table class="tbl ins-tbl"><tr><th>Hustá oblast</th><th class="num">Stromů</th><th>Věková skladba</th><th class="num">Mladé</th><th class="num">Staré</th><th class="num">Poškoz.</th><th class="num">Med. obvod</th><th class="num" title="Rok posledního měření">Měřeno</th><th></th></tr>
    ${L.map(l => `<tr data-area="${esc(l.a)}" data-tip="<b>${esc(l.a)}</b><br>${LOC_KEYS.filter(k => l.parts[k]).map(k => `${CLS_LBL[k]}: ${l.parts[k]}`).join("<br>")}">
      <td>${esc(l.a)}</td><td class="num">${l.n}</td><td>${stripSVG(l.parts, l.n, LOC_KEYS)}</td><td class="num">${Math.round(l.youngP * 100)} %</td><td class="num">${Math.round(l.oldP * 100)} %</td>
      <td class="num">${l.dmg || ""}</td><td class="num">${l.med ? Math.round(l.med) + " cm" : "—"}</td><td class="num${!l.last || l.last <= NOW_Y - 5 ? " ins-stale" : ""}">${l.last || "—"}</td>
      <td>${!l.parts.young && l.live >= S.minN ? `<span class="ins-tag">bez zmlazení</span>` : ""}</td></tr>`).join("") || `<tr><td colspan="9" class="muted">Žádná oblast nemá ve výběru alespoň ${S.minN} stromů.</td></tr>`}</table></div>`;
  $("insMinN").addEventListener("change", e => { S.minN = +e.target.value; renderLocs(T); });
  $("insLocSort").addEventListener("change", e => { S.locSort = e.target.value; renderLocs(T); });
}

/* ======================= 3) NADMOŘSKÁ VÝŠKA ======================= */
function renderElev(T) {
  const el = $("insElev");
  const E = T.filter(t => t.alt != null && cls(t) !== "gone");
  if (E.length < 10) { el.innerHTML = `<p class="muted">Ve výběru je příliš málo stromů s nadmořskou výškou.</p>`; return; }
  const bw = S.band, lo = Math.floor(Math.min(...E.map(t => t.alt)) / bw) * bw, hi = Math.max(...E.map(t => t.alt));
  const bands = []; for (let x = lo; x <= hi; x += bw) bands.push({ lo: x, hi: x + bw, ts: [] });
  E.forEach(t => bands[Math.floor((t.alt - lo) / bw)].ts.push(t));
  const B = bands.filter(b => b.ts.length).map(b => {
    const parts = {}; b.ts.forEach(t => { const c = cls(t); parts[c] = (parts[c] || 0) + 1; });
    const girthSet = b.ts.filter(t => t.obv && (!S.establishedOnly || cls(t) !== "young")).map(t => t.obv);
    const gr = b.ts.map(growthOf).filter(g => g && plausible(g)).map(g => g.rate);
    return { ...b, n: b.ts.length, parts, gMed: median(girthSet), gQ1: quant(girthSet, .25), gQ3: quant(girthSet, .75), gN: girthSet.length,
      dmg: b.ts.filter(t => t.st.includes("poškozená")).length, grMed: median(gr), grN: gr.length, h: median(b.ts.map(t => t.h).filter(v => v != null)), label: `${b.lo}–${b.hi}` };
  });
  const gp = E.filter(t => t.obv && (!S.establishedOnly || cls(t) !== "young")), rG = spearman(gp.map(t => t.alt), gp.map(t => t.obv));
  const grs = E.map(growthOf).filter(g => g && plausible(g)), rR = spearman(grs.map(g => g.t.alt), grs.map(g => g.rate));
  const solid = B.filter(b => b.n >= 15), first = solid[0], last = solid[solid.length - 1];
  el.innerHTML = kpis([[`${Math.min(...E.map(t => t.alt))}–${hi} m`, "rozpětí nadm. výšky"], [corrWord(rG).split(" (")[0], "souvislost výšky a obvodu"], [corrWord(rR).split(" (")[0], "souvislost výšky a přírůstku"], [E.length, "stromů s nadm. výškou"]]) +
    findings([
      first && last && first !== last ? `Mezi pásmy ${first.label} m a ${last.label} m se medián obvodu mění z <b>${Math.round(first.gMed)} na ${Math.round(last.gMed)} cm</b>, podíl starých stromů z ${pct(first.parts.old || 0, first.n)} na ${pct(last.parts.old || 0, last.n)} % a podíl mladých z ${pct(first.parts.young || 0, first.n)} na ${pct(last.parts.young || 0, last.n)} %.` : null,
      `Nadmořská výška × obvod: ${corrWord(rG)}. Nadmořská výška × roční přírůstek: ${corrWord(rR)}${grs.length < 20 ? ` – jen ${grs.length} stromů` : ""}.`,
      rG != null && rR != null && rG > .1 && rR <= .05 ? `Výše položené stromy jsou mohutnější, ale <b>nerostou rychleji</b> – jsou tedy spíš starší (staré sady a lesní okraje na svazích přežily, v nížinách víc mladých výsadeb), ne „lépe živené“.` : null,
    ]) +
    `<div class="ins-ctl"><label>Pásma po <select id="insBand">${[25, 50, 100].map(v => `<option${v === S.band ? " selected" : ""}>${v}</option>`).join("")}</select> m</label>
      <label><input type="checkbox" id="insEst"${S.establishedOnly ? " checked" : ""}> obvod jen u vzrostlých stromů (bez mladých)</label>
      <span class="muted">Pásma s méně než 15 stromy jsou světlejší.</span></div>
    <div class="charts"><figure><h4>Obvod kmene podle nadmořské výšky</h4><p class="note">Medián obvodu v pásmu; svislá čárka = prostřední polovina stromů.</p><svg id="insElevG"></svg></figure>
      <figure><h4>Věková skladba podle nadmořské výšky</h4>${legend(["young", "mature", "old", "unknown"])}<svg id="insElevS"></svg></figure></div>
    <table class="tbl ins-tbl"><tr><th>Pásmo (m n. m.)</th><th class="num">Stromů</th><th class="num">Medián obvodu</th><th class="num">Mladé</th><th class="num">Staré</th><th class="num">Poškozené</th><th class="num">Medián přírůstku</th><th class="num">Medián výšky stromu</th></tr>
    ${B.map(b => `<tr data-alt="${b.lo},${b.hi}"${b.n < 15 ? ' class="ins-dim"' : ""}><td>${b.label}</td><td class="num">${b.n}</td><td class="num">${b.gMed ? Math.round(b.gMed) + " cm" : "—"}</td><td class="num">${pct(b.parts.young || 0, b.n)} %</td><td class="num">${pct(b.parts.old || 0, b.n)} %</td><td class="num">${pct(b.dmg, b.n)} %</td><td class="num">${b.grN ? f1(b.grMed) + ` cm/rok <span class="muted">(${b.grN})</span>` : "—"}</td><td class="num">${b.h != null ? f1(b.h) + " m" : "—"}</td></tr>`).join("")}</table>
    <p class="note">Kliknutím na řádek se pásmo nastaví jako filtr nadmořské výšky a zobrazí na mapě.</p>`;
  const gMax = Math.ceil(Math.max(...B.map(b => b.gQ3 || 0)) / 50) * 50 || 50;
  rangeBars($("insElevG"), B.map(b => ({ label: b.label, v: b.gMed, lo: b.gQ1, hi: b.gQ3, n: b.gN, dim: b.n < 15, tip: `<b>${b.label} m n. m.</b><br>${b.gN} stromů s obvodem${b.gN ? `<br>medián ${Math.round(b.gMed)} cm<br>polovina stromů ${Math.round(b.gQ1)}–${Math.round(b.gQ3)} cm` : ""}` })), gMax, gMax > 200 ? 50 : 25, "obvod kmene (cm)", "nadmořská výška (m n. m.)", "#c0632a");
  stack100($("insElevS"), B.map(b => ({ label: b.label, parts: b.parts, n: b.n, dim: b.n < 15 })), ["young", "mature", "old", "unknown"], "nadmořská výška (m n. m.)");
  $("insBand").addEventListener("change", e => { S.band = +e.target.value; renderElev(T); });
  $("insEst").addEventListener("change", e => { S.establishedOnly = e.target.checked; renderElev(T); });
}

/* ======================= 4) STANOVIŠTĚ ======================= */
// Srovnání „kde stromy jsou“ × „co je v okolí k dispozici“: náhodné body 200–2000 m od stromů
// (uložené ve složce katalogu, aby je měli všichni stejné). Poměr > 1 = stromy takové místo vyhledávají.
const BG_FILE = "analyza-okoli.json", BG_N = 300, FILL_PARTS = ["terr", "geo", "soil", "bpej", "kat"];
// u stromů se doplňuje i klima (Open-Meteo, jeden dotaz na bod mřížky modelu) a horizont (jedna dlaždice DMR 5G);
// srovnávací body je nepotřebují
const TREE_PARTS = [...FILL_PARTS, "clim", "hor"];
let BG; // undefined = nenačteno, null = soubor neexistuje
const FILL = { running: false, done: 0, total: 0, stop: false };
const okPart = (s, p) => s && s[p] && !s[p].err && !s[p].none ? s[p] : null;
const siteOf = t => { const s = t.rec.site; return s && t.has && s.key === `${t.lat},${t.lon}` ? s : null; };
const ASP8 = ["S", "SV", "V", "JV", "J", "JZ", "Z", "SZ"];
const KR = { 0: "0 – velmi teplý, suchý", 1: "1 – teplý, suchý", 2: "2 – teplý, mírně suchý", 3: "3 – teplý, mírně vlhký", 4: "4 – mírně teplý, suchý", 5: "5 – mírně teplý, mírně vlhký", 6: "6 – mírně teplý, vlhký", 7: "7 – mírně chladný, vlhký", 8: "8 – chladný, vlhký", 9: "9 – velmi chladný, vlhký" };
function geoGroup(g) {
  const o = (g.oblast || "").toLowerCase(), h = (g.hornina || "").toLowerCase(), u = (g.utvar || "").toLowerCase(), typ = (g.typ || "").toLowerCase();
  if (o.includes("kvart") || u.includes("kvart")) return /spraš|hlína/.test(h) ? "kvartér – spraš, hlína" : "kvartér – svahoviny a sedimenty";
  if (typ.includes("vulkan") || /bazalt|čedič|trachyt|fonolit|tuf|brekci|tefrit|znělec/.test(h)) return "neovulkanity (čedič, znělec, tufy…)";
  if (o.includes("kříd") || u.includes("kříd")) return /slín|jílov|prachov/.test(h) ? "křída – slínovce, jílovce" : "křída – pískovce a jiné";
  return g.oblast || "jiné";
}
const bin = (v, lims) => lims.find(([lim]) => v < lim)[1];
const SITE_VARS = [
  ["slope", "Sklon", s => { const r = okPart(s, "terr"); return r && bin(r.slope, [[3, "0–3°"], [7, "3–7°"], [12, "7–12°"], [17, "12–17°"], [25, "17–25°"], [1e9, "25° a víc"]]); }, ["0–3°", "3–7°", "7–12°", "12–17°", "17–25°", "25° a víc"]],
  ["pos", "Poloha v reliéfu", s => okPart(s, "terr")?.pos, ["hřbet / vrchol", "horní část svahu", "střední část svahu", "dolní část svahu", "údolí / úpatí", "rovina / plošina"]],
  ["aspect", "Orientace svahu (jen svahy ≥ 7°)", s => { const r = okPart(s, "terr"); return r && r.slope >= 7 ? ASP8[Math.round(r.aspect / 45) % 8] : null; }, ASP8],
  ["sun", "Oslunění v poledne", s => { const r = okPart(s, "terr"); return r && bin(r.sun, [[85, "stinné (< 85 %)"], [105, "průměrné (85–105 %)"], [120, "osluněné (105–120 %)"], [1e9, "velmi osluněné (120 % +)"]]); }, ["stinné (< 85 %)", "průměrné (85–105 %)", "osluněné (105–120 %)", "velmi osluněné (120 % +)"]],
  ["soil", "Půdní typ", s => okPart(s, "soil")?.typ?.split(" ")[0], null],
  ["geo", "Geologie", s => { const g = okPart(s, "geo"); return g && geoGroup(g); }, null],
  ["kat", "Druh pozemku (katastr)", s => okPart(s, "kat")?.druh, null],
  ["kr", "Klimatický region (BPEJ)", s => { const b = okPart(s, "bpej"); return b && b.kr != null ? KR[b.kr] || String(b.kr) : null; }, Object.values(KR)],
  ["elev", "Nadmořská výška (DMR 5G)", s => { const r = okPart(s, "terr"); return r && `${Math.floor(r.elev / 50) * 50}–${Math.floor(r.elev / 50) * 50 + 50} m`; }, null],
];
function siteTable(TS, BS, fn, order) {
  const ct = {}, cb = {}; let nt = 0, nb = 0;
  TS.forEach(({ t, s }) => { const c = fn(s); if (c) { (ct[c] = ct[c] || []).push(t); nt++; } });
  BS.forEach(s => { const c = fn(s); if (c) { cb[c] = (cb[c] || 0) + 1; nb++; } });
  let cats = [...new Set([...Object.keys(ct), ...Object.keys(cb)])];
  cats = order ? order.filter(c => cats.includes(c)).concat(cats.filter(c => !order.includes(c))) : cats.sort((a, b) => ((ct[b] || []).length + (cb[b] || 0)) - ((ct[a] || []).length + (cb[a] || 0)));
  const rows = cats.map(c => {
    const ts = ct[c] || [], n = ts.length, b = cb[c] || 0, pt = nt ? n / nt : 0, pb = nb ? b / nb : 0;
    return { c, n, b, pt, pb, ratio: pb ? pt / pb : null, few: n + b < 10, med: median(ts.map(t => t.obv).filter(Boolean)), young: n ? ts.filter(t => cls(t) === "young").length / n : 0, dmg: n ? ts.filter(t => t.st.includes("poškozená")).length / n : 0, ts };
  });
  return { rows, nt, nb };
}
const ratioCol = r => r == null ? AX : r >= 1.5 ? "#2e7d32" : r >= 1.15 ? "#6a9a3a" : r <= .5 ? "#b3261e" : r <= .85 ? "#c26a2e" : AX;
const ratioTxt = r => r == null ? "jen u stromů" : (r >= 10 ? Math.round(r) : fmt1(r)) + "×";
function pairBars(svg, rows) {
  const rowH = 30, l = 190, r = 70, W = 520, H = rows.length * rowH + 6; svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.innerHTML = "";
  const mx = Math.max(.05, ...rows.flatMap(x => [x.pt, x.pb])), X = v => l + v / mx * (W - l - r);
  rows.forEach((x, k) => {
    const y = 3 + k * rowH, g = svgEl("g", { opacity: x.few ? .45 : 1, "data-tip": `<b>${esc(x.c)}</b><br>stromy: ${x.n} (${Math.round(x.pt * 100)} %)<br>okolí: ${x.b} (${Math.round(x.pb * 100)} %)<br>poměr ${ratioTxt(x.ratio)}${x.few ? "<br><i>málo dat</i>" : ""}` }, svg);
    svgEl("rect", { x: 0, y, width: W, height: rowH, fill: "transparent" }, g);
    svgEl("text", { x: l - 8, y: y + 18, "text-anchor": "end", "font-size": 12, fill: INK }, g).textContent = x.c.length > 30 ? x.c.slice(0, 29) + "…" : x.c;
    svgEl("rect", { x: l, y: y + 4, width: Math.max(0, X(x.pt) - l), height: 10, rx: 2, fill: "#8a3b1f" }, g);
    svgEl("rect", { x: l, y: y + 15, width: Math.max(0, X(x.pb) - l), height: 10, rx: 2, fill: "#b9b2a2" }, g);
    svgEl("text", { x: W - 4, y: y + 19, "text-anchor": "end", "font-size": 12.5, "font-weight": 600, fill: ratioCol(x.ratio) }, g).textContent = ratioTxt(x.ratio);
  });
  svgEl("line", { x1: l, x2: l, y1: 0, y2: H, stroke: "#cfc6b0" }, svg);
}
async function loadBG() { BG = app.repo ? await app.repo.readAux(BG_FILE) : null; if (BG && !Array.isArray(BG.points)) BG = null; if (app.tab === "vIns") renderInsights(); }
function makeBG() {
  const trees = app.trees.filter(t => !t.archived && t.has).sort((a, b) => a.id.localeCompare(b.id)); let seed = 42;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, pts = [];
  for (let k = 0; k < BG_N && trees.length; k++) {
    const t = trees[Math.floor(rnd() * trees.length)], d = 200 + rnd() * 1800, a = rnd() * 2 * Math.PI;
    pts.push({ lat: +(t.lat + d * Math.cos(a) / 111320).toFixed(7), lon: +(t.lon + d * Math.sin(a) / (111320 * Math.cos(t.lat * Math.PI / 180))).toFixed(7), site: {} });
  }
  return { about: "Náhodné body 200–2000 m od evidovaných stromů se stanovištními údaji – srovnání v záložce Poznatky.", created: new Date().toISOString(), points: pts };
}
const missing = s => FILL_PARTS.some(p => !s || !s[p]);
// klima mohlo dřív selhat na limitu požadavků – chyba se počítá jako chybějící údaj
const missingT = s => missing(s) || !s.clim || !!s.clim.err || !s.hor || !!s.hor.err;
async function fillSite() {
  if (FILL.running) { FILL.stop = true; return; }
  if (app.readOnly) { toast("Katalog je otevřen jen pro čtení – údaje nelze uložit.", "err"); return; }
  if (!navigator.onLine) { toast("Pro zjištění stanovištních údajů je potřeba připojení k internetu.", "err"); return; }
  const trees = app.trees.filter(t => !t.archived && t.has && missingT(siteOf(t)));
  if (!BG) BG = makeBG();
  const bgIdx = BG.points.map((p, i) => i).filter(i => missing(BG.points[i].site));
  Object.assign(FILL, { running: true, stop: false, done: 0, total: trees.length + bgIdx.length });
  renderInsights();
  const jobs = [...bgIdx.map(i => ({ bg: i })), ...trees.map(t => ({ t }))], changed = new Set(); let i = 0, lastBgSave = 0, lastRender = 0;
  const flush = async (final) => {
    if (bgIdx.length && (final || FILL.done - lastBgSave >= 25)) { lastBgSave = FILL.done; try { await app.repo.writeAux(BG_FILE, BG); } catch (e) { console.error(e); } }
    if (changed.size && (final || FILL.done - lastRender >= 20)) { lastRender = FILL.done; const c = new Set(changed); changed.clear(); app.hooks.dataChanged(c, { keepDetail: true }); }
    else if (app.tab === "vIns") renderInsights();
  };
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (i < jobs.length && !FILL.stop) {
      const j = jobs[i++];
      try {
        if (j.bg != null) { const p = BG.points[j.bg]; const s = await fetchSite({ lat: p.lat, lon: p.lon, alt: null }, p.site, null, FILL_PARTS); delete s.risk; p.site = s; }
        else {
          const t = j.t, key = `${t.lat},${t.lon}`, cur = siteOf(t) || {};
          const s = await fetchSite(t, cur, null, TREE_PARTS);
          await app.repo.update("tree", t.id, r => { const base = r.site && r.site.key === key ? r.site : {}; return { site: { ...base, ...s, risk: s.risk ?? base.risk ?? null, key } }; }, app.user);
          changed.add(t.id);
        }
      } catch (e) { console.warn("stanoviště", e); }
      FILL.done++; await flush(false);
    }
  }));
  FILL.running = false; await flush(true);
  toast(FILL.stop ? "Doplňování stanovištních údajů zastaveno – pokračovat lze později." : "Stanovištní údaje doplněny.");
}
function renderSite(T) {
  const el = $("insSite");
  if (BG === undefined && app.repo) { el.innerHTML = `<p class="muted">Načítám…</p>`; loadBG(); return; }
  const TS = T.filter(t => t.has && cls(t) !== "gone").map(t => ({ t, s: siteOf(t) })).filter(x => x.s && okPart(x.s, "terr"));
  const BS = (BG?.points || []).map(p => p.site).filter(s => okPart(s, "terr"));
  const allTrees = app.trees.filter(t => !t.archived && t.has), haveT = allTrees.filter(t => !missingT(siteOf(t))).length;
  const haveB = (BG?.points || []).filter(p => !missing(p.site)).length, todo = (allTrees.length - haveT) + (BG ? BG.points.length - haveB : BG_N);
  const status = `<div class="ins-ctl ins-fill">${FILL.running
    ? `<span>Zjišťuji stanovištní údaje… <b>${FILL.done} / ${FILL.total}</b></span><span class="prog" style="width:180px"><i style="width:${FILL.total ? FILL.done / FILL.total * 100 : 0}%"></i></span><button class="btn" id="insFill">Zastavit</button>`
    : `<span class="muted">Stanovištní údaje: <b>${haveT} z ${allTrees.length}</b> stromů · srovnávací body v okolí: <b>${haveB} z ${BG ? BG.points.length : BG_N}</b>.</span>
       ${todo > 0 ? `<button class="btn${haveT < 30 || haveB < 50 ? " primary" : ""}" id="insFill" ${app.readOnly ? "disabled title='Katalog je otevřen jen pro čtení'" : ""}>Doplnit chybějící (${todo} míst, několik minut)</button>` : ""}`}</div>`;
  if (TS.length < 30 || BS.length < 50) {
    el.innerHTML = status + `<p class="note">Pro srovnání je potřeba stanovištní údaje alespoň u 30 stromů a 50 bodů v okolí. Tlačítko výše je zjistí z veřejných služeb (ČÚZK, ČGS, MZe) – terén, geologii, půdu, BPEJ, druh pozemku a u stromů i klima (Open-Meteo) a horizont – a <b>uloží do souborů stromů</b> v katalogu, takže je přes Syncthing dostanou všichni. Srovnávací body se uloží do souboru <code>${BG_FILE}</code> ve složce katalogu.</p>`;
    $("insFill")?.addEventListener("click", fillSite); return;
  }
  const all = SITE_VARS.map(([k, label, fn, order]) => ({ k, label, ...siteTable(TS, BS, fn, order) }));
  const cands = all.flatMap(v => v.rows.filter(r => r.ratio != null && r.n >= 15 && r.b >= 8).map(r => ({ ...r, v: v.label })));
  const pref = cands.filter(r => r.ratio >= 1.5).sort((a, b) => b.ratio - a.ratio).slice(0, 6), avoid = cands.filter(r => r.ratio <= .5).sort((a, b) => a.ratio - b.ratio).slice(0, 5);
  const mT = median(TS.map(x => x.s.terr.slope)), mB = median(BS.map(s => s.terr.slope));
  const cur = all.find(v => v.k === S.siteVar) || all[0];
  el.innerHTML = status + kpis([[TS.length, "stromů se stanovištními údaji"], [BS.length, "srovnávacích bodů v okolí"], [`${fmt1(mT)}° × ${fmt1(mB)}°`, "medián sklonu: stromy × okolí"], [pref.length ? ratioTxt(pref[0].ratio) : "—", pref.length ? "nejsilněji vyhledávané: " + esc(pref[0].c) : "nejsilněji vyhledávané"]]) +
    findings([
      pref.length ? `Oskeruše vyhledávají: ${pref.map(r => `<b>${esc(r.c)}</b> <span class="muted">(${esc(r.v.split(" (")[0].toLowerCase())}, ${ratioTxt(r.ratio)})</span>`).join(", ")}.` : null,
      avoid.length ? `Naopak se vyhýbají: ${avoid.map(r => `<b>${esc(r.c)}</b> <span class="muted">(${ratioTxt(r.ratio)})</span>`).join(", ")}.` : null,
      `Poměr ukazuje, kolikrát častěji stromy rostou na daném typu místa, než odpovídá jeho zastoupení v okolí (náhodné body 200–2000 m od stromů). Část rozdílu je historická (stromy přežily tam, kde se neoralo) a část dána tím, kudy se při průzkumu chodí.`,
    ]) +
    `<div class="ins-ctl"><label>Ukazatel <select id="insSiteVar">${all.map(v => `<option value="${v.k}"${v.k === cur.k ? " selected" : ""}>${esc(v.label)}</option>`).join("")}</select></label>
      <div class="ins-lg"><span><i style="background:#8a3b1f"></i>stromy</span><span><i style="background:#b9b2a2"></i>okolí</span><span>poměr: <b style="color:#2e7d32">vyhledávají</b> · <b style="color:#b3261e">vyhýbají se</b></span></div></div>
    <div class="charts"><figure><h4>${esc(cur.label)}</h4><p class="note">Podíl stromů (${cur.nt}) a bodů v okolí (${cur.nb}) v jednotlivých kategoriích. Světlejší řádky mají málo dat.</p><svg id="insSiteC"></svg></figure>
      <figure><h4>Jak se stromům v těchto místech daří</h4><p class="note">Medián obvodu, podíl mladých a poškozených stromů v každé kategorii.</p>
      <table class="tbl ins-tbl"><tr><th>Kategorie</th><th class="num">Stromů</th><th class="num">Poměr</th><th class="num">Med. obvod</th><th class="num">Mladé</th><th class="num">Poškoz.</th></tr>
      ${cur.rows.filter(r => r.n).map(r => `<tr${r.few ? ' class="ins-dim"' : ""}><td>${esc(r.c)}</td><td class="num">${r.n}</td><td class="num" style="color:${ratioCol(r.ratio)};font-weight:600">${ratioTxt(r.ratio)}</td><td class="num">${r.med ? Math.round(r.med) + " cm" : "—"}</td><td class="num">${Math.round(r.young * 100)} %</td><td class="num">${Math.round(r.dmg * 100)} %</td></tr>`).join("")}</table></figure></div>`;
  pairBars($("insSiteC"), cur.rows);
  $("insSiteVar").addEventListener("change", e => { S.siteVar = e.target.value; renderSite(T); });
  $("insFill")?.addEventListener("click", fillSite);
}

/* ======================= 5) PLODY ======================= */
function renderFruit(T) {
  const el = $("insFruit");
  const inOrch = {}; app.orchards.filter(o => !o.archived).forEach(o => (o.genotypes || []).forEach(g => inOrch[g.tree] = g.label || o.name));
  const live = T.filter(t => cls(t) !== "gone");
  const R = T.map(t => { const f = fruitTraits(t.rec.note, t.rec.ripening); if (t.ripeK) { f.ripe = t.ripeK; f.any = true; } return { t, f, score: fruitScore(f), photos: t.photos.filter(p => p.kind === "fruit").length, orch: inOrch[t.id] || null, gone: cls(t) === "gone" }; });
  const withInfo = R.filter(r => r.f.any || r.t.fobs.length), withPhoto = R.filter(r => r.photos), ripe = R.filter(r => r.f.ripe && r.f.ripe.k !== 9);
  const traitList = Object.values(TRAITS).flatMap(g => g.opts.map(o => o[0])).filter(l => withInfo.some(r => Object.keys(TRAITS).some(k => r.f[k].includes(l))));
  const early = ripe.filter(r => r.f.ripe.k <= 5 && r.t.alt != null).map(r => r.t.alt), late = ripe.filter(r => r.f.ripe.k >= 8 && r.t.alt != null).map(r => r.t.alt);
  const best = withInfo.filter(r => !r.orch && !r.gone && r.score >= 3).sort((a, b) => b.score - a.score);
  const noInfo = live.length ? 1 - live.filter(t => R.find(r => r.t === t).f.any).length / live.length : 0;
  el.innerHTML = kpis([[withInfo.length, "stromů s popisem nebo měřením plodů"], [`${Math.round(noInfo * 100)} %`, "žijících stromů bez popisu plodů"], [ripe.length, "stromů s dobou zrání"], [withPhoto.length, "stromů s fotkou plodů"]]) +
    findings([
      ripe.length ? `Doba zrání: od <b>${ripe.reduce((a, r) => r.f.ripe.k < a.f.ripe.k ? r : a).f.ripe.lab}</b> do <b>${ripe.reduce((a, r) => r.f.ripe.k > a.f.ripe.k ? r : a).f.ripe.lab}</b>; nejčastěji ${Object.entries(ripe.reduce((m, r) => (m[r.f.ripe.lab] = (m[r.f.ripe.lab] || 0) + 1, m), {})).sort((a, b) => b[1] - a[1])[0][0].replace(/\.$/, "")}.` : null,
      early.length >= 3 && late.length >= 3 ? `Raně zrající stromy (do zač. IX.) rostou v mediánu v ${Math.round(median(early))} m n. m., pozdní (od konce IX.) v ${Math.round(median(late))} m – ${Math.abs(median(late) - median(early)) < 15 ? "bez zřetelného rozdílu" : "jen naznačený rozdíl"} (${early.length} a ${late.length} stromů).` : null,
      best.length ? `Kandidáti k množení, kteří ještě nejsou ve výsadbě: ${best.slice(0, 6).map(r => treeLink(r.t)).join(", ")}.` : null,
      `Vlastnosti jsou vyčtené z poznámek a pole zrání, takže zachytí jen to, co někdo zapsal. U ${Math.round(noInfo * 100)} % stromů o plodech nevíme nic.`,
    ]) +
    `<div class="charts"><figure><h4>Kdy plody zrají</h4><p class="note">Každá tečka je strom, barva podle nadmořské výšky (světlá = níže). Kliknutím otevřete detail.</p><svg id="insRipeC"></svg></figure>
     <figure><h4>Zapsané vlastnosti</h4><p class="note">Počet stromů, u kterých poznámka danou vlastnost zmiňuje. Kliknutím vlastnost vyfiltrujete v tabulce.</p><div class="ins-traits">${Object.entries(TRAITS).map(([k, g]) => {
        const it = g.opts.map(([l]) => [l, withInfo.filter(r => r.f[k].includes(l)).length]).filter(x => x[1]);
        return it.length ? `<div><span class="muted">${g.label}:</span> ${it.map(([l, n]) => `<button class="fchip${S.fruitTrait === l ? " on" : ""}" data-trait="${esc(l)}">${esc(l)} <b>${n}</b></button>`).join("")}</div>` : "";
      }).join("")}${ripe.length ? `<div><span class="muted">zrání:</span> ${["raná (do zač. IX.)", "pozdní (od konce IX.)"].map(l => `<button class="fchip${S.fruitTrait === l ? " on" : ""}" data-trait="${l}">${l}</button>`).join("")}</div>` : ""}</div></figure></div>
    ${candTable(T, inOrch)}
    <h4>Podle poznámek</h4>
    <div class="ins-ctl"><label><input type="checkbox" id="insFruitOrch"${S.fruitNotInOrch ? " checked" : ""}> jen stromy, které nejsou ve výsadbě</label>${S.fruitTrait ? `<span>Filtr: <b>${esc(S.fruitTrait)}</b> <a href="#" id="insTraitClr">zrušit</a></span>` : ""}<span class="muted">Řazeno podle hodnoty pro množení (velké, chutné, hojně plodící, neobvykle raná / pozdní).</span></div>
    <div class="ins-scroll"><table class="tbl ins-tbl"><tr><th>Strom</th><th class="num">N. m.</th><th>Zrání</th><th>Vlastnosti</th><th class="num" title="Průměrná hmotnost, rozměry (šířka × délka) a cukernatost z pozorování plodů">Plod</th><th class="num" title="Fotky plodů">Foto</th><th>Ve výsadbě</th></tr>
    ${withInfo.filter(r => (!S.fruitNotInOrch || !r.orch) && (!S.fruitTrait || (S.fruitTrait.startsWith("raná") ? r.f.ripe && r.f.ripe.k <= 5 : S.fruitTrait.startsWith("pozdní") ? r.f.ripe && r.f.ripe.k >= 8 : Object.keys(TRAITS).some(k => r.f[k].includes(S.fruitTrait)))))
      .sort((a, b) => b.score - a.score || (a.t.invNum ?? 1e9) - (b.t.invNum ?? 1e9))
      .map(r => `<tr data-sel="${r.t.id}" title="${esc(r.t.note || "")}"${r.gone ? ' class="ins-dim"' : ""}><td class="wrap">${esc(r.t.invLbl)} · ${esc(r.t.short)}${r.gone ? " (zaniklý)" : ""}<div class="muted" style="font-size:11.5px">${esc(r.t.area)}</div></td><td class="num">${r.t.alt ?? "—"}</td><td>${r.f.ripe ? esc(r.f.ripe.lab) : ""}</td>
        <td class="ins-chips">${Object.keys(TRAITS).flatMap(k => r.f[k]).map(l => `<i>${esc(l)}</i>`).join("")}</td><td class="num" style="white-space:nowrap">${r.t.fruitW != null ? fmt1(r.t.fruitW) + " g" : ""}${r.t.fruitWidth != null ? `<div class="muted" style="font-size:11.5px">${fmt1(r.t.fruitWidth)}${r.t.fruitLen != null ? ` × ${fmt1(r.t.fruitLen)}` : ""} cm</div>` : ""}${r.t.fruitSugar != null ? `<div class="muted" style="font-size:11.5px">cukr ${fmt1(r.t.fruitSugar)} °Bx</div>` : ""}</td><td class="num">${r.photos || ""}</td><td>${r.orch ? `<span class="ins-tag ok">${esc(r.orch)}</span>` : ""}</td></tr>`).join("") || `<tr><td colspan="7" class="muted">Žádný strom.</td></tr>`}</table></div>`;
  ripeChart($("insRipeC"), ripe);
  $("insFruitOrch").addEventListener("change", e => { S.fruitNotInOrch = e.target.checked; renderFruit(T); });
  const cnum = (id, k) => $(id)?.addEventListener("change", e => { S[k] = Math.max(0, +e.target.value || 0); renderFruit(T); });
  cnum("insCW", "cMinW"); cnum("insCS", "cMinSize"); cnum("insCC", "cMinSugar");
  $("insCR")?.addEventListener("change", e => { S.cRipe = e.target.value; renderFruit(T); });
  $("insCO")?.addEventListener("change", e => { S.cNotOrch = e.target.checked; renderFruit(T); });
  el.querySelectorAll("[data-csort]").forEach(h => h.addEventListener("click", () => { S.cSort = h.dataset.csort; renderFruit(T); }));
  el.querySelectorAll("[data-trait]").forEach(b => b.addEventListener("click", e => { e.stopPropagation(); S.fruitTrait = S.fruitTrait === b.dataset.trait ? "" : b.dataset.trait; renderFruit(T); }));
  $("insTraitClr")?.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); S.fruitTrait = ""; renderFruit(T); });
}
function ripeChart(svg, ripe) {
  const cols = RIPE_ORDER.filter(([k]) => k !== 9), W = 520, l = 10, r = 10, t = 8, b = 34, dot = 13;
  const by = cols.map(([k, lab]) => ({ lab, rs: ripe.filter(x => x.f.ripe.k === k).sort((a, b) => (a.t.alt ?? 0) - (b.t.alt ?? 0)) }));
  const maxN = Math.max(1, ...by.map(c => c.rs.length)), H = t + b + maxN * dot + 4; svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.innerHTML = "";
  const cw = (W - l - r) / cols.length, alts = ripe.map(x => x.t.alt).filter(v => v != null), a0 = Math.min(...alts, 150), a1 = Math.max(...alts, 500);
  svgEl("line", { x1: l, x2: W - r, y1: H - b, y2: H - b, stroke: "#cfc6b0" }, svg);
  by.forEach((c, i) => {
    const cx = l + i * cw + cw / 2;
    c.rs.forEach((x, j) => {
      const g = svgEl("g", { style: "cursor:pointer", "data-sel": x.t.id, "data-tip": `<b>${esc(x.t.invLbl)} · ${esc(x.t.short)}</b><br>zrání: ${esc(x.f.ripe.lab)}<br>${x.t.alt ?? "?"} m n. m.${x.orch ? "<br>ve výsadbě: " + esc(x.orch) : ""}` }, svg);
      svgEl("circle", { cx, cy: H - b - 8 - j * dot, r: 5.5, fill: x.t.alt != null ? ramp(R_ALT, (x.t.alt - a0) / (a1 - a0 || 1)) : "#ccc", stroke: x.orch ? INK : "#fffdf8", "stroke-width": x.orch ? 1.6 : 1 }, g);
    });
    const tl = svgEl("text", { x: cx, y: H - b + 14, "text-anchor": "middle", "font-size": 10.5, fill: AX }, svg); tl.textContent = c.lab.replace(" / zač. IX.", "/IX.");
    svgEl("text", { x: cx, y: H - b + 27, "text-anchor": "middle", "font-size": 10, fill: AX, opacity: .8 }, svg).textContent = c.rs.length ? "n=" + c.rs.length : "";
  });
}

// Kandidáti k množení podle naměřených hodnot. Index = průměr percentilů (hmotnost, velikost, cukernatost)
// mezi všemi změřenými stromy – každá veličina, která u stromu chybí, se do průměru nepočítá.
function candTable(T, inOrch) {
  const all = app.trees.filter(t => !t.archived && t.fobs.length);
  const pct = k => { const v = all.map(t => t[k]).filter(x => x != null).sort((a, b) => a - b); return x => x == null || !v.length ? null : v.filter(y => y <= x).length / v.length; };
  const pW = pct("fruitW"), pS = pct("fruitWidth"), pC = pct("fruitSugar");
  const ripeK = t => t.ripeK || fruitTraits(t.rec.note, t.rec.ripening).ripe;
  const ids = new Set(T.map(t => t.id));
  const R = all.filter(t => ids.has(t.id) && cls(t) !== "gone").map(t => {
    const ps = [pW(t.fruitW), pS(t.fruitWidth), pC(t.fruitSugar)].filter(x => x != null);
    return { t, idx: ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length * 100 : null, n: ps.length, ripe: ripeK(t), orch: inOrch[t.id] || null, ph: t.photos.filter(p => p.kind === "fruit").length };
  });
  const F = R.filter(r => (!S.cMinW || (r.t.fruitW ?? -1) >= S.cMinW) && (!S.cMinSize || (r.t.fruitWidth ?? -1) >= S.cMinSize) && (!S.cMinSugar || (r.t.fruitSugar ?? -1) >= S.cMinSugar)
    && (!S.cRipe || (r.ripe && (S.cRipe === "early" ? r.ripe.k <= 5 : r.ripe.k >= 8))) && (!S.cNotOrch || !r.orch));
  const key = { idx: r => r.idx, w: r => r.t.fruitW, s: r => r.t.fruitWidth, c: r => r.t.fruitSugar, r: r => r.ripe ? -r.ripe.k : null }[S.cSort] || (r => r.idx);
  F.sort((a, b) => (key(b) ?? -1e9) - (key(a) ?? -1e9) || (b.idx ?? 0) - (a.idx ?? 0));
  const th = (k, l, title) => `<th class="num" data-csort="${k}" style="cursor:pointer" title="${title}">${l}${S.cSort === k ? " ▾" : ""}</th>`;
  const yrs = t => { const y = t.fobs.map(o => +String(o.date || "").slice(0, 4)).filter(Boolean); return y.length ? (Math.min(...y) === Math.max(...y) ? `${y[0]}` : `${Math.min(...y)}–${Math.max(...y)}`) : ""; };
  return `<h4>Kandidáti k množení podle měření</h4>
    <p class="note">${R.length} stromů s naměřenou hmotností, velikostí nebo cukernatostí plodů (pozorování v detailu stromu). Index je průměr pořadí (percentilu) stromu v hmotnosti, šířce plodu a cukernatosti mezi všemi změřenými stromy – 100 = nejlepší ve všem, co je změřeno. Kliknutím na záhlaví řadíte.</p>
    <div class="ins-ctl"><label>hmotnost ≥ <input id="insCW" type="number" min="0" step="1" value="${S.cMinW || ""}" style="width:56px"> g</label>
      <label>šířka ≥ <input id="insCS" type="number" min="0" step="0.1" value="${S.cMinSize || ""}" style="width:56px"> cm</label>
      <label>cukr ≥ <input id="insCC" type="number" min="0" step="0.5" value="${S.cMinSugar || ""}" style="width:56px"> °Bx</label>
      <label>zrání <select id="insCR"><option value="">jakékoli</option><option value="early"${S.cRipe === "early" ? " selected" : ""}>raná (do zač. IX.)</option><option value="late"${S.cRipe === "late" ? " selected" : ""}>pozdní (od konce IX.)</option></select></label>
      <label><input type="checkbox" id="insCO"${S.cNotOrch ? " checked" : ""}> jen mimo výsadby</label>
      <span class="muted">${F.length} z ${R.length}</span></div>
    <div class="ins-scroll"><table class="tbl ins-tbl"><tr><th>Strom</th>${th("idx", "Index", "průměr percentilů naměřených veličin")}${th("w", "Hmotnost", "průměrná hmotnost jednoho plodu")}${th("s", "Šířka × délka", "průměrné rozměry plodu")}${th("c", "Cukr", "cukernatost (°Bx)")}${th("r", "Zrání", "doba zrání (pole zrání nebo poznámka)")}<th class="num">Foto</th><th>Ve výsadbě</th></tr>
    ${F.map(r => `<tr data-sel="${r.t.id}"><td class="wrap">${esc(r.t.invLbl)} · ${esc(r.t.short)}<div class="muted" style="font-size:11.5px">${esc(r.t.area)} · ${plural(r.t.fobs.length, "pozorování", "pozorování", "pozorování")} ${yrs(r.t)}</div></td>
      <td class="num"><b>${r.idx == null ? "—" : Math.round(r.idx)}</b>${r.n < 2 ? `<div class="muted" style="font-size:11px">z ${r.n} veličiny</div>` : ""}</td>
      <td class="num">${r.t.fruitW != null ? fmt1(r.t.fruitW) + " g" : "—"}</td>
      <td class="num" style="white-space:nowrap">${r.t.fruitWidth != null ? fmt1(r.t.fruitWidth) + (r.t.fruitLen != null ? " × " + fmt1(r.t.fruitLen) : "") + " cm" : "—"}</td>
      <td class="num">${r.t.fruitSugar != null ? fmt1(r.t.fruitSugar) + " °Bx" : "—"}</td>
      <td>${r.ripe ? esc(r.ripe.lab) : ""}</td><td class="num">${r.ph || ""}</td><td>${r.orch ? `<span class="ins-tag ok">${esc(r.orch)}</span>` : ""}</td></tr>`).join("") || `<tr><td colspan="8" class="muted">Žádný strom nesplňuje podmínky.</td></tr>`}</table></div>`;
}

/* ======================= 6) KLIMA ======================= */
// Mrazy po 20. 4. (podíl let), poslední jarní mráz (den v roce) a srážky ze site.clim; doba zrání ze strukturovaného
// pole ripe (střed rozpětí), plodnost ze zápisů (poznámka, zprávy u fotek, pozorování).
const doyDate = d => { const x = new Date(Date.UTC(2021, 0, Math.round(d))); return `${x.getUTCDate()}. ${x.getUTCMonth() + 1}.`; };
const NOFRUIT = /bez plodů|neplodí|nezaplodila|odpočívá|ani malvička|také nic/i;
function fruitSet(t) {
  const f = fruitTraits(t.rec.note, t.rec.ripening);
  if (f.yield.includes("neplodí / bez plodů")) return "bez";
  const txt = [...t.photos.map(p => p.caption || ""), ...t.fobs.map(o => o.note || "")].join(" | ");
  if (NOFRUIT.test(txt)) return "bez";
  if (f.yield.includes("plodí hojně")) return "hojně";
  if (f.yield.includes("plodí") || t.fobs.length) return "plodí";
  return null;
}
function renderClim(T) {
  const el = $("insClim");
  const C = T.filter(t => cls(t) !== "gone").map(t => ({ t, c: siteOf(t)?.clim })).filter(x => x.c && !x.c.err && x.c.prob != null);
  if (C.length < 20) { el.innerHTML = `<p class="muted">Klima je zatím zjištěné jen u ${C.length} stromů – doplňte ho v oddílu „Kde se oskeruším daří?“ tlačítkem Doplnit chybějící.</p>`; return; }
  const P = C.map(x => x.c.prob), last = C.map(x => x.c.last).filter(v => v != null), pr = C.map(x => x.c.precip).filter(v => v != null);
  // zrání × mrazy
  const R = C.filter(x => x.t.ripe).map(x => ({ ...x, mid: (x.t.ripe.from + (x.t.ripe.to ?? x.t.ripe.from)) / 2 }));
  const rho = R.length >= 8 ? spearman(R.map(x => x.mid), R.map(x => x.c.prob)) : null;
  const early = R.filter(x => x.mid <= 27.5), late = R.filter(x => x.mid >= 29);
  const rhoAlt = R.length >= 8 ? spearman(R.filter(x => x.t.alt != null).map(x => x.mid), R.filter(x => x.t.alt != null).map(x => x.t.alt)) : null;
  // plodnost × mrazy
  const G = [["hojně", "plodí hojně"], ["plodí", "plodí (zápis o plodech nebo měření)"], ["bez", "bez plodů / neplodí"]].map(([k, l]) => {
    const g = C.filter(x => fruitSet(x.t) === k); return { k, l, n: g.length, prob: g.length ? median(g.map(x => x.c.prob)) : null, last: g.length ? median(g.map(x => x.c.last).filter(v => v != null)) : null, alt: g.length ? median(g.map(x => x.t.alt).filter(v => v != null)) : null, trees: g.map(x => x.t) };
  });
  const pct = v => v == null ? "—" : Math.round(v * 100) + " %";
  el.innerHTML = kpis([[pct(median(P)), "mediánová pravděpodobnost mrazu po 20. 4."], [`${pct(quant(P, .1))} – ${pct(quant(P, .9))}`, "rozpětí mezi stromy (10.–90. percentil)"], [last.length ? doyDate(median(last)) : "—", "průměrně poslední jarní mráz (medián)"], [pr.length ? Math.round(median(pr)) + " mm" : "—", "roční srážky (medián)"]]) +
    findings([
      R.length >= 8 ? `Doba zrání a riziko pozdních mrazů (${R.length} stromů se zápisem zrání): souvislost ${corrWord(rho)}. Raně zrající (do zač. IX., ${early.length}) mají medián mrazu ${pct(median(early.map(x => x.c.prob)))}, pozdní (od konce IX., ${late.length}) ${pct(median(late.map(x => x.c.prob)))}.` : `Zápis doby zrání má jen ${R.length} stromů s klimatem – na srovnání je to málo.`,
      rhoAlt != null ? `Pro srovnání: doba zrání a nadmořská výška – souvislost ${corrWord(rhoAlt)}. Mráz v modelu silně závisí na výšce, takže obě souvislosti nejsou nezávislé.` : null,
      `Plodnost: zápis o plodnosti má jen ${G.reduce((s, g) => s + g.n, 0)} stromů (z toho ${G[2].n} „bez plodů“) – výsledky níže berte jen orientačně.`,
      `Klima je z modelu s mřížkou cca 8 × 11 km přepočtené na výšku stromu – nezachytí mrazové kotliny ani místní polohu (svah, údolí).`,
    ]) +
    `<div class="charts"><figure><h4>Doba zrání × mrazy po 20. 4.</h4><p class="note">Každá tečka je strom se zápisem zrání (střed rozpětí), barva podle nadmořské výšky. Kliknutím otevřete detail.</p><svg id="insClimC"></svg></figure>
     <figure><h4>Plodnost × mrazy</h4><p class="note">Medián za stromy se zápisem o plodnosti (poznámka, zprávy u fotek, pozorování plodů).</p>
      <table class="tbl ins-tbl"><tr><th>Zápis</th><th class="num">Stromů</th><th class="num">Mráz po 20. 4.</th><th class="num">Poslední mráz</th><th class="num">N. m.</th></tr>
      ${G.map(g => `<tr${g.n < 5 ? ' class="ins-dim"' : ""}><td>${g.l}${g.n && g.n <= 6 ? `<div class="muted" style="font-size:11.5px">${g.trees.map(treeLink).join(", ")}</div>` : ""}</td><td class="num">${g.n}</td><td class="num">${pct(g.prob)}</td><td class="num">${g.last != null ? doyDate(g.last) : "—"}</td><td class="num">${g.alt != null ? Math.round(g.alt) + " m" : "—"}</td></tr>`).join("")}</table></figure></div>`;
  // graf
  const svg = $("insClimC"); if (!svg || !R.length) return;
  const W = 520, H = 280, l = 48, r = 12, tp = 12, b = 46; svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.setAttribute("width", "100%");
  const xs = R.map(x => x.mid), x0 = Math.min(25, ...xs) - .5, x1 = Math.max(32, ...xs) + .5, ymax = Math.max(.6, ...R.map(x => x.c.prob)) + .05;
  const X = v => l + (v - x0) / (x1 - x0) * (W - l - r), Y = v => tp + (1 - v / ymax) * (H - tp - b);
  for (let v = 0; v <= ymax; v += .2) { svgEl("line", { x1: l, x2: W - r, y1: Y(v), y2: Y(v), stroke: GRID }, svg); svgEl("text", { x: l - 6, y: Y(v) + 4, "text-anchor": "end", "font-size": 11, fill: AX }, svg).textContent = Math.round(v * 100) + " %"; }
  for (let i = Math.ceil(x0); i <= x1; i++) { svgEl("line", { x1: X(i), x2: X(i), y1: H - b, y2: H - b + 4, stroke: AX }, svg); if (i % 3 === 0 || i % 3 === 1) svgEl("text", { x: X(i), y: H - b + 16, "text-anchor": "middle", "font-size": 10.5, fill: AX }, svg).textContent = ripeLabel1(i); }
  svgEl("text", { x: (l + W - r) / 2, y: H - 6, "text-anchor": "middle", "font-size": 11.5, fill: AX }, svg).textContent = "doba zrání (střed rozpětí)";
  const alts = R.map(x => x.t.alt).filter(v => v != null), a0 = Math.min(...alts), a1 = Math.max(...alts);
  R.forEach((x, i) => { const jit = ((i * 37) % 11 - 5) * .025;
    const g = svgEl("g", { style: "cursor:pointer", "data-sel": x.t.id, "data-tip": `<b>${esc(x.t.invLbl)} · ${esc(x.t.short)}</b><br>zrání ${esc(x.t.zr || "")}<br>mráz po 20. 4. v ${pct(x.c.prob)} let, poslední ${x.c.last != null ? doyDate(x.c.last) : "?"}<br>${x.t.alt ?? "?"} m n. m.` }, svg);
    svgEl("circle", { cx: X(x.mid + jit), cy: Y(x.c.prob), r: 5, fill: x.t.alt != null ? ramp(R_ALT, (x.t.alt - a0) / Math.max(1, a1 - a0)) : "#bbb", stroke: "#fff", "stroke-width": 1 }, g); });
}

/* ======================= CELEK ======================= */
export function renderInsights() {
  // Poznatky jsou nezávislé na filtru v postranním panelu – vždy celý katalog
  const T = app.trees.filter(t => !t.archived);
  $("insNote").innerHTML = `Počítáno ze všech ${T.length} evidovaných stromů (filtr vlevo se tu neuplatňuje). Přepočítává se samo při každé změně v katalogu.`;
  $("insYoungT").value = S.youngT; $("insOldT").value = S.oldT; $("insGap").value = S.gap;
  // vykreslují se jen rozbalené oddíly – sbalené se dopočítají až při rozbalení
  for (const d of document.querySelectorAll("#vIns details.ins-sec")) if (d.open) SECTIONS[d.dataset.k](T);
  syncToggleAll();
}
const SECTIONS = { growth: renderGrowth, loc: renderLocs, elev: renderElev, site: renderSite, fruit: renderFruit, vol: T => { const use = T.map(growthOf).filter(Boolean).filter(plausible), G = use.length >= 3 ? growthModel(use) : null; renderVolume(T, G && G.age(100) ? g => G.age(g) : null); }, clim: renderClim };
const secs = () => [...document.querySelectorAll("#vIns details.ins-sec")];
function syncToggleAll() { $("insToggleAll").textContent = secs().every(d => d.open) ? "Sbalit vše" : "Rozbalit vše"; }
// při otevření jiné složky načíst srovnávací body znovu
export function resetInsightsData() { BG = undefined; }
export function initInsights() {
  app.hooks.renderInsights = renderInsights;
  const num = (id, k, min) => $(id).addEventListener("change", e => { const v = +e.target.value; if (v >= min) { S[k] = v; renderInsights(); } });
  num("insYoungT", "youngT", 1); num("insOldT", "oldT", 1); num("insGap", "gap", 1);
  // srovnávací body mohly přijít přes Syncthing – při otevření záložky se načtou znovu
  document.querySelector('.tab[data-v="vIns"]').addEventListener("click", () => { if (!FILL.running) BG = undefined; }, true);
  for (const d of secs()) d.addEventListener("toggle", () => {
    if (d.open) SECTIONS[d.dataset.k](app.trees.filter(t => !t.archived));
    else $(d.querySelector("div[id]").id).replaceChildren(); // sbalený oddíl nedrží zastaralý obsah
    syncToggleAll();
  });
  $("insToggleAll").addEventListener("click", () => { const open = !secs().every(d => d.open); for (const d of secs()) d.open = open; });
  $("vIns").addEventListener("click", e => {
    const a = e.target.closest("[data-sel],[data-area],[data-alt]"); if (!a) return; e.preventDefault();
    if (a.dataset.sel) select(a.dataset.sel, { fly: false });
    else if (a.dataset.area) { setArea(a.dataset.area); showTab("vMap"); }
    else if (a.dataset.alt) { const [lo, hi] = a.dataset.alt.split(",").map(Number); app.hooks.setFilter("alt", { min: lo, max: hi - 1 }); showTab("vMap"); fitAll(); }
  });
}
