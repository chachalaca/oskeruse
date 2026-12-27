#!/usr/bin/env node
// Všechny plody, které program najde na fotkách plodů v katalogu (i na těch, které se neměří) – podklad pro učení modelu poloh (pose-*.mjs). Katalog se jen čte.
//   node tools/fruit-pool.mjs --catalog data --out imports/polohy/plody.json
// Bez pravítka se měřítko odhadne tak, aby typický plod měl 22 mm; na rozměrech tu nezáleží. Vynechá fotky bez pravítka, které nejsou na světlém podkladu.
// Výstup (necommitovat): [{ tree, photo, file, W, H, px, ruler, white, fruits: [{ x, y, r, conf (jistota obrysu), line }] }], body fotky.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { findScale, prepare, seedsOf } from "../src/core/fruit-measure.js";
import { outlineOf } from "../src/core/outline-model.js";
const opt = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
if (!isMainThread) { const { jobs, cat } = workerData;
  for (const j of jobs) { try { const b = execFileSync("magick", [`${cat}/${j.file}`, "-auto-orient", "-depth", "8", "ppm:-"], { maxBuffer: 2e8 }), h = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString("latin1")), img = { W: +h[1], H: +h[2], d: b.subarray(h[0].length) };
      const s = findScale(img), P = prepare(img, 3), ok = !!s, med = F => [...F].sort((a, b) => a.r - b.r)[F.length >> 1].r;
      let px = ok ? s.px : null, F = ok ? seedsOf(img, px, 3, P).seeds : [];
      if (!ok) { let best = null; for (const p of [3, 4.5, 6.5, 9, 13, 18]) { const G = seedsOf(img, p, 3, P).seeds; if (!G.length) continue; const e = Math.abs(Math.log(med(G) / p / 11)); if (e < .3 && (!best || G.length > best.G.length)) best = { p, G }; } if (best) { px = best.p; F = best.G; } }
      if (F.length && (ok || P.white > .3)) parentPort.postMessage({ ...j, W: img.W, H: img.H, px, ruler: ok, white: P.white, fruits: F.map(f => { const o = outlineOf(img, f); return { x: f.x, y: f.y, r: f.r, conf: Math.round(o.conf * 1e3) / 1e3, line: o.line.map(q => q.map(v => Math.round(v * 10) / 10)) }; }) }); } catch (e) { console.error(j.file, String(e.message).slice(0, 80)); } }
} else { const cat = opt("catalog", "data"), out = opt("out", "imports/polohy/plody.json"), jobs = [], seen = new Set();
  for (const f of fs.readdirSync(cat + "/stromy")) if (f.endsWith(".json")) { const t = JSON.parse(fs.readFileSync(`${cat}/stromy/${f}`)); for (const p of t.photos || []) if (!p.deleted && p.kind === "fruit" && !(p.original && seen.has(p.original))) { if (p.original) seen.add(p.original); jobs.push({ tree: t.id, photo: p.id, file: p.file }); } }
  const T = 5, R = []; await Promise.all(Array.from({ length: T }, (_, i) => new Promise((ok, bad) => new Worker(new URL(import.meta.url), { workerData: { jobs: jobs.filter((_, k) => k % T === i), cat } }).on("message", r => R.push(r)).on("error", bad).on("exit", ok))));
  R.sort((a, b) => a.photo < b.photo ? -1 : 1); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify(R)); console.log(`fotek ${jobs.length}, s plody ${R.length} (s pravítkem ${R.filter(r => r.ruler).length}), plodů ${R.reduce((s, r) => s + r.fruits.length, 0)}`); }
