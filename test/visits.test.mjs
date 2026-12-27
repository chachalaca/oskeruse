import { test } from "node:test";
import assert from "node:assert/strict";
import { kuOf, shortKu, tripNames, medianGirth, inOrder, remoteOf, visitGain, planVisits, refillRoute, makeNet, routeStats, visitPolygon, visitArea, visitGpx } from "../src/core/visits.js";
import { tripPoints } from "../src/core/visits.js";
import { worthOf, worthLimits, worthLevel } from "../src/core/worth.js";
import { buildPack } from "../src/core/field.js";
import { derive } from "../src/ui/util.js";
import { emptyTree, applyPatch, mergeRecords, visitDone } from "../src/core/model.js";
import { scoreFor } from "../src/core/needs.js";
import { girthWeight } from "../src/core/threat.js";
import { RIVERS } from "../src/core/rivers.js";

const T = (o = {}) => ({ archived: false, st: [], tobs: [], has: true, lat: 50.5, lon: 14, acc: 3, poly: false, typ: "S", ripe: { from: 27, to: 29 },
  fp: { shape: "hruškovitý", colour: ["žlutý"], seeds: "běžně (2–4)", taste: "dobrá" }, rec: { note: "plodí", ripening: null, site: { key: "50.5,14", soil: { typ: "kambizem" } } }, nofruit: [],
  meas: [{ year: 2024, eq: 150, stems: [150], text: "150" }],
  fobs: [2022, 2023, 2024].map(y => ({ date: `${y}-09-10`, weight: 10, weightN: 10, width: 2, length: 2, sizeN: 10 })),
  photos: [{ kind: "tree", date: "2025-05-01" }, { kind: "fruit", date: "2025-09-01" }, { kind: "fruit", date: "2024-09-10" }, { kind: "seed", date: "2024-09-01" }], ...o });
const WIN = new Date("2026-12-26T12:00"), SEA = new Date("2026-09-20T12:00");

test("návštěva: zisk úplnosti jednoho stromu", () => {
  assert.equal(visitGain(T(), { date: SEA }), null, "úplný strom nic nepřinese");
  assert.equal(visitGain(T({ st: ["zaniklá"] }), { date: SEA }), null); assert.equal(visitGain(T({ has: false }), { date: SEA }), null);
  const c = visitGain(T({ meas: [] }), { date: WIN });
  assert.deepEqual(c.tasks, ["circ"]); assert.equal(Math.round(c.gain), 15); assert.equal(c.min, 5);
  assert.equal(visitGain(T({ meas: [] }), { date: WIN, tasks: ["pos"] }), null, "nevybrané pozorování se nepočítá");
  assert.equal(visitGain(T({ meas: [] }), { date: WIN, min: { circ: 10 } }).min, 12);
  assert.equal(visitGain(T({ acc: null }), { date: WIN }), null, "neuvedená přesnost stačí"); assert.deepEqual(visitGain(T({ acc: 15 }), { date: WIN }).tasks, ["pos"]);
  // plody: jen v sezóně a z jednoho roku jen třetina
  const nf = T({ fobs: [] }); assert.equal(visitGain(nf, { date: WIN }), null, "v zimě plody ne");
  assert.equal(Math.round(visitGain(nf, { date: SEA }).gain * 10), 67, "třetina z 20 bodů");
  // mladý strom se plody nehodnotí ani po změření
  const y = visitGain(T({ meas: [{ year: 2010, eq: 40, stems: [40], text: "40" }], fobs: [], photos: [] }), { date: SEA });
  assert.ok(!y.tasks.includes("fruit") && y.tasks.includes("circ"));
  const lost = T({ st: ["nenalezena"] }), l = visitGain(lost, { date: SEA });
const found = scoreFor(lost, SEA).parts.find(p => p.k === "exist"); assert.ok(l.lost && l.from === scoreFor(lost, SEA).score && l.gain - l.prio === found.w / 2, "nenalezený: poloviční očekávaný zisk");
  const src = T({ meas: [], photos: [], fobs: [] }), snap = JSON.stringify(src); visitGain(src, { date: SEA }); assert.equal(JSON.stringify(src), snap, "strom se nezmění");
});

