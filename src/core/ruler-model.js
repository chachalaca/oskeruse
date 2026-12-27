// Měřítko z pravítka, krejčovského nebo skládacího metru: malá konvoluční síť najde na šedé fotce místa s milimetrovými ryskami, směr pravítka a přibližnou rozteč.
// Přesná rozteč se pak spočítá z obrazu v nalezeném směru. Naučená na skutečných i nakreslených pravítkách, viz tools/README.md (ruler-*); váhy jsou v ruler-weights.js.
import { WEIGHTS } from "./ruler-weights.js";
import { forwardMap, unpack } from "./net.js";
export const LAYERS = [[1, 12, 5, 5, 2], [12, 24, 3, 3, 2], [24, 32, 3, 3, 2], [32, 48, 3, 3, 2], [48, 48, 3, 3, 1], [48, 4, 1, 1, 1]], STEP = 16, MID = 5.3, SURE = .5; // stejné jako v tools/ruler-train.c
let nets = null; const own = () => (nets ||= unpack(WEIGHTS, LAYERS))[0];
export function gray({ W, H, d }) { const g = new Float32Array(W * H); for (let i = 0; i < W * H; i++) g[i] = .3 * d[i * 3] + .6 * d[i * 3 + 1] + .1 * d[i * 3 + 2]; return g; }
// místa s ryskami na šedém obrazu: [{ x, y, a (směr pravítka, rad), per (bodů na mm), p }]
export function spots({ g, W, H }, net = own(), sure = SURE) {
  if (W < 48 || H < 48) return []; const { w: m, h: n, A: O } = forwardMap(net, LAYERS, { w: W, h: H, A: g.map(v => (v - 128) / 64) }), N = m * n, C = [];
  for (let k = 0; k < N; k++) { const p = 1 / (1 + Math.exp(-O[k])); if (p >= sure) C.push({ x: ((k % m) + .5) * STEP, y: ((k / m | 0) + .5) * STEP, a: Math.atan2(O[2 * N + k], O[N + k]) / 2, per: MID * Math.exp(O[3 * N + k]), p }); }
  return C;
}
// Síla opakování rysek kolem místa c: úsek len mm ve směru a, rozteče per × (1 ± range); součet přes posuny napříč. → { F (amplitudy), q (nejlepší čistota 0–1) } nebo null
// Sčítat se musí: přes delší centimetrové čáry vzniká stejně silný rytmus o desetinu vedle, u okraje se všemi ryskami ne, takže v součtu vždy vyhraje milimetr.
const TAB = new Map(), DENS = 6, K = 41, OFFS = Array.from({ length: 19 }, (_, i) => (i - 9) / 2); // vzorků na mm, zkoušených roztečí, posuny v mm
function table(len, range) { const key = len + "/" + range; if (!TAB.has(key)) { const n = len * DENS, c = new Float32Array(K * n), s = new Float32Array(K * n); for (let k = 0; k < K; k++) for (let i = 0; i < n; i++) { const w = 2 * Math.PI / DENS * (1 + range * (2 * k / (K - 1) - 1)) * i; c[k * n + i] = Math.cos(w); s[k * n + i] = Math.sin(w); } TAB.set(key, { c, s }); } return TAB.get(key); }
function rhythm({ g, W, H }, c, a, per, len, range) {
  const n = len * DENS, T = table(len, range), s = per / DENS, line = new Float32Array(n), hp = new Float32Array(n), F = new Float64Array(K), win = DENS / 2, u = [Math.cos(a), Math.sin(a)], v = [-u[1], u[0]], e4 = .25 * per; let q = 0;
  const at = (x, y) => { const i = Math.floor(x), j = Math.floor(y); if (i < 0 || j < 0 || i >= W - 1 || j >= H - 1) return NaN; const a = x - i, b = y - j, k = j * W + i; return (g[k] * (1 - a) + g[k + 1] * a) * (1 - b) + (g[k + W] * (1 - a) + g[k + W + 1] * a) * b; };
  for (const o of OFFS) { const X = c.x + v[0] * o * per, Y = c.y + v[1] * o * per; let miss = 0, e = 0;
    for (let i = 0; i < n; i++) { const d = (i - n / 2) * s, z = (at(X + u[0] * d - v[0] * e4, Y + u[1] * d - v[1] * e4) + at(X + u[0] * d + v[0] * e4, Y + u[1] * d + v[1] * e4)) / 2; line[i] = z; if (z !== z) miss++; }
    if (miss > n * .4) continue;
    for (let i = 0; i < n; i++) { let z = 0; if (i >= win && i < n - win) { let m = (line[i - win] + line[i + win]) / 2; for (let k = 1 - win; k < win; k++) m += line[i + k]; z = line[i] - m / (2 * win); z = z !== z ? 0 : Math.max(-30, Math.min(30, z)); } z *= .5 - .5 * Math.cos(2 * Math.PI * (i + .5) / n); hp[i] = z; e += z * z; }
    if (e / n < .3) continue; let top = 0;
    for (let k = 0; k < K; k++) { let re = 0, im = 0; for (let i = 0, j = k * n; i < n; i++, j++) { re += hp[i] * T.c[j]; im += hp[i] * T.s[j]; } const P = re * re + im * im; F[k] += Math.sqrt(P); if (P > top) top = P; } q = Math.max(q, 3 * top / e / n); }
  return q ? { F, q } : null;
}
// vrchol amplitud → rozteč
function peak(F, per, range) { let b = 1; for (let k = 1; k < K - 1; k++) if (F[k] > F[b]) b = k; const m = F[b - 1] - 2 * F[b] + F[b + 1], d = m < 0 ? Math.max(-.5, Math.min(.5, (F[b - 1] - F[b + 1]) / (2 * m))) : 0; return per / (1 + range * (2 * (b + d) / (K - 1) - 1)); }
const med = a => [...a].sort((x, y) => x - y)[a.length >> 1], turn = (a, b) => Math.abs(Math.atan(Math.tan(a - b)));
function shrink(g, W, H, f) { if (f === 1) return { g, W, H }; const w = Math.floor(W / f), h = Math.floor(H / f), o = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) s += g[(y * f + j) * W + x * f + i]; o[y * w + x] = s / f / f; } return { g: o, W: w, H: h }; }
// Čistota rozhoduje: síť občas označí trávu, papír nebo prkno, ale tam se nic pravidelně neopakuje (čistota do 0,4; skutečné rysky 0,55 a víc).
export const LEAST = { s: 8, mm: 40, q: .45, bent: .04 };
export const rulerOk = r => !!r && r.score >= LEAST.s && r.mm >= LEAST.mm && r.q >= LEAST.q && r.bent <= LEAST.bent;
// → { px (bodů na mm uprostřed), slope (o kolik se log px změní na bod fotky podél pravítka: fotka šikmo má na každém konci jiné měřítko), u (směr), c (střed), a, b (konce),
//     n (míst s ryskami), mm (délka přečteného úseku), score, q (čistota rysek), bent (medián odchylky míst od proložené přímky: u ohnutého pásma velký) } nebo null
export function findRuler({ W, H, d }, net = own()) {
  const g = gray({ W, H, d }); let best = null;
  // plné rozlišení (f = 1) by přečetlo jen drobná pravítka pod 4,5 bodu na mm a trvalo by čtyřikrát déle
  for (const f of [2, 4]) { const r = read(shrink(g, W, H, f), net); if (r) { r.px *= f; r.net *= f; r.slope /= f; for (const q of [r.a, r.b, r.c]) { q[0] *= f; q[1] *= f; } if (!best || r.score * r.q > best.score * best.q) best = r; } if (rulerOk(best)) break; }
  return best;
}
// měřítko u bodu fotky = v místě pravítka proti němu, za konci pravítka nejvýš o kousek dál
export function scaleAt(r, x, y) { const t = v => (v[0] - r.c[0]) * r.u[0] + (v[1] - r.c[1]) * r.u[1], lo = t(r.a), hi = t(r.b), m = (hi - lo) * .15; return r.px * Math.exp(r.slope * Math.max(lo - m, Math.min(hi + m, t([x, y])))); }
// přímka v = p + k t, na které se shodne nejvíc bodů [t, v, váha] (v = log rozteče); nejvýš 25 % změny po celé délce
function line(E, tol) { const L = Math.max(...E.map(e => e[0])) - Math.min(...E.map(e => e[0])) || 1; let b = null;
  const fit = (p, k) => { const s = E.reduce((t, e) => t + e[2] * Math.exp(-(((e[1] - p - k * e[0]) / tol) ** 2)), 0) * (1 - .3 * Math.abs(k * L)); if (!b || s > b.s) b = { s, p, k }; };
  for (const e of E) { fit(e[1], 0); for (const f of E) if (f[0] - e[0] > .3 * L) { const k = (f[1] - e[1]) / (f[0] - e[0]); if (Math.abs(k * L) < .25) fit(e[1] - k * e[0], k); } }
  for (let i = 0; i < 4; i++) { let w = 0, t = 0, v = 0, tt = 0, tv = 0; for (const [x, y, q] of E) { const g = q * Math.exp(-(((y - b.p - b.k * x) / tol) ** 2)); w += g; t += g * x; v += g * y; tt += g * x * x; tv += g * x * y; } const D = w * tt - t * t, k = D > 1e-9 * w * tt ? (w * tv - t * v) / D : 0; if (Math.abs(k * L) < .25) { b.k = k; b.p = (v - k * t) / w; } }
  return b; }
