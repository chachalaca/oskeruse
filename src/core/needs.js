// Potřeby sběru v terénu: odchylky stromu od standardů katalogu → co v telefonu nasbírat a s jakou prioritou.
// Počítač je spočítá z celé historie (needsFor) a pošle v balíčku stromů; telefon je jen odfiltruje podle sezóny
// plodů a podle toho, co už z něj bylo zapsáno (activeNeeds).
//
// Standardy (zatím pevně v kódu): poloha ± 5 m (neuvedená přesnost se nepočítá) a fotky stromu do 50 m od ní · existence ověřená aspoň jednou za
// 10 let · obvod aspoň jednou za 5 let, přesně a věrohodně (vícekmen po kmenech) · fotka stromu ne starší 5 let ·
// typ stanoviště a vícekmen vyplněné · poškozený strom zkontrolovaný jednou za 3 roky · hmotnost a rozměry plodů
// ze 3 různých let, pokaždé aspoň z 10 plodů · fotka plodů ne starší 5 let · vlastnosti plodů, doba zrání a
// plodnost zapsané.
import { hav } from "./model.js";
import { fruitTraits } from "./fruit.js";

export const PRI = { 1: "vysoká", 2: "střední", 3: "nízká" };
// druh potřeby: a = tlačítka v telefonu, u kterých se ukáže (a kterými se splní), d = "*" → splní ji jakékoli
// pozorování stromu, s = jen v sezóně plodů
export const NEED = {
  exist: { a: ["gone"], d: "*" },
  pos: { a: ["pos"] },
  circ: { a: ["circ"] },
  ptree: { a: ["photo_tree"] },
  dmg: { a: ["photo_tree", "note"] },
  wt: { a: ["weight"], s: 1 },
  sz: { a: ["size"], s: 1 },
  pfruit: { a: ["photo_fruit"], s: 1 },
  props: { a: ["photo_fruit", "note"], s: 1 },
  seeds: { a: ["photo_seed"], s: 1 },
  taste: { a: ["note"], s: 1 },
  ripe: { a: ["photo_fruit", "note"], s: 1 },
  yield: { a: ["note", "photo_tree"], s: 1 },
};
// hodnoty katalogu, které se z pozorování dají později doplnit (zobrazí se ve formuláři v telefonu)
export const MISS = { typ: "typ stanoviště", poly: "vícekmen (ano / ne)", shape: "tvar plodu", colour: "zbarvení plodu", seeds: "množství semen", taste: "chuť plodů", ripe: "doba zrání", yield: "plodnost" };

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
  if (lastAny && lastAny < Y - 10) add("exist", 1, `naposledy ${lastAny}`);

  // poloha: přesnost a fotky stromu daleko od zapsané polohy
  if (t.has) {
    const far = ph("tree").filter(p => p.gps && p.gps.lat != null).map(p => hav(p.gps, t) * 1000).filter(d => d > 50);
    if (far.length) add("pos", 1, `fotka stromu ${Math.round(Math.max(...far))} m od polohy`);
    else if (t.acc > 25) add("pos", 1, `± ${t.acc} m`);
    else if (t.acc > 10) add("pos", 2, `± ${t.acc} m`);
    else if (t.acc > 5) add("pos", 3, `± ${t.acc} m`);
  }

  // obvod: změřený, ne starší 5 let, přesný a věrohodný
  const ms = t.meas, last = ms[ms.length - 1];
  if (!last) add("circ", 1, "nikdy neměřeno", t.poly == null ? ["poly"] : null);
  else {
    const q = ms.filter(m => m.eq && m.year), a = q[q.length - 2], b = q[q.length - 1];
    if (a && b && b !== a) { const dy = b.year - a.year; if (a.eq - b.eq > 15 || (dy > 0 && (b.eq - a.eq) / dy > 6)) add("circ", 1, `nevěrohodné: ${a.year} ${a.eq} → ${b.year} ${b.eq} cm`); }
    if (!last.year || last.year < Y - 5) add("circ", 2, last.year ? `naposledy ${last.year}` : "rok měření neznámý");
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
  if (t.st.includes("mladá") || (tr.yield.includes("neplodí / bez plodů") && !t.fobs.length)) return out;
  for (const [c, has, cnt, never] of [["wt", o => o.weight != null, o => o.weightN, "nikdy nevážené"], ["sz", o => o.width != null || o.length != null, o => o.sizeN, "nikdy neměřené"]]) {
    const os = t.fobs.filter(has), ys = [...new Set(os.map(o => yr(o.date)).filter(Boolean))].sort(), n = ys.length + (os.some(o => !yr(o.date)) ? 1 : 0);
    const cur = os.filter(o => yr(o.date) === Y);
    if (cur.length) { const k = cur.reduce((s, o) => s + (cnt(o) || 1), 0); if (k < 10) add(c, 3, `letos jen ${k} pl., chceme 10`); }
    else if (n === 0) add(c, 2, never);
    else if (n < 3) add(c, n === 1 ? 2 : 3, `jen ${ys.length ? ys.join(", ") : "bez data"} – chceme 3 roky`);
  }
  const pf = ph("fruit"), pfY = maxY(pf.map(p => yr(p.date))), fm = [!t.fp.shape && "shape", !(t.fp.colour || []).length && "colour"].filter(Boolean);
  if (!pf.length) add("pfruit", 1, "žádná fotka plodů", fm);
  else if (!pfY || pfY < Y - 5) { add("pfruit", 3, pfY ? `poslední fotka ${pfY}` : "fotka bez data"); if (fm.length) add("props", 2, "vlastnosti plodů nezapsané", fm); }
  if (!t.fp.seeds && !ph("seed").length) add("seeds", 3, "žádná fotka semen", ["seeds"]);
  if (!t.fp.taste) add("taste", 3, "chuť nezapsaná", ["taste"]);
  if (!t.ripe) add("ripe", 3, "doba zrání neznámá", ["ripe"]);
  if (!tr.yield.length && !t.fobs.length) add("yield", 3, "plodnost nezapsaná", ["yield"]);
  return out;
}

