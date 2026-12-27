// Změření plodů na fotce s pravítkem bez zásahu člověka: měřítko z milimetrových rysek pravítka nebo metru, obrysy plodů kreslí naučený model.
// Vstup { W, H, d } (d = RGB po bajtech), výstup { ok, why, px (bodů na mm), fruits: [{ min, max, x, y, line }] } – průměry v mm bez korekce, line = obrys.
// Raději odmítne, než aby hádalo: čte plody na bílém talíři nebo papíru, s rovným pravítkem v libovolném směru.
import { stalkDir, SURE } from "./stalk-model.js";
import { locate } from "./locate-model.js";
import { outlineOf } from "./outline-model.js";
import { poseOf } from "./pose-model.js";
import { findRuler, rulerOk, scaleAt } from "./ruler-model.js";
export const VERSION = 7; // 7 = pravítko hledá naučený model (v libovolném směru) a počítá se s tím, že na šikmé fotce je měřítko na každém konci jiné; 5 = směr ke stopce určuje naučený model, dřív se bral užší konec; 6 = naučené modely i hledají plody, kreslí obrys a vynechají nevhodné plody

const N = 512, COS = [], SIN = [];
for (let i = 0; i < N; i++) { COS[i] = Math.cos(2 * Math.PI * i / N); SIN[i] = Math.sin(2 * Math.PI * i / N); }
function fft(re, im) {
  for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let l = 2; l <= N; l <<= 1) { const h = l >> 1, s = N / l;
    for (let i = 0; i < N; i += l) for (let k = 0; k < h; k++) {
      const c = COS[k * s], n = -SIN[k * s], a = re[i + k + h] * c - im[i + k + h] * n, b = re[i + k + h] * n + im[i + k + h] * c;
      re[i + k + h] = re[i + k] - a; im[i + k + h] = im[i + k] - b; re[i + k] += a; im[i + k] += b; } }
}

/* ---------------- měřítko ---------------- */
// Dřívější pravidlo, aplikace ho nepoužívá (jen porovnání a značky v tools/ruler-train.mjs): v krátkých úsecích řádků (a sloupců) hledá pravidelné rysky; platí perioda, na které se shodne nejvíc sousedních úseků
export function scaleByRule({ W, H, d }) {
  const g = new Float32Array(W * H); for (let i = 0; i < W * H; i++) g[i] = .3 * d[i * 3] + .6 * d[i * 3 + 1] + .1 * d[i * 3 + 2];
  const c = [], re = new Float64Array(N), im = new Float64Array(N), P = new Float64Array(N / 2);
  for (const o of [0, 1]) { const U = o ? H : W, V = o ? W : H;
    for (let v = 4; v < V - 4; v += 6) for (let u = 0; u + N <= U; u += N / 4) {
      const line = new Float64Array(N);
      for (let i = 0; i < N; i++) { let s = 0; for (let k = -2; k <= 2; k++) s += o ? g[(u + i) * W + v + k] : g[(v + k) * W + u + i]; line[i] = s / 5; }
      let e = 0;
      for (let i = 0; i < N; i++) { let s = 0, n = 0; for (let k = -10; k <= 10; k++) if (i + k >= 0 && i + k < N) { s += line[i + k]; n++; }
        const x = Math.max(-25, Math.min(25, line[i] - s / n)) * (.5 - .5 * COS[i]); re[i] = x; im[i] = 0; e += x * x; }
      if (e / N < 1) continue;
      fft(re, im); let tot = 0, bi = 0, bv = 0;
      for (let i = 0; i < N / 2; i++) { P[i] = re[i] ** 2 + im[i] ** 2; if (i >= 22) tot += P[i]; if (i >= 26 && i <= 150 && P[i] > bv) { bv = P[i]; bi = i; } }
      const q = (P[bi - 1] + P[bi] + P[bi + 1]) / tot; if (q < .35) continue;
      const a = Math.sqrt(P[bi - 1]), b = Math.sqrt(P[bi]), z = Math.sqrt(P[bi + 1]), dl = z > a ? (2 * z - b) / (b + z) : -(2 * a - b) / (a + b);
      c.push({ p: N / (bi + dl), q, u, v, o }); } }
  let best = null;
  for (const x of c) { let s = 0, w = 0, lo = x.u, hi = x.u; const us = new Set();
    for (const y of c) if (y.o === x.o && Math.abs(y.p / x.p - 1) < .02 && Math.abs(y.v - x.v) < 60) { s += y.q; w += y.q * y.p; us.add(y.u); lo = Math.min(lo, y.u); hi = Math.max(hi, y.u); }
    const score = s * Math.sqrt(us.size); if (!best || score > best.score) best = { score, px: w / s, spans: us.size, o: x.o, v: x.v, from: lo, to: hi + N, all: c }; } // o = 1 svisle; pravítko leží v pruhu kolem v, od from do to
  return best;
}

