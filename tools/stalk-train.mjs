#!/usr/bin/env node
// Učení a zkouška modelu, který na plodu najde stopku a kalich. Vstup: tools/stalk-crops.mjs a ruční značky imports/stopky/znacky.txt.
//   node tools/stalk-train.mjs --dir imports/stopky --work <pracovní složka> [--epochs 60] [--test] [--final src/core/stalk-weights.js [--reuse]]
// Stromy se dělí na díly celé (stejný strom nikdy není v učení i ve zkoušce). Pětina stromů je stranou jako závěrečná zkouška (--test, jen jednou na konci).
// --final učí ze všech plodů a zapíše váhy do aplikace; --reuse vezme už naučené váhy z pracovní složky.
import fs from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { decode, logits, rhoOf, unpack } from "../src/core/stalk-model.js";
const opt = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; }, has = n => process.argv.includes("--" + n);
const dir = opt("dir", "imports/stopky"), work = opt("work"), ep = opt("epochs", "60"), W = 72, K = 5, SEEDS = +opt("seeds", 1);
const { S, SPAN, fruits } = JSON.parse(fs.readFileSync(`${dir}/vyrezy.json`)), px = fs.readFileSync(`${dir}/vyrezy.rgb`), sz = S * S * 3;
const lab = new Map(fs.readFileSync(`${dir}/znacky.txt`, "utf8").split("\n").filter(l => /^\d/.test(l)).map(l => { const [n, s, k] = l.split(" "); return [+n, [s, k]]; }));
const use = fruits.filter(f => lab.has(f.n)), deg = h => ((+h * 30 - 90) % 360 + 360) % 360, isH = v => /\d/.test(v);
// skoro stejné snímky u různých stromů patří do stejného dílu
const gray = f => { const o = []; for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) { let s = 0; for (let j = 0; j < 12; j++) for (let i = 0; i < 12; i++) { const k = f.n * sz + ((y * 13 + j) * S + x * 13 + i) * 3; s += px[k] + px[k + 1] + px[k + 2]; } o.push(s); } const m = o.reduce((a, b) => a + b) / 144, d = Math.sqrt(o.reduce((a, b) => a + (b - m) ** 2, 0)); return o.map(v => (v - m) / d); };
const th = use.map(gray), par = {}, root = t => { while (par[t] && par[t] !== t) t = par[t]; return t; }; let dup = 0;
for (let i = 0; i < use.length; i++) for (let j = i + 1; j < use.length; j++) if (use[i].tree !== use[j].tree) { let c = 0; for (let k = 0; k < 144; k++) c += th[i][k] * th[j][k]; if (c > .985) { dup++; const a = root(use[i].tree), b = root(use[j].tree); if (a !== b) par[a] = b; } }
const groups = [...new Set(use.map(f => root(f.tree)))].sort(), hash = s => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7); groups.sort((a, b) => hash(a) - hash(b));
const cnt = Object.fromEntries(groups.map(g => [g, use.filter(f => root(f.tree) === g).length])), fold = {}, load = Array(K + 1).fill(0); for (const g of [...groups].sort((a, b) => cnt[b] - cnt[a] || hash(a) - hash(b))) { const k = load.indexOf(Math.min(...load)); fold[g] = k; load[k] += cnt[g]; }
const foldOf = f => fold[root(f.tree)] === K ? -1 : fold[root(f.tree)];
const rec = 24 + 360 * 4, head = Buffer.alloc(8), body = Buffer.alloc(rec * use.length); head.writeInt32LE(use.length, 0); head.writeInt32LE(S, 4);
const truth = use.map((f, i) => { const [s, k] = lab.get(f.n), o = i * rec, st = isH(s) ? deg(s) : -1, ca = isH(k) ? deg(k) : -1; body.writeInt32LE(f.n, o); body.writeInt32LE(foldOf(f), o + 4); [st, ca, s === "-" ? .25 : 1, k === "-" ? .25 : 1, ...rhoOf(f.line)].forEach((v, j) => body.writeFloatLE(v, o + 8 + j * 4));
  return { n: f.n, inv: f.inv, fold: foldOf(f), st, ca, c: s === "c" || k === "c", up: st >= 0 ? st : ca >= 0 ? (ca + 180) % 360 : null, rule: f.rule, raw: f.raw, seen: f.seen }; });