function rng(s) { return () => (s = Math.imul(s ^ (s >>> 15), 2246822519) + 1640531527 | 0, (s >>> 0) / 4294967296); }
const cloud = (n, seed, km = 2) => { const r = rng(seed); return Array.from({ length: n }, () => ({ lat: 50.5 + (r() - .5) * km / 111, lon: 14 + (r() - .5) * km / 71, alt: 200 + r() * 100, gain: 5 + r() * 40, min: 3 + r() * 10 })); };

test("plán návštěv: limity, bez překryvu, náhrada stromu", async () => {
  const it = cloud(150, 7, 6);
  for (const o of [{ budget: 120, km: 4 }, { budget: 240, km: 3 }, { budget: 300, km: 10, trees: 8 }]) {
    const R = await planVisits(it, { ...o, count: 4 }); assert.equal(R.length, 4);
    const all = R.flatMap(p => p.route); assert.equal(new Set(all).size, all.length, "bez překryvu");
    for (const p of R) { assert.ok(p.min <= o.budget + 1e-3 && p.km <= o.km + 1e-3 && (!o.trees || p.route.length <= o.trees), JSON.stringify(o));
      const s = routeStats(makeNet(it, o), p.route); assert.ok(Math.abs(s.gain - p.gain) < 1e-6); }
    const x = R[0].route[1], keep = R[0].route.filter(i => i !== x), q = refillRoute(it, o, keep, i => i !== x && !all.includes(i));
    assert.ok(!q.route.includes(x) && keep.every(i => q.route.includes(i)) && q.min <= o.budget + 1e-3 && q.km <= o.km + 1e-3);
  }
  assert.deepEqual(await planVisits([], {}), []);
  assert.deepEqual(await planVisits(it, { budget: 1 }), [], "příliš krátká návštěva");
});

test("plán návštěv: kvalita proti úplnému prohledání", async () => {
  let sum = 0, worst = 1; const K = 12;
  for (let k = 0; k < K; k++) {
    const it = cloud(8, 100 + k, 3), o = { budget: 70, km: 5, count: 1 }, net = makeNet(it, o); let opt = 0;
    const go = (r, left) => { if (r.length) { const s = routeStats(net, r); if (s.gain > opt && s.min <= o.budget && s.km <= o.km) opt = s.gain; }
      if (r.length && routeStats(net, r).min > o.budget) return; for (const i of left) go([...r, i], left.filter(j => j !== i)); };
    go([], it.map((_, i) => i));
    const q = (await planVisits(it, o))[0].gain / opt; assert.ok(q <= 1 + 1e-9); sum += q; worst = Math.min(worst, q);
  }
  assert.ok(sum / K > .95 && worst > .85, `průměr ${sum / K}, nejhorší ${worst}`);
});

test("mnohoúhelník a GPX návštěvy", () => {
  const s = [{ lat: 50.5, lon: 14, alt: 200, name: "A & B", desc: "obvod" }, { lat: 50.51, lon: 14.01, name: "C", desc: "" }];
  const p = visitPolygon(s); assert.ok(p.length > 8 && Math.max(...p.map(q => q[0])) > 50.51 && Math.min(...p.map(q => q[1])) < 14);
  assert.ok(visitPolygon(s.slice(0, 1)).length >= 8, "i jeden strom má plochu");
  const g = visitGpx("Plán", s); assert.equal((g.match(/<wpt /g) || []).length, 2); assert.equal((g.match(/<rtept /g) || []).length, 0, "jen stromy, bez trasy"); assert.ok(g.includes("A &amp; B"));
});

