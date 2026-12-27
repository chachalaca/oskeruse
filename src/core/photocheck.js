// Fotky stromu možná zařazené u nesprávného stromu: popisek nebo název souboru uvádí jiný strom, nebo je místo pořízení
// (GPS ve fotce) je u jiného stromu. Samotná velká vzdálenost nestačí, poloha ve fotce bývá i o kilometry vedle. Plody a semena se nekontrolují – fotí se často doma a na jednom snímku bývají z více stromů.
// Zkontrolovaná fotka (photo.checked) se už nehlásí.
import { live, isTreePhoto } from "./model.js";

export const FAR_M = 150; // GPS fotky i stromu bývají s chybou desítek metrů
const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const ROMAN = /^[ivxlc]+$/;
const split = s => { const w = norm(s).split(" ").filter(Boolean), num = w.length > 1 && ROMAN.test(w[w.length - 1]) ? w.pop() : null; return { base: w.join(" "), num }; };
// „Michalovice“ ~ „u Michalovic“, „Jenčice“ ~ „Jenčická“: všechna slova názvu mají u stromu slovo se stejným začátkem
const alike = (b, words) => b.split(" ").filter(w => w.length >= 4).every(w => words.some(o => o.slice(0, 6) === w.slice(0, 6)));
const has = (txt, w) => !!w && ` ${txt} `.includes(` ${w} `);
const dist = (a, b) => { const r = Math.PI / 180, x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2; return 12742000 * Math.asin(Math.sqrt(x)); };

// fotka stromu vyfocená daleko od jeho zapsané polohy → vzdálenost v metrech, jinak null (upozornění u fotky; chybná může být poloha stromu i GPS fotky)
export const WARN_M = 50;
export function photoFar(rec, p) {
  if (!isTreePhoto(p) || p.checked || p.gps?.lat == null || rec.lat == null) return null;
  const d = dist(rec, p.gps); return d > WARN_M ? d : null;
}
// Fotka ke stromu patří, chybná je poloha v ní: převezme polohu stromu a už se nehlásí. Původní poloha zůstane v gpsOrig,
// takže jde vrátit; při přesunu fotky k jinému stromu se vrátí sama.
export const fixPhotoGps = (rec, p) => ({ ...p, gps: { lat: rec.lat, lon: rec.lon }, gpsOrig: p.gpsOrig || p.gps || null, checked: true });
export function restorePhotoGps(p) { const { gpsOrig, checked, ...q } = p; return gpsOrig ? { ...q, gps: gpsOrig } : p; }
// stromy u místa pořízení fotky (id, od nejbližšího)
export const treesAt = (trees, gps, except, max = 60) => gps?.lat == null ? [] : trees.filter(r => !r.archived && r.lat != null && r.id !== except).map(r => ({ id: r.id, d: dist(r, gps) })).filter(x => x.d < max).sort((a, b) => a.d - b.d).slice(0, 3).map(x => x.id);
// trees: záznamy stromů → funkce (strom, fotka) → { trees: [id navržených stromů], why } | null
export function photoChecker(trees) {
  const T = trees.filter(r => !r.archived && r.short).map(r => ({ id: r.id, lat: r.lat, lon: r.lon, ...split(r.short) }));
  const byBase = new Map(); for (const t of T) if (t.base.length >= 5) (byBase.get(t.base) || byBase.set(t.base, []).get(t.base)).push(t);
  const bases = [...byBase.keys()].sort((a, b) => b.length - a.length);
  const own = new Map();
  const ownOf = r => { if (!own.has(r.id)) own.set(r.id, [r.short, r.subname, r.name, r.area, r.place, ...(r.formerNames || []), ...(r.cultivars || [])].map(x => split(typeof x === "string" ? x : x?.name || "")).filter(x => x.base.length >= 3)); return own.get(r.id); };
  return (rec, p) => {
    if (!isTreePhoto(p) || p.checked) return null;
    const txt = norm(`${p.caption || ""} | ${String(p.original || "").replace(/\.\w+$/, "")}`), mine = ownOf(rec);
    if (txt && !mine.some(o => has(txt, o.base))) {
      const b = bases.find(b => has(txt, b));
      if (b && !alike(b, mine.flatMap(o => o.base.split(" ")))) {
        const C = byBase.get(b), exact = C.filter(t => t.num && new RegExp(`(^| )${b} ${t.num}( |$)`).test(txt));
        return { trees: (exact.length ? exact : C.length <= 6 ? C : []).filter(t => t.id !== rec.id).map(t => t.id), why: `popisek uvádí „${String(p.caption || p.original).trim()}“` };
      }
    }
    if (p.gps?.lat != null && rec.lat != null) {
      const d = dist(rec, p.gps);
      if (d > FAR_M + (rec.acc || 0)) {
        const near = T.filter(t => t.lat != null && t.id !== rec.id).map(t => ({ id: t.id, d: dist(t, p.gps) })).filter(x => x.d < 60).sort((a, b) => a.d - b.d).slice(0, 3);
        if (near.length) return { trees: near.map(x => x.id), why: `vyfoceno ${d < 1000 ? Math.round(d / 10) * 10 + " m" : (d / 1000).toFixed(1).replace(".", ",") + " km"} od stromu` };
      }
    }
    return null;
  };
}
export function suspectPhotos(trees) {
  const check = photoChecker(trees), out = [];
  for (const r of trees) if (!r.archived) for (const p of live(r.photos)) { const x = check(r, p); if (x) out.push({ rec: r, p, ...x }); }
  return out;
}
