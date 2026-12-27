// Záložka Měření v detailu stromu: tlačítka pro přidání jednotlivých druhů pozorování (jako v telefonu), malý
// formulář jen s poli daného druhu, grafy a jedna časová osa všech pozorování (obvod, plody, výška, koruna,
// bez plodů) seskupená po letech, s filtrem podle druhu a nabídkou ⋯ (Upravit / Smazat).
// Hmotnost, rozměry a cukernatost se ukládají jako samostatná pozorování plodů (stejně jako z telefonu).
import { app, esc, fmt1, fmtN, toast, confirmBox, percentile, pctHtml, pctTitle } from "./util.js";
import { live, newId, parseCirc, circText, fruitObsFrom, treeObsFrom, roughWhy, FEW_FRUITS } from "../core/model.js";
import { SIZE_HOW } from "../core/field.js";
import { measureNew } from "./measure.js";
import { needsFor, badgeFor } from "../core/needs.js";
import { threatObsFrom, threatText, threatNeeds, combine, LEVELS } from "../core/threat.js";
import { threatFields, readThreat } from "./threatform.js";
import { storePhotos } from "./photos.js";
import { bandwidth, densityPts, densityLine, densityTop, fruitTick, AREA_TITLE } from "./density.js";
import { scalePhotos, photoScales } from "./fruitcat.js";
import { autoSummary, fruitOutline, fruitVolume, obsVolume, poolObs, poolVolume, SHAPE_LIMITS } from "../core/fruit.js";

// právě nahrané fotky plodů s pravítkem: jedna po druhé se otevřou v měření krok za krokem; co se zavře bez uložení, čeká v Kontrole dat
async function checkSizes(treeId, photos) {
  let left = 0;
  for (const [i, p] of photos.entries()) if (!await new Promise(done => app.hooks.measureFruits(treeId, p.id, null, null, { ok: p.fm.st === "ok", label: photos.length > 1 ? `fotka ${i + 1} z ${photos.length}` : "", onClose: done }))) left++;
  if (left) toast(`Rozměry se neuložily, ${left === 1 ? "fotka čeká" : left < 5 ? `${left} fotky čekají` : `${left} fotek čeká`} v Kontrole dat.`);
}

export const OBS_TYPES = {
  circ: { icon: "📏", label: "Obvod" }, weight: { icon: "⚖️", label: "Hmotnost" }, size: { icon: "📐", label: "Rozměry" }, sugar: { icon: "🍯", label: "Cukr" },
  height: { icon: "🌲", label: "Výška" }, crown: { icon: "🌿", label: "Koruna" }, nofruit: { icon: "🍂", label: "Bez plodů" },
  threat: { icon: "🛡️", label: "Ohrožení" },
};
// k pozorování jde přiložit fotku (jako v telefonu): druh fotky podle druhu pozorování
const PHOTO_K = { circ: "tree", weight: "fruit", size: "fruit", sugar: "fruit", fruit: "fruit", nofruit: "tree", threat: "tree" };
const GROUPS = [["all", "Vše"], ["circ", "Obvod"], ["fruit", "Plody"], ["tree", "Výška a koruna"], ["nofruit", "Bez plodů"], ["threat", "Ohrožení"]];
const groupOf = k => k === "circ" ? "circ" : ["weight", "size", "sugar", "fruit", "colour"].includes(k) ? "fruit" : ["height", "crown"].includes(k) ? "tree" : k;
let filt = "all";                                  // filtr časové osy (pamatuje se mezi stromy)
let flashNext = false;                             // po „Uložit a další“ zvýraznit tlačítka pro další druh
const last = { date: null, year: null, author: null }; // datum, rok a autor se pamatují mezi zápisy
const today = () => new Date().toISOString().slice(0, 10);

/* ---------- grafy ---------- */
export function sparkMeas(ms) {
  const pts = ms.filter(m => m.eq && m.year); if (pts.length < 2) return "";
  const W = 300, H = 70, l = 18, r = 54, t = 10, b = 16, y0 = Math.min(...pts.map(p => p.year)), y1 = Math.max(...pts.map(p => p.year)), v0 = Math.min(...pts.map(p => p.eq)), v1 = Math.max(...pts.map(p => p.eq));
  const X = y => l + (y - y0) / Math.max(1, y1 - y0) * (W - l - r), Y = v => t + (1 - (v - v0) / Math.max(1, v1 - v0)) * (H - t - b);
  return `<svg width="100%" viewBox="0 0 ${W} ${H}" style="max-width:${W}px;margin-top:6px"><polyline points="${pts.map(p => X(p.year) + "," + Y(p.eq)).join(" ")}" fill="none" stroke="#8a3b1f" stroke-width="2"/>
    ${pts.map(p => `<circle cx="${X(p.year)}" cy="${Y(p.eq)}" r="4" fill="#8a3b1f" stroke="#fffdf8" stroke-width="1.5"/><text x="${X(p.year)}" y="${H - 3}" text-anchor="middle" font-size="10" fill="#6f6a5e">${p.year}</text>`).join("")}
    <text x="${X(y1) + 8}" y="${Y(pts[pts.length - 1].eq) + 4}" font-size="11" font-weight="600" fill="#2b2a25">${Math.round(pts[pts.length - 1].eq)} cm</text></svg>`;
}
const catMed = {};
function catalogMedian(k) {
  const key = k + "|" + app.trees.length; if (catMed[key] != null) return catMed[key];
  const v = app.trees.filter(t => !t.archived).map(t => t[k === "width" ? "fruitWidth" : "fruitW"]).filter(x => x != null).sort((a, b) => a - b);
  return (catMed[key] = v.length ? v[Math.floor(v.length / 2)] : null);
}
function yearsChart(t, k, unit, label) {
  const by = {};
  t.fobs.forEach(o => { const y = /^\d{4}/.test(String(o.date || "")) ? +String(o.date).slice(0, 4) : null; const v = o[k], n = (k === "weight" ? o.weightN : o.sizeN) || 1; if (y == null || v == null) return; (by[y] ||= { s: 0, n: 0 }); by[y].s += v * n; by[y].n += n; });
  const Y = Object.keys(by).map(Number).sort((a, b) => a - b); if (Y.length < 2) return "";
  const vals = Y.map(y => by[y].s / by[y].n), med = catalogMedian(k), lo = Math.min(...vals, med ?? Infinity) * .9, hi = Math.max(...vals, med ?? 0) * 1.08;
  const W = 300, H = 96, l = 24, r = 24, tp = 16, b = 20, X = i => l + (Y.length === 1 ? (W - l - r) / 2 : i * (W - l - r) / (Y.length - 1)), Yv = v => tp + (1 - (v - lo) / (hi - lo)) * (H - tp - b);
  const verdict = med == null ? "" : vals.every(v => v >= med) ? "trvale nad mediánem katalogu" : vals.every(v => v < med) ? "trvale pod mediánem katalogu" : "kolísá kolem mediánu katalogu";
  const fmt = v => v.toFixed(1).replace(".", ",");
  return `<div class="yrs"><div class="muted" style="font-size:12px">${label} po letech – <b>${verdict}</b></div><svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px">
    ${med != null ? `<line x1="${l}" x2="${W - r}" y1="${Yv(med)}" y2="${Yv(med)}" stroke="#b9b2a2" stroke-dasharray="4 3"/><text x="${l}" y="${Yv(med) + 12}" text-anchor="start" font-size="10" fill="#8a8478">medián katalogu ${fmt(med)} ${unit}</text>` : ""}
    <polyline points="${vals.map((v, i) => `${X(i)},${Yv(v)}`).join(" ")}" fill="none" stroke="#8a3b1f" stroke-width="1.5"/>
    ${vals.map((v, i) => `<circle cx="${X(i)}" cy="${Yv(v)}" r="4" fill="#8a3b1f"/><text x="${X(i)}" y="${Yv(v) - 7}" text-anchor="middle" font-size="10.5" fill="#2b2a25">${fmt(v)}</text><text x="${X(i)}" y="${H - 5}" text-anchor="middle" font-size="10.5" fill="#6f6a5e">${Y[i]}</text>`).join("")}
  </svg></div>`;
}