function read(I, net) {
  // skupina míst, která leží v jednom pruhu a mají podobný směr i rozteč
  const C = spots(I, net); let best = null;
  for (const c of C) { const u = [Math.cos(c.a), Math.sin(c.a)], G = C.filter(m => { const l = Math.hypot(m.x - c.x, m.y - c.y); return Math.abs(Math.log(m.per / c.per)) < .22 && turn(m.a, c.a) < .35 && Math.abs((m.y - c.y) * u[0] - (m.x - c.x) * u[1]) < 6 * c.per + .17 * l; }), s = G.reduce((t, m) => t + m.p, 0); if (G.length >= 3 && (!best || s > best.s)) best = { s, G }; }
  if (!best) return null; const { G } = best, cs = G.reduce((t, m) => [t[0] + m.p * Math.cos(2 * m.a), t[1] + m.p * Math.sin(2 * m.a)], [0, 0]), A = Math.atan2(cs[1], cs[0]) / 2, u = [Math.cos(A), Math.sin(A)], cx = med(G.map(m => m.x)), cy = med(G.map(m => m.y)), at = m => (m.x - cx) * u[0] + (m.y - cy) * u[1];
  // odhad sítě proložený přímkou, kolem něj přesná rozteč v nejvýš 18 místech rozložených po pravítku; blíž odhadu má přednost, protože centimetrové čáry dělají falešný rytmus o desetinu vedle
  const g0 = line(G.map(m => [at(m), Math.log(m.per), m.p]), .08), Q = [...G].sort((a, b) => at(a) - at(b)), n = Math.min(18, Q.length), E = [], R = .13;
  for (let i = 0; i < n; i++) { const m = Q[Math.floor((i + .5) * Q.length / n)], per = Math.exp(g0.p + g0.k * at(m)), v = G.reduce((t, k) => Math.hypot(k.x - m.x, k.y - m.y) < 25 * per ? [t[0] + k.p * Math.cos(2 * k.a), t[1] + k.p * Math.sin(2 * k.a)] : t, [0, 0]), a = Math.atan2(v[1], v[0]) / 2; let b = null;
    for (const t of [-.05, 0, .05]) { const r = rhythm(I, m, a + t, per, 34, R); if (r && (!b || r.q > b.q)) b = r; } if (!b) continue; b.F.forEach((x, k) => { b.F[k] = x * Math.exp(-((Math.log(1 + R * (2 * k / (K - 1) - 1)) / .09) ** 2)); }); E.push([at(m), Math.log(peak(b.F, per, R)), b.q]); }
  if (E.length < 3) return null; const l = line(E, .015), t = Q.map(at), lo = t[0], hi = t.at(-1), mid = (lo + hi) / 2, px = Math.exp(l.p + l.k * mid), P = q => [cx + u[0] * q, cy + u[1] * q], q = med(E.map(e => e[2]));
  return { px, slope: l.k, u, c: P(mid), a: P(lo), b: P(hi), n: G.length, mm: (hi - lo) / px + 15, score: best.s * q, q, bent: med(E.map(e => Math.abs(e[1] - l.p - l.k * e[0]))), net: Math.exp(g0.p + g0.k * mid) };
}
