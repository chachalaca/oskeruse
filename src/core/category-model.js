// Kategorie plodů stromu podle barvy (Zelenožlutá, Meruňková, Červené líčko) a nezávisle na ní, zda mají výrazné lenticely. Hodnotí se všechny plody najednou, protože
// jeden plod může být k fotoaparátu natočený bledou stranou. Přezrálé (tmavé) plody a místa, kde není plod, se vynechají. Plody a jejich obrysy najdou modely pro měření.
// Naučeno na ručně zařazených stromech, viz tools/README.md (category-train.mjs); váhy jsou v category-weights.js.
import { WEIGHTS } from "./category-weights.js";
import { crop, rhoOf } from "./stalk-model.js";
export const CATEGORIES = ["Zelenožlutá", "Meruňková", "Červené líčko"];
export const SURE = .75, LENT_NO = .2, LENT_YES = .8; // od jistoty SURE je barva na neviděných stromech správně asi v 9 z 10; skóre lenticel mimo LENT_NO–LENT_YES je spolehlivé, uvnitř jen odhad
const SPAN = 1.15, NC = 112, NS = 224; // výřez do 1,15násobku největšího poloměru; menší na barvu, větší na lenticely
const lin = Float64Array.from({ length: 256 }, (_, v) => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4), cbrt = t => t > .008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
const at = (a, p) => a[Math.min(a.length - 1, a.length * p | 0)] || 0, share = (a, t) => a.reduce((s, v) => s + (t(v) ? 1 : 0), 0) / (a.length || 1);
// průměr čtverce (2r + 1)² kolem bodu, přes součtovou tabulku
function boxes(I, N) {
  const S = new Float64Array((N + 1) * (N + 1)); for (let y = 0; y < N; y++) { let r = 0; for (let x = 0; x < N; x++) { r += I[y * N + x]; S[(y + 1) * (N + 1) + x + 1] = S[y * (N + 1) + x + 1] + r; } }
  return (x, y, r) => { const a = x - r, b = (y - r) * (N + 1), c = x + r + 1, d = (y + r + 1) * (N + 1); return (S[d + c] - S[b + c] - S[d + a] + S[b + a]) / (2 * r + 1) ** 2; };
}
function mask(rho, N, k) { const M = new Uint8Array(N * N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const u = ((x + .5) / N * 2 - 1) * SPAN, v = ((y + .5) / N * 2 - 1) * SPAN; M[y * N + x] = Math.hypot(u, v) < rho[((Math.atan2(v, u) * 180 / Math.PI + 360) % 360) | 0] * k ? 1 : 0; } return M; }
// barva slupky (Lab): podíly odstínů od červené po zelenou, rozložení světlosti, barev a drobných rozdílů
export function colourFeatures(p, rho) {
  const N = NC, L = new Float32Array(N * N), A = new Float32Array(N * N), B = new Float32Array(N * N), M = mask(rho, N, .85), H = [0, 0, 0, 0, 0, 0], l = [], a = [], b = [], c = [], dl = [], da = [];
  for (let i = 0; i < N * N; i++) { const r = lin[p[i * 3]], g = lin[p[i * 3 + 1]], e = lin[p[i * 3 + 2]], X = cbrt((.4124 * r + .3576 * g + .1805 * e) / .9505), Y = cbrt(.2126 * r + .7152 * g + .0722 * e), Z = cbrt((.0193 * r + .1192 * g + .9505 * e) / 1.089); L[i] = 116 * Y - 16; A[i] = 500 * (X - Y); B[i] = 200 * (Y - Z); }
  const bl = boxes(L, N), ba = boxes(A, N);
  for (let y = 6; y < N - 6; y++) for (let x = 6; x < N - 6; x++) { const i = y * N + x; if (!M[i] || L[i] > 93) continue; // odlesk se nepočítá
    l.push(L[i]); a.push(A[i]); b.push(B[i]); c.push(Math.hypot(A[i], B[i])); const t = Math.atan2(B[i], A[i]) * 180 / Math.PI; H[t < 25 ? 0 : t < 45 ? 1 : t < 62 ? 2 : t < 78 ? 3 : t < 95 ? 4 : 5]++;
    if ((x + y) % 2 === 0) { dl.push(bl(x, y, 1) - bl(x, y, 4)); da.push(ba(x, y, 1) - ba(x, y, 4)); } }
  for (const v of [l, a, b, c, dl, da]) v.sort((p, q) => p - q);
  const h = H.map(v => v / (l.length || 1));
  return [...h, ...[l, a, b, c].flatMap(v => [at(v, .1) / 30, at(v, .5) / 30, at(v, .9) / 30]), ...[.01, .05, .5, .95, .99].map(q => at(dl, q) / 5), at(da, .03) / 5, at(da, .97) / 5, 10 * share(dl, v => v > 5), 10 * share(dl, v => v < -5), h[0] * h[4], (h[0] + h[1]) ** 2, share(a, v => v > 20), share(a, v => v < 0)];
}
// lenticely: malé body ze všech stran světlejší nebo tmavší než okolí – jejich hustota, výraznost a rozmístění po plodu
export function spotFeatures(p, rho) {
  const N = NS, m = 12, L = new Float32Array(N * N), M = mask(rho, N, .82), o = []; for (let i = 0; i < N * N; i++) L[i] = (.35 * p[i * 3] + .5 * p[i * 3 + 1] + .15 * p[i * 3 + 2]) / 2.55;
  const G = boxes(L, N); let n = 0, gr = 0; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x; if (y < m || x < m || y >= N - m || x >= N - m) M[i] = 0; if (M[i]) { n++; gr += Math.abs(L[i + 1] - L[i - 1]); } }
  n = n || 1;
  for (const [r, q] of [[1, 4], [2, 7]]) { const D = new Float32Array(N * N), e = Math.round(.7 * (q - 1)), ring = [[q - 1, 0], [0, q - 1], [1 - q, 0], [0, 1 - q], [e, e], [-e, e], [e, -e], [-e, -e]]; for (let i = 0; i < N * N; i++) if (M[i]) D[i] = G(i % N, i / N | 0, r) - G(i % N, i / N | 0, q);
    for (const s of [1, -1]) { const pk = [], sec = new Set();
      for (let i = 0; i < N * N; i++) { const v = s * D[i]; if (!M[i] || v < 2 || (s > 0 && L[i] > 90)) continue; let top = true; for (let j = -r - 1; j <= r + 1 && top; j++) for (let k = -r - 1; k <= r + 1; k++) if ((j || k) && s * D[i + j * N + k] > v) { top = false; break; } if (!top) continue;
        const x = i % N, y = i / N | 0, c = G(x, y, r); let w = 1e9; for (const [a, b] of ring) w = Math.min(w, s * (c - G(x + a, y + b, 1))); if (w < 1.5) continue; pk.push(w); if (w > 3) sec.add((x * 4 / N | 0) + 4 * (y * 4 / N | 0)); }
      pk.sort((a, b) => b - a); const A = n / 1000, cnt = t => pk.filter(v => v > t).length / A; o.push(Math.log1p(cnt(3) * 4), Math.log1p(cnt(6) * 6), Math.log1p(cnt(10) * 8), (pk[4] || 0) / 8, (pk[14] || 0) / 6, sec.size / 12); } }
  return [...o, Math.log1p(gr / n)];
}
// fotka { W, H, d }, uzavřený obrys plodu a jeho střed (body fotky) → příznaky plodu
export function fruitFeatures(img, line, { x, y }) {
  const R = Math.max(...line.map(p => Math.hypot(p[0] - x, p[1] - y))), rho = rhoOf(line.map(p => [(p[0] - x) / R, (p[1] - y) / R]));
  return [...colourFeatures(crop(img, x, y, R * SPAN, NC), rho), ...spotFeatures(crop(img, x, y, R * SPAN, NS), rho), Math.log(R / 60)];
}
// skupina plodů → průměr, 20. a 80. percentil každého příznaku
export function groupFeatures(F) {
  return F[0].flatMap((_, d) => { const v = F.map(f => f[d]).sort((a, b) => a - b), q = p => { const t = p * (v.length - 1), k = t | 0; return v[k] + (v[Math.min(k + 1, v.length - 1)] - v[k]) * (t - k); }; return [v.reduce((a, b) => a + b, 0) / v.length, q(.2), q(.8)]; });
}
export const softmax = z => { const m = Math.max(...z), e = z.map(v => Math.exp(v - m)), s = e.reduce((a, b) => a + b, 0); return e.map(v => v / s); };
const logits = ({ mu, sd, B }, x) => B.map(w => x.reduce((s, v, d) => s + w[d] * Math.max(-3.5, Math.min(3.5, (v - mu[d]) / sd[d])), w[x.length]));
export const score = (m, x) => softmax(logits(m, x));
// příznaky plodů jednoho stromu (klidně z více fotek) → { category, conf, p: pravděpodobnosti podle CATEGORIES, lent: skóre výrazných lenticel 0–1, used: kolik plodů se použilo }; null = žádný použitelný plod
export function categoryOf(F, M = WEIGHTS) {
  const G = F.filter(f => score(M.gate, f)[1] < .5); if (!G.length) return null;
  const g = groupFeatures(G), p = score(M.colour, g), i = p.indexOf(Math.max(...p));
  return { category: CATEGORIES[i], conf: p[i], p, lent: score(M.lenticels, g)[1], used: G.length };
}
export const lentLevel = v => v >= LENT_YES ? "ano" : v >= .5 ? "asi ano" : v > LENT_NO ? "asi ne" : "ne";

