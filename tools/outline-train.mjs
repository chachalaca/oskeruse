#!/usr/bin/env node
// Učení a zkouška modelu obrysu plodu. Vstup: tools/outline-crops.mjs a zkontrolované obrysy imports/obrysy/znacky.json
//   { "<n>": "ok" (dosavadní obrys sedí) | [[x, y] × 180] (opravený obrys, násobky poloměru kroužku) }; plody, které tam nejsou, se neučí.
//   node tools/outline-train.mjs --work <pracovní složka> [--epochs 60] [--seeds 1] [--draft] [--test] [--final src/core/outline-weights.js [--reuse]]
// Stromy se dělí na díly celé, stejně jako v stalk-train.mjs. --draft jen předpoví obrysy všech plodů (navrh.json) k ruční kontrole.
import fs from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { W, pack, unpack } from "../src/core/net.js";
import { B, S, LAYERS, decode, logits } from "../src/core/outline-model.js";
import { outlineSize } from "../src/core/fruit-measure.js";
const opt = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; }, has = n => process.argv.includes("--" + n);
const dir = opt("dir", "imports/obrysy"), work = opt("work"), ep = opt("epochs", "60"), K = 5, SEEDS = +opt("seeds", 1), sz = S * S * 3;
const { fruits } = JSON.parse(fs.readFileSync(`${dir}/vyrezy.json`)), px = fs.readFileSync(`${dir}/vyrezy.rgb`), lab = JSON.parse(fs.readFileSync(`${dir}/znacky.json`));
const F = fruits.map(f => ({ ...f, truth: lab[f.n] === "ok" ? f.line : Array.isArray(lab[f.n]) ? lab[f.n] : null }));
// skoro stejné snímky u různých stromů patří do stejného dílu
const gray = f => { const o = []; for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) { let s = 0; for (let j = 0; j < 18; j += 2) for (let i = 0; i < 18; i += 2) { const k = f.n * sz + ((y * 18 + j) * S + x * 18 + i) * 3; s += px[k] + px[k + 1] + px[k + 2]; } o.push(s); } const m = o.reduce((a, b) => a + b) / 144, d = Math.sqrt(o.reduce((a, b) => a + (b - m) ** 2, 0)) || 1; return o.map(v => (v - m) / d); };
const th = F.map(gray), par = {}, root = t => { while (par[t] && par[t] !== t) t = par[t]; return t; };
for (let i = 0; i < F.length; i++) for (let j = i + 1; j < F.length; j++) if (F[i].tree !== F[j].tree) { let c = 0; for (let k = 0; k < 144; k++) c += th[i][k] * th[j][k]; if (c > .985) { const a = root(F[i].tree), b = root(F[j].tree); if (a !== b) par[a] = b; } }
const groups = [...new Set(F.map(f => root(f.tree)))], hash = s => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 11), cnt = g => F.filter(f => root(f.tree) === g).length, fold = {}, load = Array(K + 1).fill(0);
for (const g of groups.sort((a, b) => cnt(b) - cnt(a) || hash(a) - hash(b))) { const k = load.indexOf(Math.min(...load)); fold[g] = k; load[k] += cnt(g); }
F.forEach(f => { const k = fold[root(f.tree)]; f.fold = k === K ? -1 : k; });
const rec = 12 + 1440, head = Buffer.alloc(8), body = Buffer.alloc(rec * F.length); head.writeInt32LE(F.length, 0); head.writeInt32LE(S, 4);
F.forEach((f, i) => { const o = i * rec; body.writeInt32LE(f.n, o); body.writeInt32LE(f.fold, o + 4); body.writeFloatLE(f.truth ? 1 : 0, o + 8); (f.truth || f.line).flat().forEach((v, j) => body.writeFloatLE(v, o + 12 + j * 4)); });
fs.mkdirSync(work, { recursive: true }); fs.writeFileSync(`${work}/data.bin`, Buffer.concat([head, body, px]));
execFileSync("clang", ["-O3", "-ffast-math", "-arch", "arm64", "-Wno-everything", "-o", `${work}/train`, new URL("outline-train.c", import.meta.url).pathname]);
if (has("grad")) { console.log(execFileSync(`${work}/train`, [`${work}/data.bin`, "grad"]).toString()); process.exit(0); }
const run = (h, seed) => has("reuse") ? null : new Promise((ok, bad) => spawn(`${work}/train`, [`${work}/data.bin`, h, ep, seed, `${work}/p${h}_${seed}.bin`, `${work}/w${h}_${seed}.bin`], { stdio: ["ignore", "inherit", "inherit"] }).on("exit", c => c ? bad(new Error("učení selhalo")) : ok()));
const pred = {}, logit = (h, i) => { const o = new Float32Array(B * W); for (let s = 1; s <= SEEDS; s++) { const p = pred[h + "_" + s] ||= (b => new Float32Array(b.buffer, b.byteOffset, b.length / 4))(fs.readFileSync(`${work}/p${h}_${s}.bin`)); for (let j = 0; j < B * W; j++) o[j] += p[i * B * W + j] / SEEDS; } return o; };
// vzdálenost okraje obrysu pro 72 směrů
const rays = L => Array.from({ length: W }, (_, x) => { const a = x * 2 * Math.PI / W, ca = Math.cos(a), sa = Math.sin(a); let best = 0; L.forEach(([x0, y0], k) => { const [x1, y1] = L[(k + 1) % L.length], c0 = x0 * sa - y0 * ca, c1 = x1 * sa - y1 * ca; if ((c0 <= 0) === (c1 <= 0)) return; const t = c0 / (c0 - c1); best = Math.max(best, (x0 + (x1 - x0) * t) * ca + (y0 + (y1 - y0) * t) * sa); }); return best; });
const poly = r => r.map((v, x) => [v * Math.cos(x * 2 * Math.PI / W), v * Math.sin(x * 2 * Math.PI / W)]);
const med = a => [...a].sort((x, y) => x - y)[a.length >> 1], q9 = a => [...a].sort((x, y) => x - y)[Math.floor(a.length * .9)], pc = v => (100 * v).toFixed(1).padStart(5);
function report(name, L, get) { // odchylka = % středního poloměru plodu
  const E = L.map(f => { const t = rays(f.truth), p = get(f), m = t.reduce((a, b) => a + b) / W, d = t.map((v, i) => Math.abs(v - p[i]) / m), A = outlineSize(f.truth), Z = outlineSize(poly(p)); return { f, mean: d.reduce((a, b) => a + b) / W, max: Math.max(...d), size: Math.max(Math.abs(Z.min / A.min - 1), Math.abs(Z.max / A.max - 1)) }; });
  console.log(name.padEnd(26), "plodů", String(L.length).padStart(3), ` průměrná odchylka: ${pc(E.reduce((a, e) => a + e.mean, 0) / E.length)} %, u 90 % plodů do ${pc(q9(E.map(e => e.mean)))} %   největší odchylka přes 8 %: ${pc(E.filter(e => e.max > .08).length / E.length)} % plodů   chyba rozměru přes 5 %: ${pc(E.filter(e => e.size > .05).length / E.length)} % plodů`); return E; }
