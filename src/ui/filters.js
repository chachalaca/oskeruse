// Filtry katalogu: definice kritérií, vyhodnocení, dialog s živými počty, štítky aktivních filtrů a uložené filtry
// (osobní – jen v tomto prohlížeči). Stav filtru je i v adrese (#…&f=…), takže odkaz otevře stejný výběr.
import { app, $, esc, fmt1, plural, modal, toast, TYP_GROUPS } from "./util.js";
import { OUTSIDE } from "../core/clusters.js";
import { siteKey, soilRank } from "../core/site.js";
import { ripeOptions, ripeLabel1, FRUIT_PROPS, poolVolume } from "../core/fruit.js";
import { CATEGORIES } from "../core/category-model.js";
import { catName, catLeft, colourVal, lentVal, SCALES } from "./fruitcat.js";
import { ageClass } from "./insights.js";
import { norm } from "./search.js";
import { hav } from "../core/model.js";
import { scoreOf } from "../core/needs.js";
import { threatOf, priorityOf, LEVELS, CAUSES, OLD_CM } from "../core/threat.js";

// stav: q = hledání, c = { klíč: hodnota }; hodnota: multi {in:[…], not}, range {min, max, not}, bool true/false, near {inv, km}, days {n}
export const FS = { q: "", c: {} };
const NOW_Y = new Date().getFullYear();
const site = t => { const s = t.rec.site; return s && s.key === siteKey(t) ? s : null; };
const ok = v => v && !v.err ? v : null;
const terr = t => ok(site(t)?.terr), clim = t => ok(site(t)?.clim);
const ASP = ["S", "SV", "V", "JV", "J", "JZ", "Z", "SZ"];
const days = iso => iso ? (Date.now() - Date.parse(iso)) / 864e5 : Infinity;
const RIPE = ripeOptions();

// ---------- dopočítané hodnoty ----------
// sousedé: vzdálenost k nejbližší jiné oskeruši a počet do 1 km (km vzdušnou čarou); jen stromy s GPS, bez zaniklých a vyřazených. Přepočte se, když se změní katalog (app.trees je pak nové pole).
let nbOf = null, nb = null;
const standing = t => t.has && !t.archived && !t.st.includes("zaniklá");
function neighbours(t) {
  if (nbOf !== app.trees) {
    nbOf = app.trees; nb = new Map(); const G = app.trees.filter(standing); G.forEach(x => nb.set(x, { d: Infinity, n: 0 }));
    for (let i = 0; i < G.length; i++) for (let j = i + 1; j < G.length; j++) { const d = hav(G[i], G[j]), a = nb.get(G[i]), b = nb.get(G[j]); if (d < a.d) a.d = d; if (d < b.d) b.d = d; if (d <= 1) { a.n++; b.n++; } }
  }
  return nb.get(t) || null;
}
const DIST = [["a", "do 50 m", .05], ["b", "50–200 m", .2], ["c", "200 m – 1 km", 1], ["d", "1–3 km", 3], ["e", "přes 3 km", Infinity]];
// čím strom vyniká: horní desetina stromů, které údaj mají (od 10 stromů); vybarvení a lenticely se dopočítávají z fotek, proto závisí i na počtu zbývajících
const TOP = [["w", "hmotnost", t => t.fruitW], ["v", "objem", t => poolVolume(t.fobs)?.m], ["s", "cukernatost", t => t.fruitSugar], ["e", "protáhlost", t => t.fruitElong], ["c", "vybarvení", t => colourVal(t)?.m], ["l", "lenticely", t => lentVal(t)?.m]];
let topOf = null, topLeft = null, topSet = null;
function topIn(t) {
  if (topOf !== app.trees || topLeft !== catLeft()) {
    topOf = app.trees; topLeft = catLeft(); topSet = new Map();
    for (const [k, , get] of TOP) { const X = app.trees.filter(x => !x.archived).map(x => [x, get(x)]).filter(x => x[1] != null).sort((a, b) => b[1] - a[1]); if (X.length < 10) continue;
      const lim = X[Math.floor(X.length / 10) - 1][1]; X.filter(x => x[1] >= lim).forEach(([x]) => topSet.set(x, [...(topSet.get(x) || []), k])); }
  }
  return topSet.get(t) || null;
}
// co stromu úplně chybí, podle složek Úplnosti údajů s nulou bodů
const MISSING = [["circ", "obvod"], ["ptree", "fotka stromu"], ["pfruit", "fotka plodů"], ["wt", "vážení plodů"], ["sz", "rozměry plodů"], ["seeds", "semena"], ["taste", "chuť plodů"], ["ripe", "doba zrání"]];

