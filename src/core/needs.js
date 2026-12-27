// Potřeby sběru v terénu: odchylky stromu od standardů katalogu → co v telefonu nasbírat a s jakou prioritou.
// Počítač je spočítá z celé historie (needsFor) a pošle v balíčku stromů; telefon je jen odfiltruje podle sezóny
// plodů a podle toho, co už z něj bylo zapsáno (activeNeeds).
//
// Standardy (zatím pevně v kódu): poloha ± 5 m (neuvedená přesnost se bere jako dostatečná) · existence nezpochybněná (zpochybní ji
// stav nenalezený nebo poznámka typu „ověřit v terénu“) · obvod změřený přesně a věrohodně (hlavní je první měření, opakování po 5 letech má nízkou prioritu) (vícekmen po kmenech) · fotka stromu ne starší 5 let ·
// typ stanoviště a vícekmen vyplněné · poškozený strom zkontrolovaný jednou za 3 roky · hmotnost a rozměry plodů
// ze 3 různých let, pokaždé aspoň z 10 plodů · fotka plodů ne starší 5 let a focení aspoň ve 2 různých dnech
// (z fotek se samo počítá vybarvení a lenticely, z rozměrů tvar – ručně se nic z toho nedoplňuje) · doba zrání a plodnost zapsané · rok bez plodů se počítá jako úplný rok plodů (ale aspoň jeden rok se skutečným měřením) ·
// neplodný = nikdy plody a aspoň 2 roky bez plodů za posledních 5 sezón (pak se plody nehodnotí).
import { fruitTraits } from "./fruit.js";
import { siteKey } from "./site.js";

// druh potřeby: a = tlačítka v telefonu, u kterých se ukáže (a kterými se splní), d = "*" → splní ji jakékoli
// pozorování stromu, s = jen v sezóně plodů
export const NEED = {
  exist: { a: ["gone"], d: "*" },
  pos: { a: ["pos"] },
  circ: { a: ["circ"] },
  ptree: { a: ["photo_tree"] },
  dmg: { a: ["photo_tree", "note"] },
  threat: { a: ["threat"] }, // doplňuje threatNeeds (threat.js), do úplnosti se nepočítá
  wt: { a: ["weight"], s: 1 },
  sz: { a: ["size"], s: 1 },
  pfruit: { a: ["photo_fruit"], s: 1 },
  seeds: { a: ["photo_seed"], s: 1 },
  taste: { a: ["note"], s: 1 },
  ripe: { a: ["photo_fruit", "note"], s: 1 },
  yield: { a: ["note", "photo_tree", "nofruit"], s: 1 },
  fcheck: { a: ["nofruit", "photo_fruit", "note"], s: 1 },
};
// hodnoty katalogu, které se z pozorování dají později doplnit (zobrazí se ve formuláři v telefonu)
export const MISS = { typ: "typ stanoviště", poly: "vícekmen (ano / ne)", seeds: "množství semen", taste: "chuť plodů", ripe: "doba zrání", yield: "plodnost" };

const yr = d => (d && +String(d).slice(0, 4)) || 0;
const maxY = a => Math.max(0, ...a);

