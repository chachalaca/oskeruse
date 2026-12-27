// Měřítko z české mince: síť stejného tvaru jako locate-model.js najde minci (měřítko fotky není známé, zkouší se několik), obrys nakreslí outline-model.js a průměr se vezme podle hodnoty mince.
// Hodnotu mince vždy vybere člověk, barva na fotce klame. Naučená na skutečných, vlepených i nakreslených mincích, viz tools/README.md (coin-train.mjs).
import { WEIGHTS } from "./coin-weights.js";
import { LAYERS, locate } from "./locate-model.js";
import { unpack } from "./net.js";
import { outlineOf } from "./outline-model.js";
export const COINS = { 1: 20, 2: 21.5, 5: 23, 10: 24.5, 20: 26, 50: 27.5 }; // Kč → průměr v mm (ČNB)
export const LADDER = [5.5, 7.2, 9.4, 12.2, 16], COIN = .75;
let nets = null;
// elipsa se stejnou plochou a sklonem jako obrys: { x, y, a, b } (poloosy); velká osa šikmo ležící mince = její skutečný průměr
export function ellipse(P) { let A = 0, X = 0, Y = 0, xx = 0, yy = 0, xy = 0; const [ox, oy] = P[0];
  P.forEach((p, i) => { const q = P[(i + 1) % P.length], x = p[0] - ox, y = p[1] - oy, u = q[0] - ox, v = q[1] - oy, c = x * v - u * y; A += c / 2; X += (x + u) * c / 6; Y += (y + v) * c / 6; xx += (x * x + x * u + u * u) * c / 12; yy += (y * y + y * v + v * v) * c / 12; xy += (x * v + 2 * x * y + 2 * u * v + u * y) * c / 24; });
  X /= A; Y /= A; xx = xx / A - X * X; yy = yy / A - Y * Y; xy = xy / A - X * Y; const m = (xx + yy) / 2, d = Math.hypot((xx - yy) / 2, xy); return { x: X + ox, y: Y + oy, a: 2 * Math.sqrt(m + d), b: 2 * Math.sqrt(Math.max(0, m - d)), t: Math.atan2(2 * xy, xx - yy) / 2 }; }
// jak moc se obrys liší od elipsy (podíl poloměru); mince má do 2 %, list nebo okraj talíře víc
export function notRound(P, e) { let s = 0; const n = P.length, D = P.map(p => Math.atan2(p[1] - e.y, p[0] - e.x)), R = P.map(p => Math.hypot(p[0] - e.x, p[1] - e.y)), c = [0, 2].map(k => [0, 1].map(q => R.reduce((t, r, i) => t + r * (q ? Math.sin : Math.cos)(k * D[i]), 0) * (k ? 2 : 1) / n)); R.forEach((r, i) => { s += (r - c[0][0] - c[1][0] * Math.cos(2 * D[i]) - c[1][1] * Math.sin(2 * D[i])) ** 2; }); return Math.sqrt(s / n) / c[0][0]; }
export function findCoin(img, wb, net = (nets ||= unpack(WEIGHTS, LAYERS))[0]) {
  const C = []; for (const px of LADDER) for (const f of locate(img, px, wb, .2, net)) C.push(f);
  // stejná mince v sousedních měřítkách si jistotu přidává
  let best = null; for (const c of C) { const G = C.filter(g => Math.hypot(g.x - c.x, g.y - c.y) < .4 * c.r && Math.abs(Math.log(g.r / c.r)) < .3), s = c.conf + .15 * (G.length - 1); if (!best || s > best.s) best = { s, c }; }
  if (!best || best.c.conf < COIN) return null;
  const { c } = best; let o = outlineOf(img, c), e = ellipse(o.line); o = outlineOf(img, { x: e.x, y: e.y, r: (e.a + e.b) / 2 }); e = ellipse(o.line);
  const off = notRound(o.line, e); if (o.conf < .6 || e.b / e.a < .8 || Math.abs(Math.log(e.a / c.r)) > .35 || off > .015) return null; // není kulatá
  return { ...e, conf: c.conf, s: best.s, off, line: o.line, tilted: e.b / e.a < .9 };
}