// [klíč, popis, skupina, druh, hodnota stromu, volby/jednotka, nápověda, nejmenší krok posuvníku]
// multi: get vrací klíč volby nebo pole klíčů; volby = funkce (stromy) → [[klíč, popis]] nebo pevný seznam
// rok z data ("2025", "2025-09-20", ISO) – 0, když chybí
const yr = d => (d && +String(d).slice(0, 4)) || 0;
const phK = (t, k) => t.photos.filter(p => k === "tree" ? p.kind !== "fruit" && p.kind !== "seed" : p.kind === k);
const r2 = v => v == null ? null : Math.round(v * 100) / 100; // poměry se filtrují tak, jak se zobrazují
const C = [
  ["zone", "Hustá oblast", "Kde", "multi", t => t.zone, ts => opts(ts, t => t.zone, z => z === OUTSIDE ? "~" : z)],
  ["place", "Místo (pole Lokalita)", "Kde", "multi", t => t.area, ts => opts(ts, t => t.area)],
  ["alt", "Nadmořská výška", "Kde", "range", t => t.alt, "m"],
  ["gps", "Má GPS", "Kde", "bool", t => t.has],
  ["acc", "Přesnost GPS", "Kde", "range", t => t.acc, "m", "± metrů"],
  ["view", "Jen v zobrazené části mapy", "Kde", "bool", t => { const b = app.hooks.mapBounds?.(); return !!(b && t.has && b.contains([t.lat, t.lon])); }, null, "Mění se s posunem mapy"],
  ["near", "Blízko stromu", "Kde", "near", null, null, "Strom z katalogu (inv. č. nebo název, jen stromy s GPS) a vzdálenost v km"],
  ["nbd", "Vzdálenost k nejbližší oskeruši", "Kde", "multi", t => { const n = neighbours(t); return n && n.d < Infinity ? DIST.find(x => n.d <= x[2])[0] : null; }, DIST.map(([k, l]) => [k, l]), "Vzdušnou čarou k nejbližšímu jinému stromu katalogu s GPS, bez zaniklých a vyřazených"],
  ["nbn", "Počet oskeruší do 1 km", "Kde", "range", t => neighbours(t)?.n ?? null, "", "Jiné stromy katalogu s GPS vzdušnou čarou do 1 km, bez zaniklých a vyřazených; 0 = osamocený strom"],
  ["obv", "Obvod kmene", "Strom", "range", t => t.obv, "cm"],
  ["h", "Výška stromu", "Strom", "range", t => t.h, "m"],
  ["kor", "Nasazení koruny", "Strom", "range", t => t.kor, "m"],
  ["age", "Věková třída", "Strom", "multi", t => ageClass(t), [["young", "mladé"], ["mature", "střední"], ["old", "staré"], ["unknown", "bez obvodu"], ["gone", "zaniklé"]], "Nenalezené stromy se řadí podle posledního obvodu"],
  ["growth", "Přírůstek obvodu", "Strom", "range", t => t.growth, "cm/rok"],
  ["typ", "Typ stanoviště", "Strom", "multi", t => [t.tg || "", ...(t.hab && t.hab.letters.includes("V") ? ["LV"] : [])], [...TYP_GROUPS.filter(([k]) => k !== "V").map(([k, l]) => [k, l]), ["LV", "LV – lesní výstavek"]], "Výstavek (V) jen jako lesní výstavek LV"],
  ["poly", "Polykormon / vícekmen", "Strom", "bool", t => t.poly === true],
  ["status", "Kategorie", "Strom", "multi", t => t.st, [["památná", "památné"], ["mladá", "mladé (výsadba)"], ["poškozená", "poškozené"], ["zaniklá", "zaniklé"], ["nenalezena", "nenalezené"]]],
  ["old", "Starý strom", "Ohrožení", "bool", t => t.obv >= OLD_CM, null, `Poslední obvod aspoň ${OLD_CM} cm`],
  ["threat", "Stupeň ohrožení", "Ohrožení", "multi", t => { if (!priorityOf(t)) return null; const l = threatOf(t).level; return l == null ? "none" : String(l); }, [["none", "neposouzeno"], ...LEVELS.map(([l], i) => [String(i), l])], "Poslední známý stupeň, i když je hodnocení dlouho neaktualizované"],
  ["thrDue", "Posoudit ohrožení", "Ohrožení", "multi", t => { if (!priorityOf(t)) return null; const T = threatOf(t); return [T.due ? "due" : "ok", ...(T.stale ? ["stale"] : []), ...(T.hints.length ? ["susp"] : [])]; }, [["due", "chybí nebo dlouho neaktualizováno"], ["stale", "dlouho neaktualizováno"], ["susp", "podezření na ohrožení"], ["ok", "aktuální hodnocení"]]],
  ["thrCause", "Příčina ohrožení", "Ohrožení", "multi", t => Object.values(threatOf(t).parts).flatMap(p => p ? p.causes : []), Object.entries(CAUSES).map(([k, c]) => [k, c[1]])],
  ["visit", "Na seznamu k návštěvě", "Strom", "bool", t => !!t.visit],
  ["sub", "Má doplňující název", "Strom", "bool", t => !!t.sub],
  ["archived", "Vyřazené z evidence", "Strom", "bool", t => t.archived, null, "Bez filtru se vyřazené nezobrazují"],
  ["ripe", "Doba zrání", "Plody", "ripe", t => t.ripe],
  ["fw", "Hmotnost plodu", "Plody", "range", t => t.fruitW, "g"],
  ["fwid", "Šířka plodu", "Plody", "range", t => t.fruitWidth, "cm"],
  ["flen", "Délka plodu", "Plody", "range", t => t.fruitLen, "cm"],
  ["fws", "Šířka plodu u stopky", "Plody", "range", t => t.fruitWs, "cm", "Ve čtvrtině délky od stopky; jen plody změřené z fotky"],
  ["fwc", "Šířka plodu u kalichu", "Plody", "range", t => t.fruitWc, "cm", "Ve čtvrtině délky od kalichu; jen plody změřené z fotky"],
  ["felong", "Protažení plodu", "Plody", "range", t => r2(t.fruitElong), "", "Délka ÷ šířka; 1 = stejně dlouhý jako široký, víc = protáhlý", .01],
  ["ftaper", "Zúžení plodu", "Plody", "range", t => r2(t.fruitTaper), "", "Šířka u stopky ÷ šířka u kalichu; pod 1 = ke stopce užší; jen plody změřené z fotky", .01],
  ["fvol", "Objem plodu (odhad)", "Plody", "range", t => poolVolume(t.fobs)?.m, "cm³", "Obrys plodu otočený kolem osy stopka–kalich; kde je jen šířka a délka, jako elipsoid"],
  ["sugar", "Cukernatost", "Plody", "range", t => t.fruitSugar, "°Bx"],
  ["fshape", "Tvar plodu", "Plody", "multi", t => t.fp.shape, FRUIT_PROPS.shape.opts.map(o => [o, o])],
  ["fsizecat", "Kategorie velikosti", "Plody", "multi", t => t.sizeCat?.cat, ["malé", "střední", "velké"].map(o => [o, o]), "Podle hmotnosti plodu, a kde chybí, podle objemu z fotek: malé pod 7, velké od 12 g (cm³)"],
  ["ftop", "Vyniká v", "Plody", "multi", topIn, TOP.map(([k, l]) => [k, l]), "Horní desetina stromů katalogu, u kterých je údaj známý. Porovnává se jen s nimi, ne se všemi stromy."],
  ["fcat", "Kategorie vybarvení", "Plody", "multi", catName, CATEGORIES.map(o => [o, o]), "Podle barvy, počítá se sama z fotek plodů"],
  ["fcol", "Vybarvení plodů (0–10)", "Plody", "range", t => { const c = colourVal(t); return c ? SCALES.col.num(c.m) : null; }, "", "do 2 = zelenožluté, kolem 4 = meruňkové, od 6 červené líčko, 10 = celé červené; průměr plodů z fotek"],
  ["flent", "Výraznost lenticel (0–10)", "Plody", "range", t => { const c = lentVal(t); return c ? SCALES.len.num(c.m) : null; }, "", "0 = hladké plody nebo sotva znatelné tečky, 10 = husté a kontrastní; průměr plodů z fotek"],
  ["fnice", "Pěkné / zajímavé plody", "Plody", "bool", t => t.fp.nice === true],
  ["fseeds", "Množství semen", "Plody", "multi", t => t.fp.seeds, FRUIT_PROPS.seeds.opts.map(o => [o, o])],
  ["ftaste", "Chuť plodů", "Plody", "multi", t => t.fp.taste, FRUIT_PROPS.taste.opts.map(o => [o, o])],
  ["frost", "Pozdní mrazy", "Stanoviště", "range", t => clim(t)?.prob != null ? Math.round(clim(t).prob * 100) : null, "% let", "podíl let s mrazem po 20. 4."],
  ["sun", "Oslunění", "Stanoviště", "range", t => terr(t) ? Math.round(terr(t).sun) : null, "%"],
  ["slope", "Sklon", "Stanoviště", "range", t => terr(t)?.slope, "°"],
  ["aspect", "Expozice", "Stanoviště", "multi", t => { const r = terr(t); return !r ? null : r.slope < 2 ? "rovina" : ASP[Math.round(r.aspect / 45) % 8]; }, [...ASP.map(a => [a, a]), ["rovina", "rovina"]]],
  ["pos", "Poloha ve svahu", "Stanoviště", "multi", t => terr(t)?.pos, ts => opts(ts, t => terr(t)?.pos)],
  ["soil", "Půdní typ", "Stanoviště", "multi", t => ok(site(t)?.soil)?.typ?.split(" ")[0], ts => opts(ts, t => ok(site(t)?.soil)?.typ?.split(" ")[0])],
  ["soilq", "Kvalita půdy", "Stanoviště", "range", t => soilRank(ok(site(t)?.soil)?.typ), "", "1–5 podle půdního typu (hloubka, živiny, vláha), 5 = nejlepší"],
  ["bpej", "Klimatický region (BPEJ)", "Stanoviště", "multi", t => ok(site(t)?.bpej)?.krTxt, ts => opts(ts, t => ok(site(t)?.bpej)?.krTxt)],
  ["geo", "Hornina", "Stanoviště", "multi", t => ok(site(t)?.geo)?.typ, ts => opts(ts, t => ok(site(t)?.geo)?.typ)],
  // pozorování podle druhu: počty a rok posledního záznamu (0 = nikdy / bez data)
  ["score", "Úplnost údajů (0–100)", "Pozorování", "range", t => scoreOf(t)?.score ?? null, "", "jak blízko má strom ke standardům katalogu (poloha, obvod, fotky, plody …); zaniklé se nehodnotí"],
  ["miss", "Co chybí", "Pozorování", "multi", t => { const s = scoreOf(t); return s ? s.parts.filter(p => p.got === 0).map(p => p.k) : null; }, MISSING, "Co u stromu není zapsané vůbec. Plody jen u stromů, u kterých se hodnotí (ne u mladých, tenkých a neplodících); rok bez plodů se počítá jako pozorování. Mladým stromům se neměřený obvod nevytýká, zaniklé se nehodnotí."],
  ["lastAny", "Poslední pozorování čehokoli (rok)", "Pozorování", "range", t => Math.max(0, t.lastYear || 0, ...t.fobs.map(o => yr(o.date)), ...t.photos.map(p => yr(p.date))) || null, "", "měření, plody i fotky (s datem)"],
  ["nmeas", "Počet měření obvodu", "Pozorování", "range", t => t.meas.length, ""],
  ["last", "Naposledy měřen obvod (rok)", "Pozorování", "range", t => t.lastYear || null, "", "neměřené stromy najdete filtrem Počet měření obvodu = 0"],
  ["nfobs", "Počet pozorování plodů", "Pozorování", "range", t => t.fobs.length, ""],
  ["lastF", "Poslední pozorování plodů (rok)", "Pozorování", "range", t => Math.max(0, ...t.fobs.map(o => yr(o.date))) || null, "", "jen datovaná pozorování"],
  ["photo", "Má fotky", "Pozorování", "multi", t => [...new Set(t.photos.map(p => p.kind || "tree"))], [["tree", "strom"], ["fruit", "plody"], ["seed", "semena"]]],
  ["nph", "Počet fotek celkem", "Pozorování", "range", t => t.photos.length, "", "bez fotek = 0"],
  ["lastPT", "Poslední fotka stromu (rok pořízení)", "Pozorování", "range", t => Math.max(0, ...phK(t, "tree").map(p => yr(p.date))) || null, "", "jen fotky s datem pořízení"],
  ["lastPF", "Poslední fotka plodů (rok pořízení)", "Pozorování", "range", t => Math.max(0, ...phK(t, "fruit").map(p => yr(p.date))) || null, "", "jen fotky s datem pořízení"],
  ["upd", "Změněno za posledních", "Záznamy", "days", t => days(t.rec.updated)],
  ["new", "Přidáno za posledních", "Záznamy", "days", t => days(t.rec.created)],
  ["orch", "Ve výsadbě", "Výsadby", "multi", t => app.orchards.filter(o => !o.archived && o.genotypes.some(g => g.tree === t.id)).map(o => o.id), () => app.orchards.filter(o => !o.archived).map(o => [o.id, o.name])],
  ["inorch", "V nějaké výsadbě", "Výsadby", "bool", t => app.orchards.some(o => !o.archived && o.genotypes.some(g => g.tree === t.id))],
];
const BY = Object.fromEntries(C.map(c => [c[0], c]));
const GROUPS = [...new Set(C.map(c => c[2]))];
function opts(ts, get, sortKey) {
  const s = new Map(); ts.forEach(t => { const v = get(t); if (v != null && v !== "") s.set(v, 1); });
  return [...s.keys()].sort((a, b) => (sortKey ? sortKey(a) : a).localeCompare(sortKey ? sortKey(b) : b, "cs")).map(v => [v, v]);
}
const optionsOf = (c, ts) => typeof c[5] === "function" ? c[5](ts) : c[5];