/* ---------------- plody ---------------- */
// přesná čtvercová vzdálenost k nejbližšímu bodu mimo masku (Felzenszwalb)
function dist(f, w, h) {
  const D = new Float64Array(w * h), one = (a, n) => { const v = new Int32Array(n), z = new Float64Array(n + 1), o = new Float64Array(n); let k = 0; z[0] = -1e9; z[1] = 1e9;
    for (let q = 1; q < n; q++) { let s; do s = ((a[q] + q * q) - (a[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); while (s <= z[k] && --k > -1); k++; v[k] = q; z[k] = s; z[k + 1] = 1e9; }
    k = 0; for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; o[q] = (q - v[k]) ** 2 + a[v[k]]; } return o; };
  for (let x = 0; x < w; x++) { const a = new Float64Array(h); for (let y = 0; y < h; y++) a[y] = f[y * w + x] ? 1e7 : 0; const o = one(a, h); for (let y = 0; y < h; y++) D[y * w + x] = o[y]; }
  for (let y = 0; y < h; y++) D.set(one(D.slice(y * w, y * w + w), w), y * w);
  return D;
}
// otevření kruhem o poloměru r: zmizí vše užší (stopky, písmo, rysky, špičky mezi dotýkajícími se plody)
function open(f, r, w, h) { const D = dist(f, w, h), e = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) e[i] = D[i] > r * r ? 0 : 1; const G = dist(e, w, h); return e.map((_, i) => G[i] < r * r ? 1 : 0); }
function label(f, w, h) { const L = new Int32Array(w * h), C = [null];
  for (let i = 0; i < w * h; i++) if (f[i] && !L[i]) { const c = { n: 0, edge: 0 }, id = C.length, st = [i], go = q => { if (f[q] && !L[q]) { L[q] = id; st.push(q); } }; L[i] = id;
    while (st.length) { const q = st.pop(), x = q % w, y = (q / w) | 0; c.n++; if (!x || !y || x === w - 1 || y === h - 1) c.edge++; if (x) go(q - 1); if (x < w - 1) go(q + 1); if (y) go(q - w); if (y < h - 1) go(q + w); }
    C.push(c); }
  return { L, C }; }