// t = odvozený strom z katalogu (util.js derive) → [[druh, priorita 1–3, důvod, [chybějící hodnoty]?], …]
export function needsFor(t, now = new Date()) {
  if (t.archived || t.st.includes("zaniklá")) return [];
  const Y = now.getFullYear(), out = [], add = (c, p, w, m) => out.push(m && m.length ? [c, p, w, m] : [c, p, w]);
  const ph = k => t.photos.filter(p => k === "tree" ? p.kind !== "fruit" && p.kind !== "seed" : p.kind === k);
  const lastAny = maxY([...t.meas.map(m => m.year || 0), ...t.fobs.map(o => yr(o.date)), ...t.photos.map(p => yr(p.date))]);
  // nenalezený strom: nejdřív ověřit, jestli ještě stojí
  if (t.st.includes("nenalezena")) { add("exist", 1, "nenalezený strom"); return out; }
  { const d = existDoubt(t); if (d) add("exist", 1, `poznámka: „…${d}…“`); }

  // poloha: jen přesnost; fotka vyfocená daleko od stromu se hlásí na počítači přímo u fotky (photoFar v photocheck.js)
  if (t.has) {
    if (t.acc > 25) add("pos", 1, `± ${t.acc} m`);
    else if (t.acc > 10) add("pos", 2, `± ${t.acc} m`);
    else if (t.acc > 5) add("pos", 3, `± ${t.acc} m`);
  }

  // obvod: změřený, ne starší 5 let, přesný a věrohodný
  const ms = t.meas, last = ms[ms.length - 1];
  if (!last) add("circ", t.st.includes("mladá") ? 2 : 1, "nikdy neměřeno", t.poly == null ? ["poly"] : null);
  else {
    const q = ms.filter(m => m.eq && m.year), a = q[q.length - 2], b = q[q.length - 1];
    if (a && b && b !== a) { const dy = b.year - a.year; if (a.eq - b.eq > 15 || (dy > 0 && (b.eq - a.eq) / dy > 6)) add("circ", 1, `nevěrohodné: ${a.year} ${a.eq} → ${b.year} ${b.eq} cm`); }
    if (!last.year || last.year < Y - 5) add("circ", last.year ? 3 : 2, last.year ? `naposledy ${last.year}` : "rok měření neznámý");
    if (last.approx || last.bound || /\d\s*[-–]\s*\d/.test(last.text || "")) add("circ", 2, `přibližně („${last.text}“)`);
    if (t.poly === true && (last.stems || []).length < 2 && !last.members) add("circ", 2, "vícekmen bez rozpisu kmenů");
  }

  // fotka stromu (z ní se doplní typ stanoviště a vícekmen)
  const pt = ph("tree"), ptY = maxY(pt.map(p => yr(p.date))), tm = [!t.typ && "typ", t.poly == null && "poly"].filter(Boolean);
  if (!pt.length) add("ptree", 1, "žádná fotka stromu", tm);
  else if (!ptY || ptY < Y - 10) add("ptree", 2, ptY ? `poslední fotka ${ptY}` : "fotka bez data");
  else if (ptY < Y - 5) add("ptree", 3, `poslední fotka ${ptY}`);
  if (t.st.includes("poškozená") && (!lastAny || lastAny < Y - 3)) add("dmg", 2, lastAny ? `poškozený, naposledy ${lastAny}` : "poškozený, stav neověřen");

  // plody (jen stromy, které plodí nebo o nich nevíme, že ne)
  const tr = fruitTraits(t.rec.note, t.rec.ripening);
  if (!bearsFruit(t, tr)) { if (barren(t, tr, now) && !t.st.includes("mladá")) add("fcheck", 3, "neplodný – plodí letos?"); return out; }
  // rok bez plodů se počítá jako rok se všemi pozorováními plodů; letos bez plodů → letos už nic nechybí
  const nf = noFruitYears(t, tr), nfThis = nf.has(String(Y));
  for (const [c, has, cnt, never] of [["wt", o => o.weight != null, o => o.weightN, "nikdy nevážené"], ["sz", o => o.width != null || o.length != null, o => o.sizeN, "nikdy neměřené"]]) {
    const os = t.fobs.filter(has), ys = [...new Set([...os.map(o => yr(o.date)).filter(Boolean), ...[...nf].map(Number).filter(Boolean)])].sort(), n = ys.length + (os.some(o => !yr(o.date)) || nf.has("?") ? 1 : 0);
    const cur = os.filter(o => yr(o.date) === Y);
    if (nfThis) continue;
    if (cur.length) { const k = cur.reduce((s, o) => s + (cnt(o) || 1), 0); if (k < 10) add(c, 3, `letos jen ${k} pl., chceme 10`); }
    else if (n === 0) add(c, 2, never);
    else if (n < 3) add(c, n === 1 ? 2 : 3, `jen ${ys.length ? ys.join(", ") : "bez data"} – chceme 3 roky`);
    else if (!os.length) add(c, 3, "jen roky bez plodů – chceme aspoň jeden rok s měřením");
  }
  const pf = ph("fruit"), pfY = maxY([...pf.map(p => yr(p.date)), ...[...nf].map(Number).filter(Boolean)]);
  if (!pf.length && !nf.size) add("pfruit", 1, "žádná fotka plodů");
  else if (!pfY || pfY < Y - 5) add("pfruit", 3, pfY ? `poslední fotka ${pfY}` : "fotka bez data");
  else if (fruitDays(pf, nf) < 2) add("pfruit", 3, "plody focené jen v jednom dni – chceme 2");
  if (!t.fp.seeds && !ph("seed").length) add("seeds", 3, "žádná fotka semen", ["seeds"]);
  if (!t.fp.taste) add("taste", 3, "chuť nezapsaná", ["taste"]);
  if (!t.ripe) add("ripe", 3, "doba zrání neznámá", ["ripe"]);
  if (!tr.yield.length && !t.fobs.length && !nf.size) add("yield", 3, "plodnost nezapsaná", ["yield"]);
  return out;
}

