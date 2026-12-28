// Profil skupiny stromů – společný pro Přehled a grafy (výběr filtrem / celý katalog) a detail husté oblasti:
// souhrnná čísla, zjištění, tabulka ukazatelů a všechny grafy, volitelně ve srovnání s jinou skupinou
// (celý katalog, výběr filtrem, uložený filtr, jiná oblast).
import { app, esc, fmt1, ramp, R_OBV, R_ALT, R_VOL, VOL_MIN, VOL_MAX, OBV_MAX, TYP_GROUPS, TYP_COL, obvStr } from "./util.js";
import { circText } from "../core/model.js";
import { denseAreas, DENS, OUTSIDE } from "../core/clusters.js";
import { siteKey, soilRank } from "../core/site.js";
import { ageClass, ageLimits } from "./insights.js";
import { ripeLabel1, poolVolume, SIZE_LIMITS, FRUIT_PROPS } from "../core/fruit.js";
import { SCALES, catLeft } from "./fruitcat.js";
import { scoreOf } from "../core/needs.js";
import { histogram, hbars, scatter, legendRow } from "./charts.js";
import { savedList, treesForState } from "./filters.js";

const NOW_Y = new Date().getFullYear();
export const FSEL = "__filtr";

/* ---------- oblasti: stromy a obrysy (výchozí nastavení, celý katalog) ---------- */
let shapeCache = { trees: null, list: [], byName: {} };
function shapes() {
  if (shapeCache.trees !== app.trees) {
    const pts = app.trees.filter(t => !t.archived && t.has && t.cat !== "zaniklá");
    shapeCache = { trees: app.trees, list: denseAreas(pts, { smooth: DENS.smooth, pad: DENS.eps / 2 }), byName: {} };
  }
  return shapeCache.list;
}
export function shapeFor(ts) {
  const ids = new Set(ts.map(t => t.id)); let best = null, bn = 0;
  for (const a of shapes()) { const n = a.members.filter(m => ids.has(m.id)).length; if (n > bn) { bn = n; best = a; } }
  return best;
}
export const allTrees = () => app.trees.filter(t => !t.archived);
export const zoneTrees = name => app.trees.filter(t => !t.archived && t.zone === name);
export function zoneShape(name) {
  if (name === OUTSIDE) return null; shapes();
  if (!(name in shapeCache.byName)) shapeCache.byName[name] = shapeFor(zoneTrees(name));
  return shapeCache.byName[name];
}
export const zoneNames = () => [...new Set(allTrees().map(t => t.zone))].filter(z => z && z !== OUTSIDE).sort((a, b) => a.localeCompare(b, "cs"));

/* ---------- srovnání: jedna nabídka všude ---------- */
// klíče: "" = celý katalog, FSEL = výběr filtrem, "s:<název>" = uložený filtr, "z:<oblast>" = oblast
export function cmpGroup(key) {
  if (key === FSEL) return { ts: app.hooks.filteredTrees(), name: "výběr filtrem" };
  if (key.startsWith("s:")) { const s = savedList().find(x => x.name === key.slice(2)); if (s) return { ts: treesForState(s.f, app.trees), name: s.name }; }
  if (key.startsWith("z:")) { const z = key.slice(2), ts = zoneTrees(z); if (ts.length) return { ts, name: z, shape: zoneShape(z) }; }
  return { ts: allTrees(), name: "celý katalog" };
}
// platný klíč (uložený filtr mohl zmizet, filtr se mohl zrušit)
export function cmpValid(key, { filter = true, self = null } = {}) {
  if (!key) return true;
  if (key === FSEL) return filter && app.hooks.filterActive();
  if (key.startsWith("s:")) return savedList().some(x => x.name === key.slice(2));
  if (key.startsWith("z:")) return key.slice(2) !== self && zoneTrees(key.slice(2)).length > 0;
  return false;
}
export function cmpSelect(id, key, { filter = true, self = null } = {}) {
  const o = (v, l) => `<option value="${esc(v)}"${v === key ? " selected" : ""}>${esc(l)}</option>`;
  const saved = savedList(), zs = zoneNames().filter(z => z !== self);
  return `<label>Porovnat s <select id="${id}">${o("", "celým katalogem")}${filter && app.hooks.filterActive() ? o(FSEL, `výběrem filtrem (${app.hooks.filteredCount()} stromů)`) : ""}
    ${saved.length ? `<optgroup label="Uložené filtry">${saved.map(s => o("s:" + s.name, s.name)).join("")}</optgroup>` : ""}
    ${zs.length ? `<optgroup label="Husté oblasti">${zs.map(z => o("z:" + z, z)).join("")}</optgroup>` : ""}</select></label>`;
}