// zmenšená fotka k× a barva bílé podložky
export function prepare({ W, H, d }, k = 3) {
  const w = Math.floor(W / k), h = Math.floor(H / k), R = new Float32Array(w * h * 3), bg = [[], [], []];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { let s = 0; for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) s += d[((y * k + j) * W + x * k + i) * 3 + c]; R[(y * w + x) * 3 + c] = s / k / k; }
  // bílá podložka = medián světlých nebarevných bodů; podle ní se vyrovná bílá
  let seen = 0;
  for (let i = 0; i < w * h; i += 7) { const p = [R[i * 3], R[i * 3 + 1], R[i * 3 + 2]], M = Math.max(...p), n = Math.min(...p); seen++; if (M > 110 && (M - n) / M < .25) p.forEach((v, c) => bg[c].push(v)); }
  const white = bg[0].length / seen, wb = bg.map(p => p.length ? p.sort((a, b) => a - b)[p.length >> 1] : 200);
  return { w, h, k, R, wb, white, img: { W, H, d } };
}
// obrysy a stopky plodů, jejichž středy a poloměry jsou známé (body fotky)
export function trace(P, px, seeds) {
  const { w, h, k, R, wb } = P, u = px / k;
  const O = seeds.map(f => ({ P: outlineOf(P.img, f).line.map(q => q.map(v => v / k)) })), V = (x, y) => { const i = (Math.max(0, Math.min(h - 1, Math.round(y))) * w + Math.max(0, Math.min(w - 1, Math.round(x)))) * 3; return Math.max(R[i] / wb[0], R[i + 1] / wb[1], R[i + 2] / wb[2]); };
  return O.map(({ P }, me) => { const st = stalkAt(P, O.filter((_, i) => i !== me).map(o => o.P), V, u); return { P, st }; });
}
// velikost a střed uzavřeného obrysu (v jednotkách obrysu)
// Oprava obrysu kliknutím: obrys projde bodem q, okolí se plynule přizpůsobí (čím větší posun, tím delší úsek), dřív určené body (pins =
// pořadí bodů v obrysu) zůstanou na místě. Posouvá se jen od středu c a k němu, takže se obrys nepřekříží. r = poloměr kroužku plodu.
// Klik u středu nebo daleko vně plodu nic neudělá (null).
export function pullTo(line, pins, c, r, q, fine = false) {
  const n = line.length, rad = p => Math.hypot(p[0] - c[0], p[1] - c[1]), ang = p => Math.atan2(p[1] - c[1], p[0] - c[0]), aq = ang(q), rq = rad(q), gap = (a, b) => { const k = Math.abs(a - b); return Math.min(k, n - k); };
  let i = 0, m = 1e9; line.forEach((p, j) => { const d = Math.abs(Math.atan2(Math.sin(ang(p) - aq), Math.cos(ang(p) - aq))) + Math.abs(rad(p) - rq) / r * .02; if (d < m) { m = d; i = j; } });
  const d = rq - rad(line[i]); if (rq < .3 * r || d > .45 * r) return null;
  const keep = pins.filter(p => gap(p, i) > 2), s = Math.max(fine ? 3 : 8, Math.abs(d) / r * (fine ? 20 : 40)) * n / 180;
  const L = line.map((p, j) => { if (j === i) return [q[0], q[1]]; let w = Math.exp(-((gap(j, i) / s) ** 2)); for (const k of keep) w *= 1 - Math.exp(-((gap(j, k) / Math.min(8 * n / 180, gap(i, k) / 2.5)) ** 2));
    const l = rad(p) || 1, z = Math.max(.1 * r, l + d * w) / l; return [c[0] + (p[0] - c[0]) * z, c[1] + (p[1] - c[1]) * z]; });
  return { line: L, pins: [...keep, i] };
}
export function outlineSize(P) {
  let A = 0, X = 0, Y = 0; P.forEach(([x, y], i) => { const [a, b] = P[(i + 1) % P.length], c = x * b - a * y; A += c / 2; X += (x + a) * c / 6; Y += (y + b) * c / 6; });
  const [min, max] = calipers(P); return { x: X / A, y: Y / A, eq: 2 * Math.sqrt(Math.abs(A) / Math.PI), min, max };
}
// kroužky vepsané do plodů (body fotky); plody hledá model z locate-model.js
export function seedsOf(img, px, k = 3, P = prepare(img, k)) { return { white: P.white, seeds: locate(img, px, P.wb) }; }
// Dřívější hledání podle pravidel: barevné nebo tmavé skvrny na světlém podkladu, v nich místa nejdál od okraje. Aplikace ho nepoužívá, slouží jen k porovnání v tools/locate-train.mjs.
export function seedsByRule(img, px, k = 3, P = prepare(img, k)) {
  const { w, h, R, wb, white } = P, u = px / k; // u = bodů zmenšeniny na mm
  let m = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) { const r = R[i * 3] / wb[0], g = R[i * 3 + 1] / wb[1], b = R[i * 3 + 2] / wb[2], M = Math.max(r, g, b), n = Math.min(r, g, b), s = M ? (M - n) / M : 0;
    const hue = M === n ? 0 : M === r ? ((g - b) / (M - n) * 60 + 360) % 360 : M === g ? 120 + (b - r) / (M - n) * 60 : 240 + (r - g) / (M - n) * 60;
    m[i] = M < .38 || (s > .27 && (hue < 85 || hue > 320)) ? 1 : 0; }
  // odlesky (díry do 1,5 cm²) zaplnit, úzké věci odstranit, pryč i plochy u okraje fotky (stůl) a drobky
  let l = label(m.map(v => v ? 0 : 1), w, h); m = m.map((v, i) => v || (l.C[l.L[i]].n < 150 * u * u && !l.C[l.L[i]].edge) ? 1 : 0);
  let f = open(m, Math.max(1.5, 3 * u), w, h); l = label(f, w, h); f = f.map((v, i) => v && l.C[l.L[i]].edge <= 25 * u && l.C[l.L[i]].n >= 100 * u * u ? 1 : 0);
  // středy plodů = vrcholy vzdálenosti od okraje
  const D = dist(f, w, h), pk = [];
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) { const v = D[y * w + x]; if (v < (6 * u) ** 2 || v > (26 * u) ** 2) continue;
    let top = true; for (let j = -2; j <= 2 && top; j++) for (let i = -2; i <= 2; i++) if (D[(y + j) * w + x + i] > v) { top = false; break; }
    if (top) pk.push({ x, y, r: Math.sqrt(v) - .5 }); }
  pk.sort((a, b) => b.r - a.r);
  let F = []; for (const p of pk) if (!F.some(q => Math.hypot(q.x - p.x, q.y - p.y) < 1.1 * q.r)) F.push(p);
  if (!F.length) return { white, seeds: [] };
  const md = F[Math.min(F.length, 8) >> 1].r; F = F.filter(p => p.r > .62 * md && p.r < 1.55 * md);
  return { white, seeds: F.map(f => ({ x: f.x * k, y: f.y * k, r: f.r * k })) };
}
export function findFruits(img, px, k = 3, P = prepare(img, k)) {
  const { white, seeds: F } = seedsOf(img, px, k, P), u = px / k;
  return { white, fruits: trace(P, px, F).map(({ P, st }, i) => { const z = outlineSize(P);
    return { x: Math.round(z.x * k), y: Math.round(z.y * k), r: F[i].r / px, eq: z.eq / u, min: z.min / u, max: z.max / u, line: P.map(q => q.map(v => Math.round(v * k))), stalk: st && st.map(v => Math.round(v * k)) }; }).sort((a, b) => a.x - b.x) };
}
// nejmenší a největší šířka obrysu, jako by se plod otáčel v posuvce
function calipers(P) { let mn = 1e9, mx = 0; for (let a = 0; a < 180; a += 2) { const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180); let l = 1e9, h = -1e9; for (const [x, y] of P) { const v = x * c + y * s; if (v < l) l = v; if (v > h) h = v; } mn = Math.min(mn, h - l); mx = Math.max(mx, h - l); } return [mn, mx]; }
const inside = (P, x, y) => { let r = false; P.forEach(([a, b], i) => { const [c, d] = P[(i + 1) % P.length]; if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) r = !r; }); return r; };
// viditelná stopka = úzký tmavý proužek, který začíná na obrysu a pokračuje aspoň 2,5 mm ven; směrem k pravítku (dolů) se nehledá, pletly by se rysky
function stalkAt(P, others, V, u) {
  const n = P.length, cx = mean(P.map(p => p[0])), cy = mean(P.map(p => p[1])), per = P.reduce((s, p, i) => s + Math.hypot(p[0] - P[(i + 1) % n][0], p[1] - P[(i + 1) % n][1]), 0) / u / n; // mm na bod obrysu
  const D = [1, 1.6, 2.2, 2.8], hit = D.map(d => P.map(([x, y]) => { const l = Math.hypot(x - cx, y - cy), X = x + (x - cx) / l * d * u, Y = y + (y - cy) / l * d * u; return (y - cy) / l > .55 || others.some(o => inside(o, X, Y) || o.some(q => Math.hypot(q[0] - X, q[1] - Y) < .8 * u)) ? null : V(X, Y); }));
  let best = null;
  for (let i = 0; i < n; i++) { let q = 0, at = i, ok = true;
    for (const H of hit) { let m = 9, k = at; for (let e = -2; e <= 2; e++) { const v = H[(at + e + n) % n]; if (v != null && v < m) { m = v; k = (at + e + n) % n; } }
      const g = Math.round(2.6 / per), a = H[(k - g + n) % n], b = H[(k + g) % n], bg = Math.min(a ?? 0, b ?? 0); // světlo musí být po obou stranách, jinak je to mezera mezi plody
      if (m > .78 * bg) { ok = false; break; } q += bg - m; at = k; }
    if (ok && (!best || q > best.q)) best = { q, i }; }
  return best && P[best.i];
}

