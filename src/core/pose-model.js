// Hodí se plod k měření? Malá konvoluční síť nad celým plodem v kruhových souřadnicích (0 = střed obrysu, 1 = jeho okraj) řekne, zda je plod zčásti zakrytý
// a zda leží stopkou nebo kalichem k fotoaparátu (délka by pak vyšla zkrácená), viz tools/README.md (pose-*.mjs); váhy jsou v pose-weights.js.
import { WEIGHTS } from "./pose-weights.js";
import { crop, rhoOf, S, SPAN } from "./stalk-model.js";
import { W, unpack, forward, normalize } from "./net.js";
export const H = 40, OUT = ["covered", "position", "notfruit"];
export const LAYERS = [[4, 12, 5, 5, 2, 2, H, 20], [12, 16, 5, 5, 2, 2, 20, 10], [16, 24, 3, 5, 2, 1, 10, 5], [24, 32, 5, 5, 1, 0, 5, 1], [32, 24, 1, 9, 1, 0, 1, 1], [24, 3, 1, 5, 1, 0, 1, 1]]; // stejné jako v tools/pose-train.c
function input(px, rho) {
  const A = new Float32Array(4 * H * W), rm = rho.reduce((a, b) => a + b, 0) / 360, lim = v => Math.max(0, Math.min(S - 1.001, v));
  for (let x = 0; x < W; x++) { const g = x * 360 / W, a = g * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), ro = rho[g];
    for (let y = 0; y < H; y++) { const d = ro * (.04 + 1.36 * y / (H - 1)), X = lim((d * ca + 1) * S / 2 - .5), Y = lim((d * sa + 1) * S / 2 - .5), xi = X | 0, yi = Y | 0, u = X - xi, v = Y - yi, z = (yi * S + xi) * 3;
      for (let c = 0; c < 3; c++) A[(c * H + y) * W + x] = (px[z + c] * (1 - u) + px[z + 3 + c] * u) * (1 - v) + (px[z + S * 3 + c] * (1 - u) + px[z + S * 3 + 3 + c] * u) * v;
      A[(3 * H + y) * W + x] = (ro / rm - 1) * 8; } }
  return normalize(A, H * W);
}
let nets = null;
// výřez jako pro stopku a vzdálenost okraje po stupních → tři skóre (logity) v pořadí OUT
export function logits(px, rho, from = nets ||= unpack(WEIGHTS, LAYERS)) {
  const A = input(px, rho), z = [0, 0, 0];
  for (const n of from) { const o = forward(n, LAYERS, A); for (let c = 0; c < 3; c++) { const v = o.subarray(c * W, c * W + W), m = v.reduce((a, b) => Math.max(a, b), -1e9); z[c] += (m + Math.log(v.reduce((s, t) => s + Math.exp(t - m), 0) / W)) / from.length; } }
  return z;
}
// fotka { W, H, d } a uzavřený obrys plodu (body fotky) se středem x, y → pravděpodobnosti { covered, position, notfruit }
export function poseOf(img, line, { x, y }) {
  const R = Math.max(...line.map(p => Math.hypot(p[0] - x, p[1] - y))) * SPAN, z = logits(crop(img, x, y, R), rhoOf(line.map(p => [(p[0] - x) / R, (p[1] - y) / R])));
  return Object.fromEntries(OUT.map((k, i) => [k, 1 / (1 + Math.exp(-z[i]))]));
}