// údaje a názvy jejich hodnot pro souvislost dvou údajů (relate.js)
export const metricDefs = () => C;
export const metricOptions = (k, ts) => optionsOf(BY[k], ts);

/* ---------- vyhodnocení ---------- */
const isActive = (k, v) => { const c = BY[k]; if (!c || v == null) return false;
  if (c[3] === "multi") return !!v.in?.length; if (c[3] === "range" || c[3] === "ripe") return v.min != null || v.max != null;
  if (c[3] === "bool") return v === true || v === false; if (c[3] === "near") return !!v.inv && v.km > 0; if (c[3] === "days") return v.n > 0; return false; };
export const activeKeys = () => Object.keys(FS.c).filter(k => isActive(k, FS.c[k]));
function test(k, v, t) {
  const c = BY[k], kind = c[3];
  if (kind === "multi") { const x = c[4](t), xs = Array.isArray(x) ? x : x == null ? [] : [x]; const hit = xs.some(e => v.in.includes(e)); return v.not ? !hit : hit; }
  if (kind === "range") { const x = c[4](t); const hit = x != null && isFinite(x) && (v.min == null || x >= v.min) && (v.max == null || x <= v.max); return v.not ? !hit : hit; }
  if (kind === "ripe") { const r = t.ripe; const hit = !!r && (v.max == null || r.from <= v.max) && (v.min == null || (r.to ?? r.from) >= v.min); return v.not ? !hit : hit; }
  if (kind === "bool") return !!c[4](t) === v;
  if (kind === "near") { const o = app.trees.find(x => String(x.inv) === String(v.inv) && x.has); return !!(o && t.has && hav(o, t) <= v.km); }
  if (kind === "days") return c[4](t) <= v.n;
  return true;
}
let qMemo = ["", []];
const qWords = () => { if (qMemo[0] !== FS.q) qMemo = [FS.q, FS.q.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\s+/).filter(Boolean)]; return qMemo[1]; };
const qOk = t => !FS.q || qWords().every(w => (t.searchN || t.search).includes(w));
// strom projde, pokud splní hledání, všechna aktivní kritéria a není vyřazený (pokud se vyřazené nefiltrují)
export function passes(t, skip) {
  if (!qOk(t)) return false;
  if (t.archived && !isActive("archived", FS.c.archived) && skip !== "archived") return false;
  for (const k of activeKeys()) if (k !== skip && !test(k, FS.c[k], t)) return false;
  return true;
}
export const anyActive = () => !!FS.q || activeKeys().length > 0;

