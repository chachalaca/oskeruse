import { contours } from "d3-contour";
// Husté oblasti stromů: DBSCAN nad polohami (metry v místní rovině) + obrys jako konvexní obal s okrajem.
// Výchozí parametry (vybrané na mapě): soused do 300 m, jádro oblasti = aspoň 5 stromů v okruhu, oblasti bližší
// než 400 m (nejbližší dvojice stromů) se sloučí, obrys vyhlazený o 400 m. Na mapě jde vše nastavit; oblasti
// v katalogu (zonesFor) používají vždy výchozí hodnoty.
export const DENS = { eps: 300, minPts: 5, gap: 400, smooth: 400, pad: 150 };

const KY = 110540;
const kxAt = lat => 111320 * Math.cos(lat * Math.PI / 180);

// pts: [{lat, lon, ...}] → [{ members, shape, areaKm2, center: [lat, lon], nearest: m | null }] od největší
// shape = mnohoúhelníky pro Leaflet [[[lat, lon]…] (obrys), [díra]…]…]; convex = konvexní obal s okrajem pad,
// jinak obrys podle stromů: sjednocení kruhů o poloměru eps / 2 (sousedé se dotýkají), může mít zálivy, díry i víc částí;
// smooth (m) = vyhlazení uzávěrem: zálivy a mezery užší než 2 × smooth se zaplní (čím víc, tím blíž konvexnímu obalu)
export function denseAreas(pts, { eps = DENS.eps, minPts = DENS.minPts, gap = DENS.gap, pad = DENS.pad, convex = false, smooth = 0, shapes = true } = {}) {
  if (!pts.length) return [];
  const lat0 = pts.reduce((s, p) => s + p.lat, 0) / pts.length, kx = kxAt(lat0);
  const P = pts.map(p => ({ p, x: p.lon * kx, y: p.lat * KY }));
  // mřížka po eps pro rychlé hledání sousedů
  const cell = new Map(), key = (i, j) => i + "," + j;
  P.forEach((q, n) => { const k = key(Math.floor(q.x / eps), Math.floor(q.y / eps)); (cell.get(k) || cell.set(k, []).get(k)).push(n); });
  const nb = n => { const q = P[n], i = Math.floor(q.x / eps), j = Math.floor(q.y / eps), out = [];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const m of cell.get(key(i + a, j + b)) || []) if (Math.hypot(P[m].x - q.x, P[m].y - q.y) <= eps) out.push(m);
    return out; };
  const lab = new Array(P.length).fill(-1); let c = 0;
  for (let n = 0; n < P.length; n++) {
    if (lab[n] !== -1) continue;
    const N = nb(n); if (N.length < minPts) { lab[n] = -2; continue; }
    lab[n] = c; const Q = N.filter(m => m !== n);
    while (Q.length) {
      const m = Q.pop(); if (lab[m] === -2) lab[m] = c; if (lab[m] !== -1) continue;
      lab[m] = c; const M = nb(m); if (M.length >= minPts) Q.push(...M);
    }
    c++;
  }
  // shluky → skupiny; sloučení shluků, jejichž nejbližší stromy jsou blíž než gap (union-find)
  let groups = [...Array(c)].map((_, k) => P.filter((_, n) => lab[n] === k)).filter(g => g.length >= minPts);
  const minD = (a, b) => { let m = Infinity; for (const p of a) for (const q of b) { const d = Math.hypot(p.x - q.x, p.y - q.y); if (d < m) m = d; } return m; };
  const dist = groups.map((a, i) => groups.map((b, j) => j > i ? minD(a, b) : 0));
  for (let i = 0; i < groups.length; i++) for (let j = 0; j < i; j++) dist[i][j] = dist[j][i];
  if (gap > eps) {
    const par = groups.map((_, i) => i), f = i => par[i] === i ? i : (par[i] = f(par[i]));
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) if (dist[i][j] < gap) par[f(i)] = f(j);
    const by = new Map(); groups.forEach((g, i) => { const r = f(i); (by.get(r) || by.set(r, []).get(r)).push(i); });
    const idx = [...by.values()];
    groups = idx.map(ix => ix.flatMap(i => groups[i]));
    const d2 = idx.map(a => idx.map(b => a === b ? 0 : Math.min(...a.flatMap(i => b.map(j => dist[i][j])))));
    dist.length = 0; dist.push(...d2);
  }
  const out = [];
  for (let k = 0; k < groups.length; k++) {
    const mem = groups[k];
    const ll = q => [q.y / KY, q.x / kx];
    let shape = null, area = 0;
    if (!shapes) { /* jen členové (oblasti v katalogu) */ }
    else if (convex) {
      // obal kolem kruhů o poloměru pad (8 bodů na strom) → zaoblený tvar
      const ring = mem.flatMap(q => [...Array(8)].map((_, a) => ({ x: q.x + pad * Math.cos(a * Math.PI / 4), y: q.y + pad * Math.sin(a * Math.PI / 4) })));
      const h = hull(ring); shape = [[h.map(ll)]]; area = Math.abs(ringArea(h));
    } else ({ shape, area } = outline(mem, eps / 2, ll, smooth));
    const cx = mem.reduce((s, q) => s + q.x, 0) / mem.length, cy = mem.reduce((s, q) => s + q.y, 0) / mem.length;
    // popisek: na stromě nejblíž těžišti (u tvarů s zálivy může těžiště ležet mimo oblast)
    const c0 = mem.reduce((b, q) => Math.hypot(q.x - cx, q.y - cy) < Math.hypot(b.x - cx, b.y - cy) ? q : b, mem[0]);
    const others = dist[k].filter((_, j) => j !== k);
    out.push({ members: mem.map(q => q.p), shape, areaKm2: area / 1e6, center: ll(c0), nearest: others.length ? Math.min(...others) : null });
  }
  return out.sort((a, b) => b.members.length - a.members.length);
}