/* ---------- časová osa ---------- */
const fmtD = d => !d ? "" : /^\d{4}$/.test(d) ? "" : new Date(d).toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric" });
const yearOf = d => /^\d{4}/.test(String(d || "")) ? +String(d).slice(0, 4) : null;
const srcLbl = m => m.source === "Kripner" ? "měření Kripner" : m.source === "poznámka" ? "z poznámky" : m.source === "starší" ? "starší měření" : m.source ? m.source : "";
// druh pozorování plodů: samostatné (jedna hodnota) nebo starší kombinované
export const fruitKind = o => { const ks = [o.weight != null && "weight", (o.width != null || o.length != null) && "size", o.sugar != null && "sugar"].filter(Boolean); return ks.length === 1 ? ks[0] : "fruit"; };
// rozptyl mezi plody (SD), počet plodů a u kolika z nich je změřená délka
const sd2 = v => v == null ? "?" : v.toFixed(2).replace(".", ",");
function sizeMeta(o) {
  const p = [o.widthSd != null || o.lengthSd != null ? `SD ${sd2(o.widthSd)}${o.length != null ? ` × ${sd2(o.lengthSd)}` : ""}` : "", o.sizeN > 1 ? `${o.sizeN} pl.` : "", o.lengthN ? `délka z ${o.lengthN}` : ""].filter(Boolean);
  return p.length ? ` <span class="muted" title="SD = směrodatná odchylka mezi plody (šířka × délka, cm): asi dvě třetiny plodů se od průměru liší nejvýš o tolik">(${p.join(" · ")})</span>` : "";
}
const rough = (o, k) => { const w = roughWhy(o, k); return w ? ` <span class="tl-rough" title="${esc("Orientační: " + w)}">orientační</span>` : ""; };
// plody změřené programem z fotky: graf obrysů (stopkou nahoru, zmenšené na stejnou délku), rozměry a délky plodů, tvar podle průměru
export const num1 = v => v.toFixed(1).replace(".", ",");
function outlineChart(s) {
  const S = 112, K = 48, P = f => { const h = fruitOutline(f), R = Array.from({ length: K + 1 }, (_, i) => { const t = (1 - Math.cos(Math.PI * i / K)) / 2; return [h(t) * S, t * S]; }), p = [...R, ...R.slice(1, -1).reverse().map(([x, y]) => [-x, y])];
    return "M" + p.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L") + "Z"; };
  // hustota: každý obrys rozmazaný do pásu, kde se překryjí všechny, je skoro černo
  const a = (1 - (1 - .9) ** (1 / s.n)) / 3, paths = s.fruits.map(P), mean = P({ len: s.len.m, w: s.len.m / s.elong.m, ws: s.ws.m, wc: s.wc.m });
  return `<svg class="fo" width="138" height="124" viewBox="-69 -6 138 124" role="img" aria-label="Obrysy ${s.n} plodů přes sebe, stopkou nahoru"><g stroke="#000">${[8, 5, 2.4].map(w => paths.map(d => `<path d="${d}" stroke-width="${w}" stroke-opacity="${a.toFixed(3)}"/>`).join("")).join("")}</g>
    ${[.25, .75].map(t => `<line x1="-69" x2="69" y1="${t * S}" y2="${t * S}"/>`).join("")}<path class="fo-m" d="${mean}"/>
    ${s.fruits.map((f, i) => `<path class="fo-h" d="${paths[i]}"><title>${esc(fruitTxt(f, i))}</title></path>`).join("")}</svg>`;
}
const fruitTxt = (f, i) => `${f.lbl || `${i + 1}. plod`}: délka ${num1(f.len / 10)}, šířka ${num1(f.w / 10)} cm · protažení ${sd2(f.len / f.w)} · zúžení ${sd2(f.ws / f.wc)} · objem ≈ ${num1(fruitVolume(f))} cm³`;
const VOL_TITLE = "Odhad: obrys plodu otočený kolem osy stopka–kalich; kde je jen šířka a délka, jako elipsoid (cm³)";
// délky jednotlivých plodů na stupnici stejné pro všechny stromy; avg = pozorování, u kterých je jen průměr (prázdný kroužek)
const lenX = v => 8 + (Math.max(1.5, Math.min(4.5, v)) - 1.5) / 3 * 244;
const avgDots = (avg, y, X = lenX, r = 5.5) => avg.map(a => `<circle class="fl-a" cx="${X(a.v).toFixed(1)}" cy="${y}" r="${r}"><title>${esc(a.tt)}</title></circle>`).join("");
const avgOf = (o, what, v, unit) => ({ v, tt: `${yearOf(o.date) ?? "bez data"}: ${what} ${num1(v)} ${unit} (${nPl(o.lengthN || o.sizeN || 1)})` });
function lengthStrip(s, m = s.len?.m, avg = []) {
  const X = lenX;
  return `<svg class="fl" width="260" height="34" viewBox="0 0 260 34" role="img" aria-label="Délka"><line x1="8" x2="252" y1="16" y2="16"/>${[2, 3, 4].map(v => `<line x1="${X(v)}" x2="${X(v)}" y1="13" y2="19"/><text x="${X(v)}" y="31">${v} cm</text>`).join("")}
    <line class="fl-m" x1="${X(m)}" x2="${X(m)}" y1="4" y2="22"/>${s.fruits.map((f, i) => `<circle cx="${X(f.len / 10).toFixed(1)}" cy="13" r="4.5"><title>${esc(fruitTxt(f, i))}</title></circle>`).join("")}${avgDots(avg.map(o => avgOf(o, "průměrná délka", o.length, "cm")), 13)}</svg>`;
}
// Přehled: hodnoty jednotlivých plodů stromu proti katalogu (V = průměry stromů). Šedě křivka katalogu, oranžová plocha = plody tohoto stromu (až od FEW_FRUITS plodů, z méně by tvar nic neříkal), čárka pod osou = jeden plod.
// F: [{ v, tt }] plody, avg: totéž u pozorování jen s průměrem, lo–hi a ticks = osa
function fruitContext({ name, what, unit, F, m, avg, V, lo, hi, ticks, fmt = v => `${num1(v)} ${unit}`, tick = v => `${v} ${unit}` }) {
  const X = v => 8 + (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo) * 244, B = 56, H = 38, L = F.map(f => f.v).sort((a, b) => a - b), own = L.length >= FEW_FRUITS, top = densityTop([V, own && L], lo, hi);
  return `<svg class="fl fden" width="260" height="${B + 28}" viewBox="0 0 260 ${B + 28}" role="img" aria-label="${name}: tento strom průměrně ${fmt(m)}, křivka: ${what} u ${V.length} stromů katalogu"><title>Šedá křivka: ${what} u ${V.length} stromů katalogu, čárkovaně jejich průměr. Oranžově tento strom: ${own ? "plocha = rozložení jednotlivých plodů, " : ""}svislá čára = průměr, krátké čárky pod osou = jednotlivé plody. ${own ? AREA_TITLE : `Rozložení se kreslí až od ${FEW_FRUITS} plodů.`}</title>
    ${own ? `<polygon class="fd-own" points="${X(lo)},${B} ${densityPts(L, lo, hi, X, B, H, top)} ${X(hi)},${B}"/>` : ""}<line x1="8" x2="252" y1="${B}" y2="${B}"/>${ticks.map(v => `<line x1="${X(v)}" x2="${X(v)}" y1="${B - 3}" y2="${B}"/><text x="${X(v)}" y="${B + 24}"${v === lo ? ` style="text-anchor:start"` : v === hi ? ` style="text-anchor:end"` : ""}>${tick(v)}</text>`).join("")}
    ${densityLine(V, lo, hi, X, B, H, top, fmt)}<line class="fl-m" x1="${X(m).toFixed(1)}" x2="${X(m).toFixed(1)}" y1="14" y2="${B}"/>${F.map(f => fruitTick(X(f.v), B, f.tt)).join("")}${avgDots(avg, B + 7, X, 4)}</svg>`;
}
// osa objemu stejná pro všechny stromy: od nuly po největší plod nebo průměr v katalogu
function volAxis() {
  const max = Math.max(...app.trees.flatMap(t => [fruitVals(t).vol || 0, ...fruitVals(t).F.map(fruitVolume)])), step = max > 25 ? 10 : 5, hi = Math.ceil(max / step) * step;
  return { lo: 0, hi, ticks: Array.from({ length: hi / step + 1 }, (_, i) => i * step) };
}
// Rozměry, jejichž graf se otevírá kliknutím na řádek tabulky; vždy jen jeden, výběr platí i pro další stromy (do zavření aplikace). of = hodnota plodu, avg = hodnota pozorování jen s průměrem
const DIMS = {
  len: { name: "Délka", what: "průměrné délky", cm: true, of: f => f.len / 10, avg: o => o.length },
  wid: { name: "Šířka", what: "průměrné šířky", cm: true, of: f => f.w / 10, avg: o => o.width },
  ws: { name: "Šířka u stopky", what: "průměrné šířky u stopky", cm: true, of: f => f.ws / 10 },
  wc: { name: "Šířka u kalichu", what: "průměrné šířky u kalichu", cm: true, of: f => f.wc / 10 },
  elong: { name: "Protažení", what: "průměrná protažení", of: f => f.len / f.w, avg: o => o.width && o.length ? o.length / o.width : null },
  taper: { name: "Zúžení", what: "průměrná zúžení", of: f => f.ws / f.wc },
};
let openDim = null;
function dimPanel(t) {
  const D = DIMS[openDim], v = fruitVals(t), m = D && v[openDim], V = m != null && catalogVals(t, openDim); if (!V) return "";
  const all = app.trees.flatMap(x => { const y = fruitVals(x); return [...(y[openDim] != null ? [y[openDim]] : []), ...y.F.map(D.of)]; }), g = D.cm ? .5 : .1, step = D.cm ? 1 : .2; // osa stejná pro všechny stromy
  const lo = Math.floor(Math.min(...all) / g) * g, hi = Math.ceil(Math.max(...all) / g) * g, ticks = []; for (let k = Math.ceil(lo / step - 1e-6); k * step <= hi + 1e-6; k++) ticks.push(k * step);
  return `<div class="fo-panel"><div class="fg-t">${D.name}</div>${fruitContext({ name: D.name, what: D.what, F: v.F.map((f, i) => ({ v: D.of(f), tt: fruitTxt(f, i) })), m, V, lo, hi, ticks, fmt: D.cm ? x => `${num1(x)} cm` : sd2, tick: D.cm ? x => `${x} cm` : num1,
    avg: t.fobs.filter(o => D.avg && D.avg(o) != null && !autoSummary(o.auto)).map(o => ({ v: D.avg(o), tt: `${yearOf(o.date) ?? "bez data"}: průměr ${D.cm ? `${num1(D.avg(o))} cm` : sd2(D.avg(o))} (${nPl((openDim === "len" && o.lengthN) || o.sizeN || 1)})` })) })}</div>`;
}
document.addEventListener("click", e => {
  const r = e.target.closest?.("#fsize tr[data-fx]"), t = app.byId[app.sel]; if (!r || !t) return;
  const k = r.dataset.fx, kb = document.activeElement?.closest?.("tr[data-fx]") === r; openDim = openDim === k ? null : k;
  const el = document.getElementById("fsize"); el.innerHTML = fruitSummary(t).size; if (kb) el.querySelector(`tr[data-fx="${k}"] button`)?.focus({ preventScroll: true });
});
const row = (l, v, d, tt, u = "", p, k) => `<tr title="${tt}${p && k ? ". Kliknutím se otevře graf." : ""}"${p && k ? ` data-fx="${k}"${openDim === k ? ` class="on"` : ""}` : ""}><td>${l}</td><td><b>${d === 1 ? num1(v.m) : sd2(v.m)}</b>${u}</td><td class="muted">${v.sd == null ? "" : `± ${sd2(v.sd)}`}</td>${p === undefined ? "" : p ? `<td class="fo-p" title="${pctTitle(p)}">${p.p}.</td>` : "<td></td>"}${k === undefined ? "" : p ? `<td class="fo-b"><button type="button" aria-expanded="${openDim === k}" aria-label="Graf: ${l}"></button></td>` : "<td></td>"}</tr>`;
const nPl = n => `${n} ${n === 1 ? "plod" : n < 5 ? "plody" : "plodů"}`;
function autoHtml(o, s) {
  return `<b>${nPl(s.n)}</b>${rough({ ...o, sizeN: s.n })} <span class="muted">· tvar</span> <b title="${SHAPE_TITLE}">${s.shape}</b>
    <div class="fo-r" title="${FO_TITLE}">${outlineChart(s)}<table class="fo-t">${row("délka", s.len, 1, "Od stopky ke kalichu (cm)")}${row("šířka", s.w, 1, "Největší šířka (cm)")}${row("u stopky", s.ws, 1, "Šířka ve čtvrtině délky od stopky (cm)")}${row("u kalichu", s.wc, 1, "Šířka ve čtvrtině délky od kalichu (cm)")}${row("protažení", s.elong, 2, "Délka ÷ šířka; 1 = stejně dlouhý jako široký")}${row("zúžení", s.taper, 2, "Šířka u stopky ÷ šířka u kalichu; pod 1 = ke stopce užší")}${row("objem ≈", obsVolume(o), 1, VOL_TITLE, " cm³")}</table></div>
    <div class="fg-t">Délka</div>${lengthStrip(s)}`;
}
const FO_TITLE = "Obrysy jsou složené ze čtyř rozměrů každého plodu, zmenšené na stejnou délku. Tmavší = vede tudy obrys více plodů, oranžově průměrný plod. Za ± je směrodatná odchylka mezi plody. Nahoře je stopka; u starších měření se za konec u stopky bere užší konec.", SHAPE_TITLE = `Podle průměrného protažení a zúžení: zúžení pod ${sd2(SHAPE_LIMITS.taper)} = hruškovitý, jinak protažení od ${sd2(SHAPE_LIMITS.elong)} = oválný, jinak kulatý`;
// Přehled: všechna pozorování plodů stromu dohromady; rozměry, hmotnost a cukernatost zvlášť, každé se svým počtem
// „24 plodů ze 4 pozorování“, roky v popisku po najetí myší
function obsCount(obs, n) {
  const k = obs.length, Y = [...new Set(obs.map(o => yearOf(o.date)).filter(Boolean))].sort();
  return `<span${Y.length ? ` title="${Y.join(", ")}"` : ""}>${[n ? nPl(n) : "", k === 1 && n ? "" : `${[2, 3, 4, 6, 7, 14, 16, 17].includes(k) ? "ze" : "z"} ${k} pozorování`].filter(Boolean).join(" ")}</span>`;
}
// průměrné hodnoty plodů stromu pro srovnání s ostatními stromy katalogu; změněný záznam = nový objekt stromu, takže se spočítají znovu
const autoFruits = t => t.fobs.flatMap(o => (o.auto?.fruits || []).map((f, i) => ({ ...f, y: yearOf(o.date), lbl: `${yearOf(o.date) ?? "bez data"}, ${i + 1}. plod` })));
const vals = new WeakMap();
function fruitVals(t) {
  let v = vals.get(t); if (v) return v;
  const [len, wid, weight, sugar] = ["length", "width", "weight", "sugar"].map(k => poolObs(t.fobs, k)), s = autoSummary({ fruits: autoFruits(t) });
  vals.set(t, v = { len: len?.m, wid: wid?.m, weight: weight?.m, sugar: sugar?.m, vol: poolVolume(t.fobs)?.m, ws: s?.ws.m, wc: s?.wc.m, taper: s?.taper.m, elong: s ? s.elong.m : len && wid ? len.m / wid.m : null, F: s?.fruits || [], shape: s?.shape });
  return v;
}
const pctOf = (t, k) => percentile(t, x => fruitVals(x)[k]);
// hodnoty údaje k u všech stromů katalogu, které ho mají, i s tímto stromem; málo stromů → null
function catalogVals(t, k) {
  const V = app.trees.filter(x => !x.archived || x.id === t.id).map(x => fruitVals(x)[k]).filter(v => v != null).sort((a, b) => a - b); return V.length < 10 ? null : V;
}
// Hmotnost plodu mezi všemi zváženými stromy: křivka hustoty, čárkovaně průměr katalogu, oranžově tento strom. Plody se váží hromadně, takže jejich rozložení (oranžovou plochu jako u délky) nejde nakreslit;
// u stromu s více váženími je pod osou aspoň každé vážení: čárka = jeden plod, prázdný kroužek = průměr z více plodů najednou
function weightContext(t, m) {
  const V = catalogVals(t, "weight"); if (!V) return "";
  const all = app.trees.filter(x => !x.archived || x.id === t.id).flatMap(x => x.fobs).filter(o => o.weight != null).map(o => o.weight), W = t.fobs.filter(o => o.weight != null), marks = W.length > 1, group = marks && W.some(o => (o.weightN || 1) > 1);
  const n = V.length, bw = bandwidth(V), lo = Math.max(0, Math.min(V[0] - 2 * bw, Math.min(...all) - .5)), hi = Math.max(V[n - 1] + 2 * bw, Math.max(...all) + .5), X = v => 8 + (v - lo) / (hi - lo) * 244, B = 56, H = B + (marks ? 28 : 18), step = hi - lo > 30 ? 10 : 5, T = []; for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) T.push(v);
  const tip = o => `${yearOf(o.date) ?? "bez data"}: ${(o.weightN || 1) > 1 ? `průměr ${num1(o.weight)} g (${nPl(o.weightN)} zváženo najednou)` : `jeden plod ${num1(o.weight)} g`}`;
  return `<div class="ctx"><svg class="fl fden" width="260" height="${H}" viewBox="0 0 260 ${H}" role="img" aria-label="Rozložení hmotnosti plodů u ${n} stromů katalogu, tento strom ${num1(m)} g"><title>Rozložení průměrné hmotnosti plodu u ${n} zvážených stromů katalogu: čím výš křivka, tím víc stromů. Čárkovaně průměr katalogu, oranžově tento strom.</title>
    <line x1="8" x2="252" y1="${B}" y2="${B}"/>${T.map(v => `<line x1="${X(v).toFixed(1)}" x2="${X(v).toFixed(1)}" y1="${marks ? B - 3 : B}" y2="${marks ? B : B + 3}"/><text x="${X(v).toFixed(1)}" y="${H - 4}">${v} g</text>`).join("")}
    ${densityLine(V, lo, hi, X, B, 38, densityTop([V], lo, hi), v => `${num1(v)} g`)}<line class="fl-m" x1="${X(m).toFixed(1)}" x2="${X(m).toFixed(1)}" y1="14" y2="${marks ? B : B + 3}"/>${marks ? W.map(o => (o.weightN || 1) > 1 ? `<circle class="fw-g" cx="${X(o.weight).toFixed(1)}" cy="${B + 7}" r="4"><title>${esc(tip(o))}</title></circle>` : fruitTick(X(o.weight), B, tip(o))).join("") : ""}</svg>${group ? `<div class="muted tl-m">prázdný kroužek = více plodů vážených najednou</div>` : ""}</div>`;
}
export function fruitSummary(t) {
  const [len, wid, wt, su] = ["length", "width", "weight", "sugar"].map(k => poolObs(t.fobs, k)), few = n => n < FEW_FRUITS ? ` <span class="tl-rough" title="Orientační: spolehlivý průměr chce aspoň ${FEW_FRUITS} plodů">orientační</span>` : "";
  const sec = (h, cnt, body) => `<div class="fs"><div class="fs-h"><b>${h}</b> <span class="muted">${cnt}</span></div>${body}</div>`, out = [];
  if (len || wid) {
    const s = autoSummary({ fruits: autoFruits(t) }), P = Object.fromEntries(["len", "wid", "ws", "wc", "elong", "taper", "vol"].map(k => [k, pctOf(t, k)])), anyP = Object.keys(DIMS).some(k => P[k]), VV = catalogVals(t, "vol");
    const obs = t.fobs.filter(o => o.width != null || o.length != null), avg = obs.filter(o => o.length != null && !autoSummary(o.auto)), n = obs.reduce((a, o) => a + (o.sizeN || 1), 0);
    const ys = [...new Set((s?.fruits || []).map(f => f.y).filter(Boolean))].sort().join(", "), vol = poolVolume(t.fobs), el = s?.elong || (len && wid ? { m: len.m / wid.m, sd: null } : null);
    out.push(sec("Rozměry a tvar", obsCount(obs, n) + few(n), `<div class="fo-r"${s ? ` title="${FO_TITLE}"` : ""}>${s ? `<div class="fo-fig">${outlineChart(s)}<div class="fo-name" title="${SHAPE_TITLE}">${s.shape}</div></div>` : ""}<table class="fo-t">${anyP ? `<tr class="fo-ph"><td colspan="3"></td><td>percentil</td><td></td></tr>` : ""}${[len && row("délka", len, 1, "Od stopky ke kalichu, všechna pozorování", " cm", P.len, "len"), wid && row("šířka", wid, 1, "Největší šířka, všechna pozorování", " cm", P.wid, "wid"),
      s && row("u stopky", s.ws, 1, "Šířka ve čtvrtině délky od stopky", " cm", P.ws, "ws"), s && row("u kalichu", s.wc, 1, "Šířka ve čtvrtině délky od kalichu", " cm", P.wc, "wc"), el && row("protažení", el, 2, "Délka ÷ šířka; 1 = stejně dlouhý jako široký", "", P.elong, "elong"), s && row("zúžení", s.taper, 2, "Šířka u stopky ÷ šířka u kalichu; pod 1 = ke stopce užší", "", P.taper, "taper")].filter(Boolean).join("")}</table></div>${dimPanel(t)}
      ${s ? `${s.n < n ? `<div class="muted tl-m">obrysy, protažení, zúžení a tvar: ${nPl(s.n)} z fotek${ys ? ` (${ys})` : ""}</div>` : ""}` : ""}
      ${vol && VV ? `<div class="fg-t fs-l">Objem</div><div class="sc-big" title="${VOL_TITLE}"><b>≈ ${num1(vol.m)} cm³</b><span class="sc-sd">${vol.sd == null ? "průměr na plod" : `± ${sd2(vol.sd)}`}</span>${pctHtml(P.vol)}</div>${fruitContext({ name: "Objem", what: "průměrné objemy", unit: "cm³", F: (s?.fruits || []).map((f, i) => ({ v: fruitVolume(f), tt: fruitTxt(f, i) })), m: vol.m, avg: avg.filter(o => obsVolume(o)).map(o => avgOf(o, "průměrný objem ≈", obsVolume(o).m, "cm³")), V: VV, ...volAxis() })}` : ""}${avg.length && (vol && VV || DIMS[openDim]?.avg && P[openDim]) ? `<div class="muted tl-m">prázdný kroužek = pozorování, kde je jen průměr</div>` : ""}`));
  }
  if (wt) out.push(sec("Hmotnost", obsCount(t.fobs.filter(o => o.weight != null), wt.n) + few(wt.n), `<div class="sc-big"><b>${num1(wt.m)} g</b><span class="sc-sd">průměr na plod</span>${pctHtml(pctOf(t, "weight"))}</div>${weightContext(t, wt.m)}`));
  const sugar = su ? (sec("Cukernatost", obsCount(t.fobs.filter(o => o.sugar != null), 0), `<div class="sc-big"><b>${num1(su.m)} °Bx</b>${pctHtml(pctOf(t, "sugar"))}</div>`)) : "";
  const wrap = h => h && `<div class="fsum">${h}</div>`; return { size: wrap(out.join("")), sugar: wrap(sugar), shape: fruitVals(t).shape && `<span title="${SHAPE_TITLE}">${fruitVals(t).shape}</span>` }; // mezi ně Přehled vkládá vybarvení a lenticely
}
// u plodů změřených programem se z poznámky vynechá popis dřívějšího ručního odečtu (nahrazuje ho „odečteno automaticky z fotky“), zbytek zůstane
const autoNote = n => (n || "").split(/;\s*/).filter(x => !/^(rozměry odečtené z fotky s měřítkem|rozměry z fotky, měřítko: .*|délka neměřena.*|automaticky změřeno z fotky)$/.test(x)).join("; ");
function items(t) {
  const out = [];
  for (const m of t.meas) out.push({ k: "circ", src: "m", id: m.id, y: m.year || null, d: m.date && m.year && String(m.date).startsWith(String(m.year)) ? m.date : null,
    v: `<b>${esc(circText(m))} cm</b>${m.members ? ` <span class="muted">(${m.members.length} stromů, největší ekv. ${m.eq} cm)</span>` : (m.stems || []).length > 1 ? ` <span class="muted">(ekv. ${m.eq} cm)</span>` : ""}`,
    meta: [srcLbl(m), m.author, m.note].filter(Boolean), photo: m.photo && t.photos.some(p => p.id === m.photo) ? m.photo : null });
  for (const o of t.fobs) { const k = fruitKind(o), au = autoSummary(o.auto);
    const secs = [["Hmotnost", o.weight != null ? `<b>${fmt1(o.weight)} g</b>${o.weightN > 1 ? ` <span class="muted">(${fmtN(o.weightTotal)} g / ${o.weightN} pl.)</span>` : ""}${rough(o, "weight")}` : ""],
      ["Rozměry", au ? autoHtml(o, au) : o.width != null || o.length != null ? `<b>${o.width != null ? fmt1(o.width) : "?"} × ${o.length != null ? fmt1(o.length) : "?"} cm</b>${obsVolume(o) ? ` <span title="${VOL_TITLE}">· objem ≈ ${num1(obsVolume(o).m)} cm³</span>` : ""}${sizeMeta(o)}${rough(o)}` : ""],
      ["Cukernatost", o.sugar != null ? `<b>${fmtN(o.sugar)} °Bx</b>` : ""]].filter(x => x[1]);
    out.push({ k, src: "f", id: o.id, y: yearOf(o.date), d: o.date, secs, v: secs.map(x => x[1]).join(" · "), meta: [o.author, au ? autoNote(o.note) : o.note], auto: !!au, photo: o.photo && t.photos.some(p => p.id === o.photo) ? o.photo : null }); }
  for (const o of t.tobs) out.push({ k: o.kind, src: "o", id: o.id, y: yearOf(o.date), d: o.date, v: o.kind === "threat" ? `<b>${esc(threatText(o))}</b>` : o.value != null ? `<b>${fmtN(o.value)} m</b>` : "", meta: [o.author, o.note], photo: o.photo && t.photos.some(p => p.id === o.photo) ? o.photo : null });
  for (const k of ["height", "crown"]) if (t.rec[k] != null) out.push({ k, src: "o", id: "legacy-" + k, y: null, d: null, v: `<b>${fmtN(t.rec[k])} m</b>`, meta: [] });
  // vybarvení a lenticely z každé fotky plodů: u pozorování, ke kterému fotka patří (přednost mají rozměry), jinak jako vlastní řádek; počítá se, nikam se neukládá
  for (const p of scalePhotos(t)) { const L = out.filter(i => i.src === "f" && i.photo === p.id), i = L.find(i => i.k === "size") || L[0], S = photoScales(t, p.id);
    if (i) i.secs.push(...S); else out.push({ k: "colour", y: yearOf(p.date), d: p.date ? String(p.date).slice(0, 10) : null, secs: S, meta: [p.author], auto: true, photo: p.id }); }
  return out.sort((a, b) => (b.y ?? -1) - (a.y ?? -1) || String(b.d || "").localeCompare(String(a.d || "")));
}
const LBL = { ...Object.fromEntries(Object.entries(OBS_TYPES).map(([k, v]) => [k, v.label])), fruit: "Plody", circ: "Obvod", height: "Výška stromu", crown: "Nasazení koruny" };
const ICON = { ...Object.fromEntries(Object.entries(OBS_TYPES).map(([k, v]) => [k, v.icon])), fruit: "🍎" };

