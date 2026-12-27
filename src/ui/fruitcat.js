// Kategorie plodů podle barvy, vybarvení a výraznost lenticel: počítá se samo z fotek plodů, na pozadí a v tomto počítači (nic se nikam neposílá a do složky katalogu se nic nezapisuje).
// Pro každou fotku se v mezipaměti prohlížeče pamatují příznaky plodů spolu s časem změny a velikostí souboru a verzí modelů. Kategorie stromu se z nich skládá vždy znovu,
// takže platí i po přidání, smazání, přesunu nebo změně druhu fotky; soubor, který se změnil, nebo novější modely spustí výpočet znovu.
import CODE from "worker:./category-worker.js";
import { app, esc, ramp, percentile, pctHtml } from "./util.js";
import { densityPts, densityLine, densityTop, fruitTick, AREA_TITLE } from "./density.js";
import { FEW_FRUITS } from "../core/model.js";
import { idbCache } from "../core/idb.js";
import { VERSION } from "../core/category-fruits.js";
import { CATEGORIES, SURE, categoryOf, colourOf, colourStat, lenticelsOf, toTen, lentWord } from "../core/category-model.js";
const FULL_MS = 10 * 60000; // jak často se u všech fotek ověří, že se jejich soubor nezměnil
let repo = null, cache = null, feats = new Map(), memo = new WeakMap(), running = false, again = false, lastFull = 0, broken = false, left = 0, gone = new Set(); // gone = fotky, jejichž soubor ve složce (zatím) není
const fruitPhotos = t => t.photos.filter(p => p.kind === "fruit");