test("návštěva: přednost starých a ohrožených násobí to, co chybí", () => {
  const v = (o, x = {}) => visitGain(T(o), { date: WIN, ...x }), R = (date, health, ext) => [{ kind: "threat", date, health, ext }], near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-9, `${m}: ${a} ≠ ${b}`);
  assert.deepEqual([80, 100, 150, 200, 250, 300, 389].map(c => Math.round(90 * girthWeight(c))), [0, 0, 14, 45, 76, 90, 90]);
  for (let c = 100; c < 300; c++) assert.ok(girthWeight(c + 1) > girthWeight(c) && girthWeight(c + 1) - girthWeight(c) < .008, "plynule rostoucí");
  // úplný strom, chybí jen ohrožení: 3 body bez známky potíží, 12 se známkou, × (1 + přirážka)
  const g = v({ obv: 200 }); assert.deepEqual([g.tasks, g.gain, g.to], [["threat"], 4.5, g.from]); near(v({ obv: 389 }).gain, 6, "největší strom nejvýš dvojnásobek");
  near(v({ obv: 200, rec: { ...T().rec, note: "velká dutina" } }).gain, 12 * 1.75, "podezření"); near(v({ obv: 200, tobs: R("2025-06-01", 3, 0) }).gain, 12 * 2, "zastaralé vysoké");
  near(v({ obv: 200, tobs: R("2020-06-01", 2, 0) }).gain, 3 * 1.75, "zastaralé střední"); near(v({ obv: 200, tobs: R("2026-06-01", null, 0) }).gain, 3 * 1.25, "bez zdravotního stavu");
  assert.equal(v({ obv: 250, tobs: R("2026-06-01", 0, 0) }), null, "platné posouzení"); assert.equal(v({ obv: 199 }), null, "úplný strom pod 200 cm bez podezření: žádný úkol");
  // chybějící obvod (15 bodů): malý strom bez přirážky, velký neposouzený (15 + 3) × 2, velký posouzený jen 15 × 1,5
  near(v({ obv: 90, meas: [] }).gain, 15, "malý"); near(v({ obv: 300, meas: [] }).gain, 36, "velký neposouzený"); near(v({ obv: 300, meas: [], tobs: R("2026-06-01", 0, 0) }).gain, 22.5, "velký posouzený");
  assert.ok(v({ obv: 389 }).gain < v({ obv: 220, meas: [], photos: [] }).gain, "skoro úplný velký strom je za menším s mezerami");
  // typ a vícekmen: s fotkou do 10 let se doplní doma, bez ní je to důvod k návštěvě
  assert.equal(v({ typ: null, poly: null }), null); const old = v({ typ: null, poly: null, photos: T().photos.map(p => p.kind === "tree" ? { ...p, date: "2012-05-01" } : p) }); assert.deepEqual(old.tasks, ["ptree"]); near(old.gain, 12 * .7 + 8 * 2 / 3, "stará fotka");
  const thin = v({ obv: 40, rec: { ...T().rec, note: "kmen Dutina" } }); assert.deepEqual([thin.tasks, thin.prio, thin.why], [["threat"], 12, "poznámka: dutina"], "podezřelý tenký strom má úkol taky");
  const w = o => { const x = v(o); return [x.verify, x.why]; }; assert.deepEqual(w({ obv: 200 }), [false, null], "neposouzený bez důvodu"); assert.deepEqual(w({ obv: 200, tobs: R("2025-06-01", 3, 0) }), [true, "v roce 2025 ohrožení vysoké"]); assert.deepEqual(w({ obv: 200, tobs: R(null, 3, 0) }), [true, "ohrožení vysoké, bez data"]);
  assert.deepEqual(w({ obv: 200, tobs: R("2020-06-01", 2, 0) }), [false, null]); assert.deepEqual(w({ obv: 200, tobs: R("2026-06-01", null, 1) }), [false, null]);
  assert.deepEqual(w({ obv: 200, tobs: [...R("2019-06-01", null, 1), ...R("2026-06-01", 3, null)] }), [false, null], "vysoké zdraví platí, zastaralá jsou jen nízká rizika"); assert.equal(v({ obv: 200, tobs: R("2026-06-01", 0, null) }), null, "samotná chybějící rizika úkol nedělají");
  assert.equal(v({ obv: null }, { girth: 117 }), null); assert.ok(v({ obv: null, meas: [] }, { girth: 200 }).prio > v({ obv: null, meas: [] }, { girth: 117 }).prio, "bez obvodu medián katalogu");
  assert.equal(v({ obv: null, meas: [], st: ["mladá"] }, { girth: 200 }).prio, 0, "mladá výsadba bez obvodu není průměrný strom"); near(v({ obv: null, meas: [], st: ["mladá"] }, { girth: 200 }).gain, 4.5, "chybějící obvod mladého: 30 % z 15");
  assert.equal(medianGirth([{ obv: 300 }, { obv: null }, { obv: 100 }, { obv: 120 }]), 120);
});
// nezávislá kontrola průsečíku (parametricky), ne kód plánovače
const cross = (a, b, L) => L.some((q, i) => { if (!i) return false; const p = L[i - 1], rx = b.lon - a.lon, ry = b.lat - a.lat, sx = q[1] - p[1], sy = q[0] - p[0], d = rx * sy - ry * sx; if (!d) return false;
  const t = ((p[1] - a.lon) * sy - (p[0] - a.lat) * sx) / d, u = ((p[1] - a.lon) * ry - (p[0] - a.lat) * rx) / d; return t >= 0 && t <= 1 && u >= 0 && u <= 1; });
