#!/usr/bin/env node
// Výřezy změřených plodů pro učení stopky a kalichu + očíslované listy k ručnímu značení. Katalog se jen čte.
//   node tools/stalk-crops.mjs --catalog data --out imports/stopky [--sheets]
// Výstup (citlivý, necommitovat): vyrezy.json (plod: strom, fotka, střed, poloměr, obrys ve výřezu, stopka podle dosavadního pravidla), vyrezy.rgb
// (N × S × S × 3 bajty) a listy/NN.png. Výřez má střed v těžišti obrysu a sahá do 1,5násobku největšího poloměru plodu.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { prepare, trace, outlineSize, shapes, narrowDeg } from "../src/core/fruit-measure.js";
import { crop, S, SPAN } from "../src/core/stalk-model.js";

const opt = n => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : null; };
const load = f => { const b = execFileSync("magick", [f, "-auto-orient", "-depth", "8", "ppm:-"], { maxBuffer: 1e8 }), h = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString("latin1")); return { W: +h[1], H: +h[2], d: b.subarray(h[0].length) }; };
if (!isMainThread) {
  const { jobs, cat, N } = workerData;
  for (const j of jobs) { const img = load(`${cat}/${j.file}`); let F;
    let doc = null; try { doc = JSON.parse(fs.readFileSync(`${cat}/mereni/${j.photo}.json`)); } catch (e) {}
    if (doc?.photo?.w === img.W) F = doc.fruits.filter(f => f.use && f.line).map(f => ({ line: f.line, stalk: null }));
    else { const k = j.px < 4 ? 1 : j.px < 6 ? 2 : 3; F = trace(prepare(img, k), j.px, j.fruits.map(f => ({ x: f.x, y: f.y, r: f.min / 2 * j.px * .95 }))).map(t => ({ line: t.P.map(p => p.map(v => v * k)), stalk: t.st && t.st.map(v => v * k) })); }
    const sh = shapes(F), md5 = crypto.createHash("md5").update(img.d).digest("hex").slice(0, 10);
    const out = F.map((f, i) => { const z = outlineSize(f.line), R = Math.max(...f.line.map(p => Math.hypot(p[0] - z.x, p[1] - z.y))), RR = R * SPAN, n = p => [(p[0] - z.x) / RR, (p[1] - z.y) / RR].map(v => Math.round(v * 1e4) / 1e4), deg = p => Math.atan2(p[1] - z.y, p[0] - z.x) * 180 / Math.PI;
      return { meta: { tree: j.tree, inv: j.inv, photo: j.photo, img: md5, i, x: Math.round(z.x), y: Math.round(z.y), R: Math.round(R * 10) / 10, px: j.px, man: !!doc, line: f.line.map(n), seen: !!f.stalk, rule: Math.round(narrowDeg(f.line, deg(sh[i].stalk))), raw: Math.round(deg(sh[i].stalk)) }, small: crop(img, z.x, z.y, RR, S), big: N ? crop(img, z.x, z.y, RR, N) : null }; });
    parentPort.postMessage({ k: j.k, out });
  }
} else if (process.argv[1].endsWith("stalk-crops.mjs")) {
  const cat = opt("catalog") || "data", dir = opt("out") || "imports/stopky", sheets = process.argv.includes("--sheets"), N = sheets ? 320 : 0, jobs = [];
  for (const f of fs.readdirSync(`${cat}/stromy`).sort()) { if (!f.endsWith(".json")) continue; const t = JSON.parse(fs.readFileSync(`${cat}/stromy/${f}`));
    for (const o of t.fruitObs || []) { const p = !o.deleted && o.auto?.fruits && (t.photos || []).find(p => p.id === o.photo && !p.deleted); if (p) jobs.push({ k: jobs.length, tree: t.id, inv: t.inv, photo: p.id, file: p.file, px: o.auto.px, fruits: o.auto.fruits }); } }
  const res = [], W = 6;
  await Promise.all(Array.from({ length: W }, (_, i) => new Promise((ok, bad) => { const w = new Worker(new URL(import.meta.url), { workerData: { jobs: jobs.filter(j => j.k % W === i), cat, N } }); w.on("message", m => { res[m.k] = m.out.map(o => ({ ...o, small: Buffer.from(o.small), big: o.big && Buffer.from(o.big) })); }); w.on("error", bad); w.on("exit", ok); })));
  const seenImg = new Map(), all = [];
  res.forEach((r, k) => { const id = r[0]?.meta.img, d = seenImg.get(id); if (d != null && d.n === r.length) return; seenImg.set(id, { n: r.length }); all.push(...r); }); // stejný snímek u více stromů jen jednou
  all.forEach((a, i) => { a.meta.n = i; });
  fs.mkdirSync(`${dir}/listy`, { recursive: true });
  fs.writeFileSync(`${dir}/vyrezy.json`, JSON.stringify({ S, SPAN, fruits: all.map(a => a.meta) })); fs.writeFileSync(`${dir}/vyrezy.rgb`, Buffer.concat(all.map(a => a.small)));
  if (sheets) { const C = 6, L = 5, per = C * L;
    for (let s = 0; s * per < all.length; s++) { const A = all.slice(s * per, s * per + per), B = Buffer.alloc(C * N * L * N * 3, 255), txt = [];
      A.forEach((a, i) => { const ox = i % C * N, oy = Math.floor(i / C) * N; for (let y = 0; y < N - 3; y++) a.big.copy(B, ((oy + y) * C * N + ox) * 3, y * N * 3, (y * N + N - 3) * 3);
        for (let h = 1; h <= 12; h++) { const g = h * Math.PI / 6 - Math.PI / 2; txt.push("-annotate", `+${Math.round(ox + N / 2 + Math.cos(g) * 148 - 6)}+${Math.round(oy + N / 2 + Math.sin(g) * 148 + 5)}`, String(h)); }
        txt.push("-pointsize", "24", "-fill", "#ff0", "-annotate", `+${ox + 4}+${oy + 24}`, String(a.meta.n), "-pointsize", "14", "-fill", "#fff"); });
      execFileSync("magick", ["-size", `${C * N}x${L * N}`, "-depth", "8", "rgb:-", "-undercolor", "#0007", "-fill", "#fff", "-pointsize", "14", ...txt, `${dir}/listy/${String(s).padStart(2, "0")}.png`], { input: B }); } }
  console.log("fotek", jobs.length, "plodů", all.length, "stromů", new Set(all.map(a => a.meta.tree)).size, "se stopkou podle dosavadního pravidla", all.filter(a => a.meta.seen).length);
}