// Tvar z obrysu. Osa: vede-li z plodu viditelná stopka, míří k ní; jinak směr, podle kterého je obrys nejsouměrnější, s tím, že stopka bývá nahoře (od pravítka) a na užším konci.
// elong = délka v ose / největší šířka napříč; tip = šířka u stopky (10–22 % délky) proti elipse stejné šířky: 1 = oblý konec, méně = zúžený
// kind: hruška | ovál | kulatý | null (osa není jasná a možné osy dávají různý tvar)
export const SHAPE = { tip: .9, elong: 1.08 };
export function shape(P, st, minElong = 0) { // minElong: jen osy, podle kterých je plod aspoň takhle protáhlý
  let A = 0, cx = 0, cy = 0; P.forEach(([x, y], i) => { const [a, b] = P[(i + 1) % P.length], c = x * b - a * y; A += c / 2; cx += (x + a) * c / 6; cy += (y + b) * c / 6; }); cx /= A; cy /= A;
  const all = [], want = st && Math.atan2(st[1] - cy, st[0] - cx) * 180 / Math.PI, turn = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
  const kind = a => a.tip < SHAPE.tip ? "hruška" : a.elong >= SHAPE.elong ? "ovál" : "kulatý";
  for (let deg = 0; deg < 360; deg += 3) { if (st && turn(deg, want) > 16) continue; // deg = směr od středu ke stopce
    const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), Q = P.map(([x, y]) => [(x - cx) * c + (y - cy) * s, (y - cy) * c - (x - cx) * s]);
    const u = Q.map(q => q[0]), lo = Math.min(...u), hi = Math.max(...u), L = hi - lo, N = 50, W = [], M = [];
    for (let k = 2; k < N - 1; k++) { const t = hi - L * k / N; let a = 1e9, b = -1e9; Q.forEach(([x, y], i) => { const [z, v] = Q[(i + 1) % Q.length]; if ((x <= t) !== (z <= t)) { const e = y + (v - y) * (t - x) / (z - x); a = Math.min(a, e); b = Math.max(b, e); } }); W[k] = b - a; M.push((a + b) / 2); }
    const wide = Math.max(...W.slice(2)), m = mean(M), end = f => { const K = [5, 6, 7, 8, 9, 10, 11]; return mean(K.map(k => W[f ? k : N - k])) / wide / mean(K.map(k => 2 * Math.sqrt(k / N * (1 - k / N)))); };
    const a = { deg, elong: L / wide, tip: end(true), asym: Math.sqrt(mean(M.map(v => (v - m) ** 2))) / wide, c, s, lo, hi }, blunt = a.tip - end(false), up = turn(deg, -90);
    a.cost = a.asym + .1 * Math.max(0, blunt) - .03 * (a.elong - 1) + (st ? 0 : up <= 40 ? 0 : up <= 100 ? .01 : .03); all.push(a); }
  const fit = all.filter(a => a.elong >= minElong), best = (fit.length ? fit : all).reduce((x, y) => y.cost < x.cost ? y : x), near = all.filter(a => a.cost <= best.cost + .005), k = kind(best);
  const at = u => [cx + u * best.c, cy + u * best.s];
  return { elong: best.elong, tip: best.tip, asym: best.asym, kind: st || near.every(a => kind(a) === k) ? k : null, seen: !!st, stalk: at(best.hi), calyx: at(best.lo) };
}