test("plán návštěv: trasa nepřechází řeku, ani po vynechání stromu", async () => {
  const river = Array.from({ length: 60 }, (_, i) => [50.45 + i * .1 / 59, 14 + Math.sin(i / 4) * .004]), it = cloud(140, 3, 4);
  const wet = R => R.route.some((v, i) => i && cross(it[R.route[i - 1]], it[v], river)), o = { budget: 240, km: 10 };
  assert.ok((await planVisits(it, o)).some(wet), "bez zadané řeky by ji trasy přešly");
  const R = await planVisits(it, { ...o, rivers: [river], count: 4 }); assert.equal(R.length, 4);
  let n = 0; for (const p of R) { assert.ok(!wet(p) && p.route.length > 3 && p.min <= 240.001);
    for (const x of p.route) { const q = refillRoute(it, { ...o, rivers: [river] }, p.route.filter(i => i !== x), i => i !== x && !R.some(r => r.route.includes(i))); assert.ok(!wet(q) && !q.route.includes(x) && q.min <= 240.001 && q.km <= 10.001); n++; } }
  assert.ok(n > 20);
});
test("řeky: Labe odděluje Litoměřice od Mlékojed", () => {
  assert.deepEqual(Object.keys(RIVERS), ["Labe", "Ohře", "Vltava", "Bílina", "Ploučnice", "Jizera"]);
  const c = (a, b) => Object.keys(RIVERS).filter(k => RIVERS[k].some(L => cross(a, b, L))).join();
  assert.equal(c({ lat: 50.5337, lon: 14.1318 }, { lat: 50.5230, lon: 14.1180 }), "Labe", "Litoměřice – Mlékojedy");
  assert.equal(c({ lat: 50.5337, lon: 14.1318 }, { lat: 50.5600, lon: 14.1300 }), "", "stejný břeh");
});