const evaluate = (T, title) => { console.log("\n" + title); const L = T.filter(f => f.truth); report("dosavadní obrys", L, f => rays(f.line)); const E = report("model", L, f => f.d.r); report("  jen opravované: dosavadní", L.filter(f => lab[f.n] !== "ok"), f => rays(f.line)); report("  jen opravované: model", L.filter(f => lab[f.n] !== "ok"), f => f.d.r); return E; };
// okraje odečtené naslepo (12 směrů, bez nakresleného obrysu) – nezávislé na modelu i na dosavadním postupu
function blind() { const N = JSON.parse(fs.readFileSync(`${dir}/naslepo.json`)), L = F.filter(f => N[f.n] && f.fold < 0), at = r => Array.from({ length: 12 }, (_, k) => r[k * 6]); console.log(`\nNASLEPO ODEČTENÉ OKRAJE, ${L.length} náhodných plodů ze závěrečné zkoušky`);
  for (const [name, get] of [["dosavadní obrys", f => rays(f.line)], ["model", f => f.d.r]]) { const E = L.map(f => { const t = N[f.n], p = at(get(f)), m = t.reduce((a, b) => a + b) / 12, d = t.map((v, i) => Math.abs(v - p[i]) / m), dia = r => Array.from({ length: 6 }, (_, k) => r[k] + r[k + 6]), A = dia(t), Z = dia(p); return { n: f.n, mean: d.reduce((a, b) => a + b) / 12, max: Math.max(...d), size: Math.abs(Z.reduce((a, b) => a + b) / A.reduce((a, b) => a + b) - 1) }; });
    console.log(name.padEnd(18), `průměrná odchylka ${pc(E.reduce((a, e) => a + e.mean, 0) / E.length)} %, medián ${pc(med(E.map(e => e.mean)))} %, někde přes 8 %: ${E.filter(e => e.max > .08).length}, přes 12 %: ${E.filter(e => e.max > .12).length}, chyba průměrné velikosti ${pc(E.reduce((a, e) => a + e.size, 0) / E.length)} %; nejhorší ${E.sort((a, b) => b.mean - a.mean).slice(0, 5).map(e => `${e.n} (${(100 * e.mean).toFixed(1)})`).join(" ")}`); } }