// Vybarvení plodu 0–100: jak výrazné barvy na cestě od zelené přes žlutou a oranžovou k červené plod dosahuje a jak velkou část slupky pokrývá.
// Geometrický průměr dvou hodnot, takže vysoko je jen plod, který má obojí: celý červený kolem 100, meruňkový kolem 40, zelenožlutý do 20, zelený u 0; žlutý s menším líčkem kolem 50.
// intenzita = model barvy na jediném plodu (SOFT zmírňuje jeho jistotu, aby se hodnoty nehromadily na krajích); hnědé otlaky a kalich ji nezvyšují, protože se na nich učil
// pokrytí = podíly slupky v šesti pásmech odstínu od červené po zelenou, vážené polohou pásma
const SOFT = 2, BANDS = [100, 85, 60, 35, 12, 0];
export function fruitScore(f, M = WEIGHTS) {
  const p = softmax(logits(M.colour, groupFeatures([f])).map(v => v / SOFT)); return Math.sqrt((50 * p[1] + 100 * p[2]) * BANDS.reduce((s, v, i) => s + v * f[i], 0));
}
const green = f => f[5] >= .9 && f[10] * 30 <= -12; // skoro celá slupka zelená (podíl odstínu nad 95°) a medián a* zřetelně na zelené straně, ne jen bledě žlutá
// plody stromu [{ x: příznaky, … }] → { n, m: průměr, sd, fruits: [{ s: vybarvení, red: podíl červené slupky, … }], unripe: [vynechané zelené] } nebo null.
// Přezrálé vyřadí stejný model jako u kategorie. Zelený plod se bere jako nezralý, jen když jsou ostatní plody stromu (aspoň 3) v průměru vybarvené; u celých zelených stromů zůstává.
export function colourOf(F, M = WEIGHTS) {
  const G = F.filter(f => score(M.gate, f.x)[1] < .5).map(({ x, ...o }) => ({ ...o, s: fruitScore(x, M), red: x[0] + x[1], g: green(x) })), rest = G.filter(f => !f.g), mean = v => v.reduce((a, f) => a + f.s, 0) / v.length;
  const K = rest.length >= 3 && mean(rest) >= 40 ? rest : G; if (!K.length) return null; const strip = v => v.map(({ g, ...o }) => o);
  return { ...colourStat(strip(K)), unripe: strip(G.filter(f => !K.includes(f))) };
}
// Výraznost lenticel 0–100 u jednoho plodu: tentýž model jako u celého stromu, jen na jediném plodu a se zmírněnou jistotou. Nezralé plody se počítají, tečky jsou na nich vidět také.
const LSOFT = 1.5;
export const lenticelScore = (f, M = WEIGHTS) => 100 * softmax(logits(M.lenticels, groupFeatures([f])).map(v => v / LSOFT))[1];
// slovní přívlastek ke kategorii podle průměru stromu; od 45 měly výrazné lenticely asi dva ze tří neviděných stromů, pod 30 skoro žádný
// výraznost lenticel se ukazuje jen v celých číslech 0–10, přesnější odhad z fotek není; slova se řídí ukázaným číslem
export const toTen = m => Math.round(m / 10);
export const lentWord = m => m == null ? "" : toTen(m) >= 5 ? "s výraznými lenticelami" : toTen(m) >= 3 ? "s lenticelami" : "";
export function lenticelsOf(F, M = WEIGHTS) {
  const G = F.filter(f => score(M.gate, f.x)[1] < .5).map(({ x, ...o }) => ({ ...o, s: lenticelScore(x, M) })); return G.length ? colourStat(G) : null;
}
// souhrn plodů s hotovým skóre s, i jen části stromu (jedna fotka)
export function colourStat(fruits) {
  const n = fruits.length, m = fruits.reduce((a, f) => a + f.s, 0) / n; return { n, m, sd: n > 1 ? Math.sqrt(fruits.reduce((a, f) => a + (f.s - m) ** 2, 0) / (n - 1)) : null, fruits };
}