/* ---------- popis aktivních filtrů (štítky) ---------- */
const nf = v => String(v).replace(".", ",");
function describe(k) {
  const c = BY[k], v = FS.c[k], kind = c[3];
  if (kind === "multi") { const o = Object.fromEntries((optionsOf(c, app.trees) || []).map(([a, b]) => [a, b])); const names = v.in.map(x => o[x] || x); return `${c[1]}${v.not ? " není" : ""}: ${names.length > 2 ? names.slice(0, 2).join(", ") + ` +${names.length - 2}` : names.join(", ")}`; }
  if (kind === "range") { const u = c[5] ? " " + c[5] : ""; const r = v.min != null && v.max != null ? `${nf(v.min)}–${nf(v.max)}${u}` : v.min != null ? `≥ ${nf(v.min)}${u}` : `≤ ${nf(v.max)}${u}`; return `${c[1]}${v.not ? " mimo" : ""} ${r}`; }
  if (kind === "ripe") return `Zrání${v.not ? " mimo" : ""} ${v.min != null ? ripeLabel1(v.min) : "…"} – ${v.max != null ? ripeLabel1(v.max) : "…"}`;
  if (kind === "bool") return v ? c[1] : `${c[1]}: ne`;
  if (kind === "near") { const o = nearTree(v.inv); return `Do ${nf(v.km)} km od stromu ${v.inv}${o ? " " + o.short : ""}`; }
  if (kind === "days") return `${c[1]} ${v.n} dní`;
  return c[1];
}
export function renderChips() {
  const el = $("fChips"); if (!el) return;
  const ks = activeKeys();
  el.innerHTML = ks.map(k => `<button class="achip" data-k="${k}" title="Zrušit tento filtr">${esc(describe(k))} <b>✕</b></button>`).join("");
  el.hidden = !ks.length;
  const n = ks.length; $("fOpen").innerHTML = `⚙︎ Filtry${n ? ` <b class="fbadge">${n}</b>` : ""}`;
}

