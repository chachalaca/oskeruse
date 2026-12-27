// Plody na libovolné fotce (i bez pravítka) a jejich příznaky pro zařazení do kategorie: najde je model locate v několika velikostech, obrys dá outline a co není plod, vyřadí pose.
// Počítá se na pozadí (ui/category-worker.js), jedna fotka trvá řádově sekundy.
import { WEIGHTS as LW } from "./locate-weights.js";
import { WEIGHTS as OW } from "./outline-weights.js";
import { WEIGHTS as PW } from "./pose-weights.js";
import { locate } from "./locate-model.js";
import { outlineOf } from "./outline-model.js";
import { poseOf } from "./pose-model.js";
import { prepare, outlineSize } from "./fruit-measure.js";
import { fruitFeatures } from "./category-model.js";
const SCALES = [12, 8.5, 6, 4.2], TRY = 16, MAX = 9, FEATURES = 1; // bodů na mm při delší straně 1600; FEATURES zvýšit při změně hledání nebo příznaků
// otisk modelů: po jejich přeučení se příznaky spočítají znovu
export const VERSION = `${FEATURES}-${[LW, OW, PW].map(s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(36); }).join("-")}`;
export function fruitsOn(img) {
  const s = Math.max(img.W, img.H, 1) / 1600, { wb } = prepare(img, 3), U = [], K = [];
  for (const q of SCALES) { // od velkých plodů k malým; nejjemnější hledání trvá nejdéle a není potřeba, když už je jistých plodů dost
    if (U.filter(f => f.conf > .6).length >= TRY) break;
    U.push(...locate(img, q * s, wb, .35).filter(f => f.r >= 14 * s)); U.sort((a, b) => b.conf - a.conf);
    for (let i = 0; i < U.length; i++) for (let j = U.length - 1; j > i; j--) if (Math.hypot(U[i].x - U[j].x, U[i].y - U[j].y) < .35 * (U[i].r + U[j].r) && Math.abs(Math.log(U[i].r / U[j].r)) < .25) U.splice(j, 1); }
  for (const f of U.slice(0, TRY)) { if (K.length >= MAX) break; const o = outlineOf(img, f), z = outlineSize(o.line); if (!Number.isFinite(z.x + z.y)) continue;
    const R = Math.max(...o.line.map(q => Math.hypot(q[0] - z.x, q[1] - z.y))), n = K.findIndex(g => Math.hypot(g.x - z.x, g.y - z.y) < .62 * Math.max(g.R, R)), v = o.conf * Math.sqrt(f.conf); if (v <= .25 || (n >= 0 && K[n].s >= v)) continue;
    const g = { x: z.x, y: z.y, line: o.line, R, s: v * (1 - poseOf(img, o.line, z).notfruit) }; if (g.s <= .25 || (n >= 0 && K[n].s >= g.s)) continue; if (n >= 0) K[n] = g; else K.push(g); }
  return K;
}
// fotka { W, H, d } → příznaky nalezených plodů (pro categoryOf)
export const featuresOf = img => fruitsOn(img).map(f => fruitFeatures(img, f.line, f).map(v => Math.round(v * 1e4) / 1e4));