fs.writeFileSync(`${work}/data.bin`, Buffer.concat([head, body, ...use.map(f => px.subarray(f.n * sz, f.n * sz + sz))]));
execFileSync("clang", ["-O3", "-ffast-math", "-arch", "arm64", "-Wno-everything", "-o", `${work}/train`, new URL("stalk-train.c", import.meta.url).pathname]);
if (has("grad")) { console.log(execFileSync(`${work}/train`, [`${work}/data.bin`, "grad"]).toString()); process.exit(0); }
const run = (h, seed) => new Promise((ok, bad) => spawn(`${work}/train`, [`${work}/data.bin`, h, ep, seed, `${work}/p${h}_${seed}.bin`, `${work}/w${h}_${seed}.bin`], { stdio: ["ignore", "inherit", "inherit"] }).on("exit", c => c ? bad(new Error("učení selhalo")) : ok()));
const pred = (h, seed) => { const b = fs.readFileSync(`${work}/p${h}_${seed}.bin`); return new Float32Array(b.buffer, b.byteOffset, b.length / 4); };
const err = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
const report = (name, L, f) => { const E = L.map(t => err(f(t), t.up)), p = v => (100 * v / L.length).toFixed(1).padStart(5) + " %"; console.log(name.padEnd(44), "plodů", String(L.length).padStart(3), " do 30°:", p(E.filter(e => e <= 30).length), "  30–90°:", p(E.filter(e => e > 30 && e <= 90).length), "  obráceně:", p(E.filter(e => e > 90).length)); };
const evaluate = (T, title) => { console.log("\n" + title); const L = T.filter(t => t.up != null && !t.c);
  report("dosavadní pravidlo (užší konec nahoru)", L, t => t.rule); report("dosavadní bez otočení na užší konec", L, t => t.raw); report("model, všechny plody", L, t => t.d.deg);
  for (const c of [.5, .7, .8, .9]) { const A = L.filter(t => t.d.conf >= c); report(`model, jistota ≥ ${c} (${Math.round(100 * A.length / L.length)} % plodů)`, A, t => t.d.deg); report(`   … a pod ní užší konec`, L, t => t.d.conf >= c ? t.d.deg : t.rule); } return L; };
const avg = (h, i) => { const o = new Array(2 * W).fill(0); for (let s = 1; s <= SEEDS; s++) { const p = pred(h, s); for (let j = 0; j < 2 * W; j++) o[j] += p[i * 2 * W + j] / SEEDS; } return o; };
console.log(`plodů ${use.length}, skupin stromů ${groups.length} (dvojic skoro stejných snímků mezi stromy ${dup}), díly ${load.join("/")}, poslední je stranou`);
if (has("test") || has("final")) {
  const h = has("final") ? -2 : 9; if (!has("reuse")) await Promise.all(Array.from({ length: SEEDS }, (_, s) => run(h, s + 1)));
  if (has("final")) { // váhy po jednom bajtu do aplikace a kontrola, že JavaScript počítá totéž co učení
    const L = [[4 * 5 * 5, 16], [16 * 3 * 5, 24], [24 * 5 * 5, 32], [32 * 9, 32], [32 * 5, 2]], out = [];
    for (let s = 1; s <= SEEDS; s++) { const b = fs.readFileSync(`${work}/w-2_${s}.bin`), w = new Float32Array(b.buffer, b.byteOffset, b.length / 4); let p = 0;
      for (const [n, co] of L) { for (let o = 0; o < co; o++) { const v = w.subarray(p + o * n, p + o * n + n), q = Math.max(...v.map(Math.abs)) / 127 || 1, h = Buffer.alloc(8 + n); h.writeFloatLE(q, 0); h.writeFloatLE(w[p + n * co + o], 4); v.forEach((x, i) => h.writeInt8(Math.round(x / q), 8 + i)); out.push(h); } p += (n + 1) * co; } }
    fs.writeFileSync(opt("final"), `// Váhy modelu ze stalk-model.js, vytvořil tools/stalk-train.mjs z ${use.length} označených plodů. Neupravovat ručně.\nexport const WEIGHTS = "${Buffer.concat(out).toString("base64")}";\n`);
    const nets = unpack(Buffer.concat(out).toString("base64")); let mx = 0, same = 0; use.forEach((f, i) => { const a = decode(logits(px.subarray(f.n * sz, f.n * sz + sz), rhoOf(f.line), nets)), b = decode(avg(-2, i)); const e = err(a.deg, b.deg); if (e < 5) same++; if (Math.min(a.conf, b.conf) > .7) mx = Math.max(mx, e); });
    console.log(`váhy uložené, stejný směr v aplikaci i při učení: ${same} z ${use.length}, u jistých plodů největší rozdíl ${mx.toFixed(1)}°`); }
  if (has("test")) { truth.forEach((t, i) => { t.d = decode(avg(9, i)); }); evaluate(truth.filter(t => t.fold < 0), "ZÁVĚREČNÁ ZKOUŠKA na stromech, které model neviděl"); }
} else {
  await Promise.all(Array.from({ length: K }, (_, k) => (async () => { for (let s = 1; s <= SEEDS; s++) await run(k, s); })()));
  truth.forEach((t, i) => { if (t.fold >= 0) t.d = decode(avg(t.fold, i)); }); const L = evaluate(truth.filter(t => t.fold >= 0), "KŘÍŽOVÁ ZKOUŠKA (učení vždy bez zkoušených stromů)");
  console.log("\nnejhorší jisté omyly:", L.filter(t => err(t.d.deg, t.up) > 60).sort((a, b) => b.d.conf - a.d.conf).slice(0, 24).map(t => `${t.n}(${t.d.conf.toFixed(2)}: model ${(((t.d.deg + 90) % 360) / 30).toFixed(1)} h, značka ${(((t.up + 90) % 360) / 30).toFixed(1)} h)`).join("  "));
}
