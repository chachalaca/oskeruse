// Kde má plod stopku a kde kalich: malá konvoluční síť nad prstencem kolem obrysu (po obvodu cyklická, takže natočení plodu nevadí).
// Naučená na ručně označených plodech z fotek katalogu, viz tools/README.md (stalk-crops.mjs, stalk-train.mjs); váhy jsou ve stalk-weights.js.
import { WEIGHTS } from "./stalk-weights.js";
import { W, forward, normalize, unpack as unpackNet } from "./net.js";
export { W };
export const S = 160, SPAN = 1.5, H = 20, SURE = .7; // výřez S × S bodů do 1,5násobku největšího poloměru; W směrů po 5°, H vzdáleností od obrysu; pod SURE je směr nejistý
const LAYERS = [[4, 16, 5, 5, 2, 2, H, 10], [16, 24, 3, 5, 2, 1, 10, 5], [24, 32, 5, 5, 1, 0, 5, 1], [32, 32, 1, 9, 1, 0, 1, 1], [32, 2, 1, 5, 1, 0, 1, 1]]; // vstupy, výstupy, jádro (r × úhel), krok, okraj, výška vstupu a výstupu; stejné jako v tools/stalk-train.c

export function crop({ W: iw, H: ih, d }, x, y, R, N = S) { // průměr z podbodů, mimo fotku šedá
  const o = new Uint8Array(N * N * 3).fill(128), q = 2 * R / N, m = Math.max(1, Math.min(4, Math.round(q)));
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let a = 0, b = 0, c = 0, n = 0;
    for (let v = 0; v < m; v++) for (let u = 0; u < m; u++) { const X = Math.floor(x - R + (i + (u + .5) / m) * q), Y = Math.floor(y - R + (j + (v + .5) / m) * q); if (X < 0 || Y < 0 || X >= iw || Y >= ih) continue; const k = (Y * iw + X) * 3; a += d[k]; b += d[k + 1]; c += d[k + 2]; n++; }
    if (n) { const k = (j * N + i) * 3; o[k] = a / n; o[k + 1] = b / n; o[k + 2] = c / n; } }
  return o;
}
// obrys se středem v nule → vzdálenost okraje pro každý stupeň
export function rhoOf(line) {
  const p = line.map(([x, y]) => [((Math.atan2(y, x) * 180 / Math.PI) + 360) % 360, Math.hypot(x, y)]).sort((a, b) => a[0] - b[0]), l = p[p.length - 1], q = [[l[0] - 360, l[1]], ...p, [p[0][0] + 360, p[0][1]]], o = []; let i = 0;
  for (let a = 0; a < 360; a++) { while (q[i + 1][0] < a) i++; const u = (a - q[i][0]) / (q[i + 1][0] - q[i][0] || 1); o.push(q[i][1] * (1 - u) + q[i + 1][1] * u); }
  return o;
}
function input(px, rho) {
  const A = new Float32Array(4 * H * W), rm = rho.reduce((a, b) => a + b, 0) / 360, lim = v => Math.max(0, Math.min(S - 1.001, v));
  for (let x = 0; x < W; x++) { const g = x * 360 / W, a = g * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), ro = rho[g];
    for (let y = 0; y < H; y++) { const d = ro + (y / (H - 1) - .62) / SPAN, X = lim((d * ca + 1) * S / 2 - .5), Y = lim((d * sa + 1) * S / 2 - .5), xi = X | 0, yi = Y | 0, u = X - xi, v = Y - yi, z = (yi * S + xi) * 3;
      for (let c = 0; c < 3; c++) A[(c * H + y) * W + x] = (px[z + c] * (1 - u) + px[z + 3 + c] * u) * (1 - v) + (px[z + S * 3 + c] * (1 - u) + px[z + S * 3 + 3 + c] * u) * v;
      A[(3 * H + y) * W + x] = (ro / rm - 1) * 8; } }
  return normalize(A, H * W);
}
let nets = null;
export const unpack = b64 => unpackNet(b64, LAYERS);
export function logits(px, rho, from = nets ||= unpack(WEIGHTS)) { const A = input(px, rho), z = new Array(2 * W).fill(0); for (const n of from) forward(n, LAYERS, A).forEach((v, i) => { z[i] += v / from.length; }); return z; }
// nejlepší osa: stopka na jednom konci, kalich zhruba naproti → { deg (směr od středu ke stopce), conf (0–1, jak moc převažuje nad ostatními směry) }
export function decode(z) {
  const prob = c => { const v = z.slice(c * W, c * W + W), m = Math.max(0, ...v), p = v.map(t => Math.exp(t - m)), s = p.reduce((a, b) => a + b, Math.exp(-m)); return p.map(t => t / s); }, a = prob(0), b = prob(1), e = .004, q = [];
  for (let x = 0; x < W; x++) { let t = 0; for (let d = -5; d <= 5; d++) t = Math.max(t, Math.exp(-d * d / 9) * b[(x + 36 + d + W) % W]); q.push(Math.log(a[x] + e) + Math.log(t + e)); }
  const i = q.indexOf(Math.max(...q)), rel = q.map(v => Math.exp(v - q[i])); let sx = 0, sy = 0, opp = 0, tot = 0;
  for (let d = -3; d <= 3; d++) { const x = (i + d + W) % W, g = x * 2 * Math.PI / W; sx += rel[x] * Math.cos(g); sy += rel[x] * Math.sin(g); }
  for (let x = 0; x < W; x++) { tot += rel[x]; if (Math.abs(((x - i + W + 36) % W) - 36) > 9) opp += rel[x]; }
  return { deg: (Math.atan2(sy, sx) * 180 / Math.PI + 360) % 360, conf: 1 - opp / tot };
}
// fotka { W, H, d } a uzavřený obrys plodu (body fotky) se středem x, y
export function stalkDir(img, line, { x, y }) {
  const R = Math.max(...line.map(p => Math.hypot(p[0] - x, p[1] - y))) * SPAN;
  return decode(logits(crop(img, x, y, R), rhoOf(line.map(p => [(p[0] - x) / R, (p[1] - y) / R]))));
}