// kolik různých dnů se plody fotily (rok bez plodů se počítá jako den focení); z jediného dne je vybarvení jen orientační, protože zralost a světlo posunou celou fotku
const fruitDays = (pf, nf) => new Set([...pf.map(p => String(p.date || "").slice(0, 10)).filter(Boolean), ...[...nf].filter(y => y !== "?")]).size;

// sezóna plodů: třetina měsíce před začátkem zrání stromu až třetina po konci; bez doby zrání 20. 8. – 31. 10.
const thirdOf = d => (d.getMonth() + 1) * 3 + (d.getDate() <= 10 ? 0 : d.getDate() <= 20 ? 1 : 2);
export function inSeason(ripe, now = new Date()) {
  const i = thirdOf(now), a = ripe && ripe.from != null ? ripe.from - 1 : 25, b = ripe && ripe.from != null ? (ripe.to ?? ripe.from) + 1 : 32;
  return i >= a && i <= b;
}
// telefon: nd = potřeby z balíčku, done = druhy pozorování zapsané k tomuto stromu v telefonu
export function activeNeeds(nd, ripe, done = new Set(), now = new Date()) {
  return (nd || []).filter(([c]) => { const d = NEED[c]; if (!d) return false;
    if (d.s && (!inSeason(ripe, now) || done.has("nofruit"))) return false;
    return d.d === "*" ? !done.size : !d.a.some(k => done.has(k)); });
}
// nejvyšší priorita stromu (1 = vysoká) nebo 0
export const topPri = act => act.length ? Math.min(...act.map(n => n[1])) : 0;
// odznak u tlačítka: nejvyšší priorita a důvody potřeb, které tlačítko splní
export function badgeFor(act, kind) {
  const ns = act.filter(([c]) => NEED[c].a.includes(kind)); if (!ns.length) return null;
  return { p: Math.min(...ns.map(n => n[1])), why: [...new Set(ns.map(n => n[2]))], miss: [...new Set(ns.flatMap(n => n[3] || []))].map(m => MISS[m]).filter(Boolean) }; // co se už neshání (tvar a zbarvení ve starším balíčku), se neukáže
}

// neplodný strom: plody nikdy nezapsané a aspoň 2 roky bez plodů za posledních 5 sezón (jeden prázdný rok je
// u oskeruše běžný). Po 5 letech bez dalšího záznamu „bez plodů“ se plody zase hodnotí.
export const BARREN_N = 2, BARREN_Y = 5;
export function barren(t, tr, now = new Date()) {
  if (t.fobs.length || t.photos.some(p => p.kind === "fruit")) return false;
  const Y = now.getFullYear();
  return [...noFruitYears(t, tr)].map(Number).filter(y => y && y > Y - BARREN_Y).length >= BARREN_N;
}
// hodnotí se u stromu plody? Ne u mladých a neplodících; u stromů s obvodem pod 63 cm až od prvních zapsaných
// plodů (pozorování nebo fotka plodů)
export const YOUNG_CM = 63;
// roky, kdy strom neplodil (pozorování „bez plodů“; "?" = bez data, i starší zápis „neplodí“ v poznámce)
export function noFruitYears(t, tr = fruitTraits(t.rec.note, t.rec.ripening)) {
  const ys = new Set((t.nofruit || []).map(o => String(yr(o.date) || "?")));
  if (!ys.size && tr.yield.includes("neplodí / bez plodů")) ys.add("?");
  return ys;
}
function bearsFruit(t, tr) {
  const fruitSeen = t.fobs.length || t.photos.some(p => p.kind === "fruit");
  if (t.st.includes("mladá")) return false;
  if (barren(t, tr)) return false;
  const last = [...t.meas].reverse().find(m => m.eq);
  if (last && last.eq < YOUNG_CM && !fruitSeen) return false;
  return true;
}

// poznámka zpochybňuje existenci stromu (nenalezen, nutno ověřit v terénu …) → úryvek, jinak null
const DOUBT = /nenalez\p{L}*|nedohled\p{L}*|dohledat|neověřen\p{L}*|(?:potřeba|nutno|třeba|nutné)[^.;]{0,30}?ověřit|ověřit v terénu|potvrdit existenci/iu;
export const existDoubt = t => { const m = (t.rec.note || "").match(DOUBT); return m ? m[0] : null; };