// strom → null (bez fotek plodů) | { wait: kolik fotek zbývá, photos, category?, conf, sure, lent, used }; category chybí, když se ještě nic nespočítalo nebo na fotkách není použitelný plod
export function fruitCat(t) {
  const ph = fruitPhotos(t).filter(p => !gone.has(p.file)); if (!ph.length) return null;
  const known = ph.map(p => feats.get(p.file)).filter(Boolean), m = memo.get(t); if (m && m.n === ph.length && m.known.length === known.length && m.known.every((k, i) => k === known[i])) return m.out;
  const F = known.flatMap(k => k.F), r = F.length ? categoryOf(F) : null, X = ph.flatMap(p => (feats.get(p.file)?.F || []).map(x => ({ x, p: p.id, d: p.date ? String(p.date).slice(0, 10) : "" })));
  const out = { col: r && colourOf(X), len: r && lenticelsOf(X), photos: ph.length, wait: ph.length - known.length, ...(r ? { ...r, sure: r.conf >= SURE } : {}) };
  memo.set(t, { n: ph.length, known, out }); return out;
}
// hodnota pro filtr, řazení a tabulku; dokud nejsou hotové všechny fotky stromu, kategorie se neukazuje
export const catName = t => { const c = fruitCat(t); return c && !c.wait && c.category || null; };
const catSure = t => catName(t) ? fruitCat(t).sure ? "sure" : "unsure" : null;
const pct = v => `${Math.round(v * 100)} %`, from = c => `Určeno samo z ${c.photos === 1 ? "1 fotky" : `${c.photos} fotek`} (${c.used} ${c.used === 1 ? "plod" : c.used < 5 ? "plody" : "plodů"}).`;
// kategorie i s přívlastkem podle lenticel, např. „Červené líčko s výraznými lenticelami“
export const catFull = t => [catName(t), lentWord(lentVal(t)?.m)].filter(Boolean).join(" ");
export function catHtml(t) {
  const c = fruitCat(t); if (!c) return "";
  if (c.wait) return `<span class="muted">${broken ? "v tomto prohlížeči nejde spočítat" : "počítá se z fotek…"}</span>`;
  if (!c.category) return `<span class="muted">z fotek nejde určit</span>`;
  return `<span title="${esc(`${from(c)} ${CATEGORIES.map((k, i) => `${k} ${pct(c.p[i])}`).join(", ")}`)}">${esc(catFull(t))}</span>`;
}
// Dvě stupnice, každý plod zvlášť: vybarvení (col) a výraznost lenticel (len). Uvnitř se obě počítají 0–100, ukazují se jen 0–10 (num, max), barva je z přesné hodnoty. Rozložení je ze všech fotek dohromady, datum je v popisku tečky.
export const colourVal = t => catName(t) ? fruitCat(t).col : null, lentVal = t => catName(t) ? fruitCat(t).len : null;
const nPl = n => `${n} ${n === 1 ? "plod" : n < 5 ? "plody" : "plodů"}`, END = " Odhad z fotek. Za ± je směrodatná odchylka mezi plody.";
export const SCALES = {
  col: { name: "Vybarvení", val: colourVal, num: toTen, max: 10, // barvy po pětinách stupnice: odstín jako medián slupky skutečných plodů s tímto vybarvením, jen sytější
    ramp: [[206, 210, 92], [226, 200, 92], [238, 174, 92], [228, 130, 80], [208, 78, 62], [184, 30, 50]], ticks: [[0, "zelenožlutá", "start"], [40, "meruňková", "middle"], [100, "červená", "end"]],
    title: "Jak výrazné barvy plod dosahuje a jak velkou část slupky pokrývá: do 2 = zelenožlutý, kolem 4 = meruňkový, od 6 převažuje červené líčko, 10 = celý červený; plod s líčkem je podle velikosti líčka mezi základní barvou a červenou. Přezrálé a zjevně nezralé plody se nepočítají." + END,
    tip: f => `, červená na ${Math.round(f.red * 100)} % slupky`, why: "Zralost a světlo posunou celou fotku." },
  len: { name: "Lenticely", val: lentVal, num: toTen, max: 10, plain: true, // plain = v detailu a tabulce bez barev (barva by vypadala jako barva plodu); ramp je jen pro body v mapě
    ramp: [[236, 229, 212], [196, 164, 128], [138, 94, 78], [78, 40, 58]], ticks: [[0, "nezřetelné", "start"], [100, "výrazné", "end"]],
    title: "Jak výrazné jsou lenticely (tečky na slupce): 0 = hladký plod nebo sotva znatelné tečky, 10 = husté a kontrastní. Rozmazaná nebo vzdálená fotka hodnotu snižuje. Přezrálé plody se nepočítají." + END,
    tip: () => "", why: "Ostrost a světlo posunou celou fotku." },
};
// barevný vzorek podle stupnice, vedle čísla
export const scaleSw = (k, m) => SCALES[k].plain ? "" : `<i class="col-sw" style="background:${ramp(SCALES[k].ramp, m / 100)}"></i>`;
const fewTag = why => why ? ` <span class="tl-rough" title="${why}">orientační</span>` : "";
const scoreHtml = (k, c, of = "") => `${scaleSw(k, c.m)}<b title="${SCALES[k].title}">${SCALES[k].num(c.m)}</b>${of}${c.sd == null ? "" : ` <span class="sc-sd">± ${SCALES[k].num(c.sd) || "&lt; 1"}</span>`}`;
const day = d => !d ? "bez data" : /^\d{4}-\d\d-\d\d$/.test(d) ? new Date(d).toLocaleDateString("cs-CZ") : d;
const colLeft = n => n ? `<div class="muted tl-m">vynecháno: ${nPl(n)}, nejspíš ${n === 1 ? "nezralý" : n < 5 ? "nezralé" : "nezralých"}</div>` : "";
// tečky na stupnici: co by se překrývalo, jde o řádek výš, nejvýš do pěti řádků → P: [{ f, x, r: řádek }], h: výška
function swarm(F, xOf) {
  const ends = [], P = F.map(f => ({ f, x: xOf(f) })).sort((a, b) => a.x - b.x).map(p => { let r = ends.findIndex(e => p.x - e >= 8); if (r < 0) r = ends.length < 5 ? ends.length : ends.indexOf(Math.min(...ends)); ends[r] = p.x; return { ...p, r }; });
  return { P, h: ends.length * 9 + 6 };
}
// osa stupnice: barevný pruh, bez barev jen čára
const axis = (S, X, y) => S.plain ? `<line x1="${X(0)}" x2="${X(100)}" y1="${y}" y2="${y}"/>` : Array.from({ length: 34 }, (_, i) => `<rect x="${X(i * 100 / 34)}" y="${y}" width="7.4" height="4" fill="${ramp(S.ramp, (i + .5) / 34)}"/>`).join("");
// všechny plody na jedné stupnici (stejně široké jako délky plodů)
function colStrip(k, F, m) {
  const S = SCALES[k], X = v => 8 + v * 2.44, { P, h } = swarm(F, f => X(f.s));
  return `<svg class="fl fcol" width="260" height="${h + 24}" viewBox="0 0 260 ${h + 24}" role="img" aria-label="${S.name} jednotlivých plodů">${axis(S, X, h + 4)}
    ${S.ticks.map(([v, l, a]) => `<text x="${X(v)}" y="${h + 20}" style="text-anchor:${a}">${l}</text>`).join("")}<line class="fl-m" x1="${X(m)}" x2="${X(m)}" y1="0" y2="${h + 8}"/>
    ${P.map(({ f, x, r }) => `<circle cx="${x.toFixed(1)}" cy="${h - 4 - r * 9}" r="4.5"${S.plain ? "" : ` style="fill:${ramp(S.ramp, f.s / 100)}"`}><title>${esc(day(f.d))}: ${S.num(f.s)}${S.tip(f)}</title></circle>`).join("")}</svg>`;
}
// Přehled: stejně jako délka plodů. Šedě křivka katalogu, plocha = plody stromu (od FEW_FRUITS plodů), čárka pod stupnicí = jeden plod. Lenticely mají plochu oranžovou, vybarvení v barvách stupnice (barva v místě = vybarvení plodů s tímto skóre).
function scaleDensity(k, t, c) {
  const S = SCALES[k], X = v => 8 + v * 2.44, B = 56, H = 38, all = app.trees.filter(x => !x.archived || x.id === t.id).map(x => S.val(x)?.m).filter(v => v != null).sort((a, b) => a - b), V = all.length < 10 ? null : all, L = c.fruits.map(f => f.s).sort((a, b) => a - b), own = L.length >= FEW_FRUITS, top = densityTop([V, own && L], 0, 100, true), dark = S.ramp.map(c => c.map(v => v * .82)); // čárky o něco tmavší, ať je vidět i žlutá
  return `<svg class="fl fden" width="260" height="${B + (S.plain ? 28 : 32)}" viewBox="0 0 260 ${B + (S.plain ? 28 : 32)}" role="img" aria-label="${S.name}: tento strom ${S.num(c.m)} z ${S.max}${V ? `, křivka: ${V.length} stromů katalogu` : ""}"><title>${V ? `Šedá křivka: průměry u ${V.length} stromů katalogu, čárkovaně jejich průměr. ` : ""}${S.plain ? "Oranžově tento strom" : "Tento strom"}: ${own ? "plocha = rozložení jednotlivých plodů, " : ""}${S.plain ? "" : "oranžová "}svislá čára = průměr, krátké čárky = jednotlivé plody. ${own ? AREA_TITLE : `Rozložení se kreslí až od ${FEW_FRUITS} plodů.`}</title>
    ${own && !S.plain ? `<defs><linearGradient id="fcg-${k}" gradientUnits="userSpaceOnUse" x1="${X(0)}" x2="${X(100)}" y1="0" y2="0">${S.ramp.map((c, i) => `<stop offset="${i / (S.ramp.length - 1)}" stop-color="rgb(${c})"/>`).join("")}</linearGradient></defs>` : ""}${own ? `<polygon class="fd-own"${S.plain ? "" : ` style="fill:url(#fcg-${k});fill-opacity:.8"`} points="${X(0)},${B} ${densityPts(L, 0, 100, X, B, H, top, true)} ${X(100)},${B}"/>` : ""}${axis(S, X, B)}${S.ticks.map(([v, l, a]) => `<text x="${X(v)}" y="${B + (S.plain ? 24 : 28)}" style="text-anchor:${a}">${l}</text>`).join("")}
    ${V ? densityLine(V, 0, 100, X, B, H, top, S.num, true) : ""}${S.plain ? "" : `<line x1="${X(c.m).toFixed(1)}" x2="${X(c.m).toFixed(1)}" y1="13" y2="${B}" style="stroke:#fffdf8;stroke-width:4.5"/>`}<line class="fl-m" x1="${X(c.m).toFixed(1)}" x2="${X(c.m).toFixed(1)}" y1="14" y2="${B}"/>${c.fruits.map(f => fruitTick(X(f.s), S.plain ? B : B + 4, `${day(f.d)}: ${S.num(f.s)}${S.tip(f)}`, S.plain ? "" : ramp(dark, f.s / 100))).join("")}</svg>`;
}
// Přehled: oddíl Vzhled, v něm obě stupnice za celý strom. Počet plodů a fotek je v nadpisu oddílu; u stupnice jen tehdy, když se liší (u vybarvení se vynechávají nezralé plody).
export function scalesHtml(t) {
  const L = Object.entries(SCALES).map(([k, S]) => ({ k, S, c: S.val(t) })).filter(x => x.c); if (!L.length) return "";
  const cnt = c => { const np = new Set(c.fruits.map(f => f.p)).size; return `${nPl(c.n)}, ${np} ${np < 5 ? "fotografie" : "fotografií"}`; }, few = c => c.n < FEW_FRUITS || new Set(c.fruits.map(f => f.d).filter(Boolean)).size < 2;
  const main = L.reduce((a, x) => x.c.n > a.c.n ? x : a).c, tag = why => fewTag(`Orientační: jeden den focení nebo méně než ${FEW_FRUITS} plodů. ${why}`);
  return `<div class="fsum"><div class="fs"><div class="fs-h"><b>Vzhled</b> <span class="muted">${cnt(main)}</span>${few(main) ? tag("Zralost, světlo a ostrost posunou celou fotku.") : ""}</div>${L.map(({ k, S, c }) => `<div class="fs-sub" data-s="${k}"><div class="fg-t fs-l">${S.name}${cnt(c) !== cnt(main) ? ` <span class="muted">· ${cnt(c)}</span>` : ""}${few(c) && !few(main) ? tag(S.why) : ""}</div>
    <div class="sc-big">${scoreHtml(k, c, `<span class="sc-of">/${S.max}</span>`)}${pctHtml(percentile(t, x => S.val(x)?.m))}</div>
    ${scaleDensity(k, t, c)}</div>`).join("")}</div></div>`;
}
// Obě stupnice z jedné fotky pro časovou osu pozorování. Které plody se vynechají jako nezralé, rozhodují všechny fotky stromu, aby čísla seděla s Přehledem.
// scalePhotos = fotky plodů, u kterých se mají ukázat (i ty, které se teprve počítají); fotky bez použitelného plodu ne
const ofPhoto = (t, id, k) => { const c = fruitCat(t)?.[k], F = c ? c.fruits.filter(f => f.p === id) : [], left = c?.unripe ? c.unripe.filter(f => f.p === id).length : 0; return F.length || left ? { ...(F.length ? colourStat(F) : { n: 0 }), left } : null; };
export const scalePhotos = t => fruitPhotos(t).filter(p => !gone.has(p.file) && (feats.has(p.file) ? ofPhoto(t, p.id, "len") : !broken));
function photoScaleHtml(t, id, k) {
  const p = t.photos.find(p => p.id === id); if (!p) return ""; if (!feats.has(p.file)) return `<span class="muted">${broken ? "v tomto prohlížeči nejde spočítat" : "počítá se z fotky…"}</span>`;
  const c = ofPhoto(t, id, k); if (!c) return `<span class="muted">z fotky nejde určit</span>`;
  return `${c.n ? `${scoreHtml(k, c)} <span class="muted">${nPl(c.n)}</span>${fewTag(c.n < FEW_FRUITS ? `Orientační: méně než ${FEW_FRUITS} plodů` : "")}` + colStrip(k, c.fruits, c.m) : ""}${colLeft(c.left)}`;
}
// části pozorování [nadpis, obsah]; po dopočítání se obsah vymění na místě (refresh)
export const photoScales = (t, id) => Object.entries(SCALES).map(([k, S]) => [S.name, `<div class="tl-col" data-fscale="${k}:${id}">${photoScaleHtml(t, id, k)}</div>`]);
// číslo se vzorkem do tabulky
export const scaleCell = (t, k) => { const c = SCALES[k].val(t); return c ? scaleSw(k, c.m) + SCALES[k].num(c.m) : ""; };
export const catCell = t => { const n = catName(t); const w = n && lentWord(lentVal(t)?.m); return n ? `${catSure(t) === "sure" ? esc(n) : `<span class="muted" title="Nejisté zařazení">${esc(n)}?</span>`}${w ? ` ${w}` : ""}` : ""; };
export const catLeft = () => broken ? null : left;

