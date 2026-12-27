#!/usr/bin/env node
// Výřezy změřených plodů pro učení obrysu. Pořadí a čísla plodů jsou stejná jako v tools/stalk-crops.mjs (jeho výstup se čte). Katalog se jen čte.
//   node tools/outline-crops.mjs --catalog data --from imports/stopky --out imports/obrysy
// Výstup (citlivý, necommitovat): vyrezy.json (plod: strom, fotka, pořadí, kroužek x, y, r a dosavadní obrys, oba v násobcích r od středu) a vyrezy.rgb (N × S × S × 3).
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { crop } from "../src/core/stalk-model.js";
import { S, SPAN } from "../src/core/outline-model.js";
const opt = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const load = f => { const b = execFileSync("magick", [f, "-auto-orient", "-depth", "8", "ppm:-"], { maxBuffer: 1e8 }), h = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString("latin1")); return { W: +h[1], H: +h[2], d: b.subarray(h[0].length) }; };
if (!isMainThread) { const { jobs, cat, span } = workerData;
  for (const j of jobs) { const img = load(`${cat}/${j.file}`); let doc = null; try { doc = JSON.parse(fs.readFileSync(`${cat}/mereni/${j.photo}.json`)); } catch (e) {}
    const F = doc?.photo?.w === img.W ? doc.fruits.filter(f => f.use && f.line).map(f => ({ x: f.x, y: f.y, r: f.r })) : j.fruits.map(f => ({ x: f.x, y: f.y, r: f.min / 2 * j.px * .95 }));
    parentPort.postMessage(j.F.map(f => { const s = F[f.i], RR = f.R * span; return { n: f.n, px: crop(img, s.x, s.y, s.r * SPAN, S), meta: { n: f.n, tree: f.tree, inv: f.inv, photo: f.photo, i: f.i, man: f.man, x: s.x, y: s.y, r: Math.round(s.r * 10) / 10, mm: f.px, line: f.line.map(([a, b]) => [(a * RR + f.x - s.x) / s.r, (b * RR + f.y - s.y) / s.r].map(v => Math.round(v * 1e4) / 1e4)) } }; })); }
} else { const cat = opt("catalog", "data"), dir = opt("out", "imports/obrysy"), src = JSON.parse(fs.readFileSync(`${opt("from", "imports/stopky")}/vyrezy.json`)), jobs = new Map();
  for (const f of src.fruits) { const k = f.tree + "/" + f.photo; if (!jobs.has(k)) { const t = JSON.parse(fs.readFileSync(`${cat}/stromy/${f.tree}.json`)), p = t.photos.find(p => p.id === f.photo), o = t.fruitObs.find(o => !o.deleted && o.photo === f.photo && o.auto?.fruits); jobs.set(k, { photo: f.photo, file: p.file, px: o.auto.px, fruits: o.auto.fruits, F: [] }); } jobs.get(k).F.push(f); }
  const J = [...jobs.values()], out = [], T = 6; await Promise.all(Array.from({ length: T }, (_, i) => new Promise((ok, bad) => new Worker(new URL(import.meta.url), { workerData: { jobs: J.filter((_, k) => k % T === i), cat, span: src.SPAN } }).on("message", a => a.forEach(o => { out[o.n] = o; })).on("error", bad).on("exit", ok))));
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(`${dir}/vyrezy.json`, JSON.stringify({ S, SPAN, fruits: out.map(o => o.meta) })); fs.writeFileSync(`${dir}/vyrezy.rgb`, Buffer.concat(out.map(o => Buffer.from(o.px)))); console.log("plodů", out.length); }