/* ---------- stav ↔ adresa ---------- */
export function stateToHash() { const s = { q: FS.q || undefined, c: Object.fromEntries(activeKeys().map(k => [k, FS.c[k]])) }; return Object.keys(s.c).length || s.q ? "f=" + encodeURIComponent(JSON.stringify(s)) : ""; }
export function stateFromHash(h) { const m = /(?:^|[#&])f=([^&]+)/.exec(h || ""); if (!m) return false; try { const s = JSON.parse(decodeURIComponent(m[1])); setState(s); return true; } catch (e) { return false; } }
export function setState(s) { FS.q = s.q || ""; FS.c = JSON.parse(JSON.stringify(s.c || {})); if ($("q")) { $("q").value = FS.q; if ($("qClear")) $("qClear").hidden = !FS.q; } }
export const getState = () => JSON.parse(JSON.stringify({ q: FS.q, c: Object.fromEntries(activeKeys().map(k => [k, FS.c[k]])) }));

/* ---------- dialog ---------- */
let dlg = null;
export function openFilters(apply) {
  if (dlg) return;
  const snap = getState();
  const all = app.trees;
  const body = GROUPS.map(g => `<details class="fgrp" open data-g="${esc(g)}"><summary><h4>${esc(g)}</h4><span class="fg-n"></span></summary><div class="fgrid">
    ${C.filter(c => c[2] === g).map(c => critHtml(c, all)).join("")}</div></details>`).join("");
  const m = modal(`<div class="mhead"><h3>Filtry</h3><span class="muted" id="fdCount" style="margin-left:auto;margin-right:12px"></span><button class="btn icon" data-close title="Zavřít">✕</button></div>
    <div class="mbody fdlg"><p class="muted" style="margin:0 0 8px;font-size:12.5px">Seznam i mapa se mění hned. Volby v jednom kritériu platí kterákoli (nebo), různá kritéria všechna (a); „není“ výběr obrátí. Číslo u volby = kolik stromů by přibylo do výběru.</p>${body}</div>
    <div class="mfoot"><button class="btn left" id="fdClear">Zrušit všechny</button><button class="btn" id="fdCancel">Vrátit původní</button><button class="btn primary" data-close>Použít</button></div>`, { wide: true, onClose: () => { dlg = null; } });
  dlg = m; const el = m.el;
  const set = (k, v) => { FS.c[k] = v; apply(); refreshDlg(); };
  let drT = 0; el.querySelectorAll("[data-crit] .dr").forEach(d => drSync(d.closest("[data-crit]")));
  const val = k => FS.c[k] || {};
  el.addEventListener("change", e => {
    const row = e.target.closest("[data-crit]"); if (!row) return; const k = row.dataset.crit, c = BY[k];
    if (e.target.matches(".fnot")) { if (row.querySelector(".dr")) drSync(row); set(k, { ...val(k), not: e.target.checked }); return; }
    if (c[3] === "multi" && e.target.matches("input[type=checkbox][value]")) { const cur = new Set(val(k).in || []); e.target.checked ? cur.add(e.target.value) : cur.delete(e.target.value); set(k, { ...val(k), in: [...cur] }); return; }
    if (c[3] === "bool") { const v = row.querySelector("input:checked")?.value; set(k, v === "1" ? true : v === "0" ? false : null); return; }
  });
  el.addEventListener("input", e => {
    const row = e.target.closest("[data-crit]"); if (!row) return; const k = row.dataset.crit, c = BY[k];
    const num = x => x.value.trim() === "" ? null : +x.value.replace(",", ".");
    if ((c[3] === "range" || c[3] === "ripe") && e.target.type === "range") { const r = drSync(row); clearTimeout(drT); drT = setTimeout(() => set(k, { ...val(k), ...r }), 90); }
    if (c[3] === "near") { if (e.target.matches(".ninv")) nearDraw(row, nearSug(e.target.value)); nearSync(row, k, set); }
    if (c[3] === "days") { set(k, { n: num(row.querySelector("input[type=text]")) }); }
    if (e.target.matches(".fsearch")) { const q = norm(e.target.value.trim()); row.querySelectorAll(".fopt").forEach(o => o.hidden = !!q && !norm(o.textContent).includes(q)); }
  });
  el.addEventListener("mousedown", e => { const it = e.target.closest(".nsug [data-inv]"); if (!it) return; e.preventDefault();
    const row = it.closest("[data-crit]"); row.querySelector(".ninv").value = it.dataset.inv; nearDraw(row, []); nearSync(row, row.dataset.crit, set); row.querySelector(".nkm").focus(); });
  el.addEventListener("keydown", e => { if (!e.target.matches(".ninv")) return; const row = e.target.closest("[data-crit]"), items = [...row.querySelectorAll(".nsug [data-inv]")]; if (!items.length) return;
    let i = items.findIndex(x => x.classList.contains("on"));
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); i = e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length; items.forEach((x, j) => x.classList.toggle("on", j === i)); }
    else if (e.key === "Enter") { e.preventDefault(); const it = items[Math.max(0, i)]; e.target.value = it.dataset.inv; nearDraw(row, []); nearSync(row, row.dataset.crit, set); row.querySelector(".nkm").focus(); }
    else if (e.key === "Escape") { e.stopPropagation(); nearDraw(row, []); } });
  el.addEventListener("focusout", e => { if (e.target.matches?.(".ninv")) setTimeout(() => nearDraw(e.target.closest("[data-crit]"), []), 150); });
  el.addEventListener("click", e => {
    const b = e.target.closest("[data-clr]"); if (!b) return; const k = b.dataset.clr; delete FS.c[k];
    const row = el.querySelector(`[data-crit="${k}"]`); row.outerHTML = critHtml(BY[k], app.trees); const nr = el.querySelector(`[data-crit="${k}"]`); if (nr.querySelector(".dr")) drSync(nr); apply(); refreshDlg();
  });
  el.querySelector("#fdClear").onclick = () => { FS.c = {}; el.querySelectorAll("[data-crit]").forEach(r => r.outerHTML = critHtml(BY[r.dataset.crit], app.trees)); el.querySelectorAll("[data-crit] .dr").forEach(d => drSync(d.closest("[data-crit]"))); apply(); refreshDlg(); };
  el.querySelector("#fdCancel").onclick = () => { setState(snap); apply(); m.close(); };
  refreshDlg();
}
// „Blízko stromu“: jen existující strom s GPS; našeptávač podle inv. č. i názvu
const nearTree = inv => inv ? app.trees.find(x => String(x.inv) === String(inv).trim() && x.has) : null;
function nearSug(q) {
  const n = norm(q.trim()); if (!n) return [];
  return app.trees.filter(t => t.has && t.inv != null && (String(t.inv).startsWith(n) || t.searchN.includes(n)))
    .sort((a, b) => (String(b.inv) === n) - (String(a.inv) === n) || String(b.inv).startsWith(n) - String(a.inv).startsWith(n) || (a.invNum ?? 1e9) - (b.invNum ?? 1e9)).slice(0, 8);
}
function nearSync(row, k, set) {
  const a = row.querySelector(".ninv"), b = row.querySelector(".nkm"), o = nearTree(a.value), km = b.value.trim() === "" ? null : +b.value.replace(",", ".");
  a.classList.toggle("bad", !!a.value.trim() && !o); a.title = a.value.trim() && !o ? "Strom s tímto inv. č. v katalogu není (nebo nemá GPS) – vyberte z nabídky" : "";
  row.querySelector(".nsel").innerHTML = o ? `${esc(o.invLbl)} · ${esc(o.short)}${o.sub ? ` <i>${esc(o.sub)}</i>` : ""}` : a.value.trim() ? `<span class="bad">neexistuje – vyberte z nabídky</span>` : "";
  set(k, { inv: o ? String(o.inv) : "", km });
}
function nearDraw(row, list, idx = -1) {
  const box = row.querySelector(".nsug"); box.hidden = !list.length;
  box.innerHTML = list.map((t, i) => `<div class="ns${i === idx ? " on" : ""}" data-inv="${esc(String(t.inv))}"><b>${esc(t.invLbl)}</b> ${esc(t.short)}${t.sub ? ` <i>${esc(t.sub)}</i>` : ""}</div>`).join("");
}

// dvojitý posuvník: rozsah z dat, krok 1 / 2 / 5 × 10^n (celá čísla aspoň 1), krajní poloha = bez omezení
const NB = 24;
function bounds(c, all) {
  const xs = all.map(c[4]).filter(x => x != null && isFinite(x)); if (!xs.length) return null;
  let mn = Math.min(...xs), mx = Math.max(...xs); if (mx === mn) mx = mn + 1;
  const ints = xs.every(x => Number.isInteger(x)), raw = (mx - mn) / 200, p = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 5, 10].map(m => m * p).find(v => v >= raw); if (ints) step = Math.max(1, Math.round(step)); if (c[7]) step = Math.max(c[7], step);
  const dec = Math.max(0, -Math.floor(Math.log10(step) + 1e-9)), r = v => +v.toFixed(dec);
  return { lo: r(Math.floor(mn / step) * step), hi: r(Math.ceil(mx / step) * step), step, dec };
}
const clampV = (v, b) => Math.min(b.hi, Math.max(b.lo, v));
// popisky, zvýrazněný úsek; vrací {min, max} (null = bez omezení)
function drSync(row) {
  const d = row.querySelector(".dr"); if (!d) return null;
  const lo = +d.dataset.lo, hi = +d.dataset.hi, [a, b] = d.querySelectorAll("input[type=range]"); let x = +a.value, y = +b.value;
  if (x > y) { if (document.activeElement === a) a.value = x = y; else b.value = y = x; }
  const pc = v => (v - lo) / (hi - lo) * 100, s = d.querySelector(".dr-s"); s.style.left = pc(x) + "%"; s.style.width = (pc(y) - pc(x)) + "%";
  // „není“: vybrané jsou stromy mimo úsek – zvýrazní se obě vnější části dráhy
  const not = !!row.querySelector(".fnot")?.checked && (x > lo || y < hi); d.classList.toggle("not", not);
  d.querySelector(".dr-t").style.background = not ? `linear-gradient(90deg, var(--accent) ${pc(x)}%, transparent ${pc(x)}%, transparent ${pc(y)}%, var(--accent) ${pc(y)}%)` : "";
  const rp = !!d.dataset.ripe, lab = v => rp ? RIPE[v][1] : nf(v), [l, , r] = row.querySelectorAll(".dr-v span");
  l.textContent = not ? (x > lo ? `pod ${lab(x)}` : "") : `od ${lab(x > lo ? x : lo)}`; r.textContent = not ? (y < hi ? `nad ${lab(y)}` : "") : `do ${lab(y < hi ? y : hi)}`;
  const min = x > lo ? (rp ? RIPE[x][0] : x) : null, max = y < hi ? (rp ? RIPE[y][0] : y) : null;
  l.classList.toggle("on", x > lo); r.classList.toggle("on", y < hi);
  d.classList.toggle("act", min != null || max != null);
  return { min, max };
}
function critHtml(c, all) {
  const [k, label, , kind, , unit, hint] = c, v = FS.c[k] || {}, on = isActive(k, FS.c[k]);
  const head = `<div class="fc-h"><b>${esc(label)}</b>${hint ? `<span class="muted" title="${esc(hint)}">ⓘ</span>` : ""}<span class="fc-n" data-cnt="${k}"></span>
    ${["multi", "range", "ripe"].includes(kind) ? `<label class="fc-not" title="Obrátit výběr"><input type="checkbox" class="fnot"${v.not ? " checked" : ""}> není</label>` : ""}
    <button class="fc-x" data-clr="${k}" title="Zrušit"${on ? "" : " hidden"}>✕</button></div>`;
  let bd = "";
  if (kind === "multi") { const o = optionsOf(c, all) || []; bd = `${o.length > 14 ? `<input type="search" class="fsearch" placeholder="hledat…">` : ""}<div class="fopts${o.length > 14 ? " long" : ""}">${o.map(([a, b]) => `<label class="fopt"><input type="checkbox" value="${esc(a)}"${(v.in || []).includes(a) ? " checked" : ""}> ${esc(b || "neuvedeno")} <i data-oc="${esc(a)}"></i></label>`).join("") || `<span class="muted">žádné údaje</span>`}</div>`; }
  if (kind === "range") { const b = bounds(c, all);
    bd = !b ? `<span class="muted">zatím žádná data</span>` : `<div class="dr" data-lo="${b.lo}" data-hi="${b.hi}" data-step="${b.step}"><svg class="dr-h" viewBox="0 0 ${NB} 16" preserveAspectRatio="none"></svg><div class="dr-t"></div><div class="dr-s"></div>
      <input type="range" min="${b.lo}" max="${b.hi}" step="${b.step}" value="${clampV(v.min ?? b.lo, b)}" aria-label="${esc(label)} od"><input type="range" min="${b.lo}" max="${b.hi}" step="${b.step}" value="${clampV(v.max ?? b.hi, b)}" aria-label="${esc(label)} do"></div>
      <div class="dr-v"><span></span><span class="muted">${esc(unit || "")}</span><span></span></div>`; }
  if (kind === "ripe") { const ix = id => Math.max(0, RIPE.findIndex(r => r[0] === id)), n = RIPE.length - 1;
    bd = `<div class="dr" data-lo="0" data-hi="${n}" data-step="1" data-ripe="1"><svg class="dr-h" viewBox="0 0 ${NB} 16" preserveAspectRatio="none"></svg><div class="dr-t"></div><div class="dr-s"></div>
      <input type="range" min="0" max="${n}" step="1" value="${v.min != null ? ix(v.min) : 0}" aria-label="${esc(label)} od"><input type="range" min="0" max="${n}" step="1" value="${v.max != null ? ix(v.max) : n}" aria-label="${esc(label)} do"></div>
      <div class="dr-v"><span></span><span></span><span></span></div>`; }
  if (kind === "bool") { const cur = FS.c[k]; bd = `<span class="seg">${[["1", "ano"], ["0", "ne"]].map(([x, l]) => `<label><input type="radio" name="b-${k}" value="${x}"${(x === "1" && cur === true) || (x === "0" && cur === false) ? " checked" : ""}> ${l}</label>`).join("")}</span>`; }
  if (kind === "near") { const o = nearTree(v.inv);
    bd = `<span class="rng"><span class="nq"><input type="text" class="ninv" placeholder="inv. č. nebo název" autocomplete="off" value="${esc(v.inv || "")}"><div class="nsug" hidden></div></span><input type="text" class="nkm" inputmode="decimal" placeholder="km" value="${v.km ?? ""}"> <span class="muted">km</span></span>
      <div class="nsel">${o ? `${esc(o.invLbl)} · ${esc(o.short)}${o.sub ? ` <i>${esc(o.sub)}</i>` : ""}` : ""}</div>`; }
  if (kind === "days") bd = `<span class="rng"><input type="text" inputmode="numeric" placeholder="počet" value="${v.n ?? ""}"></span> <span class="muted">dní</span>`;
  return `<div class="fc${on ? " on" : ""}" data-crit="${k}">${head}<div class="fc-b">${bd}</div></div>`;
}
// počty: kolik stromů projde se zapnutým kritériem (u voleb: kolik stromů má danou volbu, ostatní filtry platí)
function refreshDlg() {
  if (!dlg) return; const el = dlg.el;
  const sel = app.trees.filter(t => passes(t)).length;
  el.querySelector("#fdCount").textContent = `vybráno ${sel} stromů`;
  { const b = el.querySelector("#fdClear"), any = activeKeys().length > 0; b.disabled = !any; b.title = any ? "Zrušit všechny filtry" : "Žádný filtr není nastavený"; }
  for (const c of C) {
    const k = c[0], row = el.querySelector(`[data-crit="${k}"]`); if (!row) continue;
    const on = isActive(k, FS.c[k]); row.classList.toggle("on", on); row.querySelector(".fc-x").hidden = !on;
    const base = app.trees.filter(t => passes(t, k));
    if (c[3] === "multi") {
      const cnt = {}; base.forEach(t => { const x = c[4](t); (Array.isArray(x) ? x : x == null ? [] : [x]).forEach(e => cnt[e] = (cnt[e] || 0) + 1); });
      row.querySelectorAll("[data-oc]").forEach(i => { i.textContent = cnt[i.dataset.oc] || 0; i.parentElement.classList.toggle("zero", !cnt[i.dataset.oc]); });
      row.querySelector(`[data-cnt="${k}"]`).textContent = on ? `${base.filter(t => test(k, FS.c[k], t)).length}` : "";
    } else if (c[3] === "range" || c[3] === "ripe") { const d = row.querySelector(".dr"); if (d) drHist(d, base, c); }
    if (c[3] !== "multi") row.querySelector(`[data-cnt="${k}"]`).textContent = on ? `${base.filter(t => test(k, FS.c[k], t)).length} z ${base.length}` : "";
  }
  el.querySelectorAll(".fgrp").forEach(g => { const n = [...g.querySelectorAll(".fc.on")].length; g.querySelector(".fg-n").textContent = n ? `${n} aktivní` : ""; });
}