console.log(`plodů ${F.length}, se zkontrolovaným obrysem ${F.filter(f => f.truth).length}, díly ${load.join("/")}, poslední je stranou`);
const cv = async () => { await Promise.all(Array.from({ length: K }, (_, k) => (async () => { for (let s = 1; s <= SEEDS; s++) await run(k, s); })())); F.forEach((f, i) => { if (f.fold >= 0) f.d = decode(logit(f.fold, i)); }); };
if (has("draft") || has("test")) { await Promise.all([cv(), ...Array.from({ length: SEEDS }, (_, s) => run(9, s + 1))]); F.forEach((f, i) => { if (f.fold < 0) f.d = decode(logit(9, i)); });
  if (has("draft")) fs.writeFileSync(`${work}/navrh.json`, JSON.stringify(F.map(f => ({ n: f.n, r: f.d.r.map(v => Math.round(v * 1e3) / 1e3), conf: f.d.conf, low: f.d.low }))));
  evaluate(F.filter(f => f.fold >= 0), "KŘÍŽOVÁ ZKOUŠKA (učení vždy bez zkoušených stromů)"); if (has("test")) { evaluate(F.filter(f => f.fold < 0), "ZÁVĚREČNÁ ZKOUŠKA na stromech, které model neviděl"); blind(); } }
else if (has("final")) { await Promise.all(Array.from({ length: SEEDS }, (_, s) => run(-2, s + 1))); const out = [];
  for (let s = 1; s <= SEEDS; s++) { const b = fs.readFileSync(`${work}/w-2_${s}.bin`); out.push(...pack(new Float32Array(b.buffer, b.byteOffset, b.length / 4), LAYERS)); }
  const b64 = Buffer.concat(out).toString("base64"); fs.writeFileSync(opt("final"), `// Váhy modelu z outline-model.js, vytvořil tools/outline-train.mjs z ${F.filter(f => f.truth).length} zkontrolovaných obrysů. Neupravovat ručně.\nexport const WEIGHTS = "${b64}";\n`);
  const nets = unpack(b64, LAYERS); let mx = 0; F.forEach((f, i) => { if (!f.truth) return; const z = logits(px.subarray(f.n * sz, (f.n + 1) * sz), nets); const a = decode(z).r, b = decode(logit(-2, i)).r; mx = Math.max(mx, a.reduce((s, v, j) => s + Math.abs(v - b[j]), 0) / W); });
  console.log(`váhy uložené; největší průměrný rozdíl aplikace proti učení ${(100 * mx).toFixed(2)} % poloměru`); }
else { await cv(); const E = evaluate(F.filter(f => f.fold >= 0), "KŘÍŽOVÁ ZKOUŠKA (učení vždy bez zkoušených stromů)"); console.log("\nnejhorší:", E.sort((a, b) => b.mean - a.mean).slice(0, 30).map(e => `${e.f.n}(${(100 * e.mean).toFixed(1)} %)`).join(" ")); }