export const obsTotal = t => items(t).length;
export function measPane(t, ro) {
  const all = items(t), cnt = g => g === "all" ? all.length : all.filter(i => groupOf(i.k) === g).length;
  if (!GROUPS.some(([g]) => g === filt) || !cnt(filt)) filt = "all";
  const shown = all.filter(i => filt === "all" || groupOf(i.k) === filt);
  const nd = ro ? [] : [...needsFor(t), ...threatNeeds(t)];
  const btn = k => { const b = badgeFor(nd, k === "photo" ? "photo_tree" : k);
    return `<button class="oa${b ? " need p" + b.p : ""}" data-oadd="${k}" title="${b ? esc(`Proč doplnit: ${b.why.join(" · ")}`) : ""}"><b>+</b> ${OBS_TYPES[k].icon} ${OBS_TYPES[k].label}${b ? `<i class="oa-dot"></i>` : ""}</button>`; };
  let lastY;
  const rows = shown.map(i => { const head = i.y !== lastY ? `<tr class="tl-y"><td colspan="3">${i.y ?? "bez data"}</td></tr>` : ""; lastY = i.y;
    // víc údajů najednou (nebo rozměry s grafem): společná hlavička s datem a zdrojem, pod ní každý údaj jako vlastní část s nadpisem
    const multi = i.secs && (i.secs.length > 1 || i.auto), meta = [...i.meta.filter(Boolean).map(esc), i.auto ? `odečteno automaticky z ${i.photo ? `<a href="#" data-fophoto="${i.photo}">fotky</a>` : "fotky"}` : i.photo ? `<a href="#" data-fophoto="${i.photo}">foto</a>` : ""].filter(Boolean).join(" · ");
    const kk = multi ? "fruit" : i.k, date = i.d && !i.dIn && fmtD(i.d) ? ` <span class="muted">${fmtD(i.d)}</span>` : "", note = meta ? `<div class="muted tl-m">${meta}</div>` : "";
    return `${head}<tr data-k="${i.k}" data-g="${groupOf(i.k) === "fruit" || i.k === "nofruit" ? "fruit" : "tree"}"${multi ? ` class="tl-multi"` : ""}><td class="tl-k" title="${esc(LBL[kk])}">${ICON[kk]}</td>
      <td>${multi ? `<b>${LBL.fruit}</b>${date}${note}${i.secs.map(([h, v]) => `<div class="tl-s"><b class="tl-sh">${h}</b> ${v}</div>`).join("")}` : `<span class="tl-l">${esc(LBL[i.k])}</span> ${i.v}${date}${note}`}</td>
      <td>${ro || !i.src ? "" : `<span class="rmenu"><button class="rm-btn" title="Upravit nebo smazat">⋯</button><span class="rm-list"><button class="del ed" data-oed="${i.src}:${i.id}:${i.k}">✎ Upravit</button>${i.k === "size" && i.photo ? `<button class="del ed" data-omeas="${i.photo}">📐 Opravit měření</button>` : ""}<button class="del" data-odel="${i.src}:${i.id}">✕ Smazat</button></span></span>`}</td></tr>`; }).join("");
  const charts = [sparkMeas(t.meas), t.growth != null ? `<div style="font-size:12.5px;margin-top:2px">Průměrný přírůstek obvodu <b>${fmt1(t.growth)} cm/rok</b></div>` : "", yearsChart(t, "width", "cm", "Šířka plodu"), yearsChart(t, "weight", "g", "Hmotnost plodu")].join("");
  const fl = flashNext; flashNext = false;
  return `${ro ? "" : `<section class="oadd"><h4>Přidat pozorování</h4><div class="oa-rows${fl ? " hint" : ""}">
      <div class="oa-row"><span class="oa-g">Strom</span><div class="oa-bs">${["circ", "height", "crown", "threat"].map(btn).join("")}</div></div>
      <div class="oa-row"><span class="oa-g">Plody</span><div class="oa-bs">${["weight", "size", "sugar", "nofruit"].map(btn).join("")}</div></div>
      <div class="oa-row"><span class="oa-g"></span><div class="oa-bs"><button class="oa oa-link" data-goto="f">📷 Fotky stromu, plodů a semen →</button></div></div></div><div id="obsF"></div></section>`}
    ${charts.trim() ? `<section class="ocharts">${charts}</section>` : ""}
    <section class="otl"><h4>Pozorování</h4>${all.length ? `<div class="tl-f">${GROUPS.filter(([g]) => cnt(g)).map(([g, l]) => `<button data-ofilt="${g}" class="${filt === g ? "on" : ""}">${l} <span>${cnt(g)}</span></button>`).join("")}</div>
      <table class="meas tl">${rows}</table>` : `<span class="muted">Zatím žádná pozorování.</span>`}
      ${t.meas.some(m => (m.stems || []).length > 1) ? `<div class="muted" style="font-size:11.5px;margin-top:4px">U vícekmenů je ekvivalentní obvod √(součet čtverců obvodů kmenů).</div>` : ""}</section>`;
}