// Rozměry podél osy (stopka → kalich) v jednotkách obrysu a obrys otočený stopkou nahoru, zmenšený na délku 1 (x = napříč od osy, y = od stopky)
// length, width = největší šířka napříč, wStalk / wCalyx = šířka ve čtvrtině délky od stopky / od kalichu
export function profile(P, { stalk: [sx, sy], calyx: [kx, ky] }) {
  const L0 = Math.hypot(kx - sx, ky - sy), c = (kx - sx) / L0, s = (ky - sy) / L0, Q = P.map(([x, y]) => [(y - sy) * c - (x - sx) * s, (x - sx) * c + (y - sy) * s].map((v, i) => i ? v : -v));
  const ys = Q.map(q => q[1]), y0 = Math.min(...ys), L = Math.max(...ys) - y0, line = Q.map(([x, y]) => [x / L, (y - y0) / L]);
  const chord = t => { let a = 1e9, b = -1e9; line.forEach(([x, y], i) => { const [v, z] = line[(i + 1) % line.length]; if ((y <= t) !== (z <= t)) { const e = x + (v - x) * (t - y) / (z - y); a = Math.min(a, e); b = Math.max(b, e); } }); return [a, b]; };
  const w = t => { const [a, b] = chord(t); return (b - a) * L; }; let width = 0; for (let t = .05; t < .96; t += .01) width = Math.max(width, w(t));
  return { length: L, width, wStalk: w(.25), wCalyx: w(.75), line, chord };
}

