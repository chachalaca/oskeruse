// Telefon: které stromy stojí za cestu. Body návštěvy (tripPoints ve visits.js) počítá počítač a posílá je v balíčku po složkách
// (vp), protože závisí na celém katalogu; telefon z nich jen odečte, co je mimo sezónu plodů a co už sám zapsal – i bez signálu.
import { NEED, inSeason } from "./needs.js";

export const WORTH = { 1: ["stojí za cestu", "#d63a2f"], 2: ["když jdete kolem", "#f08c1a"] };
const SHARE = { 1: .1, 2: .4 }; // nejlepších 10 %, dalších 30 % stromů katalogu
const LABEL = { exist: "ověřit existenci", pos: "upřesnit polohu", circ: "obvod kmene", threat: "posoudit ohrožení", ptree: "fotka stromu", site: "fotka stromu",
  wt: "hmotnost a rozměry plodů", sz: "hmotnost a rozměry plodů" }, FRUIT = "fotka a vlastnosti plodů";

// zbývající body po složkách; done = druhy pozorování zapsané k tomuto stromu v telefonu
function left(t, done, now) {
  const season = inSeason(t.ripe, now);
  return Object.entries(t.vp || {}).filter(([k]) => { const d = NEED[k === "site" ? "ptree" : k]; if (!d || done.has("gone")) return false;
    if (d.s && (!season || done.has("nofruit"))) return false;
    return d.d === "*" ? !done.size : !d.a.some(a => done.has(a)); });
}
export const worthOf = (t, done = new Set(), now = new Date()) => left(t, done, now).reduce((s, [, p]) => s + p, 0);
// hranice bodů pro obě úrovně: podíl z celého katalogu, protože v sezóně získá body skoro každý strom; bez zápisů z telefonu,
// aby se ostatní stromy během práce nepřebarvovaly
export function worthLimits(trees, now = new Date()) {
  const v = trees.filter(t => t.vp).map(t => worthOf(t, new Set(), now)).sort((a, b) => b - a);
  return v.length ? { 1: v[Math.ceil(v.length * SHARE[1]) - 1], 2: v[Math.ceil(v.length * SHARE[2]) - 1] } : null;
}
export const worthLevel = (pts, lim) => !lim || !(pts > 0) ? 0 : pts >= lim[1] ? 1 : pts >= lim[2] ? 2 : 0;
// proč jet, jednou větou: známka potíží (vw z balíčku), jinak dvě nejcennější věci, které chybí
export function worthWhy(t, done = new Set(), now = new Date()) {
  const L = left(t, done, now); if (t.vw && L.some(([k]) => k === "threat")) return t.vw;
  const by = {}; for (const [k, p] of L) { const l = LABEL[k] || FRUIT; by[l] = (by[l] || 0) + p; }
  const s = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 2).map(e => e[0]).join(", ");
  return s && s[0].toUpperCase() + s.slice(1);
}
