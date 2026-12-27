// Obrys plodu: malá konvoluční síť nad obrazem v kruhových souřadnicích kolem středu plodu. Pro každý z 72 směrů řekne, jak daleko je okraj plodu;
// výsledný obrys je nejlepší uzavřená čára bez skoků. Naučená na zkontrolovaných obrysech z fotek katalogu, viz tools/README.md (outline-*.mjs).
import { WEIGHTS } from "./outline-weights.js";
import { crop } from "./stalk-model.js";
import { W, unpack, forward, normalize } from "./net.js";
export const S = 224, SPAN = 2.3; // výřez pro učení: S × S bodů do SPAN násobku poloměru kroužku
export const H = 40, R0 = .35, R1 = 2.2, B = 48, B0 = .5, BS = 1.6 / 47; // vstup: H vzdáleností R0–R1 (násobky poloměru); výstup: B možných vzdáleností okraje od B0 po BS
export const LAYERS = [[4, 16, 5, 5, 2, 2, H, 20], [16, 24, 5, 5, 2, 2, 20, 10], [24, 32, 3, 5, 2, 1, 10, 5], [32, 48, 5, 5, 1, 0, 5, 1], [48, 48, 1, 9, 1, 0, 1, 1], [48, B, 1, 5, 1, 0, 1, 1]];
// at(x, y, c) = barva v místě daném v násobcích poloměru od středu
export function input(at) {
  const A = new Float32Array(4 * H * W);
  for (let x = 0; x < W; x++) { const a = x * 2 * Math.PI / W, ca = Math.cos(a), sa = Math.sin(a);
    for (let y = 0; y < H; y++) { const d = R0 + (R1 - R0) * y / (H - 1), q = at(d * ca, d * sa); for (let c = 0; c < 3; c++) A[(c * H + y) * W + x] = q[c]; A[(3 * H + y) * W + x] = d - 1.2; } }
  return normalize(A, H * W);
}
// skóre [vzdálenost][směr] → poloměr okraje pro každý směr (násobky poloměru); nejlepší uzavřená čára, mezi stupni se dopočítá vážením sousedů
export function decode(z, lam = .5) {
  const P = [], conf = [];
  for (let x = 0; x < W; x++) { let m = -1e9, s = 0; for (let b = 0; b < B; b++) m = Math.max(m, z[b * W + x]); const p = new Float32Array(B); for (let b = 0; b < B; b++) s += p[b] = Math.exp(z[b * W + x] - m); for (let b = 0; b < B; b++) p[b] = p[b] / s; P.push(p); }
  let c0 = P[0].map(v => Math.log(v + 1e-4)); const L = 2 * W, K = [];
  for (let t = 1; t < L; t++) { const c1 = new Float32Array(B), k = new Int16Array(B), p = P[t % W]; for (let j = 0; j < B; j++) { let m = -1e9, q = j; for (let d = -5; d <= 5; d++) if (j + d >= 0 && j + d < B) { const v = c0[j + d] - lam * d * d; if (v > m) { m = v; q = j + d; } } c1[j] = m + Math.log(p[j] + 1e-4); k[j] = q; } K.push(k); c0 = c1; }
  let j = c0.indexOf(Math.max(...c0)); const path = []; for (let t = L - 1; t > 0; t--) { path[t] = j; j = K[t - 1][j]; } path[0] = j;
  const r = []; for (let x = 0; x < W; x++) { const t = x < W / 2 ? x + W : x, b = path[t], p = P[x]; let s = 0, m = 0; for (let d = -3; d <= 3; d++) if (b + d >= 0 && b + d < B) { s += p[b + d]; m += p[b + d] * (b + d); } r.push(B0 + BS * (s > .02 ? m / s : b)); conf.push(s); }
  return { r, conf: conf.reduce((a, b) => a + b, 0) / W, low: Math.min(...conf) };
}
let nets = null;
export function logits(px, from = nets ||= unpack(WEIGHTS, LAYERS)) { // px = výřez S × S × 3 do SPAN násobku poloměru
  const lim = v => Math.max(0, Math.min(S - 1.001, v)), A = input((x, y, q = [0, 0, 0]) => { const X = (x / SPAN + 1) * S / 2 - .5, Y = (y / SPAN + 1) * S / 2 - .5; if (X !== lim(X) || Y !== lim(Y)) return [128, 128, 128];
    const xi = X | 0, yi = Y | 0, u = X - xi, v = Y - yi, k = (yi * S + xi) * 3; return q.map((_, c) => (px[k + c] * (1 - u) + px[k + 3 + c] * u) * (1 - v) + (px[k + S * 3 + c] * (1 - u) + px[k + S * 3 + 3 + c] * u) * v); }), z = new Float32Array(B * W);
  for (const n of from) forward(n, LAYERS, A).forEach((v, i) => { z[i] += v / from.length; }); return z;
}
// obrys plodu z fotky { W, H, d }; kroužek vepsaný do plodu má střed x, y a poloměr r (body fotky). line = 180 bodů po směru úhlu, conf = jak jistý si model je (0–1)
export function outlineOf(img, { x, y, r }) {
  const o = decode(logits(crop(img, x, y, r * SPAN, S))), N = 180;
  return { conf: o.conf, line: Array.from({ length: N }, (_, i) => { const t = i * W / N, a = t | 0, f = t - a, v = r * (o.r[a] * (1 - f) + o.r[(a + 1) % W] * f), g = i * 2 * Math.PI / N; return [x + v * Math.cos(g), y + v * Math.sin(g)]; }) };
}