/* ---------- formuláře jednotlivých druhů ---------- */
const dec = v => v == null || v === "" ? "" : String(v).replace(".", ",");
function formHTML(k, it) {
  const o = it || {}, Y = o.year ?? last.year ?? new Date().getFullYear(), D = o.date ?? last.date ?? today(), A = it ? (o.author || "") : (last.author ?? app.user ?? ""); // úprava: autor zůstává původní
  const yearF = `<label>Rok<input name="year" type="number" min="1900" max="2100" value="${esc(String(Y ?? ""))}" style="width:72px"></label>`;
  const dateF = `<label>Datum<input name="date" type="date" value="${/^\d{4}-\d\d-\d\d$/.test(D) ? D : ""}"${/^\d{4}$/.test(String(o.date || "")) ? ` title="původně jen rok ${o.date} – nevyplněné datum ho ponechá"` : ""}></label>`;
  const who = `<label>${k === "circ" ? "Měřil" : "Autor"}<input name="author" class="w" value="${esc(A || "")}"></label>`;
  const note = `<label>Poznámka<input name="note" class="w" value="${esc(o.note || "")}"></label>`;
  let f = "";
  if (k === "circ") f = `${yearF}<label>Obvod (cm)<input name="text" class="w" value="${esc(o.text || "")}" placeholder="170 · 105+97 · cca 170 · do 20" title="+ kmeny jednoho stromu; středník odděluje stromy skupiny; „výmladky“ = kořenové výmladky; „do“ = horní mez; „cca“ = odhad" required></label>${who}${note}`;
  if (k === "weight") f = `${dateF}<label>Hmotnost celkem (g)<input name="weightTotal" inputmode="decimal" value="${dec(o.weightTotal)}" style="width:80px" required></label><label>Počet plodů<input name="weightN" type="number" min="1" value="${o.weightN ?? 10}" style="width:60px"></label>${who}${note}`;
  const appr = `<label class="full of-chk"><input type="checkbox" name="approx"${o.approx ? " checked" : ""}> měřítko je jen odhad (ne podle pravítka, mince ani změřeného talíře)</label>`;
  // hotové rozměry se ručně nepřepisují: upravit jde jen datum, autor, poznámka, odhad měřítka a fotka
  const au = autoSummary(o.auto), W = au ? au.w.m : o.width, L = au ? au.len.m : o.length;
  const fixed = `<div class="of-fix"><span class="muted">Rozměry:</span> <b>${W != null ? num1(W) : "?"} × ${L != null ? num1(L) : "?"} cm</b> <span class="muted">${o.sizeN > 1 ? `průměr z ${nPl(o.sizeN)}` : ""}${o.auto ? ", odečteno automaticky z fotky" : ""} · hodnoty nejde měnit</span></div>`;
  if (k === "size" && it) f = `${fixed}${dateF}${who}${note}${appr}`;
  else if (k === "size") f = `<div class="of-fix of-how"><b>Stačí fotka plodů s pravítkem</b>${SIZE_HOW}</div>${dateF}${who}${note}`;
  if (k === "sugar") f = `${dateF}<label>Cukernatost (°Bx)<input name="sugar" inputmode="decimal" value="${dec(o.sugar)}" style="width:70px" required></label>${who}${note}`;
  if (k === "fruit") f = `${dateF}<label>Hmotnost (g)<input name="weightTotal" inputmode="decimal" value="${dec(o.weightTotal)}" style="width:70px"></label><label>Počet plodů<input name="weightN" type="number" min="1" value="${o.weightN ?? ""}" style="width:56px"></label>
      ${o.width != null || o.length != null ? fixed : ""}<label>Cukernatost (°Bx)<input name="sugar" inputmode="decimal" value="${dec(o.sugar)}" style="width:60px"></label>${who}${note}`;
  if (k === "height" || k === "crown") f = `${yearF}<label>${k === "height" ? "Výška stromu" : "Nasazení koruny"} (m)<input name="value" inputmode="decimal" value="${dec(o.value)}" style="width:70px" required></label>${who}${note}`;
  if (k === "threat") f = `<p class="muted" style="font-size:12px;margin:0;flex-basis:100%">Vyberte zdravotní stav. Vnější rizika změňte, jen když nějaké vidíte; při posuzování z fotky nebo po paměti zvolte „neposouzeno“.</p>${threatFields(it)}${dateF}${who}${note}`;
  if (k === "nofruit") f = `${yearF}<p class="muted" style="font-size:12px;margin:0;flex-basis:100%">Strom v tomto roce neměl plody (nebo jen ojediněle) – rok se počítá jako úplný rok pozorování plodů.</p>${who}${note}`;
  return `<form class="inline-form oform" id="oForm" data-k="${k}"${it ? ` data-edit="${it.src}:${it.id}"` : ""}>
    <div class="of-h">${ICON[k]} <b>${it ? "Úprava – " : ""}${esc(LBL[k])}</b><button type="button" class="of-x" title="Zavřít (Esc)">✕</button></div>
    ${f}${PHOTO_K[k] && !o.auto ? `<label class="of-ph">📷 Fotka ${PHOTO_K[k] === "fruit" ? "plodů" : "stromu"} ${k === "size" && !it ? "" : "(nepovinná)"}<input type="file" name="photo" accept="image/*" multiple${k === "size" && !it ? " required" : ""}>${o.photo ? `<span class="muted">už připojená – nová se přidá ke stromu a pozorování odkáže na ni</span>` : ""}</label>` : ""}
    <div class="of-live muted" id="oLive"></div>
    <div class="of-b"><button class="btn sm primary">${it ? "Uložit změny" : "Uložit"}</button>${it ? "" : `<button type="button" class="btn sm" id="oNext">Uložit a další</button>`}</div></form>`;
}
// živá kontrola: obvod proti předchozímu měření, průměr plodu, průměr rozměrů
function liveCheck(form, t) {
  const k = form.dataset.k, out = form.querySelector("#oLive"), num = v => { const x = +String(v || "").replace(",", "."); return v !== "" && v != null && isFinite(x) ? x : null; };
  const fd = new FormData(form); let txt = "";
  if (k === "circ") { const pc = parseCirc(String(fd.get("text") || "")), y = +fd.get("year"), ed = form.dataset.edit?.split(":")[1];
    const prev = t.meas.filter(m => m.eq && m.year && m.id !== ed && m.year < y).pop();
    if (pc && pc.eq && prev) { const d = pc.eq - prev.eq, dy = y - prev.year, g = dy > 0 ? d / dy : null;
      txt = `${d >= 0 ? "o " + Math.round(d) + " cm víc" : "o " + Math.round(-d) + " cm méně"} než ${prev.year}${g != null ? ` (≈ ${fmt1(g)} cm/rok)` : ""}`;
      if (d < -15 || (g != null && g > 6)) txt = `⚠ ${txt} – nevypadá věrohodně`; }
    else if (pc && pc.eq) txt = `ekvivalentní obvod ${pc.eq} cm`; }
  if (k === "weight") { const w = num(fd.get("weightTotal")), n = num(fd.get("weightN")) || 1; if (w) { const a = w / n; txt = `= ${fmt1(a)} g/plod${a > 60 || a < 2 ? " – ⚠ neobvyklé" : ""}`; } }
  if (k === "threat") { const v = readThreat(form), c = combine(v.health, v.ext); if (c != null) txt = `celkové ohrožení: ${LEVELS[c][0]}`; }
  if (k === "sugar") { const s = num(fd.get("sugar")); if (s != null && (s < 5 || s > 35)) txt = "⚠ neobvyklá cukernatost (obvykle 10–30 °Bx)"; }
  out.textContent = txt; out.classList.toggle("warn", txt.startsWith("⚠"));
}
export function bindMeasPane(el, t, { goTab, rerender }) {
  const box = el.querySelector("#obsF");
  const save = (patchFn, msg) => app.hooks.saveTree(t.id, patchFn, msg);
  const find = (src, id) => src === "m" ? t.meas.find(x => x.id === id) : src === "f" ? t.fobs.find(x => x.id === id) : id.startsWith("legacy-") ? { kind: id.slice(7), value: t.rec[id.slice(7)], date: null } : t.tobs.find(x => x.id === id);
  const open = (k, it) => {
    if (!box) return;
    el.querySelectorAll("[data-oadd]").forEach(b => b.classList.toggle("on", b.dataset.oadd === k && !it));
    const o = it ? { ...it.obj, year: it.obj.year ?? yearOf(it.obj.date), src: it.src, id: it.id } : null;
    box.innerHTML = formHTML(k, o); const form = box.querySelector("form");
    form.addEventListener("input", () => liveCheck(form, t));
    liveCheck(form, t);
    form.querySelector(".of-x").onclick = close;
    form.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
    form.addEventListener("submit", e => { e.preventDefault(); submit(form, false); });
    form.querySelector("#oNext")?.addEventListener("click", () => form.reportValidity() && submit(form, true));
    box.scrollIntoView({ block: "nearest", behavior: "smooth" });
    setTimeout(() => form.querySelector(k === "circ" ? "[name=text]" : k === "weight" ? "[name=weightTotal]" : k === "sugar" ? "[name=sugar]" : k === "height" || k === "crown" ? "[name=value]" : k === "threat" ? "[name=health]" : "[name=note]")?.focus(), 50);
  };
  const close = () => { if (box) box.innerHTML = ""; el.querySelectorAll("[data-oadd]").forEach(b => b.classList.remove("on")); };
  async function submit(form, next) {
    const k = form.dataset.k, fd = Object.fromEntries(new FormData(form)), [src, id] = (form.dataset.edit || "").split(":"), old = id ? find(src, id) : null;
    const author = String(fd.author || "").trim() || null, note = String(fd.note || "").trim() || null;
    // přiložené fotky: zapíší se do složky stromu a uloží spolu s pozorováním (jedna změna)
    const files = [...(form.querySelector("[name=photo]")?.files || [])];
    if (files.length && !form.reportValidity()) return;
    form.querySelectorAll("button").forEach(b => b.disabled = true);
    const ph = files.length ? await storePhotos(t.id, files, PHOTO_K[k], { caption: note, author, date: fd.date || (fd.year ? String(fd.year) : null) }, txt => { const l = form.querySelector("#oLive"); if (l && txt) l.textContent = txt; }) : [];
    form.querySelectorAll("button").forEach(b => b.disabled = false);
    if (files.length && !ph.length) return;
    const phId = ph[0]?.id || old?.photo || null, withPh = (r, p) => ph.length ? { ...p, photos: [...live(r.photos), ...ph] } : p;
    let ok = false, msg = old ? "Pozorování upraveno." : `${LBL[k]} – uloženo.`;
    if (k === "size" && !old) { // nové rozměry = jen fotka, stejně jako v telefonu: změří se hned a výsledek se rovnou otevře ke kontrole
      if (!ph.length) return toast("Přidejte fotku plodů s pravítkem.", "err");
      const l = form.querySelector("#oLive"); if (l) l.textContent = "Měřím plody…"; await new Promise(r => setTimeout(r, 20));
      for (const p of ph) p.fm = await measureNew(await app.repo.photoFile(p.file), true);
      const bad = ph.filter(p => p.fm.st === "bad");
      ok = await save(r => withPh(r, {}), `${ph.length > 1 ? "Fotky uloženy" : "Fotka uložena"}.${bad.length ? ` Samo se nezměřilo${ph.length > 1 ? ` (${bad.length} z ${ph.length} fotek)` : ""}: ${esc(bad[0].fm.why)}.` : ""}`);
      if (ok) { last.date = fd.date || null; checkSizes(t.id, ph); }
    } else if (k === "circ") {
      const text = String(fd.text || "").trim(), pc = parseCirc(text); if (!pc || !pc.eq) return toast("Obvod se nepodařilo přečíst – zadejte číslo v cm, u vícekmenů např. 105+97.", "err");
      const m = { ...(old || { source: null, date: today() }), id: old ? old.id : newId(8), year: +fd.year || null, text, ...pc, author, note, photo: phId };
      if (!m.note) delete m.note; if (!m.photo) delete m.photo;
      ["stems", "members", "sprouts", "approx", "bound"].forEach(x => { if (!(x in pc)) delete m[x]; });
      ok = await save(r => withPh(r, { measurements: old ? live(r.measurements).map(x => x.id === old.id ? m : x) : [...live(r.measurements), m] }), msg);
    } else if (["weight", "size", "sugar", "fruit"].includes(k)) {
      const date = fd.date || old?.date || null; let o;
      if (k === "size" && old) o = fruitObsFrom({ ...old, date, approx: !!fd.approx, author, note, photo: phId }, old.id); // rozměry zůstávají
      else if (k === "weight") o = fruitObsFrom({ date, weightTotal: String(fd.weightTotal || "").replace(",", "."), weightN: fd.weightN, author, note, photo: phId }, old?.id);
      else if (k === "sugar") o = fruitObsFrom({ date, sugar: fd.sugar, author, note, photo: phId }, old?.id);
      else o = fruitObsFrom({ ...old, date, weightTotal: String(fd.weightTotal || "").replace(",", "."), weightN: fd.weightN, sugar: fd.sugar, author, note, photo: phId }, old?.id); // rozměry zůstávají
      if (!o) return toast(k === "weight" ? "Vyplňte hmotnost." : k === "sugar" ? "Cukernatost je v °Bx (obvykle 10–30)." : "Vyplňte aspoň jednu hodnotu.", "err");
      ok = await save(r => withPh(r, { fruitObs: old ? live(r.fruitObs).map(x => x.id === old.id ? o : x) : [...live(r.fruitObs), o] }), msg);
      if (ok) last.date = date;
    } else {
      const legacy = id && id.startsWith("legacy-");
      const o = k === "threat" ? threatObsFrom({ ...readThreat(form), date: fd.date || old?.date || today(), author, note, photo: phId }, old?.id || newId(8)) : treeObsFrom({ kind: k, date: fd.year || null, value: fd.value, author, note, photo: phId }, old && !legacy ? old.id : undefined);
      if (!o) return toast(k === "threat" ? "Vyplňte zdravotní stav, nebo vyberte riziko, které jste zpozorovali." : "Zadejte hodnotu v metrech.", "err");
      ok = await save(r => withPh(r, { obs: old && !legacy ? live(r.obs).map(x => x.id === old.id ? o : x) : [...live(r.obs), o], ...(legacy ? { [id.slice(7)]: null } : {}) }), msg);
    }
    if (!ok) return;
    if (!old) { if (fd.year) last.year = +fd.year; last.author = author; } // úprava nemění zapamatované hodnoty
    if (next) { flashNext = true; rerender(); }
  }
  el.querySelectorAll("[data-oadd]").forEach(b => b.addEventListener("click", () => b.classList.contains("on") ? close() : open(b.dataset.oadd)));
  el.querySelectorAll("[data-ofilt]").forEach(b => b.addEventListener("click", () => { filt = b.dataset.ofilt; rerender(); }));
  el.querySelectorAll("[data-oed]").forEach(b => b.addEventListener("click", () => {
    const [src, id, k] = b.dataset.oed.split(":"), obj = find(src, id); if (!obj) return;
    open(k, { src, id, obj }); }));
  el.querySelectorAll("[data-omeas]").forEach(b => b.addEventListener("click", () => app.hooks.measureFruits(t.id, b.dataset.omeas)));
  el.querySelectorAll("[data-odel]").forEach(b => b.addEventListener("click", async () => {
    const [src, id] = b.dataset.odel.split(":");
    if (!await confirmBox("Smazat toto pozorování?", "Smazat", true)) return;
    await save(r => src === "m" ? { measurements: live(r.measurements).filter(m => m.id !== id) } : src === "f" ? { fruitObs: live(r.fruitObs).filter(o => o.id !== id) }
      : id.startsWith("legacy-") ? { [id.slice(7)]: null } : { obs: live(r.obs).filter(o => o.id !== id) }, "Pozorování smazáno.");
  }));
  return { open };
}
