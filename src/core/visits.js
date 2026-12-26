// Návrhy návštěv (záložka K návštěvě): trasy, které za jednu návštěvu nejvíc doplní údaje (váhy ze scoreFor v needs.js); u starých a
// ohrožených stromů se body násobí (prioBoost v threat.js, přirážka se vede zvlášť). Trasa nepřechází velké řeky.
// 1) visitGain – návštěva se u stromu „odehraje nanečisto“: doplní se vybraná pozorování a skóre se spočítá znovu.
//    Zisk jsou skutečné body, ne procenta: mladé stromy s menším základem se nenadhodnocují (hmotnost plodů z jednoho roku dá jen třetinu bodů apod.).
// 2) growRoute / planVisits – z každého stromu se zkusí trasa: přidává se strom s největším ziskem na minutu navíc
//    (zacházka + práce), dokud stačí čas a délka; nejlepší trasy se zkrátí (2-opt) a zkusí vyměnit stromy.
//    Je to heuristika: trasa vždy splní limity, ale není zaručeně nejlepší možná.
import { scoreFor, inSeason } from "./needs.js";
import { assessTask, prioBoost } from "./threat.js";
import { contours } from "d3-contour";
import { hull } from "./clusters.js";

// pozorování při návštěvě: k = složky skóre, které doplní, min = odhad minut u stromu, s = jen v sezóně plodů
export const TASKS = {
  exist: { label: "Ověřit existenci", k: ["exist"], min: 2 },
  pos: { label: "Upřesnit polohu", k: ["pos"], min: 1 },
  circ: { label: "Obvod kmene", k: ["circ"], min: 3 },
  threat: { label: "Posoudit ohrožení", k: [], min: 2 },
  ptree: { label: "Fotka stromu a stanoviště", k: ["ptree", "site"], min: 2 },
  fruit: { label: "Hmotnost a rozměry plodů", k: ["wt", "sz"], min: 8, s: 1 },
  pfruit: { label: "Fotka, vlastnosti a chuť plodů", k: ["pfruit", "props", "seeds", "taste", "ripe", "yield"], min: 3, s: 1 },
};
// délka návštěvy z posuvníku (1 = krátká, 8 = celodenní) → minuty a kilometry
export const tripOf = len => ({ budget: len * 60, km: len * 2.5 });
export const PLAN = { len: 4, ...tripOf(4), trees: 0, count: 3, remote: false, rivers: [], arrive: 2, speed: 4, detour: 1.3, climb: 10, lost: .5 };
// arrive = minut na strom navíc (dohledání, zápis) · speed km/h · detour = klikatost proti vzdušné čáře ·
// climb = minut na 100 m stoupání · lost = pravděpodobnost, že se nenalezený strom najde ·
// count = kolik tras najednou · remote = vybírat jen z odlehlých stromů ·
// rivers = čáry [[lat, lon], …], které trasa nesmí přejít

const pct = parts => { let w = 0, g = 0; for (const p of parts) { w += p.w; g += p.w * p.got; } return w ? g / w * 100 : 0; };

