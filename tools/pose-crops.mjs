#!/usr/bin/env node
// Výřezy plodů pro učení modelu poloh (zakrytý plod, plod stopkou nebo kalichem k fotoaparátu). Vstup: tools/fruit-pool.mjs. Katalog se jen čte.
//   node tools/pose-crops.mjs --catalog data --dir imports/polohy [--n 2400] [--per 9]
// Vybere nejvýš --per plodů z fotky (ať nepřeváží velké hromady) a dohromady --n; z fotek s pravítkem bere všechny.
// Výstup (necommitovat): vyrezy.json (n, strom, fotka, střed x, y, poloměr R, pravítko, obrys ve výřezu) a vyrezy.rgb (N × S × S × 3), výřez jako pro stopku (stalk-model.js: střed v těžišti obrysu, do 1,5násobku největšího poloměru).
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { crop, S, SPAN } from "../src/core/stalk-model.js";
import { outlineSize } from "../src/core/fruit-measure.js";
const opt = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
if (!isMainThread) { const { jobs, cat } = workerData;
  for (const j of jobs) { const b = execFileSync("magick", [`${cat}/${j.file}`, "-auto-orient", "-depth", "8", "ppm:-"], { maxBuffer: 2e8 }), h = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString("latin1")), img = { W: +h[1], H: +h[2], d: b.subarray(h[0].length) };
    parentPort.postMessage(j.F.map(f => ({ n: f.n, px: crop(img, f.x, f.y, f.R * SPAN, S) }))); }
} else { const cat = opt("catalog", "data"), dir = opt("dir", "imports/polohy"), N = +opt("n", 2400), per = +opt("per", 9), pool = JSON.parse(fs.readFileSync(`${dir}/plody.json`));
  let s = 7; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648, mix = a => a.map(v => [rnd(), v]).sort((x, y) => x[0] - y[0]).map(v => v[1]), ph = mix(pool);
  const pick = ph.map(p => ({ p, F: p.ruler ? p.fruits : mix(p.fruits).slice(0, per) })).sort((a, b) => b.p.ruler - a.p.ruler), out = [], jobs = [];
  for (const { p, F } of pick) { if (out.length >= N) break; const G = F.map(f => { const z = outlineSize(f.line), R = Math.max(...f.line.map(q => Math.hypot(q[0] - z.x, q[1] - z.y))); return { n: 0, tree: p.tree, photo: p.photo, ruler: p.ruler, conf: f.conf, x: Math.round(z.x), y: Math.round(z.y), R: Math.round(R * 10) / 10, line: f.line.map(q => [(q[0] - z.x) / R / SPAN, (q[1] - z.y) / R / SPAN].map(v => Math.round(v * 1e4) / 1e4)) }; }); G.forEach(g => { g.n = out.length; out.push(g); }); jobs.push({ file: p.file, F: G }); }
  const sz = S * S * 3, fd = fs.openSync(`${dir}/vyrezy.rgb`, "w"), T = 5;
  await Promise.all(Array.from({ length: T }, (_, i) => new Promise((ok, bad) => new Worker(new URL(import.meta.url), { workerData: { jobs: jobs.filter((_, k) => k % T === i), cat } }).on("message", a => a.forEach(o => fs.writeSync(fd, o.px, 0, sz, o.n * sz))).on("error", bad).on("exit", ok))));
  fs.closeSync(fd); fs.writeFileSync(`${dir}/vyrezy.json`, JSON.stringify({ S, SPAN, fruits: out })); console.log(`výřezů ${out.length} z ${jobs.length} fotek`); }
