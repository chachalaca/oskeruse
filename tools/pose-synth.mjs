#!/usr/bin/env node
// Umělé příklady zakrytých plodů: na dobře viditelný plod se položí jiný plod z téže fotky, takže je přesně známo, kolik je zakryto. Bez nich by jich bylo na učení málo.
// Část plodů se jen dotkne (nic nezakryje), aby se síť nenaučila poznávat samotné vložení. Zkouší se vždy jen na skutečných plodech.
//   node tools/pose-synth.mjs --catalog data --dir imports/polohy      (po pose-crops.mjs a označení v znacky.json)
// Výstup (necommitovat): umele.json (jako vyrezy.json, navíc from = číslo zakrytého plodu, hid = zakrytý podíl plochy) a umele.rgb.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { crop, rhoOf, S, SPAN } from "../src/core/stalk-model.js";
import { outlineOf } from "../src/core/outline-model.js";
import { outlineSize } from "../src/core/fruit-measure.js";
const opt = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
// obrys kolem nuly → tabulka vzdáleností okraje, takže zkouška „je bod uvnitř“ je jedno čtení
const table = L => Float32Array.from(rhoOf(L)), edge = (T, x, y) => { const g = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360, i = g | 0, f = g - i; return T[i] * (1 - f) + T[(i + 1) % 360] * f; }, inside = (T, x, y) => Math.hypot(x, y) < edge(T, x, y);
if (!isMainThread) { const { jobs, cat } = workerData;
  for (const j of jobs) { let s = j.F[0].n * 7919 + 13; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
    const b = execFileSync("magick", [`${cat}/${j.file}`, "-auto-orient", "-depth", "8", "ppm:-"], { maxBuffer: 2e8 }), h = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString("latin1")), W = +h[1], H = +h[2], src = b.subarray(h[0].length), out = [];
    for (const f of j.F) for (const cover of [true, false]) { if (rnd() > (cover ? .75 : .4) || j.F.length < 2) continue;
      let g = f; while (g === f) g = j.F[Math.floor(rnd() * j.F.length)]; if (g.R / f.R > 1.5 || g.R / f.R < .67) continue;
      const want = cover ? .1 + .35 * rnd() : 0, dir = 6.2832 * rnd(), rot = 6.2832 * rnd(), c = Math.cos(rot), q = Math.sin(rot), G = g.line.map(([x, y]) => [x * g.R * SPAN * .985, y * g.R * SPAN * .985]), F = f.line.map(([x, y]) => [x * f.R * SPAN, y * f.R * SPAN]);
      const tf = table(F), tg = table(G), turned = G.map(([x, y]) => [x * c - y * q, x * q + y * c]), step = f.R / 14, pts = []; for (let y = -1.3 * f.R; y < 1.3 * f.R; y += step) for (let x = -1.3 * f.R; x < 1.3 * f.R; x += step) if (inside(tf, x, y)) pts.push([x, y]);
      let d = 2.4 * f.R + g.R, hid = 0; for (; d > .3 * f.R; d -= .03 * f.R) { const X = d * Math.cos(dir), Y = d * Math.sin(dir); hid = pts.filter(p => inside(tg, (p[0] - X) * c + (p[1] - Y) * q, -(p[0] - X) * q + (p[1] - Y) * c)).length / pts.length; if (hid > want) break; } if (cover ? hid < .08 : hid > .03) { if (cover) continue; d += .03 * f.R; hid = 0; }
      const X = f.x + d * Math.cos(dir), Y = f.y + d * Math.sin(dir), D = Buffer.from(src), R = Math.ceil(g.R * 1.6);
      for (let y = Math.max(0, Math.floor(Y - R)); y < Math.min(H, Y + R); y++) for (let x = Math.max(0, Math.floor(X - R)); x < Math.min(W, X + R); x++) { const u = x - X, v = y - Y, gx = u * c + v * q, gy = -u * q + v * c; const k = Math.max(0, Math.min(1, edge(tg, gx, gy) - Math.hypot(gx, gy) + .5)); if (!k) continue; // měkký okraj na jeden bod
        const sx = Math.max(0, Math.min(W - 1.001, g.x + gx)), sy = Math.max(0, Math.min(H - 1.001, g.y + gy)), xi = sx | 0, yi = sy | 0, a = sx - xi, w = sy - yi, z = (yi * W + xi) * 3, t = (y * W + x) * 3; for (let e = 0; e < 3; e++) D[t + e] = D[t + e] * (1 - k) + k * ((src[z + e] * (1 - a) + src[z + 3 + e] * a) * (1 - w) + (src[z + W * 3 + e] * (1 - a) + src[z + W * 3 + 3 + e] * a) * w); }
      // kroužek ve viditelné části, jak by ho našel program: uprostřed mezi volným okrajem a překrývajícím plodem
      let best = null; const T = turned.map(([x, y]) => [x + d * Math.cos(dir), y + d * Math.sin(dir)]); for (const p of pts) { { const a = p[0] - d * Math.cos(dir), b = p[1] - d * Math.sin(dir); if (inside(tg, a * c + b * q, -a * q + b * c)) continue; } let m = 1e9; for (const L of [F, T]) for (const e of L) m = Math.min(m, Math.hypot(e[0] - p[0], e[1] - p[1])); if (!best || m > best.r) best = { x: f.x + p[0], y: f.y + p[1], r: m }; }
      const img = { W, H, d: D }, o = outlineOf(img, best), Z = outlineSize(o.line), RR = Math.max(...o.line.map(p => Math.hypot(p[0] - Z.x, p[1] - Z.y)));
      out.push({ px: crop(img, Z.x, Z.y, RR * SPAN, S), meta: { from: f.n, tree: f.tree, photo: f.photo, syn: true, hid: Math.round(hid * 1000) / 1000, conf: o.conf, x: Math.round(Z.x), y: Math.round(Z.y), R: RR, line: o.line.map(p => [(p[0] - Z.x) / RR / SPAN, (p[1] - Z.y) / RR / SPAN].map(v => Math.round(v * 1e4) / 1e4)) } }); }
    parentPort.postMessage(out); }
} else { const cat = opt("catalog", "data"), dir = opt("dir", "imports/polohy"), lab = JSON.parse(fs.readFileSync(`${dir}/znacky.json`)), files = new Map(JSON.parse(fs.readFileSync(`${dir}/plody.json`)).map(p => [p.photo, p.file])), by = new Map();
  for (const f of JSON.parse(fs.readFileSync(`${dir}/vyrezy.json`)).fruits) if (lab[f.n] === "ok" && f.conf > .85) { if (!by.has(f.photo)) by.set(f.photo, { file: files.get(f.photo), F: [] }); by.get(f.photo).F.push(f); }
  const J = [...by.values()], out = [], T = 6; await Promise.all(Array.from({ length: T }, (_, i) => new Promise((ok, bad) => new Worker(new URL(import.meta.url), { workerData: { jobs: J.filter((_, k) => k % T === i), cat } }).on("message", a => out.push(...a)).on("error", bad).on("exit", ok))));
  out.sort((a, b) => a.meta.from - b.meta.from || b.meta.hid - a.meta.hid); fs.writeFileSync(`${dir}/umele.json`, JSON.stringify({ S, SPAN, fruits: out.map((o, n) => ({ n, ...o.meta })) })); fs.writeFileSync(`${dir}/umele.rgb`, Buffer.concat(out.map(o => Buffer.from(o.px))));
  console.log(`umělých ${out.length}, zakrytých ${out.filter(o => o.meta.hid > 0.05).length}`); }
