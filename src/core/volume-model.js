// Na čem závisí objem plodu: souvislosti s ostatními údaji a jednoduchý model (Poznatky). Jen čísla, bez DOM.
// Řádek = jedno pozorování plodů s objemem: { id, vol (cm³), n (plodů), year, date, alt, lat, lon, x: { klíč: číslo nebo null } }.
// Počítá se s logaritmem objemu, takže vlivy jsou násobky (× 0,85 = o 15 % menší). Šířka, délka a hmotnost do modelu nesmějí: objem se z nich počítá, nebo jsou jeho jiným vyjádřením.
// Model se zkouší na lokalitách, které nikdy neviděl: stromy spojené do 1 km jsou vždy celé buď v učení, nebo ve zkoušce, protože blízké stromy si jsou podobné.
import { hav } from "./model.js";
export const MIN_ROWS = 40, MIN_PLACES = 8, MIN_SEASON = 10;
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const med = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2 : null; };
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; } // stejná data → stejný výsledek
function ranks(xs) { const o = xs.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]), r = new Array(xs.length); for (let i = 0; i < o.length;) { let j = i; while (j + 1 < o.length && o[j + 1][0] === o[i][0]) j++; for (let k = i; k <= j; k++) r[o[k][1]] = (i + j) / 2; i = j + 1; } return r; }
function pearson(a, b) { const ma = mean(a), mb = mean(b); let s = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { const p = a[i] - ma, q = b[i] - mb; s += p * q; x += p * p; y += q * q; } return x && y ? s / Math.sqrt(x * y) : 0; }
// nejmenší čtverce; ridge jen nepatrný, aby se výpočet nezhroutil, když ve výběru některá sezóna chybí
export function fit(F, y, ridge = 1e-3) {
  const n = F[0].length, M = Array.from({ length: n }, (_, i) => [...Array.from({ length: n }, (_, j) => F.reduce((s, r) => s + r[i] * r[j], 0) + (i === j && i ? ridge : 0)), F.reduce((s, r, q) => s + r[i] * y[q], 0)]);
  for (let i = 0; i < n; i++) { let p = i; for (let j = i + 1; j < n; j++) if (Math.abs(M[j][i]) > Math.abs(M[p][i])) p = j; [M[i], M[p]] = [M[p], M[i]]; if (Math.abs(M[i][i]) < 1e-12) continue;
    for (let j = 0; j < n; j++) if (j !== i) { const f = M[j][i] / M[i][i]; for (let k = i; k <= n; k++) M[j][k] -= f * M[i][k]; } }
  return M.map((r, i) => Math.abs(r[i]) < 1e-12 ? 0 : r[n] / r[i]);
}
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
// lokality: stromy propojené vzdáleností do km
export function places(rows, km = 1) {
  const T = [...new Map(rows.map(r => [r.id, r])).values()], par = new Map(T.map(t => [t.id, t.id])), find = i => { while (par.get(i) !== i) i = par.get(i); return i; };
  for (let i = 0; i < T.length; i++) for (let j = i + 1; j < T.length; j++) if (hav(T[i], T[j]) < km) par.set(find(T[i].id), find(T[j].id));
  return new Map(T.map(t => [t.id, find(t.id)]));
}
export function volumeModel(input, keys, extra = []) {
  const D = input.filter(r => r.vol > 0 && r.year && r.alt != null && r.lat != null).map(r => ({ ...r, y: Math.log(r.vol) }));
  const pl = places(D), P = [...new Set(pl.values())]; if (D.length < MIN_ROWS || P.length < MIN_PLACES) return { few: true, n: D.length, places: P.length };
  D.forEach(r => { r.place = pl.get(r.id); });
  const cnt = {}; D.forEach(r => { cnt[r.year] = (cnt[r.year] || 0) + 1; });
  const seasons = Object.keys(cnt).map(Number).filter(y => cnt[y] >= MIN_SEASON).sort(), rest = D.length - seasons.reduce((s, y) => s + cnt[y], 0);
  const avgOf = Object.fromEntries(extra.map(k => { const v = D.map(r => r.x[k]).filter(v => v != null), m = v.length ? mean(v) : 0; return [k, [m, v.length > 1 ? Math.sqrt(mean(v.map(x => (x - m) ** 2))) || 1 : 1]]; }));
  const alt0 = mean(D.map(r => r.alt)), S = r => seasons.map(y => +(r.year === y)), A = r => [(r.alt - alt0) / 100], X = k => r => [r.x[k] == null ? 0 : (r.x[k] - avgOf[k][0]) / avgOf[k][1]];
  const row = fs => r => [1, ...fs.flatMap(f => f(r))];
  const cv = fs => { const f = row(fs), out = []; for (const p of P) { const tr = D.filter(r => r.place !== p), te = D.filter(r => r.place === p), w = fit(tr.map(f), tr.map(r => r.y)), m = mean(tr.map(r => r.y)); te.forEach(r => out.push({ r, p: dot(w, f(r)), m })); }
    const e = out.reduce((s, o) => s + (o.r.y - o.p) ** 2, 0), t = out.reduce((s, o) => s + (o.r.y - o.m) ** 2, 0); return { out, r2: 1 - e / t, err: Math.exp(med(out.map(o => Math.abs(o.r.y - o.p)))), base: Math.exp(med(out.map(o => Math.abs(o.r.y - o.m)))) }; };
  const MAIN = [S, A], main = cv(MAIN), f = row(MAIN), w = fit(D.map(f), D.map(r => r.y));
  const compare = [["season", [S]], ["alt", [A]], ["main", MAIN], ...extra.map(k => [k, [...MAIN, X(k)]]), ["all", [...MAIN, ...extra.map(X)]]].map(([k, fs]) => { const c = k === "main" ? main : cv(fs); return { k, r2: c.r2, err: c.err }; });
  // spolehlivost: celé lokality se losují s opakováním
  const R = rng(11), byP = new Map(P.map(p => [p, D.filter(r => r.place === p)])), B = [];
  for (let b = 0; b < 400; b++) { const s = P.flatMap(() => byP.get(P[Math.floor(R() * P.length)])); B.push(fit(s.map(f), s.map(r => r.y))); }
  const ci = g => { const v = B.map(g).sort((a, b) => a - b); return [v[Math.floor(.025 * v.length)], v[Math.floor(.975 * v.length)]].map(Math.exp); }, ia = 1 + seasons.length;
  const lvl = seasons.map((y, i) => ({ year: y, n: cnt[y], places: new Set(D.filter(r => r.year === y).map(r => r.place)).size, vol: Math.exp(w[0] + w[i + 1]) })), ord = [...lvl].sort((a, b) => b.vol - a.vol), ix = y => seasons.indexOf(y) + 1;
  const typical = seasons.length ? mean(seasons.map((_, i) => w[0] + w[i + 1])) : w[0];
  // souvislosti za strom: objem průměrem přes pozorování; bez vlivu sezóny (a výšky) = odchylka od modelu
  const trees = [...new Set(D.map(r => r.id))].map(id => { const q = D.filter(r => r.id === id), wS = r => seasons.includes(r.year) ? w[ix(r.year)] : 0; return { id, x: q[0].x, alt: q[0].alt, lat: q[0].lat, lon: q[0].lon, n: q.reduce((s, r) => s + (r.n || 1), 0), y: mean(q.map(r => r.y)), ys: mean(q.map(r => r.y - wS(r))), res: mean(q.map(r => r.y - dot(w, f(r)))), out: mean(main.out.filter(o => o.r.id === id).map(o => o.r.y - o.p)), vol: Math.exp(mean(q.map(r => r.y))), adj: Math.exp(mean(q.map(r => r.y - wS(r))) - w[0] + typical), years: [...new Set(q.map(r => r.year))].sort() }; });
  const Q = rng(5), rel = keys.map(k => { const T = trees.filter(t => t.x[k] != null), n = T.length; if (n < 15 || new Set(T.map(t => t.x[k])).size < 2) return { k, n };
    const a = ranks(T.map(t => t.x[k])), adj = ranks(T.map(t => k === "alt" ? t.ys : t.res)), r = pearson(a, adj); let c = 0; const s = [...adj];
    for (let q = 0; q < 1000; q++) { for (let i = n - 1; i > 0; i--) { const j = Math.floor(Q() * (i + 1)); [s[i], s[j]] = [s[j], s[i]]; } if (Math.abs(pearson(a, s)) >= Math.abs(r)) c++; }
    return { k, n, raw: pearson(a, ranks(T.map(t => t.y))), adj: r, p: (c + 1) / 1001 }; });
  // víc pokusů najednou: Benjamini–Hochberg, nejvýš 5 % falešných nálezů
  const tested = rel.filter(r => r.p != null).sort((a, b) => a.p - b.p); let last = -1; tested.forEach((r, i) => { if (r.p <= .05 * (i + 1) / tested.length) last = i; }); tested.forEach((r, i) => { r.sure = i <= last; });
  // opakovatelnost: tentýž strom focený v různých dnech
  const rep = [...new Set(D.map(r => r.id))].flatMap(id => { const q = D.filter(r => r.id === id).sort((a, b) => String(a.date).localeCompare(String(b.date))), a = q[0], b = q.at(-1); return q.length > 1 && a.date !== b.date ? [Math.abs(a.y - b.y)] : []; });
  // jeden údaj podrobně: vliv na každých unit jednotek při stejné sezóně a výšce, třídy podle hranic lims a souvislost jen uvnitř lokalit
  const effect = (k, unit, lims) => {
    const T = trees.filter(t => t.x[k] != null), E = D.filter(r => r.x[k] != null); if (T.length < 30) return null;
    const fe = row([...MAIN, r => [r.x[k] / unit]]), we = fit(E.map(fe), E.map(r => r.y)), last = we.length - 1, R = rng(17), eP = P.map(p => E.filter(r => r.place === p)).filter(q => q.length), b = [];
    for (let i = 0; i < 400; i++) { const s = eP.flatMap(() => eP[Math.floor(R() * eP.length)]); b.push(fit(s.map(fe), s.map(r => r.y))[last]); } b.sort((x, y) => x - y);
    const cls = lims.slice(0, -1).map((lo, i) => ({ lo, hi: lims[i + 1], T: T.filter(t => t.x[k] >= lo && t.x[k] < lims[i + 1]) })).filter(c => c.T.length), q = (a, p) => { const s = [...a].sort((x, y) => x - y), z = (s.length - 1) * p, i = Math.floor(z); return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (z - i); };
    const between = v => { let i = 0; const m = mean(v); return cls.reduce((s, c) => { const g = v.slice(i, i += c.T.length); return s + g.length * (mean(g) - m) ** 2; }, 0); }, v = cls.flatMap(c => c.T.map(t => t.res)), real = between(v), s = [...v]; let c = 0;
    for (let j = 0; j < 1000; j++) { for (let i = s.length - 1; i > 0; i--) { const h = Math.floor(R() * (i + 1)); [s[i], s[h]] = [s[h], s[i]]; } if (between(s) >= real) c++; }
    const inn = P.map(p => T.filter(t => pl.get(t.id) === p)).filter(g => g.length >= 3).flatMap(g => { const a = mean(g.map(t => t.x[k])), y = mean(g.map(t => t.res)); return g.map(t => [t.x[k] - a, t.res - y]); });
    return { n: T.length, x: Math.exp(we[last]), ci: [Math.exp(b[Math.floor(.025 * b.length)]), Math.exp(b[Math.floor(.975 * b.length)])], p: (c + 1) / 1001, inside: inn.length >= 20 ? { n: inn.length, r: pearson(inn.map(i => i[0]), inn.map(i => i[1])) } : null,
      cls: cls.map(({ lo, hi, T }) => ({ lo, hi, n: T.length, med: Math.exp(typical + med(T.map(t => t.res))), q1: Math.exp(typical + q(T.map(t => t.res), .25)), q3: Math.exp(typical + q(T.map(t => t.res), .75)), x: med(T.map(t => t.x[k])) })) };
  };
  // jsou velkoplodé stromy (horní pětina při stejné sezóně a výšce) častější mezi těmi s hodnotou k aspoň cut? p = jak často by tak velký podíl vyšel náhodou, když se stromy míchají jen uvnitř svých lokalit
  const bigShare = (k, cuts, frac = .2) => {
    const T = trees.filter(t => t.x[k] != null); if (T.length < 30) return null; const lim = [...T].sort((a, b) => b.res - a.res)[Math.max(0, Math.round(T.length * frac) - 1)].res, v = T.map(t => +(t.res >= lim)), I = P.map(p => T.map((t, i) => pl.get(t.id) === p ? i : -1).filter(i => i >= 0)), R = rng(23);
    return { big: new Set(T.filter((_, i) => v[i]).map(t => t.id)), cuts: cuts.map(cut => { const old = T.map(t => t.x[k] >= cut), sum = w => w.reduce((s, x, i) => s + (old[i] ? x : 0), 0), a = sum(v), nOld = old.filter(Boolean).length; let c = 0;
      for (let q = 0; q < 1000; q++) { const w = [...v]; for (const J of I) for (let i = J.length - 1; i > 0; i--) { const h = Math.floor(R() * (i + 1)); [w[J[i]], w[J[h]]] = [w[J[h]], w[J[i]]]; } if (sum(w) >= a) c++; }
      return { cut, old: a, nOld, young: v.reduce((s, x) => s + x, 0) - a, nYoung: T.length - nOld, p: (c + 1) / 1001 }; }) };
  };
  // mají menší stromy (k pod young) poblíž velkoplodých starých (k aspoň old, do km) samy větší plody?
  const heirs = (k, old, young, km) => {
    const O = trees.filter(t => t.x[k] >= old), Q = trees.filter(t => t.x[k] != null && t.x[k] < young).map(t => { const n = O.filter(o => hav(o, t) <= km); return n.length ? [mean(n.map(o => o.res)), t.res] : null; }).filter(Boolean); if (Q.length < 10) return { n: Q.length };
    const a = Q.map(q => q[0]), b = Q.map(q => q[1]), r = pearson(a, b), R = rng(29); let c = 0; for (let q = 0; q < 1000; q++) { for (let i = b.length - 1; i > 0; i--) { const h = Math.floor(R() * (i + 1)); [b[i], b[h]] = [b[h], b[i]]; } if (pearson(a, b) >= r) c++; }
    return { n: Q.length, r, p: (c + 1) / 1001 };
  };
  trees.forEach(t => { t.same = Math.exp(typical + t.res); }); // objem přepočtený na průměrnou sezónu i výšku
  return { effect, bigShare, heirs, alt0, n: D.length, trees, places: P.length, seasons: lvl, rest, r2: main.r2, err: main.err, base: main.base, compare, rel,
    alt: { x: Math.exp(w[ia]), ci: ci(v => v[ia]) }, season: ord.length > 1 ? { hi: ord[0], lo: ord.at(-1), x: ord[0].vol / ord.at(-1).vol, ci: ci(v => v[ix(ord[0].year)] - v[ix(ord.at(-1).year)]) } : null,
    predict: alt => Math.exp(typical + w[ia] * (alt - alt0) / 100), repeat: { n: rep.length, x: rep.length ? Math.exp(med(rep)) : null } };
}