/* ---------- ukazatele ---------- */
const med = a => { const v = a.filter(x => x != null && isFinite(x)).sort((x, y) => x - y); return v.length ? (v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : null; };
const pct = (n, d) => d ? n / d : null;
const P = v => v == null ? "—" : Math.round(v * 100) + " %";
const live = t => ageClass(t) !== "gone";
const siteOf = t => { const s = t.rec.site; return s && s.key === siteKey(t) ? s : null; };
const okv = v => v && !v.err ? v : null;
const ASP = ["S", "SV", "V", "JV", "J", "JZ", "Z", "SZ"];
const volOf = t => poolVolume(t.fobs)?.m ?? null, scaleOf = (t, k) => { const c = SCALES[k].val(t); return c ? c.m / 10 : null; }; // vybarvení (col) a lenticely (len) 0–10
const hasFruit = t => t.fruitW != null || t.fruitWidth != null || t.fruitLen != null || t.fruitSugar != null;

export function stats(ts, shape) {
  const L_ = ts.filter(live), ob = L_.map(t => t.obv).filter(Boolean), ag = { young: 0, mature: 0, old: 0, unknown: 0, gone: 0 };
  ts.forEach(t => ag[ageClass(t)]++);
  const sites = L_.map(siteOf).filter(Boolean), cl = sites.map(s => okv(s.clim)).filter(Boolean), tr = sites.map(s => okv(s.terr)).filter(Boolean);
  const soils = {}; sites.forEach(s => { const so = okv(s.soil); if (so && so.typ) { const k = so.typ.split(" ")[0]; soils[k] = (soils[k] || 0) + 1; } });
  const asp = {}; tr.filter(r => r.slope >= 2).forEach(r => { const k = ASP[Math.round(r.aspect / 45) % 8]; asp[k] = (asp[k] || 0) + 1; });
  const hab = {}; L_.forEach(t => hab[t.tg || ""] = (hab[t.tg || ""] || 0) + 1);
  const years = L_.map(t => t.lastYear).filter(Boolean), alts = L_.map(t => t.alt).filter(v => v != null);
  const top = o => { const e = Object.entries(o).sort((a, b) => b[1] - a[1])[0]; return e ? e[0] : null; };
  const ripe = {}; L_.forEach(t => { if (t.ripe) { const m = Math.floor(t.ripe.from / 3); ripe[m] = (ripe[m] || 0) + 1; } });
  return {
    n: ts.length, live: L_.length, areaKm2: shape ? shape.areaKm2 : null, dens: shape ? L_.length / shape.areaKm2 : null,
    altMed: med(alts), altMin: alts.length ? Math.min(...alts) : null, altMax: alts.length ? Math.max(...alts) : null,
    obvMed: med(ob), obvMax: ob.length ? Math.max(...ob) : null, big: pct(ob.filter(v => v >= 200).length, L_.length),
    young: pct(ag.young, L_.length), mature: pct(ag.mature, L_.length), old: pct(ag.old, L_.length), unknown: pct(ag.unknown, L_.length), gone: pct(ag.gone, ts.length), lost: pct(ts.filter(t => t.st.includes("nenalezena")).length, ts.length), ag,
    dmg: pct(L_.filter(t => t.st.includes("poškozená")).length, L_.length), poly: pct(L_.filter(t => t.poly).length, L_.length),
    growth: med(L_.map(t => t.growth)), lastMed: med(years), stale: pct(L_.filter(t => !t.lastYear || t.lastYear <= NOW_Y - 5).length, L_.length),
    fruitN: L_.filter(hasFruit).length, fruitW: med(L_.map(t => t.fruitW)), fruitWid: med(L_.map(t => t.fruitWidth)), fruitLen: med(L_.map(t => t.fruitLen)), sugar: med(L_.map(t => t.fruitSugar)), fruitVol: med(L_.map(volOf)), volN: L_.filter(t => volOf(t) != null).length, fruitWs: med(L_.map(t => t.fruitWs)), fruitWc: med(L_.map(t => t.fruitWc)),
    elong: med(L_.map(t => t.fruitElong)), taper: med(L_.map(t => t.fruitTaper)), col: med(L_.map(t => scaleOf(t, "col"))), colN: L_.filter(t => SCALES.col.val(t)).length, len: med(L_.map(t => scaleOf(t, "len"))), ripeTop: top(ripe),
    photo: pct(L_.filter(t => t.photos.length).length, L_.length), named: L_.filter(t => t.sub && /^\p{Lu}/u.test(t.sub)).length, mem: L_.filter(t => t.st.includes("památná")).length,
    frost: med(cl.map(c => c.prob)), sun: med(tr.map(r => r.sun)), slope: med(tr.map(r => r.slope)), aspTop: top(asp), soilTop: top(soils), soilQ: med(sites.map(s => soilRank(okv(s.soil)?.typ))), siteN: sites.length,
    ...(sc => ({ scoreAvg: sc.length ? sc.reduce((a, b) => a + b, 0) / sc.length : null, scoreLow: pct(sc.filter(v => v < 50).length, sc.length) }))(L_.map(t => scoreOf(t)?.score).filter(v => v != null)),
    hab, inOrch: L_.filter(t => app.orchards.some(o => !o.archived && o.genotypes.some(g => g.tree === t.id))).length,
  };
}
const num2 = v => v.toFixed(2).replace(".", ",");
const MONTHS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
// [popis, hodnota → text, klíč pro porovnání, „vyšší je“ lepší (1) / horší (−1) / neutrální]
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
  ["Zaniklé", s => P(s.gone), "gone", -1],
  ["Nenalezené", s => P(s.lost), "lost", -1],
  ["Poškozené", s => P(s.dmg), "dmg", -1],
  ["Polykormon / vícekmen", s => P(s.poly), "poly"],
  ["Přírůstek obvodu (medián)", s => s.growth != null ? fmt1(s.growth) + " cm/rok" : "—", "growth", 1],
  ["Naposledy měřeno (medián)", s => s.lastMed ? String(Math.round(s.lastMed)) : "—", "lastMed", 1],
  ["Neměřeno 5 a více let", s => P(s.stale), "stale", -1],
  ["Stromy se změřenými plody", s => String(s.fruitN), null],
  ["Šířka plodu (medián)", s => s.fruitWid != null ? fmt1(s.fruitWid) + " cm" : "—", "fruitWid", 1],
  ["Délka plodu (medián)", s => s.fruitLen != null ? fmt1(s.fruitLen) + " cm" : "—", "fruitLen", 1],
  ["Šířka plodu u stopky (medián)", s => s.fruitWs != null ? fmt1(s.fruitWs) + " cm" : "—", "fruitWs"],
  ["Šířka plodu u kalichu (medián)", s => s.fruitWc != null ? fmt1(s.fruitWc) + " cm" : "—", "fruitWc"],
  ["Protažení plodu (medián, délka ÷ šířka)", s => s.elong != null ? num2(s.elong) : "—", "elong"],
  ["Zúžení plodu (medián, šířka u stopky ÷ u kalichu)", s => s.taper != null ? num2(s.taper) : "—", "taper"],
  ["Objem plodu (medián, odhad)", s => s.fruitVol != null ? fmt1(s.fruitVol) + " cm³" : "—", "fruitVol", 1],
  ["Hmotnost plodu (medián)", s => s.fruitW != null ? fmt1(s.fruitW) + " g" : "—", "fruitW", 1],
  ["Cukernatost (medián)", s => s.sugar != null ? fmt1(s.sugar) + " °Bx" : "—", "sugar", 1],
  ["Vybarvení plodů (medián, 0–10)", s => s.col != null ? fmt1(s.col) : "—", "col"],
  ["Výraznost lenticel (medián, 0–10)", s => s.len != null ? fmt1(s.len) : "—", "len"],
  ["Nejčastější začátek zrání", s => s.ripeTop != null ? MONTHS[s.ripeTop] + "." : "—", null],
  ["S fotkou", s => P(s.photo), "photo", 1],
  ["Úplnost údajů (průměr, 0–100)", s => s.scoreAvg != null ? String(Math.round(s.scoreAvg)) : "—", "scoreAvg", 1],
  ["Úplnost údajů pod 50 bodů", s => P(s.scoreLow), "scoreLow", -1],
  ["Pojmenované / památné", s => `${s.named} / ${s.mem}`, null],
  ["Ve výsadbách (genotypy)", s => String(s.inOrch), null],
  ["Pozdní mrazy (let s mrazem po 20. 4.)", s => P(s.frost), "frost", -1],
  ["Oslunění (medián)", s => s.sun != null ? Math.round(s.sun) + " %" : "—", "sun"],
  ["Sklon (medián)", s => s.slope != null ? fmt1(s.slope) + "°" : "—", "slope"],
  ["Nejčastější expozice", s => s.aspTop || "—", null],
  ["Nejčastější půda", s => s.soilTop || "—", null],
  ["Kvalita půdy (medián, 1–5)", s => s.soilQ != null ? fmt1(s.soilQ) : "—", "soilQ", 1],
];
// výrazný rozdíl: relativně ≥ 25 % (rozměry plodů ≥ 10 %, podíly ≥ 8 procentních bodů, protažení a zúžení ≥ 0,05, vybarvení a lenticely ≥ 1 bod)
function diff(a, b, k) {
  if (a[k] == null || b[k] == null) return 0;
  const share = ["big", "young", "old", "gone", "lost", "dmg", "poly", "stale", "photo", "frost", "scoreLow"].includes(k);
  const d = a[k] - b[k];
  if (share) return Math.abs(d) >= .08 ? Math.sign(d) : 0;
  if (k === "scoreAvg") return Math.abs(d) >= 5 ? Math.sign(d) : 0;
  if (k === "lastMed") return Math.abs(d) >= 2 ? Math.sign(d) : 0;
  if (k === "elong" || k === "taper") return Math.abs(d) >= .05 ? Math.sign(d) : 0;
  if (k === "col" || k === "len") return Math.abs(d) >= 1 ? Math.sign(d) : 0;
  if (["fruitWid", "fruitLen", "fruitWs", "fruitWc"].includes(k)) return b[k] && Math.abs(d / b[k]) >= .1 ? Math.sign(d) : 0;
  return b[k] && Math.abs(d / b[k]) >= .25 ? Math.sign(d) : 0;
}
function findings(S, C, cName, noun) {
  const f = [], cmp = (k, up, down, fmt = P) => { const d = diff(S, C, k); if (d) f.push(`${d > 0 ? up : down}: <b>${fmt(S[k])}</b> proti ${fmt(C[k])} (${esc(cName)}).`); };
  if (!S.ag.young && S.live >= 5) f.push(`<b>Bez zmlazení</b> – mezi stromy není žádný mladý.`);
  cmp("old", "Víc starých stromů", "Méně starých stromů"); cmp("young", "Víc mladých stromů", "Méně mladých stromů");
  cmp("obvMed", "Mohutnější stromy (medián obvodu)", "Slabší stromy (medián obvodu)", v => v == null ? "—" : Math.round(v) + " cm");
  cmp("gone", "Víc zaniklých stromů", "Méně zaniklých stromů"); cmp("frost", "Častější pozdní mrazy", "Méně pozdních mrazů");
  if (diff(S, C, "fruitW")) cmp("fruitW", "Větší plody", "Menší plody", v => v == null ? "—" : fmt1(v) + " g");
  else if (Math.min(S.volN, C.volN) >= 5) cmp("fruitVol", "Větší plody (odhad objemu)", "Menší plody (odhad objemu)", v => fmt1(v) + " cm³"); // z pár stromů by to byla náhoda
  if (Math.min(S.colN, C.colN) >= 5) cmp("col", "Vybarvenější plody (0–10)", "Méně vybarvené plody (0–10)", fmt1);
  cmp("stale", "Víc dlouho neměřených stromů", "Stromy měřené čerstvěji");
  cmp("dens", "Hustší výskyt", "Řidší výskyt", v => v == null ? "—" : Math.round(v) + "/km²");
  if (S.altMed != null && C.altMed != null && Math.abs(S.altMed - C.altMed) >= 40) f.push(`${S.altMed > C.altMed ? "Výš" : "Níž"} položené stromy: medián <b>${Math.round(S.altMed)} m</b> proti ${Math.round(C.altMed)} m (${esc(cName)}).`);
  { const share = (h, k) => { const n = Object.values(h).reduce((a, b) => a + b, 0); return n ? (h[k] || 0) / n : 0; };
    for (const [k, lab] of TYP_GROUPS) if (k && share(S.hab, k) - share(C.hab, k) >= .15) f.push(`Víc stromů typu <b>${esc(lab)}</b>: ${P(share(S.hab, k))} proti ${P(share(C.hab, k))} (${esc(cName)}).`); }
  if (S.fruitN === 0) f.push("U žádného stromu zatím nejsou změřené plody.");
  if (S.siteN < S.live) f.push(`Stanoviště (klima, terén, půda) zjištěno u ${S.siteN} z ${S.live} živých stromů.`);
  return f.slice(0, 7).map(s => `<li>${s}</li>`).join("") || `<li>${noun} se od srovnání výrazně neliší.</li>`;
}