// rozložení hodnot stromů (ostatní filtry platí) pod posuvníkem; vybraný úsek tmavší
function drHist(d, base, c) {
  const lo = +d.dataset.lo, hi = +d.dataset.hi, [a, b] = d.querySelectorAll("input[type=range]"), h = new Array(NB).fill(0);
  const get = d.dataset.ripe ? t => { const r = c[4](t); if (!r) return null; const i = RIPE.findIndex(o => o[0] >= r.from); return i < 0 ? RIPE.length - 1 : i; } : c[4];
  base.forEach(t => { const x = get(t); if (x != null && isFinite(x)) h[Math.max(0, Math.min(NB - 1, Math.floor((x - lo) / (hi - lo) * NB)))]++; });
  const m = Math.max(1, ...h), x0 = (+a.value - lo) / (hi - lo) * NB, x1 = (+b.value - lo) / (hi - lo) * NB, not = d.classList.contains("not");
  d.querySelector(".dr-h").innerHTML = h.map((n, i) => n ? `<rect x="${i + .08}" width=".84" y="${16 - Math.max(1.2, n / m * 16)}" height="${Math.max(1.2, n / m * 16)}" class="${(i + 1 > x0 && i < x1) !== not ? "in" : ""}"/>` : "").join("");
}

/* ---------- uložené filtry (osobní, v prohlížeči) ---------- */
const SK = "osk-saved-filters";
const STARTER = [
  { name: "Velké plody (≥ 12 g)", f: { c: { fw: { min: 12 } } }, sort: "obv" },
  { name: "Kandidáti mimo výsadby (plod ≥ 10 g)", f: { c: { fw: { min: 10 }, inorch: false } } },
  { name: "Neměřené 5 a více let", f: { c: { last: { max: NOW_Y - 5 }, archived: false } } },
  { name: "Mohutné stromy (obvod ≥ 200 cm)", f: { c: { obv: { min: 200 } } }, sort: "obv" },
  { name: "Mladé stromy", f: { c: { age: { in: ["young"] } } } },
  { name: "Zaniklé a nenalezené", f: { c: { status: { in: ["zaniklá", "nenalezena"] } } } },
];
export function savedList() { try { const v = JSON.parse(localStorage.getItem(SK) || "null"); if (Array.isArray(v)) return v; } catch (e) {} return STARTER.map(s => ({ ...s })); }
function saveList(arr) { try { localStorage.setItem(SK, JSON.stringify(arr)); } catch (e) { toast("Uložení v prohlížeči se nepodařilo.", "err"); } }
export function defaultSaved() { return savedList().find(s => s.def) || null; }
export function applySaved(s, apply) {
  setState(s.f || {}); if (s.sort && $("sort") && [...$("sort").options].some(o => o.value === s.sort)) { $("sort").value = s.sort; $("sort").dispatchEvent(new Event("change")); } if (s.color && $("colorBy") && [...$("colorBy").options].some(o => o.value === s.color)) $("colorBy").value = s.color;
  apply(true); toast(`Filtr „${esc(s.name)}“`);
}
export function renderSaved(apply) {
  const el = $("fSaved"); if (!el) return;
  const L = savedList();
  el.innerHTML = `<option value="">Uložené filtry…</option>${L.map((s, i) => `<option value="${i}">${s.def ? "★ " : ""}${esc(s.name)}</option>`).join("")}<option value="save">＋ Uložit současný…</option><option value="manage">Spravovat…</option>`;
  el.onchange = () => { const v = el.value; el.value = ""; if (v === "save") saveDialog(apply); else if (v === "manage") manageDialog(apply); else if (v !== "") applySaved(L[+v], apply); };
}
function saveDialog(apply) {
  if (!anyActive()) { toast("Není nastaven žádný filtr."); return; }
  const m = modal(`<div class="mhead"><h3>Uložit filtr</h3><button class="btn icon" data-close>✕</button></div>
    <div class="mbody"><form class="form" id="sf"><label class="full">Název<input name="name" required placeholder="např. Velké plody v Malíči"></label>
      <label class="full chk"><input type="checkbox" name="view"> uložit i řazení seznamu a barvu bodů na mapě</label>
      <label class="full chk"><input type="checkbox" name="def"> otevírat aplikaci s tímto filtrem</label>
      <p class="muted full" style="margin:0;font-size:12px">${esc(activeKeys().map(describe).concat(FS.q ? [`hledání „${FS.q}“`] : []).join(" · "))}</p></form>
      <p class="muted" style="font-size:12px">Uložené filtry jsou jen vaše – zůstávají v tomto prohlížeči.</p></div>
    <div class="mfoot"><button class="btn" data-close>Zrušit</button><button class="btn primary" id="sfOk">Uložit</button></div>`);
  m.el.querySelector("#sfOk").onclick = () => {
    const f = m.el.querySelector("#sf"), name = f.name.value.trim(); if (!name) { toast("Zadejte název.", "err"); return; }
    let L = savedList(); if (f.def.checked) L = L.map(s => ({ ...s, def: false }));
    const item = { name, f: getState(), ...(f.view.checked ? { sort: $("sort").value, color: $("colorBy").value } : {}), ...(f.def.checked ? { def: true } : {}) };
    const i = L.findIndex(s => s.name === name); i >= 0 ? L[i] = item : L.push(item);
    saveList(L); renderSaved(apply); m.close(); toast(`Filtr „${esc(name)}“ uložen.`);
  };
}
function manageDialog(apply) {
  const draw = m => { const L = savedList();
    m.el.querySelector("#mfList").innerHTML = L.map((s, i) => `<tr data-i="${i}"><td><input value="${esc(s.name)}" data-ren></td><td class="muted" style="font-size:11.5px">${esc(Object.keys(s.f?.c || {}).map(k => BY[k]?.[1] || k).join(", "))}</td>
      <td><button class="btn sm" data-def title="Otevírat aplikaci s tímto filtrem">${s.def ? "★" : "☆"}</button> <button class="btn sm" data-upd title="Nahradit současným nastavením">přepsat</button> <button class="btn sm danger" data-del>smazat</button></td></tr>`).join("") || `<tr><td class="muted">Žádné uložené filtry.</td></tr>`; };
  const m = modal(`<div class="mhead"><h3>Uložené filtry</h3><button class="btn icon" data-close>✕</button></div>
    <div class="mbody"><table class="tbl ins-tbl" id="mfList"></table><p class="muted" style="font-size:12px">Jen v tomto prohlížeči. ★ = výchozí filtr při otevření aplikace.</p></div>
    <div class="mfoot"><button class="btn left" id="mfReset">Obnovit výchozí sadu</button><button class="btn primary" data-close>Hotovo</button></div>`, { wide: true, onClose: () => renderSaved(apply) });
  draw(m);
  m.el.addEventListener("change", e => { if (!e.target.matches("[data-ren]")) return; const L = savedList(), i = +e.target.closest("tr").dataset.i; L[i].name = e.target.value.trim() || L[i].name; saveList(L); });
  m.el.addEventListener("click", e => { const tr = e.target.closest("tr[data-i]"); if (!tr) return; let L = savedList(); const i = +tr.dataset.i;
    if (e.target.closest("[data-del]")) L.splice(i, 1);
    else if (e.target.closest("[data-def]")) { const was = L[i].def; L = L.map(s => ({ ...s, def: false })); L[i].def = !was; }
    else if (e.target.closest("[data-upd]")) { L[i] = { ...L[i], f: getState() }; toast("Filtr přepsán současným nastavením."); }
    else return;
    saveList(L); draw(m); });
  m.el.querySelector("#mfReset").onclick = () => { saveList(STARTER.map(s => ({ ...s }))); draw(m); };
}

// stromy, které by prošly jiným (uloženým) filtrem – pro srovnání v Přehledu; aktuální filtr se nemění
export function treesForState(state, trees) {
  const save = { q: FS.q, c: FS.c };
  FS.q = state?.q || ""; FS.c = state?.c || {};
  try { return trees.filter(t => passes(t)); } finally { FS.q = save.q; FS.c = save.c; }
}