// ---------- úplnost údajů (počítač) ----------
// Skóre 0–100: jak blízko je strom standardům katalogu (stejným jako potřeby sběru výše), bez ohledu na sezónu.
// Každý standard má váhu (u plodícího stromu dohromady 100) a částečné splnění 0–1; skóre = získané / možné body.
// Mladé, neplodící a tenké (obvod pod 63 cm, bez zapsaných plodů) stromy se plody nehodnotí (počítá se z 57 bodů), zaniklé a vyřazené nemají skóre (null),
// nenalezené mají nejvýš 30.
export const SCORE_W = { pos: 12, exist: 10, circ: 15, ptree: 12, site: 8, wt: 10, sz: 10, pfruit: 13, seeds: 3, taste: 3, ripe: 2, yield: 2 };
export const SCORE_LBL = { pos: "Poloha", exist: "Existence", circ: "Obvod kmene", ptree: "Fotka stromu", site: "Stanoviště", wt: "Hmotnost plodů", sz: "Rozměry plodů", pfruit: "Fotka plodů", seeds: "Semena", taste: "Chuť plodů", ripe: "Doba zrání", yield: "Plodnost" };
// pásma: [od, barva, popis]
export const SCORE_BANDS = [[90, "#3f9b4f", "splňuje standardy"], [75, "#e8c31a", "drobné mezery"], [50, "#f08c1a", "chybí podstatné údaje"], [0, "#d63a2f", "velké mezery"]];
export const scoreBand = sc => sc == null ? null : SCORE_BANDS.find(b => sc >= b[0]);
const clamp01 = x => Math.max(0, Math.min(1, x));

// Rozhodující je první obvod. Dnešní se z něj a z jeho stáří dá odhadnout, opakované měření proto ubírá málo:
// do 5 let nic, do 15 let desetinu, pak pětinu. Bez roku se růst odhadnout nedá.
const circAge = (y, Y) => !y ? .7 : y >= Y - 5 ? 1 : y >= Y - 15 ? .9 : .8;