export const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
export const sd = a => a.length < 2 ? null : Math.sqrt(a.reduce((s, x) => s + (x - mean(a)) ** 2, 0) / (a.length - 1));
export const ruleOk = s => !!s && s.score >= 14 && s.spans >= 3 && s.px <= 16.5;
// Měřítko fotky: { px (bodů na mm uprostřed pravítka), a, b (konce přečteného úseku), slope, u, c (viz ruler-model.js), bent, score } nebo null. Když si model není jistý, zkusí se dřívější pravidlo:
// čte jen pravítko rovnoběžné s okrajem fotky, ale nikdy nenašlo pravítko tam, kde není.
export function findScale(img) {
  const r = findRuler(img); if (rulerOk(r)) return r;
  const s = scaleByRule(img); if (!ruleOk(s)) return null;
  const q = t => s.o ? [s.v, t] : [t, s.v]; return { px: s.px, a: q(s.from), b: q(s.to), slope: 0, u: s.o ? [0, 1] : [1, 0], c: q((s.from + s.to) / 2), bent: 0, score: s.score };
}
// kolikrát je v místě plodu měřítko větší než uprostřed pravítka
export const ratioAt = (s, x, y) => s?.slope ? scaleAt(s, x, y) / s.px : 1;
// plody na fotce při známém měřítku; uříznuté okrajem fotky se nepočítají
export function detect(img, px, k = 3, P) {
  const { white, fruits } = findFruits(img, px, k, P), out = f => { const r = f.max * px / 2 - px; return f.x < r || f.y < r || f.x > img.W - r || f.y > img.H - r; };
  return { white, fruits: fruits.filter(f => !out(f)) };
}
export function measure(img) {
  const s = findScale(img), no = (why, x = {}) => ({ ok: false, why, px: s?.px ?? null, score: s?.score ?? 0, fruits: [], ...x });
  if (!s) return no("bez čitelného pravítka", { ruler: false });
  const { white, fruits: all } = detect(img, s.px); for (const f of all) { f.k = ratioAt(s, f.x, f.y); f.eq /= f.k; f.min /= f.k; f.max /= f.k; } if (all.length <= 14) judge(img, all); const fruits = all.filter(f => !f.skip), left = all.filter(f => f.skip), bad = why => no(why, { ruler: true, fruits, left });
  if (s.bent > .02) return bad("metr není rovný");
  if (white < .5) return bad("plody nejsou na bílém podkladu");
  if (fruits.length < 3) return bad(all.length < 3 ? "nalezeny méně než 3 plody" : "k měření se hodí méně než 3 plody");
  const eq = fruits.map(f => f.eq);
  if (sd(eq) / mean(eq) >= .16) return bad("obrysy mají příliš různou velikost");
  if (mean(eq) / mean(fruits.map(f => f.r / f.k)) >= 2.4) return bad("plody se slévají");
  if (fruits.length > 8) return bad("mnoho plodů, část mohla uniknout");
  return { ok: true, why: null, ruler: true, px: s.px, score: s.score, scale: s, fruits, left };
}
// Směr ke stopce a posouzení, zda se plod hodí k měření: skip = důvod vynechání (klíč z WHY ve fruit-training.js), jinak null. Prahy jsou zvolené tak, aby dobrý plod vypadl jen výjimečně;
// plod s jasně vidět stopkou i kalichem na okrajích (velká jistota osy) k fotoaparátu natočený není, tmavou skvrnu uprostřed by si model spletl s kalichem.
export function judge(img, fruits) {
  orient(img, fruits);
  for (const f of fruits) { const p = poseOf(img, f.line, outlineSize(f.line)); f.skip = p.notfruit >= .7 ? "notfruit" : p.covered >= .7 ? "covered" : p.position >= .6 && f.conf < .9 ? "position" : null; }
  return fruits;
}
// směr ke stopce u každého plodu z fotky: dir (stupně), unsure (true = model si není jistý, směr má zkontrolovat člověk)
export function orient(img, fruits) { for (const f of fruits) { const { deg, conf } = stalkDir(img, f.line, outlineSize(f.line)); f.dir = deg; f.conf = Math.round(conf * 100) / 100; f.unsure = conf < SURE; } return fruits; }
// Tvary všech plodů jedné fotky. Známý směr ke stopce (dir) platí; zbytek je odhad z obrysu pro plody bez něj. Plod, který leží šikmo a nemá vidět stopku, může být souměrný i napříč; když jsou ostatní plody na fotce
// zřetelně protáhlé a tenhle vyšel širší než delší, platí nejlepší osa, podle které je delší než širší. Plody postavené stopkou nahoru
// a se stopkou se nemění, bývají opravdu zploštělé.
export function shapes(fruits) {
  if (fruits.length && fruits.every(f => f.dir != null)) return fruits.map(f => { const a = axisAt(f.line, f.dir); return { ...shape(f.line, a.stalk), ...a, seen: !f.unsure }; });
  const S = fruits.map(f => shape(f.line, f.stalk)), e = S.map(s => s.elong).sort((a, b) => a - b), med = e.length < 4 ? 0 : (e[(e.length - 1) >> 1] + e[e.length >> 1]) / 2;
  return S.map((s, i) => { if (s.seen || med < 1.1 || s.elong >= .97) return s;
    const tilt = Math.abs(Math.atan2(s.stalk[0] - s.calyx[0], s.calyx[1] - s.stalk[1])) * 180 / Math.PI; return tilt > 25 ? shape(fruits[i].line, null, 1) : s; });
}
// výsledek measure → jednotlivé plody tak, jak se ukládají k pozorování (mm, bez obrysů; popis u fruitObs v model.js)
export function autoOf(r) {
  const r1 = v => Math.round(v * 10) / 10, A = r.fruits.every(f => f.axis) ? [] : shapes(r.fruits);
  return { v: VERSION, px: Math.round(r.px * 100) / 100, fruits: r.fruits.map((f, i) => { const s = f.axis || A[i], m = profile(f.line, s), q = v => r1(v / r.px / (f.k || 1));
    return { len: q(m.length), w: q(m.width), ws: q(m.wStalk), wc: q(m.wCalyx), min: r1(f.min), max: r1(f.max), x: f.x, y: f.y, ...(f.axis || f.dir != null ? { up: 1 } : {}) }; }) };
}
// osa zadaná směrem (stupně od středu ke stopce) → krajní body obrysu na ní
export function axisAt(P, deg) {
  const { x, y } = outlineSize(P), c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), t = P.map(p => (p[0] - x) * c + (p[1] - y) * s), hi = Math.max(...t), lo = Math.min(...t);
  return { deg, stalk: [x + hi * c, y + hi * s], calyx: [x + lo * c, y + lo * s] };
}
// dřívější pravidlo (do verze 4): osa se otočí užším koncem nahoru
export function narrowDeg(P, deg) { const m = profile(P, axisAt(P, deg)); return m.wStalk > m.wCalyx ? (deg + 180) % 360 : deg; }