export async function initFruitCat(r, folder) {
  const mine = repo = r; const c = idbCache("plody:" + folder); cache = null; feats = new Map(); memo = new WeakMap(); gone = new Set(); lastFull = 0; left = 0;
  const all = await c.all(); if (repo !== mine) return; // mezitím se otevřela jiná složka
  for (const [k, v] of all) if (v.v === VERSION) feats.set(k, v); else c.del(k);
  cache = c; if (feats.size) refresh(true); updateFruitCats();
}
// po každé změně dat a kontrole složky: dopočítá fotky, které chybí nebo jejichž soubor se změnil
export async function updateFruitCats() { // při otevírání jiné složky se čeká na initFruitCat, jinak by se podle nových stromů promazala mezipaměť té předchozí
  if (!cache || broken || repo !== app.repo) return; if (running) { again = true; return; }
  running = true; const mine = repo;
  try { do { again = false; await pass(mine); } while (again && repo === mine && app.repo === mine && !broken); } catch (e) { console.warn("kategorie plodů", e); }
  finally { running = false; if (repo !== mine) updateFruitCats(); }
}
async function pass(mine) {
  const only = window.__fruitCatOnly, T = app.trees.filter(t => !only || only.includes(t.id)).sort((a, b) => (b.id === app.sel) - (a.id === app.sel) || a.archived - b.archived), store = cache, full = Date.now() - lastFull > FULL_MS, jobs = [], used = new Set();
  for (const t of app.trees) for (const p of fruitPhotos(t)) used.add(p.file);
  if (app.trees.length) for (const k of [...feats.keys()]) if (!used.has(k)) { feats.delete(k); store.del(k); }
  for (const t of T) for (const p of fruitPhotos(t)) { const k = feats.get(p.file); if (k && !full) continue;
    let f; try { f = await mine.photoFile(p.file); gone.delete(p.file); } catch (e) { gone.add(p.file); continue; } // soubor se možná ještě synchronizuje, zkusí se při další kontrole složky
    if (repo !== mine) return; if (!k || k.m !== f.lastModified || k.s !== f.size) { if (k) feats.delete(p.file); jobs.push({ file: p.file, id: t.id }); } }
  if (full) lastFull = Date.now(); if (!jobs.length) return;
  left = jobs.length; refresh(true); let shown = Date.now();
  const url = URL.createObjectURL(new Blob([CODE], { type: "text/javascript" })), W = [];
  try { await Promise.all(Array.from({ length: Math.min(jobs.length, (navigator.hardwareConcurrency || 2) >= 8 ? 2 : 1) }, async () => {
    const w = new Worker(url); W.push(w);
    while (jobs.length && repo === mine && !broken && !again) { // nové změny (again) frontu sestaví znovu; otevřený strom má přednost
      const j = jobs.splice(Math.max(0, jobs.findIndex(j => j.id === app.sel)), 1)[0]; let blob; try { blob = await mine.photoFile(j.file); } catch (e) { left--; continue; }
      const m = blob.lastModified, s = blob.size, r = await new Promise(ok => { w.onmessage = e => ok(e.data); w.onerror = e => { e.preventDefault(); ok({ dead: e.message || "vlákno nejde spustit" }); }; w.postMessage({ blob }); });
      if (repo !== mine) return; left--;
      if (r.dead) { broken = true; console.warn("kategorie plodů:", r.dead); break; }
      if (r.err) console.warn(`kategorie plodů: ${j.file}: ${r.err}`);
      const v = { v: VERSION, m, s, F: r.F || [] }; feats.set(j.file, v); store.put(j.file, v); // nečitelná fotka = žádný plod, zkusí se znovu, až se soubor změní
      const all = Date.now() - shown > 15000; if (all) shown = Date.now(); if (all || j.id === app.sel) refresh(all); }
  })); } finally { W.forEach(w => w.terminate()); URL.revokeObjectURL(url); left = 0; }
  if (repo === mine) refresh(true);
}
// jen to, co kategorii ukazuje; detail se celý nepřekresluje, aby uživateli nic nezmizelo pod rukama
function refresh(all) {
  const el = document.getElementById("fcat"), t = app.byId[app.sel]; if (el && t) { el.innerHTML = catHtml(t); const c = document.getElementById("fcol"); if (c) c.innerHTML = scalesHtml(t);
    document.querySelectorAll("#detail [data-fscale]").forEach(e => { const [k, id] = e.dataset.fscale.split(":"); e.innerHTML = photoScaleHtml(t, id, k); }); }
  if (all) app.hooks.fruitCatsChanged?.(); // seznam a tabulka nejvýš jednou za 15 s
}
