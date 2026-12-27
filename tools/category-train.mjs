#!/usr/bin/env node
// Učení a zkouška modelu, který zařadí plody stromu do kategorie podle barvy a pozná výrazné lenticely (src/core/category-model.js). Katalog se jen čte.
//   node tools/category-train.mjs --catalog data --labels imports/kategorie-plodu/znacky.json --work <existující pracovní složka> [--final src/core/category-weights.js]
// znacky.json (necommitovat): { trees: { id: { colour, lenticels: výrazné ano / ne, evidence: jasné | střední | slabé } },
//   photos: [{ tree, photo, file, fruits: [{ x, y, line, skip: "notfruit" | "overripe" }] }] }, body fotky. Plody našly modely locate, outline a pose, vynechané jsou označené ručně.
// Bez --final zkouška na stromech, které model při učení neviděl (4 různá rozdělení po pětinách). Příznaky se ukládají do pracovní složky (priznaky.json) a podruhé se nepočítají.
import fs from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { CATEGORIES, SURE, categoryOf, lentLevel, fruitFeatures, groupFeatures, score, softmax } from "../src/core/category-model.js";
const opt = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; }, TRUST = { jasné: 1, střední: .8, slabé: .5 };
// multinomická regrese s hřebenem (zrychlený gradientní sestup); examples: { x, y, w }
function fit(E, C, { l2 = .1, balance = .5, steps = 250 } = {}) {
  const n = E[0].x.length, N = E.length, mu = Array(n).fill(0), sd = Array(n).fill(0), cnt = Array(C).fill(0);
  for (const e of E) { cnt[e.y] += e.w; for (let d = 0; d < n; d++) mu[d] += e.x[d] / N; } for (const e of E) for (let d = 0; d < n; d++) sd[d] += (e.x[d] - mu[d]) ** 2 / N; for (let d = 0; d < n; d++) sd[d] = Math.sqrt(sd[d]) + 1e-3;
  const Z = E.map(e => e.x.map((v, d) => Math.max(-3.5, Math.min(3.5, (v - mu[d]) / sd[d])))), all = cnt.reduce((a, b) => a + b), cw = cnt.map(c => (all / C / c) ** balance), sum = E.reduce((s, e) => s + e.w * cw[e.y], 0); let t = 1;
  const B = Array.from({ length: C }, () => new Float64Array(n + 1)), V = B.map(b => b.slice());
  for (let k = 0; k < steps; k++) { const G = B.map(() => new Float64Array(n + 1));
    E.forEach((e, i) => { const x = Z[i], p = softmax(V.map(w => { let s = w[n]; for (let d = 0; d < n; d++) s += w[d] * x[d]; return s; })), w = e.w * cw[e.y] / sum; for (let c = 0; c < C; c++) { const g = w * (p[c] - (c === e.y ? 1 : 0)); for (let d = 0; d < n; d++) G[c][d] += g * x[d]; G[c][n] += g; } });
    const u = (1 + Math.sqrt(1 + 4 * t * t)) / 2; for (let c = 0; c < C; c++) for (let d = 0; d <= n; d++) { const v = V[c][d] - .06 * (G[c][d] + (d < n ? l2 * V[c][d] : 0)), o = B[c][d]; B[c][d] = v; V[c][d] = v + (t - 1) / u * (v - o); } t = u; }
  return { mu, sd, B: B.map(b => [...b]) };
}
function learn(P, trees) {
  const gate = fit(P.flatMap(p => p.fruits.map(f => ({ x: f.x, y: f.skip ? 1 : 0, w: 1 }))), 2, { l2: .01, balance: .3, steps: 120 }), E = [], by = {}; for (const p of P) (by[p.tree] ??= []).push(p.fruits.filter(f => !f.skip).map(f => f.x));
  for (const [id, L] of Object.entries(by)) { const t = trees[id], Q = L.filter(q => q.length), add = (F, w) => E.push({ x: groupFeatures(F), t, w: w * TRUST[t.evidence] }); if (!Q.length) continue; add(Q.flat(), 1); if (Q.length > 1) for (const q of Q) add(q, .5 / Q.length); } // celý strom i jednotlivé fotky, aby stačila i jedna
  return { gate, colour: fit(E.map(e => ({ ...e, y: CATEGORIES.indexOf(e.t.colour) })), 3), lenticels: fit(E.map(e => ({ ...e, y: e.t.lenticels ? 1 : 0 })), 2) };
}
if (!isMainThread) {
  for (const p of workerData.jobs) { const b = (await promisify(execFile)("magick", [`${workerData.cat}/${p.file}`, "-auto-orient", "-depth", "8", "ppm:-"], { encoding: "buffer", maxBuffer: 3e8 })).stdout, h = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString("latin1")), img = { W: +h[1], H: +h[2], d: b.subarray(h[0].length) };
    parentPort.postMessage([p.photo, p.fruits.map(f => fruitFeatures(img, f.line, f).map(v => Math.round(v * 1e4) / 1e4))]); }
} else {
  const cat = opt("catalog", "data"), work = opt("work"), { trees, photos } = JSON.parse(fs.readFileSync(opt("labels", "imports/kategorie-plodu/znacky.json"))), cache = `${work}/priznaky.json`, T = 6;
  let X; try { X = JSON.parse(fs.readFileSync(cache)); } catch (e) { X = {}; await Promise.all(Array.from({ length: T }, (_, i) => new Promise((ok, bad) => new Worker(new URL(import.meta.url), { workerData: { cat, jobs: photos.filter((_, k) => k % T === i) } }).on("message", ([id, F]) => { X[id] = F; }).on("error", bad).on("exit", ok)))); fs.writeFileSync(cache, JSON.stringify(X)); }
  const P = photos.filter(p => trees[p.tree]).map(p => ({ ...p, fruits: p.fruits.map((f, i) => ({ skip: f.skip, x: X[p.photo][i] })) })), ids = [...new Set(P.map(p => p.tree))]; console.log(`stromů ${ids.length}, fotek ${P.length}, plodů ${P.reduce((s, p) => s + p.fruits.length, 0)}`);
  if (opt("final")) { const M = learn(P, trees), r = v => Array.isArray(v) ? v.map(r) : Math.round(v * 1e4) / 1e4, W = Object.fromEntries(Object.entries(M).map(([k, m]) => [k, { mu: r(m.mu), sd: r(m.sd), B: r(m.B) }]));
    fs.writeFileSync(opt("final"), `// Váhy modelu z category-model.js, vytvořil tools/category-train.mjs z ${ids.length} zařazených stromů. Neupravovat ručně.\nexport const WEIGHTS = ${JSON.stringify(W)};\n`); console.log("váhy uložené");
  } else { const hash = s => [...s].reduce((a, c) => Math.imul(a ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261), R = [], F = [], REP = 4, K = 5;
    for (let rep = 0; rep < REP; rep++) { const fold = {}; let n = 0; for (const c of [...CATEGORIES.map(c => t => !t.lenticels && t.colour === c), t => t.lenticels]) for (const t of ids.filter(t => c(trees[t])).sort((a, b) => hash(rep + a + rep) - hash(rep + b + rep))) fold[t] = n++ % K;
      for (let k = 0; k < K; k++) { const M = learn(P.filter(p => fold[p.tree] !== k), trees), Q = P.filter(p => fold[p.tree] === k);
        for (const t of ids.filter(t => fold[t] === k)) R.push({ t: trees[t], o: categoryOf(Q.filter(p => p.tree === t).flatMap(p => p.fruits.map(f => f.x)), M) }); for (const p of Q) if (p.fruits.some(f => !f.skip)) F.push({ t: trees[p.tree], o: categoryOf(p.fruits.map(f => f.x), M) }); } }
    const pc = (A, f) => `${(100 * A.filter(f).length / (A.length || 1)).toFixed(1)} %`, ok = r => r.o?.category === r.t.colour, sure = r => r.o?.conf >= SURE;
    console.log(`barva správně: stromy ${pc(R, ok)}, jen jasně zařazené ${pc(R.filter(r => r.t.evidence === "jasné"), ok)}, z jedné fotky ${pc(F, ok)}; bez použitelného plodu ${R.filter(r => !r.o).length / REP}`);
    console.log(`jistota aspoň ${SURE}: ${pc(R, sure)} stromů, z nich správně ${pc(R.filter(sure), ok)}, ostatní ${pc(R.filter(r => !sure(r)), ok)}`);
    for (const c of CATEGORIES) { const A = R.filter(r => r.t.colour === c); console.log(c.padEnd(14), CATEGORIES.map(k => (A.filter(r => r.o?.category === k).length / REP).toFixed(1).padStart(6)).join(""), `  nalezeno ${pc(A, ok)}`); }
    for (const l of ["ano", "asi ano", "asi ne", "ne"]) { const A = R.filter(r => r.o && lentLevel(r.o.lent) === l); console.log(`výrazné lenticely „${l}“: ${A.length / REP} stromů, opravdu výrazné ${pc(A, r => r.t.lenticels)}`); } } }