// konvexní obal (monotone chain)
export function hull(pts) {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y), cr = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

const ringArea = r => r.reduce((s, a, i) => { const b = r[(i + 1) % r.length]; return s + a.x * b.y - b.x * a.y; }, 0) / 2;
// sjednocení kruhů o poloměru r na mřížce (krok r / 5) → izolinie d3-contour. Vyhlazení s: rozšíření o s a zúžení
// zpět o s (morfologický uzávěr) – vzdálenost k okraji rozšířené plochy přes přesnou euklidovskou transformaci.
function outline(mem, r, ll, s = 0) {
  const st = r / 5, R = r + s, m = R + 2 * st;
  const x0 = Math.min(...mem.map(q => q.x)) - m, y0 = Math.min(...mem.map(q => q.y)) - m;
  const w = Math.ceil((Math.max(...mem.map(q => q.x)) + m - x0) / st) + 1, h = Math.ceil((Math.max(...mem.map(q => q.y)) + m - y0) / st) + 1;
  let v = new Float64Array(w * h).fill(-R);
  for (const q of mem) { // jen buňky v dosahu stromu
    const i0 = Math.max(0, Math.floor((q.x - R - x0) / st) - 1), i1 = Math.min(w - 1, Math.ceil((q.x + R - x0) / st) + 1), j0 = Math.max(0, Math.floor((q.y - R - y0) / st) - 1), j1 = Math.min(h - 1, Math.ceil((q.y + R - y0) / st) + 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const d = R - Math.hypot(x0 + i * st - q.x, y0 + j * st - q.y), k = j * w + i; if (d > v[k]) v[k] = d; }
  }
  if (s > 0) { // uvnitř rozšířené plochy: vzdálenost k jejímu okraji − s (kladné = zůstává)
    const out = edt(w, h, k => v[k] <= 0), inn = edt(w, h, k => v[k] > 0);
    const nv = new Float64Array(w * h);
    for (let k = 0; k < w * h; k++) nv[k] = v[k] > 0 ? Math.sqrt(out[k]) * st - s : -Math.sqrt(inn[k]) * st - s;
    v = nv;
  }
  const mp = contours().size([w, h]).thresholds([0])(v)[0].coordinates; // MultiPolygon v buňkách mřížky (střed buňky = +0,5)
  const toM = ([gx, gy]) => ({ x: x0 + (gx - .5) * st, y: y0 + (gy - .5) * st });
  let area = 0;
  const shape = mp.map(poly => poly.map((ring, n) => { const Rg = ring.map(toM); area += (n ? -1 : 1) * Math.abs(ringArea(Rg)); return Rg.map(ll); }));
  return { shape, area };
}
// čtverec vzdálenosti (v buňkách) k nejbližší buňce, kde src(k) platí – Felzenszwalb & Huttenlocher
function edt(w, h, src) {
  const INF = 1e20, g = new Float64Array(w * h);
  for (let k = 0; k < w * h; k++) g[k] = src(k) ? 0 : INF;
  const n = Math.max(w, h), f = new Float64Array(n), d = new Float64Array(n), z = new Float64Array(n + 1), vv = new Int32Array(n);
  const pass = (len, get, set) => {
    for (let q = 0; q < len; q++) f[q] = get(q);
    let k = 0; vv[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < len; q++) {
      let sx; do { const p = vv[k]; sx = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p); } while (sx <= z[k] && --k >= 0);
      k++; vv[k] = q; z[k] = sx; z[k + 1] = INF;
    }
    k = 0; for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const p = vv[k]; d[q] = (q - p) * (q - p) + f[p]; }
    for (let q = 0; q < len; q++) set(q, d[q]);
  };
  for (let x = 0; x < w; x++) pass(h, y => g[y * w + x], (y, val) => { g[y * w + x] = val; });
  for (let y = 0; y < h; y++) pass(w, x => g[y * w + x], (x, val) => { g[y * w + x] = val; });
  return g;
}