// t = odvozený strom → { from, to, gain, prio, min, tasks: [klíče TASKS], by: { složka: body } } nebo null, když návštěva nic nepřinese;
// by dává v součtu gain; season = true / false přebije sezónu plodů podle data
export function visitGain(t, { date = new Date(), tasks = Object.keys(TASKS), min = {}, arrive = PLAN.arrive, lost = PLAN.lost, girth = 0, season = null } = {}) {
  const b = t.has ? scoreFor(t, date) : null; if (!b) return null;
  const Y = date.getFullYear(), d = `${Y}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const isLost = t.st.includes("nenalezena"), before = Object.fromEntries(b.parts.map(p => [p.k, p.got]));
  // plody jen u stromů, u kterých se hodnotí, a jen v době zrání
  const on = new Set(tasks.filter(k => TASKS[k] && (!TASKS[k].s || (before.wt != null && (season ?? inSeason(t.ripe, date))))));
  if (isLost) on.add("exist"); // bez nalezení stromu nejde nic dalšího
  const v = { ...t, rec: { ...t.rec }, photos: [...t.photos], meas: [...t.meas], fobs: [...t.fobs], fp: { ...t.fp } };
  if (on.has("exist")) { v.st = t.st.filter(s => s !== "nenalezena"); v.rec.note = null; }
  if (on.has("pos")) { v.acc = Math.min(5, t.acc ?? 5); v.photos = v.photos.map(p => ({ ...p, gps: null })); }
  if (on.has("circ") && before.circ < 1) {
    const last = t.meas[t.meas.length - 1], eq = [...t.meas].reverse().find(m => m.eq)?.eq || 100;
    v.meas.push({ year: Math.max(Y, last?.year || 0), eq, text: String(eq), stems: t.poly === true ? [eq * .7, eq * .7] : [eq] });
  }
  if (on.has("ptree")) { v.photos.push({ kind: "tree", date: d }); v.typ = t.typ || "S"; v.poly = t.poly ?? false; }
  if (on.has("fruit")) v.fobs.push({ date: d, weight: 1, weightN: 10, width: 1, length: 1, sizeN: 10 });
  if (on.has("pfruit")) {
    v.photos.push({ kind: "fruit", date: d }, { kind: "seed", date: d }); v.ripe = t.ripe || { from: 27, to: 28 };
    v.fp = { ...t.fp, shape: t.fp.shape || "?", colour: (t.fp.colour || []).length ? t.fp.colour : ["?"], taste: t.fp.taste || "?" };
  }
  const a = Object.fromEntries((scoreFor(v, date)?.parts || []).map(p => [p.k, p.got]));
  // stejné složky jako před návštěvou; započte se jen to, co patří k vybraným pozorováním
  const of = k => Object.keys(TASKS).find(q => TASKS[q].k.includes(k));
  const parts = b.parts.map(p => ({ ...p, got: on.has(of(p.k)) ? Math.max(p.got, a[p.k] ?? 0) : p.got }));
  // typ stanoviště a vícekmen jdou doplnit doma z fotky stromu, pokud nějaká do 10 let je – kvůli nim se nikam nejezdí
  const home = t.photos.some(p => p.kind !== "fruit" && p.kind !== "seed" && +String(p.date || 0).slice(0, 4) >= Y - 10);
  const up = p => p.got > before[p.k] + 1e-9, used = Object.keys(TASKS).filter(q => on.has(q) && parts.some(p => TASKS[q].k.includes(p.k) && up(p) && !(home && p.k === "site")));
  if (home && !used.includes("ptree")) parts.forEach(p => { if (p.k === "site") p.got = before.site; });
  // gain = doplněné body úplnosti (fill) + prio; prio = body za posouzení ohrožení + přirážka starých a ohrožených ke všemu, co chybí
  const chance = isLost ? lost : 1, to = Math.max(b.score, pct(parts)), fill = parts.reduce((a, p) => a + (home && p.k === "site" ? 0 : p.w * (p.got - before[p.k])), 0);
  const assess = on.has("threat") ? assessTask(t, date) : null, a0 = assess?.pts || 0; if (assess) used.push("threat");
  const boost = prioBoost(t, date, girth), prio = (a0 + (fill + a0) * boost) * chance, gain = fill * chance + prio, by = {};
  for (const p of parts) if (up(p) && !(home && p.k === "site")) by[p.k] = p.w * (p.got - before[p.k]) * (1 + boost) * chance;
  if (a0) by.threat = a0 * (1 + boost) * chance;
  if (!used.length || gain < .5) return null;
  return { from: b.score, to, gain, prio, by, tasks: used, why: assess?.why ?? null, verify: !!assess?.verify, lost: isLost, min: arrive + used.reduce((s, q) => s + (min[q] ?? TASKS[q].min), 0) };
}

/* ---------- trasa ---------- */
// Trasa je otevřená: vede od první zastávky k poslední, cesta zpět se nepočítá.
const BLOCK = 1e6; // čas úseku přes řeku v minutách: nevejde se do žádné návštěvy (konečný, aby šlo sčítat i odečítat)
// řeky v místní rovině po kouscích s obdélníkem, aby se většina dvojic vyřadila bez počítání průsečíků
function barrier(rivers, xy) {
  const C = [];
  for (const L of rivers) for (let i = 0; i < L.length - 1; i += 16) { const q = L.slice(i, i + 17).map(xy), X = q.map(p => p.x), Y = q.map(p => p.y);
    C.push({ q, x0: Math.min(...X), x1: Math.max(...X), y0: Math.min(...Y), y1: Math.max(...Y) }); }
  const side = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  return (a, b) => { const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
    return C.some(c => { if (c.x0 > x1 || c.x1 < x0 || c.y0 > y1 || c.y1 < y0) return false;
      for (let i = 1; i < c.q.length; i++) { const p = c.q[i - 1], q = c.q[i]; if (side(a, b, p) * side(a, b, q) <= 0 && side(p, q, a) * side(p, q, b) <= 0) return true; } return false; }); };
}
// místní rovina v metrech; vzdálenost pěšky = vzdušná × klikatost, stoupání = polovina výškových rozdílů (nezávisí na směru)
export function makeNet(items, o = {}) {
  const O = { ...PLAN, ...o }, lat0 = items.reduce((s, c) => s + c.lat, 0) / (items.length || 1), kx = 111320 * Math.cos(lat0 * Math.PI / 180);
  const P = items.map(c => ({ x: c.lon * kx, y: c.lat * 110540, z: c.alt ?? null, g: c.gain, m: c.min }));
  const up = (i, j) => P[i].z == null || P[j].z == null ? 0 : Math.abs(P[i].z - P[j].z) / 2;
  // vzdálenosti a časy mezi všemi dvojicemi předem (hledání se na ně ptá milionkrát)
  const wet = barrier(O.rivers, ([lat, lon]) => ({ x: lon * kx, y: lat * 110540 }));
  const n = P.length, K = new Float64Array(n * n), W = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) {
    const d = Math.hypot(P[i].x - P[j].x, P[i].y - P[j].y) * O.detour / 1000;
    K[i * n + j] = K[j * n + i] = d; W[i * n + j] = W[j * n + i] = d <= O.km && wet(P[i], P[j]) ? BLOCK : d / O.speed * 60 + up(i, j) * O.climb / 100; // delší úsek se do trasy nevejde
  }
  const km = (i, j) => K[i * n + j], leg = (i, j) => W[i * n + j];
  return { P, O, W, n, km, up, leg, back: q => [q.x / kx, q.y / 110540] };
}
export function routeStats(net, r) {
  let gain = 0, work = 0, walk = 0, km = 0, climb = 0;
  r.forEach((v, i) => { const n = r[i + 1], a = net.P[v].z; gain += net.P[v].g; work += net.P[v].m; if (n == null) return;
    const b = net.P[n].z; walk += net.leg(v, n); km += net.km(v, n); if (a != null && b != null) climb += Math.max(0, b - a); });
  return { gain, work, walk, km, climb, min: work + walk };
}
const EPS = 1e-6;
const END = -1; // „soused“ krajní zastávky: úsek k němu nic nestojí, takže strom jde přidat i na začátek nebo konec
const open = f => (a, b) => a === END || b === END ? 0 : f(a, b);
// směr trasy: spíš z kopce (první zastávka výš než poslední)
const downhill = (net, r) => { const a = net.P[r[0]].z, b = net.P[r[r.length - 1]].z; return a != null && b != null && b > a ? [...r].reverse() : r; };
// trasa r (aspoň jeden strom) se doplňuje, dokud se vejde do limitů; ok(i) = strom smí do trasy
export function growRoute(net, r, ok) {
  const { P, O } = net, leg = open(net.leg), km = open(net.km), N = P.length, max = O.trees || Infinity;
  r = [...r]; let { min, km: len } = routeStats(net, r);
  const inR = new Uint8Array(N); r.forEach(i => inR[i] = 1);
  const ea = new Int32Array(N), eb = new Int32Array(N), ec = new Float64Array(N);
  const cost = (u, a, b) => leg(a, u) + leg(u, b) - leg(a, b);
  // nejlevnější místo pro strom u; úseky trasy (E) jsou spočítané předem, protože se smyčka opakuje milionkrát
  const { W, n } = net; let E = [];
  const edges = () => { E = r.map((a, i) => i + 1 < r.length ? W[a * n + r[i + 1]] : 0); };
  const full = u => {
    const o = u * n, L = r.length; let prev = W[o + r[0]], c = prev, at = 0;
    for (let i = 1; i < L; i++) { const w = W[o + r[i]], x = prev + w - E[i - 1]; if (x < c) { c = x; at = i; } prev = w; }
    if (prev < c) { c = prev; at = L; }
    ec[u] = c; ea[u] = at ? r[at - 1] : END; eb[u] = at < L ? r[at] : END;
  };
  edges();
  // strom dál od první zastávky, než kolik dovolí délka nebo čas, se do trasy vejít nemůže
  const reach = u => km(r[0], u) <= O.km + EPS && (leg(r[0], u) >= BLOCK || leg(r[0], u) + P[u].m <= O.budget + EPS); // přes řeku třeba oklikou po stejném břehu
  const C = []; for (let u = 0; u < N; u++) if (!inR[u] && ok(u) && reach(u)) { full(u); C.push(u); }
  while (r.length < max) {
    let bi = -1, be = 0, m = 0;
    for (const u of C) {
      if (inR[u]) continue;
      // co se nevejde teď, nevejde se ani do delší trasy (trojúhelníková nerovnost) → vyřadit natrvalo; neplatí u úseků přes řeku
      const c = Math.max(0, ec[u]) + P[u].m, over = min + c - O.budget; if (over > 1e-3 && ec[u] < BLOCK / 2 && min < BLOCK / 2) continue;
      C[m++] = u; if (over > EPS) continue;
      const e = P[u].g / Math.max(.1, c); if (e <= be) continue;
      if (len + km(ea[u], u) + km(u, eb[u]) - km(ea[u], eb[u]) > O.km + EPS) continue;
      be = e; bi = u;
    }
    C.length = m; if (bi < 0) break;
    const a = ea[bi], b = eb[bi];
    r.splice(a === END ? 0 : r.indexOf(a) + 1, 0, bi); inR[bi] = 1; edges();
    min += ec[bi] + P[bi].m; len += km(a, bi) + km(bi, b) - km(a, b);
    for (const u of C) { if (inR[u]) continue;
      if (ea[u] === a && eb[u] === b) full(u);
      else { const c1 = cost(u, a, bi), c2 = cost(u, bi, b); if (c1 < ec[u]) { ec[u] = c1; ea[u] = a; eb[u] = bi; } if (c2 < ec[u]) { ec[u] = c2; ea[u] = bi; eb[u] = b; } } }
  }
  return r;
}
// 2-opt: obracení úseků, dokud se trasa zkracuje (časem chůze); nesmí překročit délku
export function twoOpt(net, r) {
  r = [...r]; const n = r.length, { O } = net, leg = open(net.leg), km = open(net.km), at = i => r[i] ?? END; let len = routeStats(net, r).km;
  for (let again = n > 2, guard = 0; again && guard < 50; guard++) { again = false;
    for (let i = -1; i < n - 1; i++) for (let j = i + 2; j < n; j++) {
      if (i < 0 && j === n - 1) continue; // jen opačný směr
      const a = at(i), b = r[i + 1], c = r[j], d = at(j + 1);
      const dk = km(a, c) + km(b, d) - km(a, b) - km(c, d);
      if (leg(a, c) + leg(b, d) < leg(a, b) + leg(c, d) - 1e-9 && len + dk <= Math.max(O.km, len) + EPS) {
        r.splice(i + 1, j - i, ...r.slice(i + 1, j + 1).reverse()); len += dk; again = true; }
    } }
  return r;
}
const fits = (net, r) => { const s = routeStats(net, r); return s.min <= net.O.budget + EPS && s.km <= net.O.km + EPS && (!net.O.trees || r.length <= net.O.trees); };
const gainOf = (net, r) => r.reduce((s, i) => s + net.P[i].g, 0);
// vylepšení: zkrátit, doplnit ušetřený čas a zkusit vynechat strom ve prospěch jiných
export function improveRoute(net, r, ok) {
  let best = growRoute(net, twoOpt(net, r), ok), g = gainOf(net, best);
  for (let round = 0, again = true; again && round < 4; round++) { again = false;
    for (const x of [...best]) {
      if (best.length < 2 || !best.includes(x)) continue;
      const c = growRoute(net, twoOpt(net, best.filter(i => i !== x)), i => i !== x && ok(i));
      const g2 = gainOf(net, c); if (g2 > g + 1e-6 && fits(net, c)) { best = c; g = g2; again = true; }
    } }
  return twoOpt(net, best);
}
// text úkolu u stromu; u posouzení ohrožení s důvodem, když ho strom má
export const taskText = (g, k) => (k === "threat" && g.verify ? "Ověřit stav" : TASKS[k].label) + (k === "threat" && g.why ? ` – ${g.why}` : "");
// body návštěvy pro telefon (worth.js): vp = body po složkách včetně plodů bez ohledu na sezónu, vw = známka potíží; zaniklé stromy {}
export function tripPoints(trees, date = new Date()) {
  const girth = medianGirth(trees.filter(t => t.has && !t.archived));
  return t => { const g = t.archived ? null : visitGain(t, { date, girth, season: true }); if (!g) return t.archived || t.st.includes("zaniklá") ? {} : { vp: {} };
    return { vp: Object.fromEntries(Object.entries(g.by).map(([k, p]) => [k, Math.round(p * 10) / 10]).filter(e => e[1] > 0)), ...(g.why ? { vw: taskText(g, "threat") } : {}) }; };
}
// medián obvodu stromů katalogu (náhrada u stromů bez měření)
export function medianGirth(trees) { const g = trees.map(t => t.obv).filter(Boolean).sort((a, b) => a - b); return g.length ? g[g.length >> 1] : 0; }
// Stejná data a stejný den = stejný plán: výpočet nemá náhodu a shody rozhoduje pořadí stromů, proto se řadí podle id
// (pořadí načtení souborů se mezi počítači liší).
export const inOrder = items => [...items].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
// odlehlý strom = do 1 km má méně než 10 jiných stromů, kterým návštěva něco doplní → [true | false, …]
export const REMOTE = { km: 1, n: 10 };
export function remoteOf(items) {
  const { P } = makeNet(items.map(({ lat, lon }) => ({ lat, lon })), { km: 0 }), d = REMOTE.km * 1000;
  return P.map(a => P.reduce((s, b) => s + (Math.hypot(a.x - b.x, a.y - b.y) < d), -1) < REMOTE.n);
}
// Nejlepší trasy vycházejí skoro vždy v hustých oblastech (málo chůze na strom), proto se odlehlé stromy plánují
// zvlášť (o.remote). taken = indexy stromů, které už jsou v jiných návrzích – tak vznikají další návrhy k hotovým.
// items: [{ lat, lon, alt, gain, min }] → [{ route: [indexy], …routeStats }] od největšího zisku, trasy se nepřekrývají.
// Počítá po dávkách, aby se UI nezaseklo; stop() = true výpočet přeruší (vrátí null).
export async function planVisits(items, o = {}, { taken = [], stop = () => false, pause = () => new Promise(r => setTimeout(r, 0)) } = {}) {
  const net = makeNet(items, o), used = new Set(taken), out = [], far = net.O.remote && remoteOf(items), ok = i => !used.has(i) && (!far || far[i]);
  const grown = new Map(); let t0 = Date.now();
  const breathe = async () => { if (Date.now() - t0 > 25) { await pause(); t0 = Date.now(); } return stop(); };
  while (out.length < net.O.count) {
    // trasa ze stejného stromu se změní, jen když přišla o některý ze svých stromů
    for (let s = 0; s < items.length; s++) {
      if (!ok(s)) { grown.delete(s); continue; }
      const old = grown.get(s); if (old && !old.r.some(i => used.has(i))) continue;
      if (!fits(net, [s])) continue;
      const r = growRoute(net, [s], ok); grown.set(s, { r, g: gainOf(net, r) });
      if (await breathe()) return null;
    }
    // vylepšit dvanáct nejlepších různých tras
    const seen = new Set(), top = [];
    for (const c of [...grown.values()].sort((a, b) => b.g - a.g)) { const k = [...c.r].sort((a, b) => a - b).join(); if (seen.has(k)) continue; seen.add(k); top.push(c.r); if (top.length >= 12) break; }
    if (!top.length) break;
    let best = null, bg = -1;
    for (const r of top) { const x = improveRoute(net, r, ok), g = gainOf(net, x); if (g > bg) { best = x; bg = g; } if (await breathe()) return null; }
    best = downhill(net, best); best.forEach(i => used.add(i)); out.push({ route: best, ...routeStats(net, best), remote: !!far });
  }
  return out.sort((a, b) => b.gain - a.gain);
}
// náhrada za vynechaný strom: ostatní stromy trasy zůstanou, uvolněný čas se zaplní; ok(i) = volné stromy
export function refillRoute(items, o, keep, ok) {
  const net = makeNet(items, o); if (!keep.length) return null;
  let k = twoOpt(net, keep);
  // bez vynechaného stromu může zbýt úsek přes řeku: ubrat co nejmíň stromů, než trasa zase vychází
  while (k.length > 1 && !fits(net, k)) k = k.map(x => twoOpt(net, k.filter(i => i !== x))).sort((a, b) => routeStats(net, a).min - routeStats(net, b).min)[0];
  const r = downhill(net, twoOpt(net, growRoute(net, k, ok)));
  return { route: r, ...routeStats(net, r) };
}
// mnohoúhelník návštěvy: konvexní obal zastávek s okrajem pad m → [[lat, lon], …]
export function visitPolygon(stops, pad = 60) {
  const net = makeNet(stops), pts = net.P.flatMap(q => Array.from({ length: 16 }, (_, k) => ({ x: q.x + pad * Math.cos(k * Math.PI / 8), y: q.y + pad * Math.sin(k * Math.PI / 8) })));
  return hull(pts).map(q => { const [lon, lat] = net.back(q); return [lat, lon]; });
}
/* ---------- názvy podle katastrálních území ---------- */
// katastrální území stromu (údaje o stanovišti musí patřit k jeho současné poloze)
export const kuOf = t => { const s = t.rec.site; return s && s.key === `${t.lat},${t.lon}` && s.kat && s.kat.ku || null; };
// zkrácené názvy: „Kamýk u Litoměřic“ → „Kamýk“, pokud se nepletou s jiným územím v katalogu → Map celý název → krátký
export function shortKu(all) {
  const U = [...new Set(all.filter(Boolean))], cut = k => k.replace(/ (u|nad|pod|v|ve|na|při) .+$/, ""), n = {};
  for (const k of U) n[cut(k)] = (n[cut(k)] || 0) + 1;
  return new Map(U.map(k => [k, n[cut(k)] > 1 ? k : cut(k)]));
}
// počty stromů v územích od největšího (shody podle abecedy)
export function kuCounts(kus) { const c = {}; for (const k of kus) if (k) c[k] = (c[k] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "cs")); }
// názvy návrhů: území s nejvíc stromy a druhé, když má aspoň čtvrtinu stromů; stejné názvy se odliší II, III…
// trips = [[území stromů], …] v pořadí vzniku, takže další návrhy nemění názvy dřívějším; null = území neznámé
export function tripNames(trips, short = new Map()) {
  const seen = {};
  return trips.map(kus => {
    const c = kuCounts(kus); if (!c.length) return null;
    const n = c.slice(0, 2).filter(([, v], i) => !i || v >= kus.length / 4).map(([k]) => short.get(k) || k).join(" – ");
    seen[n] = (seen[n] || 0) + 1; return seen[n] > 1 ? `${n} ${roman(seen[n])}` : n;
  });
}
const roman = n => [[10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]].reduce((s, [v, r]) => { while (n >= v) { s += r; n -= v; } return s; }, "");

// uzavřený obrys z mřížky bez schodů: vynechá body blíž než tol k spojnici (Douglas–Peucker), tol v buňkách
function smooth(R, tol = .75) {
  const thin = L => { const [a, b] = [L[0], L[L.length - 1]], dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy; let m = 0, k = 0;
    for (let i = 1; i < L.length - 1; i++) { const t = l ? Math.max(0, Math.min(1, ((L[i][0] - a[0]) * dx + (L[i][1] - a[1]) * dy) / l)) : 0, d = Math.hypot(L[i][0] - a[0] - t * dx, L[i][1] - a[1] - t * dy); if (d > m) { m = d; k = i; } }
    return m <= tol ? [a, b] : [...thin(L.slice(0, k + 1)).slice(0, -1), ...thin(L.slice(k))]; };
  const S = thin(R); return S.length > 3 ? S : R;
}
// Plocha návštěvy pro mapu: mnohoúhelník oříznutý na břehu, kde stromy leží → [[obrys, díry…], …] v [lat, lon].
// stops jsou v pořadí trasy (ta řeku nepřechází). Když do obalu řeka zasahuje, vyplní se na mřížce jen to, kam se dá
// od trasy dojít bez přechodu řeky, a z mřížky se udělá obrys.
export function visitArea(stops, rivers = [], pad = 60) {
  const H = visitPolygon(stops, pad), kx = 111320 * Math.cos(stops[0].lat * Math.PI / 180), ky = 110540;
  const X = H.map(q => q[1] * kx), Y = H.map(q => q[0] * ky), x0 = Math.min(...X), y0 = Math.min(...Y), w = Math.max(...X) - x0, h = Math.max(...Y) - y0;
  const c = Math.max(5, Math.max(w, h) / 160), nx = Math.ceil(w / c) + 3, ny = Math.ceil(h / c) + 3, xy = (lat, lon) => [(lon * kx - x0) / c + 1, (lat * ky - y0) / c + 1];
  const inside = (x, y) => { let odd = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [ax, ay] = P[i], [bx, by] = P[j]; if (ay > y !== by > y && x < (bx - ax) * (y - ay) / (by - ay) + ax) odd = !odd; } return odd; };
  const P = H.map(q => xy(...q)), G = new Uint8Array(nx * ny); // 0 = volné, 1 = řeka, 2 = plocha
  const walk = (a, b, f) => { const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 4) || 1; for (let i = 0; i <= n; i++) f(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n); };
  let wet = false;
  for (const L of rivers) for (let i = 1; i < L.length; i++) { const a = xy(...L[i - 1]), b = xy(...L[i]);
    if (Math.max(a[0], b[0]) < 0 || Math.max(a[1], b[1]) < 0 || Math.min(a[0], b[0]) > nx || Math.min(a[1], b[1]) > ny) continue;
    walk(a, b, (x, y) => { if (x >= 0 && y >= 0 && x < nx && y < ny) { G[(y | 0) * nx + (x | 0)] = 1; wet ||= inside(x, y); } }); }
  if (!wet) return [[H]];
  const Q = [], put = (x, y) => { const k = y * nx + x; if (x >= 0 && y >= 0 && x < nx && y < ny && !G[k] && inside(x + .5, y + .5)) { G[k] = 2; Q.push(k); } };
  stops.forEach((s, i) => { const a = xy(s.lat, s.lon), n = stops[i + 1]; walk(a, n ? xy(n.lat, n.lon) : a, (x, y) => put(x | 0, y | 0)); });
  while (Q.length) { const k = Q.pop(), x = k % nx, y = (k - x) / nx; put(x + 1, y); put(x - 1, y); put(x, y + 1); put(x, y - 1); }
  const [m] = contours().size([nx, ny]).thresholds([.5])(Array.from(G, v => +(v === 2)));
  return m.coordinates.map(rings => rings.map(R => smooth(R).map(([x, y]) => [((y - 1) * c + y0) / ky, ((x - 1) * c + x0) / kx])));
}
const xml = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// GPX: vybrané stromy jako body (bez trasy – pořadí a časy jsou jen odhad pro výběr stromů)
export function visitGpx(name, stops) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Oskeruse" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><name>${xml(name)}</name></metadata>\n${stops.map(s => `<wpt lat="${s.lat}" lon="${s.lon}">${s.alt != null ? `<ele>${s.alt}</ele>` : ""}<name>${xml(s.name)}</name><desc>${xml(s.desc)}</desc></wpt>`).join("\n")}\n</gpx>\n`;
}
