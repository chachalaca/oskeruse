// Kde na fotce leží plody: malá konvoluční síť nad fotkou zmenšenou na 1 bod = 1 mm. Pro každé políčko 4 × 4 mm řekne, zda je v něm střed plodu,
// kde přesně je a jak velký kroužek se do plodu vejde. Naučená na fotkách, kde jsou označené všechny plody, viz tools/README.md (locate-*.mjs); váhy jsou v locate-weights.js.
import { WEIGHTS } from "./locate-weights.js";
import { forwardMap, unpack } from "./net.js";
export const CELL = 4, SURE = .4; // SURE = od jaké jistoty se kroužek bere jako plod
export const LAYERS = [[3, 16, 5, 5, 2], [16, 32, 3, 3, 2], [32, 32, 3, 3, 1], [32, 32, 3, 3, 1], [32, 48, 3, 3, 1], [48, 4, 1, 1, 1]]; // vstupy, výstupy, jádro, krok; stejné jako v tools/locate-train.c
// barva fotky { W, H, d } po čtverečcích q × q bodů vůči barvě bílé podložky wb → { w, h, A: [barva][řádek][sloupec] }
export function grid({ W, H, d }, q, wb) {
  const w = Math.max(1, Math.floor(W / q)), h = Math.max(1, Math.floor(H / q)), A = new Float32Array(3 * w * h), m = Math.max(1, Math.min(4, Math.round(q)));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let a = 0, b = 0, c = 0;
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const k = (Math.min(H - 1, Math.floor((y + (j + .5) / m) * q)) * W + Math.min(W - 1, Math.floor((x + (i + .5) / m) * q))) * 3; a += d[k]; b += d[k + 1]; c += d[k + 2]; }
    const o = y * w + x, n = m * m; A[o] = (a / n / wb[0] - .6) * 2.5; A[w * h + o] = (b / n / wb[1] - .6) * 2.5; A[2 * w * h + o] = (c / n / wb[2] - .6) * 2.5; }
  return { w, h, A };
}
const EDGE = 24; // mm bílého okraje kolem fotky, stejně jako při učení (násobek CELL)
function framed({ w, h, A }) { const W = w + 2 * EDGE, H = h + 2 * EDGE, O = new Float32Array(3 * W * H).fill(1); for (let c = 0; c < 3; c++) for (let y = 0; y < h; y++) O.set(A.subarray((c * h + y) * w, (c * h + y + 1) * w), (c * H + y + EDGE) * W + EDGE); return { w: W, h: H, A: O }; }
let nets = null;
// fotka, bodů na mm a barva podložky → [{ x, y, r, conf }] v bodech fotky, od nejjistějšího; kroužky se nepřekrývají
export function locate(img, px, wb, sure = SURE, net = (nets ||= unpack(WEIGHTS, LAYERS))[0]) {
  const { w, h, A } = forwardMap(net, LAYERS, framed(grid(img, px, wb))), n = w * h, C = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * w + x, v = A[o], p = 1 / (1 + Math.exp(-v)); if (p < sure) continue;
    let top = true; for (let j = -1; j <= 1 && top; j++) for (let i = -1; i <= 1; i++) if ((i || j) && x + i >= 0 && y + j >= 0 && x + i < w && y + j < h && A[o + j * w + i] > v) { top = false; break; }
    if (top) C.push({ x: ((x + .5 + A[n + o]) * CELL - EDGE) * px, y: ((y + .5 + A[2 * n + o]) * CELL - EDGE) * px, r: 11 * Math.exp(A[3 * n + o]) * px, conf: p }); }
  const F = []; for (const f of C.sort((a, b) => b.conf - a.conf)) if (!F.some(g => Math.hypot(g.x - f.x, g.y - f.y) < .6 * (g.r + f.r))) F.push(f);
  return F;
}