test("plán návštěv: stejná data = stejný plán, i při jiném pořadí stromů", async () => {
  // mřížka se stejnými zisky = samé shody
  const it = Array.from({ length: 100 }, (_, i) => ({ id: "t" + String(i * 37 % 100).padStart(3, "0"), lat: 50.5 + (i % 10) * .001, lon: 14 + Math.floor(i / 10) * .0015, alt: 200, gain: 10, min: 5 }));
  const plan = async a => { const s = inOrder(a); return JSON.stringify((await planVisits(s, { budget: 120, km: 5 })).map(p => [p.route.map(i => s[i].id), p.gain])); };
  const r = rng(5), first = await plan(it); for (let k = 0; k < 3; k++) assert.equal(await plan([...it].map(x => [r(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1])), first);
});

test("plán návštěv: trasa je otevřená, cesta zpět se nepočítá", async () => {
  // stromy v řadě po 500 m, každý výš: tam bez návratu 4,5 × 1,3 km, začíná se nahoře
  const it = Array.from({ length: 10 }, (_, i) => ({ id: "t" + i, lat: 50.5 + i * 500 / 110540, lon: 14, alt: 200 + i * 10, gain: 10, min: 1 }));
  const [p] = await planVisits(it, { budget: 200, km: 5.9, count: 1 });
  assert.deepEqual(p.route, [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]); assert.ok(Math.abs(p.km - 5.85) < .01); assert.equal(p.climb, 0, "z kopce");
  assert.deepEqual(routeStats(makeNet(it), [3]).km, 0);
});

test("plán návštěv: sada odlehlých stromů a další návrhy", async () => {
  // hustá skupina a 30 stromů po 1,2 km stranou
  const it = [...cloud(120, 9, 1.5), ...Array.from({ length: 30 }, (_, i) => ({ lat: 50.6 + (i % 10) * 1.2 / 111, lon: 14 + Math.floor(i / 10) * 1.2 / 71, alt: 200, gain: 15, min: 5 }))].map((x, i) => ({ ...x, id: "t" + i }));
  const far = remoteOf(it), o = { budget: 240, km: 10 }; assert.ok(far.slice(120).every(Boolean) && !far.slice(0, 120).some(Boolean));
  const A = await planVisits(it, o), taken = A.flatMap(p => p.route), B = await planVisits(it, { ...o, remote: true }, { taken });
  assert.ok(A.length === 3 && !taken.some(i => far[i]) && A.every(p => !p.remote), "běžné trasy odlehlé stromy nenavrhnou");
  assert.ok(B.length === 3 && B.every(p => p.remote && p.route.length > 3 && p.route.every(i => far[i]) && p.min <= 240.001 && p.km <= 10.001));
  // další návrhy: nic z hotových, a dokola až do vyčerpání
  const all = [...taken, ...B.flatMap(p => p.route)]; let n = 0, M;
  do { M = await planVisits(it, { ...o, remote: true }, { taken: all }); assert.ok(M.every(p => p.route.every(i => far[i] && !all.includes(i)))); all.push(...M.flatMap(p => p.route)); } while (M.length === 3 && ++n < 20);
  assert.ok(n < 20 && far.every((f, i) => !f || all.includes(i)), "časem přijde na řadu každý odlehlý strom"); assert.equal(new Set(all).size, all.length);
  assert.deepEqual(await planVisits(it.slice(0, 120), { ...o, remote: true }), [], "bez odlehlých stromů nic");
});

test("plocha návštěvy nesahá za řeku", () => {
  const inR = ([lat, lon], R) => { let o = false; for (let i = 0, j = R.length - 1; i < R.length; j = i++) if (R[i][0] > lat !== R[j][0] > lat && lon < (R[j][1] - R[i][1]) * (lat - R[i][0]) / (R[j][0] - R[i][0]) + R[i][1]) o = !o; return o; };
  const inA = (q, A) => A.some(rings => rings.filter(R => inR(q, R)).length % 2 === 1);
  // trasa ve tvaru C kolem ohybu řeky, která do obalu vniká z východu
  const st = [[50.52, 14.02], [50.51, 14], [50.5, 13.995], [50.49, 14], [50.48, 14.02]].map(([lat, lon]) => ({ lat, lon })), river = [[50.515, 14.06], [50.508, 14.01], [50.5, 14.002], [50.492, 14.01], [50.485, 14.06]];
  assert.ok(inA([50.5, 14.012], visitArea(st)), "bez řeky celý obal"); const A = visitArea(st, [river]);
  assert.ok(!inA([50.5, 14.012], A), "druhý břeh ne"); assert.ok(st.every(s => inA([s.lat, s.lon], A)), "stromy ano"); assert.equal(A.length, 1, "v jednom kuse");
  assert.deepEqual(visitArea(st, [[[50.6, 14], [50.6, 14.1]]]), [[visitPolygon(st)]], "vzdálená řeka nic nemění");
});

test("názvy návrhů podle katastrálních území", () => {
  const r = (k, n) => Array(n).fill(k), S = shortKu(["Kamýk u Litoměřic", "Miřejovice", "Lhota nad Labem", "Lhota u Mostu", "Horní Nezly", null]);
  assert.equal(S.get("Kamýk u Litoměřic"), "Kamýk"); assert.equal(S.get("Lhota nad Labem"), "Lhota nad Labem", "dvě Lhoty se nezkracují");
  assert.deepEqual(tripNames([[...r("Miřejovice", 4), ...r("Kamýk u Litoměřic", 8)], [...r("Horní Nezly", 8), ...r("Miřejovice", 2)], r("Horní Nezly", 3), [null, null], [...r("Horní Nezly", 5), null]], S),
    ["Kamýk – Miřejovice", "Horní Nezly", "Horní Nezly II", null, "Horní Nezly III"]);
  assert.deepEqual(tripNames([["B", "A"]]), ["A – B"], "shoda podle abecedy");
  assert.equal(kuOf({ lat: 50.5, lon: 14, rec: { site: { key: "50.5,14", kat: { ku: "Oparno" } } } }), "Oparno"); assert.equal(kuOf({ lat: 50.6, lon: 14, rec: { site: { key: "50.5,14", kat: { ku: "Oparno" } } } }), null, "údaje ke staré poloze");
});

test("telefon: body návštěvy v balíčku a barvy stromů", () => {
  const SUM = o => Object.values(o).reduce((a, b) => a + b, 0), x = { obv: 260, meas: [], photos: [], fobs: [], rec: { ...T().rec, note: "velká dutina" } };
  for (const o of [x, { ...x, st: ["nenalezena"] }, { typ: null, poly: null, meas: [] }]) for (const d of [WIN, SEA]) { const g = visitGain(T(o), { date: d }); assert.ok(Math.abs(SUM(g.by) - g.gain) < 1e-9, "součet složek = body"); }
  const t = { ripe: { from: 27, to: 29 }, ...tripPoints([T(x)], WIN)(T(x)) }, near = (a, b) => assert.ok(Math.abs(a - b) < .5, `${a} ≠ ${b}`), D = (...k) => new Set(k);
  near(worthOf(t, D(), WIN), visitGain(T(x), { date: WIN, girth: 260 }).gain); near(worthOf(t, D(), SEA), visitGain(T(x), { date: SEA, girth: 260 }).gain);
  assert.ok(worthOf(t, D("circ"), WIN) < worthOf(t, D(), WIN) && worthOf(t, D("nofruit"), SEA) <= worthOf(t, D(), WIN) + 1e-9); assert.equal(worthOf(t, D("gone"), SEA), 0);
  assert.equal(t.vw, "Posoudit ohrožení – poznámka: dutina");
  assert.deepEqual(tripPoints([], WIN)(T({ st: ["zaniklá"] })), {}); assert.deepEqual(tripPoints([], SEA)(T()), { vp: {} });
  const P = Array.from({ length: 100 }, (_, i) => ({ vp: i < 50 ? { circ: 100 - i } : {} })), lim = worthLimits(P, WIN), n = l => P.filter(p => worthLevel(worthOf(p, D(), WIN), lim) === l).length;
  assert.deepEqual([n(1), n(2), n(0)], [10, 30, 60]); assert.equal(worthLimits([{}, {}]), null, "starý balíček bez bodů"); assert.equal(worthLevel(5, null), 0);
});

test("seznam k návštěvě: v balíčku, odebrání vyhraje podle času", () => {
  const b = { ...emptyTree("t1"), short: "A", lat: 50.5, lon: 14 }, on = applyPatch(b, { visit: { note: "dutina" } }, "A", "2026-01-01T10:00:00Z").rec, off = applyPatch(on, { visit: null }, "B", "2026-01-02T10:00:00Z").rec;
  const vis = r => buildPack([derive(r)], "x").trees[0].vis;
  assert.equal(vis(b), undefined); assert.equal(vis(on), "dutina"); assert.equal(vis(applyPatch(b, { visit: { note: null } }, "A").rec), ""); assert.equal(vis({ ...on, archived: true }), undefined);
  assert.equal(mergeRecords(on, off).visit, null); assert.equal(mergeRecords(off, on).visit, null);
});

test("seznam k návštěvě: vyřídí ho jen záznam pořízený po přidání", () => {
  assert.equal(visitDone("2026-05-02T10:00:00.000Z", "2026-05-01T10:00:00.000Z"), false);
  assert.equal(visitDone("2026-05-02T10:00:00.000Z", "2026-05-02T12:00:00.000Z"), true);
  assert.equal(visitDone(null, "2026-05-02T12:00:00.000Z"), true);
});