// t = odvozený strom → { score, parts: [{ k, label, w, got (0–1), why }] } nebo null
export function scoreFor(t, now = new Date()) {
  if (t.archived || t.st.includes("zaniklá")) return null;
  const Y = now.getFullYear(), parts = [], put = (k, got, why) => parts.push({ k, label: SCORE_LBL[k], w: SCORE_W[k], got: clamp01(got), why });
  const ph = k => t.photos.filter(p => k === "tree" ? p.kind !== "fruit" && p.kind !== "seed" : p.kind === k);
  const lost = t.st.includes("nenalezena");

  // poloha
  if (!t.has) put("pos", 0, "bez GPS");
  else {
    if (t.acc == null) put("pos", 1, "přesnost neuvedena"); // bere se jako dostatečná
    else if (t.acc <= 5) put("pos", 1, `± ${t.acc} m`);
    else put("pos", t.acc <= 10 ? .8 : t.acc <= 25 ? .5 : 0, `± ${t.acc} m, chceme ± 5 m`);
  }
  // existence: nepotvrzená jen u nenalezených a stromů, u kterých poznámka žádá ověření
  const doubt = existDoubt(t);
  if (lost) put("exist", 0, "nenalezený strom");
  else if (doubt) put("exist", 0, `poznámka: „…${doubt}…“`);
  else put("exist", 1, "bez pochybností");
  // obvod
  const ms = t.meas, last = ms[ms.length - 1];
  if (!last) t.st.includes("mladá") ? put("circ", circAge(null, Y), "nezměřeno, mladý strom") : put("circ", 0, "nikdy neměřeno"); // u mladého velikost zhruba známe
  else {
    let g = circAge(last.year, Y); const why = [last.year ? `naposledy ${last.year}${g === 1 ? "" : ", nové měření zpřesní růst"}` : "rok měření neznámý"];
    const q = ms.filter(m => m.eq && m.year), a = q[q.length - 2], b = q[q.length - 1];
    if (a && b) { const dy = b.year - a.year; if (a.eq - b.eq > 15 || (dy > 0 && (b.eq - a.eq) / dy > 6)) { g -= .5; why.push(`nevěrohodné ${a.eq} → ${b.eq} cm`); } }
    if (last.approx || last.bound || /\d\s*[-–]\s*\d/.test(last.text || "")) { g -= .3; why.push("přibližně"); }
    if (t.poly === true && (last.stems || []).length < 2 && !last.members) { g -= .3; why.push("vícekmen bez rozpisu kmenů"); }
    put("circ", Math.round(g * 100) / 100, why.join(" · "));
  }
  // fotka stromu
  const pt = ph("tree"), ptY = maxY(pt.map(p => yr(p.date)));
  if (!pt.length) put("ptree", 0, "žádná fotka stromu");
  else if (ptY && ptY >= Y - 5) put("ptree", 1, `poslední ${ptY}`);
  else put("ptree", ptY && ptY >= Y - 10 ? .6 : .3, ptY ? `poslední ${ptY}, chceme ne starší 5 let` : "fotka bez data");
  // stanoviště: typ, vícekmen, půda (z vyhledání stanoviště)
  const site = t.rec.site && t.has && t.rec.site.key === siteKey(t) ? t.rec.site : null, soil = site && site.soil && !site.soil.err && site.soil.typ;
  const sm = [!t.typ && "typ stanoviště", t.poly == null && "vícekmen", !soil && "půda (vyhledání stanoviště)"].filter(Boolean);
  put("site", (3 - sm.length) / 3, sm.length ? "chybí " + sm.join(", ") : "vyplněno");

  // plody
  const tr = fruitTraits(t.rec.note, t.rec.ripening);
  const nf = noFruitYears(t, tr);
  if (bearsFruit(t, tr)) {
    for (const [c, has, cnt] of [["wt", o => o.weight != null, o => o.weightN], ["sz", o => o.width != null || o.length != null, o => o.sizeN]]) {
      // rok bez plodů se počítá, jako by se v něm naměřilo všechno
      const by = {}; t.fobs.filter(has).forEach(o => { const y = yr(o.date) || "?"; by[y] = (by[y] || 0) + (cnt(o) || 1); });
      nf.forEach(y => { by[y] = Math.max(by[y] || 0, 10); });
      // bez jediného skutečného měření nejvýš ⅔ (jen roky bez plodů nestačí)
      const real = t.fobs.some(has), ys = Object.keys(by), full = ys.filter(y => by[y] >= 10).length, cr = Math.min(real ? 1 : 2 / 3, Math.min(3, full + (ys.length - full) * .5) / 3);
      put(c, cr, !ys.length ? (c === "wt" ? "nikdy nevážené" : "nikdy neměřené") : `${ys.sort().map(y => `${y === "?" ? "bez data" : y} (${nf.has(y) && !t.fobs.some(o => has(o) && (yr(o.date) || "?") == y) ? "bez plodů" : by[y] + " pl."})`).join(", ")}${!real && ys.length >= 2 ? " – chceme aspoň jeden rok s měřením" : cr < 1 ? " – chceme 3 roky po 10 plodech" : ""}`);
    }
    // fotka plodů: 70 % za nedávnou fotku, 30 % za focení ve 2 různých dnech; rok bez plodů se počítá jako rok s fotkou.
    // Tvar a zbarvení nemají vlastní body: tvar vychází ze změřených rozměrů, vybarvení a lenticely z fotek.
    const pf = ph("fruit"), nfY = maxY([...nf].map(Number).filter(Boolean)), pfY = maxY([...pf.map(p => yr(p.date)), nfY]);
    if (!pf.length && !nf.size) put("pfruit", 0, "žádná fotka plodů");
    else {
      const fresh = pfY >= Y - 5, two = fruitDays(pf, nf) >= 2, last = !pfY ? "fotka bez data" : pfY === nfY && !pf.some(p => yr(p.date) === pfY) ? `${pfY} bez plodů` : `poslední ${pfY}`;
      put("pfruit", two ? fresh ? 1 : .65 : fresh ? .7 : .35, [last + (pfY && !fresh ? ", chceme ne starší 5 let" : ""), !two && pfY && "jen jeden den focení, chceme 2"].filter(Boolean).join(" · "));
    }
    put("seeds", t.fp.seeds || ph("seed").length ? 1 : 0, t.fp.seeds ? t.fp.seeds : ph("seed").length ? "fotka semen" : "nezapsáno, žádná fotka semen");
    put("taste", t.fp.taste ? 1 : 0, t.fp.taste || "nezapsaná");
    put("ripe", t.ripe ? 1 : 0, t.ripe ? "zapsaná" : "neznámá");
    put("yield", tr.yield.length || t.fobs.length || nf.size ? 1 : 0, tr.yield.length ? tr.yield.join(", ") : t.fobs.length ? "plody pozorovány" : "nezapsaná");
  }
  const max = parts.reduce((s, p) => s + p.w, 0), got = parts.reduce((s, p) => s + p.w * p.got, 0);
  let score = Math.round(got / max * 100); if (lost) score = Math.min(score, 30);
  return { score, parts };
}
// skóre s mezipamětí na objektu stromu (odvozený strom se při změně dat vytváří znovu)
const SC = new WeakMap();
export function scoreOf(t) { if (!SC.has(t)) SC.set(t, scoreFor(t)); return SC.get(t); }
