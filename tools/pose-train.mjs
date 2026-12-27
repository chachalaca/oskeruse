#!/usr/bin/env node
// Učení a zkouška modelu poloh (zakrytý plod; plod stopkou nebo kalichem k fotoaparátu; není to celý plod). Vstup: pose-crops.mjs, ruční značky znacky.json a pose-synth.mjs (uměle zakryté plody).
//   node tools/pose-train.mjs --dir imports/polohy --work <existující pracovní složka> [--epochs 30] [--seeds 1] [--final src/core/pose-weights.js [--reuse]] [--grad]
// Bez --final křížová zkouška po celých stromech (skoro stejné snímky různých stromů jsou vždy spolu). Umělé plody slouží jen k učení, zkouší se jen na skutečných.
import fs from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { rhoOf } from "../src/core/stalk-model.js";
import { LAYERS, logits, OUT } from "../src/core/pose-model.js";
import { pack, unpack } from "../src/core/net.js";
const opt = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; }, has = n => process.argv.includes("--" + n);
const dir = opt("dir", "imports/polohy"), work = opt("work"), ep = opt("epochs", "30"), SEEDS = +opt("seeds", 1), K = 6;
const load = n => { const j = JSON.parse(fs.readFileSync(`${dir}/${n}.json`)), px = fs.readFileSync(`${dir}/${n}.rgb`), sz = j.S * j.S * 3; j.fruits.forEach(f => { f.px = px.subarray(f.n * sz, f.n * sz + sz); }); return j; };
const lab = JSON.parse(fs.readFileSync(`${dir}/znacky.json`)), real = load("vyrezy"), S = real.S, use = real.fruits.filter(f => lab[f.n]).map(f => ({ ...f, lab: lab[f.n] })), syn = load("umele").fruits;
const thumb = f => { const o = []; for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) { let s = 0; for (let j = 0; j < 12; j++) for (let i = 0; i < 12; i++) { const k = ((y * 13 + j) * S + x * 13 + i) * 3; s += f.px[k] + f.px[k + 1] + f.px[k + 2]; } o.push(s); } const m = o.reduce((a, b) => a + b) / 144, d = Math.sqrt(o.reduce((a, b) => a + (b - m) ** 2, 0)) || 1; return Float32Array.from(o, v => (v - m) / d); };
const T = use.filter(f => f.lab !== "x"), th = T.map(thumb), par = {}, root = t => { while (par[t] && par[t] !== t) t = par[t]; return t; };
for (let i = 0; i < T.length; i++) for (let j = i + 1; j < T.length; j++) if (T[i].tree !== T[j].tree) { let c = 0; for (let k = 0; k < 144; k++) c += th[i][k] * th[j][k]; if (c > .985) { const a = root(T[i].tree), b = root(T[j].tree); if (a !== b) par[a] = b; } }
const hash = s => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7), cnt = {}, pos = {}; for (const f of use) { const g = root(f.tree); cnt[g] = (cnt[g] || 0) + 1; pos[g] = (pos[g] || 0) + (f.lab === "u" || f.lab === "c" ? 1 : 0); }
const fold = {}, ln = Array(K).fill(0); for (const g of Object.keys(cnt).sort((a, b) => pos[b] - pos[a] || cnt[b] - cnt[a] || hash(a) - hash(b))) { const k = ln.indexOf(Math.min(...ln)); fold[g] = k; ln[k] += cnt[g] + 12 * pos[g]; } // stejně plodů i vzácných poloh v každém dílu
const all = [...use, ...syn], rec = 8 + 24 + 1440, head = Buffer.alloc(8), body = Buffer.alloc(rec * all.length); head.writeInt32LE(all.length, 0); head.writeInt32LE(S, 4);
all.forEach((f, i) => { const o = i * rec; body.writeInt32LE(f.n, o); body.writeInt32LE(fold[root(f.tree)], o + 4); const l = f.lab, c = l === "c" || (f.syn && f.hid > .05);
  [c ? 1 : 0, l === "u" ? 1 : 0, l === "x" ? 1 : 0, ...(f.syn ? [.7, 0, 0] : l === "x" ? [0, 0, .5] : [l === "c" ? 3 : 1, l === "u" ? 4 : l === "c" ? 0 : 1, 1]), ...rhoOf(f.line)].forEach((v, j) => body.writeFloatLE(v, o + 8 + j * 4)); });