// sezóna plodů: třetina měsíce před začátkem zrání stromu až třetina po konci; bez doby zrání 20. 8. – 31. 10.
const thirdOf = d => (d.getMonth() + 1) * 3 + (d.getDate() <= 10 ? 0 : d.getDate() <= 20 ? 1 : 2);
export function inSeason(ripe, now = new Date()) {
  const i = thirdOf(now), a = ripe && ripe.from != null ? ripe.from - 1 : 25, b = ripe && ripe.from != null ? (ripe.to ?? ripe.from) + 1 : 32;
  return i >= a && i <= b;
}
// telefon: nd = potřeby z balíčku, done = druhy pozorování zapsané k tomuto stromu v telefonu
export function activeNeeds(nd, ripe, done = new Set(), now = new Date()) {
  return (nd || []).filter(([c]) => { const d = NEED[c]; if (!d) return false;
    if (d.s && !inSeason(ripe, now)) return false;
    return d.d === "*" ? !done.size : !d.a.some(k => done.has(k)); });
}
// nejvyšší priorita stromu (1 = vysoká) nebo 0
export const topPri = act => act.length ? Math.min(...act.map(n => n[1])) : 0;
// odznak u tlačítka: nejvyšší priorita a důvody potřeb, které tlačítko splní
export function badgeFor(act, kind) {
  const ns = act.filter(([c]) => NEED[c].a.includes(kind)); if (!ns.length) return null;
  return { p: Math.min(...ns.map(n => n[1])), why: [...new Set(ns.map(n => n[2]))], miss: [...new Set(ns.flatMap(n => n[3] || []))].map(m => MISS[m] || m) };
}
