// Souvislost dvou libovolných údajů (Přehled a grafy): pořadová korelace, mediány v pásmech, rozdíly mezi skupinami. Jen čísla, bez DOM.
export function quant(a, q) { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), p = (s.length - 1) * q, i = Math.floor(p); return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (p - i); }
const med = a => quant(a, .5);
export function ranks(xs) { const o = xs.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]), r = new Array(xs.length); for (let i = 0; i < o.length;) { let j = i; while (j + 1 < o.length && o[j + 1][0] === o[i][0]) j++; for (let k = i; k <= j; k++) r[o[k][1]] = (i + j) / 2; i = j + 1; } return r; }
export const MIN_N = 10;
// Spearman { r, lo, hi, n, sure }: lo–hi = 95% rozmezí (Fisher, chyba podle Bonetta a Wrighta), sure = rozmezí neobsahuje nulu; málo dat nebo samé stejné hodnoty → null
export function spearman(xs, ys, z = 1.96) {
  const n = xs.length; if (n < MIN_N) return null;
  const a = ranks(xs), b = ranks(ys), m = (n - 1) / 2; let s = 0, x = 0, y = 0;
  for (let i = 0; i < n; i++) { const p = a[i] - m, q = b[i] - m; s += p * q; x += p * p; y += q * q; }
  if (!x || !y) return null;
  const r = s / Math.sqrt(x * y), f = Math.atanh(Math.max(-.9999, Math.min(.9999, r))), e = z * Math.sqrt((1 + r * r / 2) / (n - 3)), lo = Math.tanh(f - e), hi = Math.tanh(f + e);
  return { r, lo, hi, n, sure: lo > 0 || hi < 0 };
}
// mediány y v pásmech podle x: každé pásmo má podobně stromů, stejné hodnoty x se nikdy nerozdělí → [{ x, y, lo, hi, n }] (lo–hi = prostřední polovina)
export function bandMedians(pts, per = 10, max = 8) {
  const S = [...pts].sort((a, b) => a.x - b.x), k = Math.min(max, Math.floor(S.length / per)); if (k < 3) return [];
  const size = S.length / k, B = []; let cur = [];
  S.forEach((p, i) => { cur.push(p); if (cur.length >= size - .5 && (i === S.length - 1 || S[i + 1].x !== p.x)) { B.push(cur); cur = []; } });
  if (cur.length) { if (cur.length >= per / 2 || !B.length) B.push(cur); else B[B.length - 1].push(...cur); }
  return B.length < 2 ? [] : B.map(b => { const y = b.map(p => p.y); return { x: med(b.map(p => p.x)), y: med(y), lo: quant(y, .25), hi: quant(y, .75), n: b.length }; });
}
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; } // stejná data → stejný výsledek
function permute(a, stat, runs) { const R = rng(7), s = [...a], v = stat(a); let c = 0;
  for (let q = 0; q < runs; q++) { for (let i = s.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [s[i], s[j]] = [s[j], s[i]]; } if (stat(s) >= v - 1e-9) c++; } return (c + 1) / (runs + 1); }
// číslo podle skupin: gs = skupiny každého stromu (strom může být ve více), ys = hodnoty. p = jak často vyjdou aspoň takové rozdíly, když se hodnoty mezi stromy zamíchají
export function groupTest(gs, ys, runs = 500) {
  const keys = [...new Set(gs.flat())], G = gs.map(g => g.map(k => keys.indexOf(k))), cnt = keys.map(() => 0); G.forEach(g => g.forEach(k => cnt[k]++));
  if (ys.length < MIN_N || cnt.filter(n => n >= 3).length < 2) return null;
  const m = (ys.length - 1) / 2, stat = r => { const s = cnt.map(() => 0); G.forEach((g, i) => g.forEach(k => { s[k] += r[i] - m; })); return s.reduce((a, v, k) => a + (cnt[k] ? v * v / cnt[k] : 0), 0); };
  const p = permute(ranks(ys), stat, runs); return { p, sure: p < .05, n: ys.length };
}
// skupina × skupina: počty a stejná zkouška zamícháním (součet odchylek od očekávaných počtů)
export function tableTest(as, bs, runs = 500) {
  const A = [...new Set(as.flat())], B = [...new Set(bs.flat())], ia = as.map(g => g.map(k => A.indexOf(k))), ib = bs.map(g => g.map(k => B.indexOf(k)));
  if (as.length < MIN_N || A.length < 2 || B.length < 2) return null;
  const na = A.map(() => 0), nb = B.map(() => 0); ia.forEach(g => g.forEach(k => na[k]++)); ib.forEach(g => g.forEach(k => nb[k]++)); const n = as.length;
  const stat = x => { const c = A.map(() => B.map(() => 0)); ia.forEach((g, i) => g.forEach(a => x[i].forEach(b => { c[a][b]++; }))); let s = 0; A.forEach((_, a) => B.forEach((_, b) => { const e = na[a] * nb[b] / n; s += (c[a][b] - e) ** 2 / e; })); return s; };
  const p = permute(ib, stat, runs); return { p, sure: p < .05, n };
}
// rozsah osy: ojedinělé vzdálené hodnoty by zmáčkly ostatní do rohu; když rozsah víc než zdvojnásobí, osa končí dřív a out = kolik jich leží za ní
export function axis(vals, count = 6) {
  let lo = Math.min(...vals), hi = Math.max(...vals); const a = quant(vals, .01), b = quant(vals, .99);
  if (vals.length >= 30 && b > a && hi - lo > 2 * (b - a)) { lo = Math.max(lo, a - (b - a) * .1); hi = Math.min(hi, b + (b - a) * .1); }
  if (lo === hi) { lo -= 1; hi += 1; }
  const raw = (hi - lo) / count, e = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map(k => k * e).find(s => s >= raw * .999);
  const from = Math.floor(lo / step + 1e-9) * step, to = Math.ceil(hi / step - 1e-9) * step, ticks = []; for (let i = 0; i <= Math.round((to - from) / step); i++) ticks.push(+(from + i * step).toFixed(6));
  return { lo: ticks[0], hi: ticks[ticks.length - 1], ticks, out: vals.filter(v => v < ticks[0] - 1e-9 || v > ticks[ticks.length - 1] + 1e-9).length };
}
// síť souvislostí: cols = [{ k, v: [číslo nebo null pro každý strom] }] → dvojice s korelací aspoň min, která není náhoda.
// Zkouší se stovky dvojic najednou, proto přísnější z než u jedné (náhodou projde asi jedna z 700) a aspoň 20 společných stromů.
export const NET_MIN = .3, NET_N = 20, MANY_Z = 3.2;
export function network(cols, min = NET_MIN) {
  const E = []; for (let i = 0; i < cols.length; i++) for (let j = i + 1; j < cols.length; j++) {
    const a = [], b = []; cols[i].v.forEach((v, q) => { const w = cols[j].v[q]; if (v != null && w != null) { a.push(v); b.push(w); } });
    const S = a.length >= NET_N ? spearman(a, b, MANY_Z) : null; if (S?.sure && Math.abs(S.r) >= min) E.push({ a: cols[i].k, b: cols[j].k, r: S.r, n: S.n }); }
  return E.sort((p, q) => Math.abs(p.r) - Math.abs(q.r));
}