fs.writeFileSync(`${work}/data.bin`, Buffer.concat([head, body, ...all.map(f => f.px)]));
execFileSync("clang", ["-O3", "-ffast-math", "-arch", "arm64", "-Wno-everything", "-o", `${work}/train`, new URL("pose-train.c", import.meta.url).pathname]);
if (has("grad")) { console.log(execFileSync(`${work}/train`, [`${work}/data.bin`, "grad"]).toString()); process.exit(0); }
const run = (h, s) => new Promise((ok, bad) => spawn(`${work}/train`, [`${work}/data.bin`, h, ep, s, `${work}/p${h}_${s}.bin`, `${work}/w${h}_${s}.bin`], { stdio: ["ignore", "inherit", "inherit"] }).on("exit", c => c ? bad(new Error("učení selhalo")) : ok()));
const f32 = n => { const b = fs.readFileSync(n); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); }, seeds = Array.from({ length: SEEDS }, (_, s) => s + 1), avg = h => { const P = seeds.map(s => f32(`${work}/p${h}_${s}.bin`)); return i => OUT.map((_, c) => P.reduce((a, p) => a + p[i * 3 + c], 0) / SEEDS); }, sig = v => 1 / (1 + Math.exp(-v));
console.log(`skutečných plodů ${use.length} (${Object.entries(use.reduce((a, f) => (a[f.lab] = (a[f.lab] || 0) + 1, a), {})).map(e => e.join(" ")).join(", ")}), umělých ${syn.length}`);
if (has("final")) {
  if (!has("reuse")) await Promise.all(seeds.map(s => run(-2, s)));
  const b64 = Buffer.concat(seeds.flatMap(s => pack(f32(`${work}/w-2_${s}.bin`), LAYERS)).map(u => Buffer.from(u))).toString("base64"), nets = unpack(b64, LAYERS), P = avg(-2); let mx = 0;
  fs.writeFileSync(opt("final"), `// Váhy modelu z pose-model.js, vytvořil tools/pose-train.mjs z ${use.length} označených a ${syn.length} uměle zakrytých plodů. Neupravovat ručně.\nexport const WEIGHTS = "${b64}";\n`);
  use.forEach((f, i) => { const z = logits(f.px, rhoOf(f.line), nets), p = P(i); for (let c = 0; c < 3; c++) mx = Math.max(mx, Math.abs(sig(z[c]) - sig(p[c]))); }); console.log(`váhy uložené (${b64.length} B), největší rozdíl pravděpodobnosti proti učení ${mx.toFixed(3)}`);
} else {
  await Promise.all(Array.from({ length: K }, (_, k) => (async () => { for (const s of seeds) await run(k, s); })()));
  const P = Array.from({ length: K }, (_, k) => avg(k)); use.forEach((f, i) => { f.p = P[fold[root(f.tree)]](i).map(sig); }); fs.writeFileSync(`${work}/zkouska.json`, JSON.stringify(use.map(f => ({ n: f.n, lab: f.lab, conf: f.conf, ruler: f.ruler, p: f.p.map(v => Math.round(v * 1000) / 1000) }))));
  const G = use.filter(f => f.lab !== "x"), auc = (A, B, k) => { let s = 0; for (const a of A) for (const b of B) s += k(a) > k(b) ? 1 : k(a) === k(b) ? .5 : 0; return (s / A.length / B.length).toFixed(3); }, ok = G.filter(f => f.lab === "ok");
  [["c", 0, "zakrytý"], ["u", 1, "k fotoaparátu"], ["x", 2, "není celý plod"]].forEach(([l, c, name]) => { const A = use.filter(f => f.lab === l); console.log(`\n${name}: ${A.length} plodů, dobrých ${ok.length}, AUC ${auc(A, ok, f => f.p[c])} (samotná jistota obrysu ${auc(A, ok, f => -f.conf)})`);
    for (const t of [.3, .5, .6, .7, .8, .9, .95]) console.log(`  práh ${t}: nalezeno ${A.filter(f => f.p[c] >= t).length} z ${A.length}, zbytečně vyřazeno ${ok.filter(f => f.p[c] >= t).length} (${(100 * ok.filter(f => f.p[c] >= t).length / ok.length).toFixed(1)} %)`);
    console.log("  nejhorší: dobré", ok.filter(f => f.p[c] > .5).sort((a, b) => b.p[c] - a.p[c]).slice(0, 25).map(f => f.n).join(" "), "| přehlédnuté", A.filter(f => f.p[c] < .5).sort((a, b) => a.p[c] - b.p[c]).slice(0, 25).map(f => f.n).join(" ")); });
}