// Oblasti v katalogu: každý strom dostane oblast (název) podle hustých oblastí s výchozím nastavením.
// trees: [{ id, lat, lon, has, area (místo), dead }] → { byId: Map(id → název), zones: [{ name, ids, places }] }
//  - živé stromy s GPS: členové hustých oblastí; zaniklé s GPS: nejbližší člen do eps
//  - bez GPS: podle místa – pokud aspoň polovina stromů z téhož místa leží v jedné oblasti
//  - název = nejčastější místa v oblasti, místa pod 20 % stromů se vynechají
export const OUTSIDE = "mimo husté oblasti";
export function zonesFor(trees) {
  const live = trees.filter(t => t.has && !t.dead);
  const A = denseAreas(live, { shapes: false });
  const zoneOf = new Map(); A.forEach((a, k) => a.members.forEach(t => zoneOf.set(t.id, k)));
  const kx = 111320 * Math.cos(50.5 * Math.PI / 180), dist = (a, b) => Math.hypot((a.lon - b.lon) * kx, (a.lat - b.lat) * KY);
  for (const t of trees) if (t.has && t.dead) {
    let best = null; for (const m of live) if (zoneOf.has(m.id)) { const d = dist(t, m); if (d <= DENS.eps && (!best || d < best.d)) best = { d, k: zoneOf.get(m.id) }; }
    if (best) zoneOf.set(t.id, best.k);
  }
  const byPlace = {}; for (const t of trees) if (t.has && t.area) { const b = byPlace[t.area] = byPlace[t.area] || { n: 0, z: {} }; b.n++; if (zoneOf.has(t.id)) { const k = zoneOf.get(t.id); b.z[k] = (b.z[k] || 0) + 1; } }
  for (const t of trees) if (!t.has && byPlace[t.area]) { const b = byPlace[t.area], top = Object.entries(b.z).sort((x, y) => y[1] - x[1])[0]; if (top && top[1] >= b.n / 2) zoneOf.set(t.id, +top[0]); }
  // názvy
  const used = {}, zones = A.map((a, k) => {
    const cnt = {}; a.members.forEach(t => { if (t.area && !/^\(bez lokality\)$/.test(t.area)) cnt[t.area] = (cnt[t.area] || 0) + 1; });
    const places = Object.entries(cnt).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0], "cs"));
    const keep = places.filter(([, n]) => n >= .2 * a.members.length).map(([p]) => p);
    let name = (keep.length ? keep : places.slice(0, 1).map(([p]) => p)).join(" – ") || "oblast " + (k + 1);
    used[name] = (used[name] || 0) + 1; if (used[name] > 1) name += ` (${used[name]})`;
    return { name, ids: [], places: places.map(([p, n]) => ({ place: p, n })) };
  });
  const byId = new Map();
  for (const t of trees) { const k = zoneOf.get(t.id); const name = k == null ? OUTSIDE : zones[k].name; byId.set(t.id, name); if (k != null) zones[k].ids.push(t.id); }
  return { byId, zones };
}