/* ---------- vykreslení ---------- */
const kmed = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
// A = {ts, name, shape?} (zobrazovaná skupina), B = totéž pro srovnání nebo null
// o.noun = „Oblast“ / „Výběr“ (do zjištění), o.zones = graf největších oblastí, o.cmp = HTML nabídky srovnání,
// o.note = poznámka nad čísly, o.extra = [[hodnota, popis]] další souhrnná čísla (bez srovnání)
export function renderProfile(el, A, B, o = {}) {
  const F_ = A.ts, C_ = B ? B.ts : null, cName = B ? B.name : "", lim = ageLimits(), area = !!A.shape;
  const S = stats(F_, A.shape), C = B ? stats(C_, B.shape) : null;
  // souhrnná čísla (malé číslo pod nimi = srovnání)
  const kp = (ts, sh) => { const ob = ts.filter(t => t.obv), al = ts.filter(t => t.alt != null), L_ = ts.filter(live), y = L_.filter(t => ageClass(t) === "young").length;
    return [[ts.length, "stromů"], ...(o.zones ? [[new Set(ts.map(t => t.zone).filter(z => z !== OUTSIDE)).size, "hustých oblastí"]] : []),
      ...(area ? [[sh ? fmt1(sh.areaKm2) + " km²" : "—", "rozloha"], [sh ? Math.round(L_.length / sh.areaKm2) : "—", "stromů/km²"]] : []),
      [ob.length ? Math.round(kmed(ob.map(t => t.obv))) + " cm" : "—", "medián obvodu"], [ob.filter(t => t.obv >= 200).length, "stromů s obvodem ≥ 200 cm"],
      [al.length ? Math.min(...al.map(t => t.alt)) + "–" + Math.max(...al.map(t => t.alt)) + " m" : "—", "rozpětí nadm. výšky"],
      [L_.length ? Math.round(y / L_.length * 100) + " %" : "—", "mladých stromů"], [ts.filter(t => t.photos.length).length, "stromů s fotografií"],
      ...(sc => [[sc.length ? Math.round(sc.reduce((a, b) => a + b, 0) / sc.length) : "—", "průměrná úplnost údajů (0–100)"]])(L_.map(t => scoreOf(t)?.score).filter(v => v != null))]; };
  const kpiHtml = (vs, cs) => vs.map(([v, l], i) => `<div class="kpi"><b>${v}</b><span>${l}</span>${cs ? `<small class="kcmp">${esc(cName)}: ${cs[i][0]}</small>` : ""}</div>`).join("");
  const fk = ts => { const md = k => kmed(ts.map(t => t[k]).filter(v => v != null));
    return [[ts.filter(hasFruit).length, "stromů se změřenými plody"], [md("fruitW") != null ? fmt1(md("fruitW")) + " g" : "—", "medián hmotnosti plodu"],
      [md("fruitWidth") != null ? `${fmt1(md("fruitWidth"))} × ${fmt1(md("fruitLen"))} cm` : "—", "medián šířky × délky"], [md("fruitSugar") != null ? fmt1(md("fruitSugar")) + " °Bx" : "—", "medián cukernatosti"],
      ...(v => [[v != null ? fmt1(v) + " cm³" : "—", "medián objemu plodu (odhad)"]])(kmed(ts.map(volOf).filter(v => v != null))), ...[["col", "medián vybarvení (0–10)"], ["len", "medián výraznosti lenticel (0–10)"]].map(([k, l]) => { const v = kmed(ts.map(t => scaleOf(t, k)).filter(v => v != null)); return [v != null ? fmt1(v) : "—", l]; }), [ts.filter(t => t.ripe).length, "stromů s dobou zrání"]]; };
  const cnt = B ? "Podíl" : "Počet", fig = (k, h, note = "") => `<figure><h3>${h}</h3>${note ? `<p class="note">${note}</p>` : ""}<svg data-c="${k}"></svg></figure>`;
  const rows = ROWS.filter(([, f]) => f(S) !== "—" || (C && f(C) !== "—"));
  el.innerHTML = `
    ${o.note ? `<p class="note">${o.note}</p>` : ""}
    ${o.cmp ? `<div class="over-cmp">${o.cmp}<span class="muted">Histogramy v procentech, srovnání přerušovaně; malé číslo pod ukazatelem = srovnání. Zvýrazněny jsou výrazné rozdíly (o čtvrtinu, u rozměrů plodů o 10 %, u podílů o 8 procentních bodů, u protažení a zúžení o 0,05, u vybarvení a lenticel o 1 bod).</span></div>` : ""}
    <section class="pf" data-pane="sum"><div class="kpis p-kpis">${kpiHtml(kp(F_, A.shape), C_ && kp(C_, B.shape))}${(o.extra || []).map(([v, l]) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`).join("")}</div>
    ${B ? `<ul class="ins-find p-find">${findings(S, C, cName, o.noun || "Výběr")}</ul>` : ""}
    <details class="p-ind"${el._indOpen ?? o.indOpen ?? !!B ? " open" : ""}><summary><h3>Ukazatele</h3><span class="muted">${rows.length} ukazatelů<i class="p-more"> – rozbalte</i></span></summary>
      <div class="z-tblwrap"><table class="tbl ins-tbl z-tbl"><tr><th></th><th class="num">${esc(A.name)}</th>${B ? `<th class="num">${esc(cName)}</th>` : ""}</tr>
      ${rows.map(([l, f, k, good]) => { const d = B && k ? diff(S, C, k) : 0, cls = !d ? "" : good ? (d === good ? " z-good" : " z-bad") : " z-diff";
        return `<tr><td>${l}</td><td class="num${cls}">${f(S)}${d ? (d > 0 ? " ▲" : " ▼") : ""}</td>${B ? `<td class="num muted">${f(C)}</td>` : ""}</tr>`; }).join("")}</table></div>
      <p class="note muted">Mladé &lt; ${lim.young} cm, staré ≥ ${lim.old} cm (nastavení v Poznatcích). Podíly a mediány počítány ze živých stromů.</p></details></section>
    <section class="pf" data-pane="trees"><div class="charts">
      ${fig("obv", "Obvod kmene", `${cnt} stromů podle posledního změřeného obvodu (u vícekmenů ekvivalentní obvod), třídy po 25 cm.`)}
      ${fig("alt", "Nadmořská výška", `${cnt} stromů podle nadmořské výšky, třídy po 25 m.`)}
      ${fig("scat", "Nadmořská výška × obvod", `Každý bod je strom, barva = typ stanoviště${B ? ", srovnání šedě" : ""}. Kliknutím otevřete detail.`)}
      ${fig("top", "Nejmohutnější stromy", "15 stromů s největším obvodem kmene.")}
      ${o.zones ? fig("zones", "Největší husté oblasti", "Oblasti s nejvíce stromy. Kliknutím otevřete detail oblasti.") : ""}
      ${fig("age", "Věková skladba", "Podle posledního obvodu (hranice nastavíte v Poznatcích).")}
      ${fig("hab", "Typ stanoviště", "Hlavní typ podle metodiky Z. Špíška.")}
      ${fig("grow", "Přírůstek obvodu", "Stromy měřené opakovaně (odstup ≥ 3 roky): průměrný roční přírůstek obvodu vs. obvod při posledním měření.")}
    </div></section>
    <section class="pf" data-pane="fruit"><h3>Plody</h3>
    <p class="note">Průměr za strom ze všech pozorování plodů (vážený počtem plodů). Najetím myší na sloupec zobrazíte počet a příklady stromů.${catLeft() ? ` Vybarvení a lenticely se ještě počítají z fotek (zbývá ${catLeft()}), grafy se pak doplní.` : ""}</p>
    <div class="kpis p-fruit">${kpiHtml(fk(F_), C_ && fk(C_))}</div>
    <div class="charts">
      ${fig("fwid", "Šířka plodu")}${fig("flen", "Délka plodu")}${fig("fw", "Hmotnost plodu")}
      ${fig("fvol", "Objem plodu (odhad)", "Obrys plodu z fotky otočený kolem osy stopka–kalich; kde je jen šířka a délka, jako elipsoid.")}${fig("fsize", "Kategorie velikosti", `Podle hmotnosti, a kde chybí, podle objemu: malé pod ${SIZE_LIMITS.small}, velké od ${SIZE_LIMITS.large} g (cm³). Jen stromy s údajem.`)}
      ${fig("felong", "Protažení plodu", "Délka ÷ šířka: 1 = stejně dlouhý jako široký, víc = protáhlý.")}${fig("ftaper", "Zúžení plodu", "Šířka u stopky ÷ šířka u kalichu: pod 1 = ke stopce užší. Jen plody změřené z fotky.")}
      ${fig("fshape", "Tvar plodu", "Podle rozměrů změřených z fotek, jinak zapsaný ručně. Jen stromy s údajem.")}
      ${fig("fcol", "Vybarvení plodů", "0 = zelenožluté, kolem 4 meruňkové, od 6 červené líčko, 10 = celé červené. Počítá se samo z fotek.")}${fig("flent", "Výraznost lenticel", "0 = hladké plody, 10 = husté a kontrastní tečky. Počítá se samo z fotek.")}
      ${fig("fsug", "Cukernatost")}${fig("fripe", "Začátek zrání", "Po třetinách měsíce (zač. / pol. / kon.).")}
    </div></section>`;
  el.querySelector("details.p-ind").addEventListener("toggle", e => { el._indOpen = e.target.open; });
  const $c = k => el.querySelector(`svg[data-c="${k}"]`);
  const altAll = app.trees.map(t => t.alt).filter(v => v != null), aMin = Math.min(...altAll), aMax = Math.max(aMin + 1, ...altAll);
  const ob = F_.filter(t => t.obv), al = F_.filter(t => t.alt != null), co = B ? { cmpName: cName } : {};
  histogram($c("obv"), ob.map(t => [t.obv, t]), 25, 0, 400, v => ramp(R_OBV, v / OBV_MAX), "cm", B ? { ...co, cmp: C_.map(t => t.obv).filter(Boolean) } : {});
  histogram($c("alt"), al.map(t => [t.alt, t]), 25, 125, 500, v => ramp(R_ALT, (v - aMin) / (aMax - aMin)), "m", B ? { ...co, cmp: C_.map(t => t.alt).filter(v => v != null) } : {});
  const inA = new Set(F_.map(t => t.id)), faint = get => B ? C_.filter(t => !inA.has(t.id)).map(get).filter(Boolean) : [];
  const sc = $c("scat"); scatter(sc, [...faint(t => t.obv && t.alt != null ? { faint: true, x: t.alt, y: t.obv } : null), ...F_.filter(t => t.obv && t.alt != null).map(t => ({ id: t.id, x: t.alt, y: t.obv, c: TYP_COL[t.tg], tip: `<b>${esc(t.invLbl)} · ${esc(t.short)}</b><br>${t.alt} m n. m. · ${obvStr(t)}<br>typ: ${esc(t.typ || "neuvedeno")}` }))], [125, 500], [0, 400], "nadmořská výška (m n. m.)", "obvod kmene (cm)", 50, 50);
  sc.insertAdjacentHTML("beforebegin", `<div class="lg">${legendRow(TYP_GROUPS.map(g => [g[1], g[2]]))}</div>`);
  hbars($c("top"), [...ob].sort((a, b) => b.obv - a.obv).slice(0, 15).map(t => ({ key: t.id, v: t.obv, label: `${t.invLbl} · ${t.short}`, t, tip: `<b>${esc(t.short)}</b><br>${obvStr(t)}${t.obvYear ? " (" + t.obvYear + ")" : ""}<br>${t.alt ?? "?"} m n. m.` })), v => Math.round(v) + " cm", it => ramp(R_OBV, it.v / OBV_MAX), "data-sel");
  if (o.zones) { const g = {}; F_.forEach(t => { if (t.zone !== OUTSIDE) g[t.zone] = (g[t.zone] || 0) + 1; });
    hbars($c("zones"), Object.entries(g).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([a, n]) => ({ key: a, v: n, label: a, tip: `<b>${esc(a)}</b><br>${n} stromů<br><span style="opacity:.75">kliknutím otevřete detail oblasti</span>` })), v => v, () => "#4f6b2c", "data-area"); }
  const hcnt = (ts, f) => { const r = {}; ts.forEach(t => { const k = f(t); r[k] = (r[k] || 0) + 1; }); return r; };
  const AGE = [["young", `mladé (< ${lim.young} cm)`, "#7fb069"], ["mature", "střední", "#d9a441"], ["old", `staré (≥ ${lim.old} cm)`, "#9b4a1f"], ["unknown", "bez obvodu", "#d6d0c4"], ["gone", "zaniklé", "#8c8c8c"]];
  const pc = (n, ts) => ts.length ? Math.round(n / ts.length * 100) + " %" : "";
  const bars = (k, keys, f, known) => { const F = known ? F_.filter(f) : F_, C = B && (known ? C_.filter(f) : C_), h = hcnt(F, f), hC = C && hcnt(C, f); // known = jen stromy, u kterých je údaj
    hbars($c(k), keys.map(([key, l, c]) => ({ key: key || "-", v: h[key] || 0, label: l, c, cv: hC ? hC[key] || 0 : null, tip: `<b>${esc(l)}</b><br>${h[key] || 0} stromů (${pc(h[key] || 0, F)})${hC ? `<br>${esc(cName)}: ${hC[key] || 0} (${pc(hC[key] || 0, C)})` : ""}` })),
      (v, it) => `${v}${F.length ? ` (${pc(v, F)})` : ""}${it && it.cv != null && C.length ? ` · ${pc(it.cv, C)}` : ""}`, it => it.c, "data-k"); };
  bars("age", AGE, ageClass); bars("hab", TYP_GROUPS.filter(([k]) => k !== "V").map(([k, l, c]) => [k, l, c]), t => t.tg || "");
  scatter($c("grow"), [...faint(t => t.growth != null ? { faint: true, x: t.obv, y: t.growth } : null), ...F_.filter(t => t.growth != null).map(t => ({ id: t.id, x: t.obv, y: t.growth, c: TYP_COL[t.tg], tip: `<b>${esc(t.short)}</b><br>${t.meas.filter(m => m.eq).map(m => `${m.year || "?"}: ${esc(circText(m))} cm`).join("<br>")}<br>přírůstek ${fmt1(t.growth)} cm/rok` }))], [0, 400], [-2, 6], "obvod při posledním měření (cm)", "přírůstek obvodu (cm/rok)", 50, 1);
  const fh = (k, get, step, unit, axis, col, opts = {}) => { const v = F_.map(t => [get(t), t]).filter(([x]) => x != null && isFinite(x)), cv = B ? C_.map(get).filter(x => x != null && isFinite(x)) : null, xs = [...v.map(([x]) => x), ...(cv || [])];
    const lo = xs.length ? Math.floor(Math.min(...xs) / step) * step : 0, hi = xs.length ? Math.floor(Math.max(...xs) / step) * step + step : step;
    histogram($c(k), v, step, lo, hi, typeof col === "function" ? col : () => col, unit, { axis, ...opts, ...(B ? { cmp: cv, cmpName: cName } : {}) }); };
  fh("fwid", t => t.fruitWidth, .25, "cm", "šířka plodu (cm)", "#c98a3a"); fh("flen", t => t.fruitLen, .25, "cm", "délka plodu (cm)", "#b8742c");
  fh("fw", t => t.fruitW, 2, "g", "hmotnost plodu (g)", "#a0522d"); fh("fsug", t => t.fruitSugar, 1, "°Bx", "cukernatost (°Bx)", "#c4a233");
  const volCol = v => ramp(R_VOL, (v - VOL_MIN) / (VOL_MAX - VOL_MIN));
  fh("fvol", volOf, 2, "cm³", "objem plodu (cm³)", volCol);
  fh("felong", t => t.fruitElong, .05, "", "délka ÷ šířka", "#8f6b3a"); fh("ftaper", t => t.fruitTaper, .05, "", "šířka u stopky ÷ u kalichu", "#6d7f8f");
  bars("fsize", [["malé", VOL_MIN + 1], ["střední", 9], ["velké", VOL_MAX - 1]].map(([k, v]) => [k, k, volCol(v)]), t => t.sizeCat?.cat, true);
  bars("fshape", FRUIT_PROPS.shape.opts.map((k, i) => [k, k, ["#a0703a", "#c98a3a", "#7a8f3c", "#9a937f"][i % 4]]), t => t.fp.shape, true);
  for (const [k, id, axis] of [["col", "fcol", "vybarvení (0–10)"], ["len", "flent", "výraznost lenticel (0–10)"]]) { const get = t => { const c = SCALES[k].val(t); return c ? +SCALES[k].num(c.m) : null; }; // sloupec = celý bod, stejně zaokrouhlený jako v detailu
    histogram($c(id), F_.map(t => [get(t), t]).filter(([v]) => v != null), 1, 0, 11, v => ramp(SCALES[k].ramp, (v - .5) / 10), "", { axis, cat: true, ...(B ? { cmp: C_.map(get).filter(v => v != null), cmpName: cName } : {}) }); }
  fh("fripe", t => t.ripe ? t.ripe.from : null, 1, "", "začátek zrání", "#7a8f3c", { cat: true, lab: ripeLabel1 });
}
