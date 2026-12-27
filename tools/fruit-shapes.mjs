#!/usr/bin/env node
// Rozměry a tvary plodů změřených programem (pozorování s auto): tabulka plod po plodu a obrázek s rozložením hodnot a tvarů. Katalog se nemění.
//   node tools/fruit-shapes.mjs --catalog data --out imports/mereni        → plody-tvary.csv, plody-tvary.png, plody-tvary-stromy.png
// Obrys = plod otočený stopkou nahoru a zmenšený na stejnou délku. Šedá = podíl plodů, jejichž obrys vede do 1 % délky od daného místa.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile, execFileSync } from "node:child_process";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { measure, shapes, profile, mean, sd } from "../src/core/fruit-measure.js";

if (!isMainThread) parentPort.on("message", ({ i, file }) => execFile("magick", [file, "-auto-orient", "-depth", "8", "ppm:-"], { maxBuffer: 2e8, encoding: "buffer" }, (e, b) => {
  if (e) return parentPort.postMessage({ i, err: String(e.message).slice(0, 100) });
  let p = 0; const t = []; while (t.length < 4) { let s = ""; while (b[p] > 32) s += String.fromCharCode(b[p++]); p++; t.push(s); }
  const r = measure({ W: +t[1], H: +t[2], d: b.subarray(p) });
  parentPort.postMessage({ i, F: shapes(r.fruits).map((s, i) => { const f = r.fruits[i], m = profile(f.line, s), q = v => v / r.px; return { kind: s.kind, seen: s.seen, length: q(m.length), width: q(m.width), wStalk: q(m.wStalk), wCalyx: q(m.wCalyx), line: m.line }; }) }); }));
else {
  const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : d; }, CAT = opt("catalog", "data"), OUT = opt("out", "imports/mereni");
  const jobs = [];
  for (const f of fs.readdirSync(`${CAT}/stromy`).filter(f => f.endsWith(".json"))) { const t = JSON.parse(fs.readFileSync(`${CAT}/stromy/${f}`, "utf8")); if (t.archived) continue;
    for (const o of t.fruitObs || []) if (o.auto && !o.deleted) { const p = (t.photos || []).find(p => p.id === o.photo && !p.deleted); if (p) jobs.push({ inv: t.inv, name: t.short || t.name, date: o.date, photo: p.id, file: path.join(CAT, p.file) }); } }
  jobs.sort((a, b) => (+a.inv || 1e9) - (+b.inv || 1e9));
  await new Promise(done => { let next = 0, left = jobs.length; const ws = Array.from({ length: Math.min(jobs.length, Math.max(1, os.cpus().length - 4)) }, () => { const w = new Worker(new URL(import.meta.url)), go = () => { if (next < jobs.length) { w.postMessage({ i: next, file: jobs[next].file }); next++; } };
    w.on("message", r => { jobs[r.i].F = r.F || []; if (r.err) console.warn(jobs[r.i].file, r.err); if (!--left) { ws.forEach(w => w.terminate()); done(); } else go(); }); go(); return w; }); });
  const ALL = jobs.flatMap(j => j.F.map((f, i) => Object.assign(f, { j, i: i + 1, elong: f.length / f.width, taper: f.wStalk / f.wCalyx })));
  fs.mkdirSync(OUT, { recursive: true });
  const n = (v, d) => v.toFixed(d).replace(".", ",");
  fs.writeFileSync(`${OUT}/plody-tvary.csv`, "\ufeff" + ["inv;strom;datum;fotka;plod;delka_mm;sirka_mm;sirka_u_stopky_mm;sirka_u_kalichu_mm;protazeni;zuzeni;tvar;stopka_videt",
    ...ALL.map(f => [f.j.inv ?? "", f.j.name, f.j.date ?? "", f.j.photo, f.i, n(f.length, 1), n(f.width, 1), n(f.wStalk, 1), n(f.wCalyx, 1), n(f.elong, 2), n(f.taper, 2), f.kind || "nejasný", f.seen ? "ano" : "ne"].join(";"))].join("\n") + "\n");
  const med = v => { const a = [...v].sort((x, y) => x - y), k = a.length >> 1; return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2; }, pct = (v, p) => [...v].sort((x, y) => x - y)[Math.round((v.length - 1) * p)];
  const X0 = -.66, X1 = .66, Y0 = -.05, Y1 = 1.05;

  // podíl plodů, jejichž obrys prochází do 1 % délky od bodu
  function density(F, S) { const w = Math.round((X1 - X0) * S), h = Math.round((Y1 - Y0) * S), D = new Float32Array(w * h), R = .01 * S;
    for (const f of F) { const hit = new Uint8Array(w * h);
      f.line.forEach(([x, y], i) => { const [a, b] = f.line[(i + 1) % f.line.length], x1 = (x - X0) * S, y1 = (y - Y0) * S, x2 = (a - X0) * S, y2 = (b - Y0) * S, dx = x2 - x1, dy = y2 - y1, q = dx * dx + dy * dy || 1e-9;
        for (let v = Math.max(0, Math.floor(Math.min(y1, y2) - R)); v <= Math.min(h - 1, Math.max(y1, y2) + R); v++) for (let u = Math.max(0, Math.floor(Math.min(x1, x2) - R)); u <= Math.min(w - 1, Math.max(x1, x2) + R); u++) { const t = Math.max(0, Math.min(1, ((u + .5 - x1) * dx + (v + .5 - y1) * dy) / q)); if (Math.hypot(u + .5 - x1 - t * dx, v + .5 - y1 - t * dy) <= R) hit[v * w + u] = 1; } });
      for (let i = 0; i < w * h; i++) D[i] += hit[i]; }
    return { w, h, D: D.map(v => v / F.length) }; }
  function png({ w, h, D }, top) { const b = Buffer.alloc(w * h); for (let i = 0; i < w * h; i++) b[i] = 255 - Math.round(Math.min(1, D[i] / top) * 235); return "data:image/png;base64," + execFileSync("magick", ["-size", `${w}x${h}`, "-depth", "8", "gray:-", "png:-"], { input: b, maxBuffer: 1e8 }).toString("base64"); }
  const sv = ([x, y], S) => `${((x - X0) * S).toFixed(1)},${((y - Y0) * S).toFixed(1)}`;
  function chordOf(f, t) { let a = 1e9, b = -1e9; f.line.forEach(([x, y], i) => { const [v, z] = f.line[(i + 1) % f.line.length]; if ((y <= t) !== (z <= t)) { const e = x + (v - x) * (t - y) / (z - y); a = Math.min(a, e); b = Math.max(b, e); } }); return a > b ? [0, 0] : [a, b]; }
  function median(F, S) { const l = [], r = []; for (let t = .004; t < .997; t += .012) { const c = F.map(f => chordOf(f, t)); l.push([med(c.map(x => x[0])), t]); r.push([med(c.map(x => x[1])), t]); } return `<polygon points="${[...r, ...l.reverse()].map(p => sv(p, S)).join(" ")}" fill="none" stroke="#c2410c" stroke-width="1.6"/>`; }
  function panel(F, S, { lines, top = .4, q, m = true } = {}) { const w = Math.round((X1 - X0) * S), h = Math.round((Y1 - Y0) * S);
    const quarter = q ? [[.25, "¼ od stopky"], [.75, "¼ od kalichu"]].map(([t, l]) => `<line x1="0" x2="${w}" y1="${(t - Y0) * S}" y2="${(t - Y0) * S}" stroke="#8a8478" stroke-dasharray="3 4"/><text x="2" y="${(t - Y0) * S - 5}" font-size="12" fill="#6f6a5e">${l}</text>`).join("") : "";
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${lines ? `<rect width="${w}" height="${h}" fill="#fff"/>` + F.map(f => `<polygon points="${f.line.map(p => sv(p, S)).join(" ")}" fill="none" stroke="#2b2a25" stroke-opacity=".16" stroke-width=".8"/>`).join("") : `<image href="${png(density(F, S * 2 > 700 ? S : S * 2), top)}" width="${w}" height="${h}"/>`}${quarter}${m ? median(F, S) : ""}</svg>`; }

  // histogram; hodnoty v mm sdílejí jednu osu
  function hist(k, title, unit, lo, hi, step, dec, ref) { const v = ALL.map(f => f[k]), B = Array(Math.round((hi - lo) / step)).fill(0); let off = 0; v.forEach(x => { const i = Math.floor((x - lo) / step + 1e-9); if (i < 0 || i >= B.length) off++; else B[i]++; }); if (off) console.warn(title, "mimo osu:", off);
    const W = 340, H = 150, l = 30, b = 22, t = 10, mx = Math.max(...B), bw = (W - l - 6) / B.length, X = x => l + (x - lo) / (hi - lo) * (W - l - 6), Y = c => t + (1 - c / mx) * (H - t - b), tick = unit ? 5 : .1, m = med(v), T = []; for (let x = Math.ceil(lo / tick - 1e-9) * tick; x <= hi + 1e-9; x += tick) T.push(x);
    const g = mx > 40 ? 20 : 10; let grid = ""; for (let c = g; c <= mx; c += g) grid += `<line x1="${l}" x2="${W - 6}" y1="${Y(c)}" y2="${Y(c)}" stroke="#e8e3d7"/><text x="${l - 5}" y="${Y(c) + 4}" text-anchor="end">${c}</text>`;
    return `<div class="h"><b>${title}</b><div class="s">medián <b>${n(m, dec)}</b>${unit} · průměr ${n(mean(v), dec)} ± ${n(sd(v), dec)} · 90 % v ${n(pct(v, .05), dec)}–${n(pct(v, .95), dec)}</div>
      <svg width="${W}" height="${H}" font-size="11" fill="#6f6a5e">${grid}${B.map((c, i) => c ? `<rect x="${(l + i * bw + 1).toFixed(1)}" y="${Y(c).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${(H - b - Y(c)).toFixed(1)}" rx="2" fill="#77736a"/>` : "").join("")}<line x1="${l}" x2="${W - 6}" y1="${H - b}" y2="${H - b}" stroke="#b9b2a2"/>
      ${T.map(x => `<text x="${X(x)}" y="${H - 7}" text-anchor="middle">${unit ? Math.round(x) : n(x, 1)}</text>`).join("")}${ref ? `<line x1="${X(1)}" x2="${X(1)}" y1="${t}" y2="${H - b}" stroke="#2b2a25" stroke-dasharray="2 3"/>` : ""}<line x1="${X(m)}" x2="${X(m)}" y1="${t - 6}" y2="${H - b}" stroke="#c2410c" stroke-width="1.6"/></svg></div>`; }
  const mm = [10, 45, 1, 1], K = [["hruška", "hruškovité"], ["ovál", "oválné"], ["kulatý", "kulaté"]];
  const css = `<meta charset="utf-8"><style>body{margin:0;background:#fffdf8;color:#2b2a25;font:14px/1.4 system-ui,sans-serif}#p{padding:26px 30px;width:1120px}h1{font:600 25px Georgia,serif;margin:0 0 4px}h2{font:600 18px Georgia,serif;margin:24px 0 6px}.h .s{white-space:nowrap;font-size:12px}.s,.n{color:#6f6a5e;font-size:12.5px}.r{display:flex;gap:26px;flex-wrap:wrap}.g{display:grid;grid-template-columns:repeat(3,340px);gap:18px 40px}svg{display:block}.c{text-align:center}.sm{display:grid;grid-template-columns:repeat(8,128px);gap:14px 12px;font-size:11.5px;line-height:1.25}.k{display:inline-block;width:150px;height:11px;background:linear-gradient(90deg,#fff,#141414);border:1px solid #b9b2a2;vertical-align:-1px;margin:0 6px}.m{display:inline-block;width:22px;height:0;border-top:2px solid #c2410c;vertical-align:4px;margin:0 5px 0 16px}</style>`;
  const key = `<div class="n">0 %<span class="k"></span>40 % a více plodů má obrys v tomto místě (do 1 % délky)<span class="m"></span>mediánový obrys</div>`;
  const A = `${css}<div id="p"><h1>Tvary a rozměry ${ALL.length} plodů</h1><div class="s">${jobs.length} fotek s pravítkem, ${new Set(jobs.map(j => j.inv + j.name)).size} stromů · plody otočené stopkou nahoru a zmenšené na stejnou délku</div>
    <div class="r" style="margin-top:14px;gap:60px"><div><h2>Všechny obrysy přes sebe</h2>${panel(ALL, 390, { lines: true, m: false })}</div><div><h2>Hustota obrysů</h2>${panel(ALL, 390, { q: true })}</div></div>${key}
    <div class="n">Nahoře a dole se obrysy sbíhají už tím, že mají stejnou délku; o tvaru vypovídají boky.</div>
    <h2>Podle tvaru určeného programem</h2><div class="r">${K.map(([k, l]) => { const F = ALL.filter(f => f.kind === k); return `<div class="c">${panel(F, 190)}<b>${l}</b><div class="s">${F.length} plodů · protažení ${n(med(F.map(f => f.elong)), 2)} · zúžení ${n(med(F.map(f => f.taper)), 2)}</div></div>`; }).join("")}</div>
    <h2>Rozložení hodnot</h2><div class="g">${hist("length", "Délka (stopka–kalich)", " mm", ...mm)}${hist("width", "Šířka (největší)", " mm", ...mm)}${hist("elong", "Protažení = délka ÷ šířka", "", .8, 1.36, .04, 2, true)}${hist("wStalk", "Šířka ve čtvrtině od stopky", " mm", ...mm)}${hist("wCalyx", "Šířka ve čtvrtině od kalichu", " mm", ...mm)}${hist("taper", "Zúžení = šířka u stopky ÷ u kalichu", "", .6, 1.24, .04, 2, true)}</div>
    <div class="n" style="margin-top:8px">Svisle počet plodů. Oranžová čára = medián, tečkovaná = 1 (délka stejná jako šířka; oba konce stejně široké).</div></div>`;
  const T = `${css}<div id="p"><h1>Tvary plodů podle stromů</h1><div class="s">jedna fotka = jeden obrázek · plody otočené stopkou nahoru a zmenšené na stejnou délku · oranžově mediánový obrys · seřazeno podle zúžení, nejhruškovitější první</div>
    <div class="sm" style="margin-top:16px">${[...jobs].filter(j => j.F.length).sort((a, b) => med(a.F.map(f => f.taper)) - med(b.F.map(f => f.taper))).map(j => `<div class="c">${panel(j.F, 97, { lines: true }).replaceAll('stroke-opacity=".16"', 'stroke-opacity=".5"')}<b>${j.inv ?? ""}</b> ${String(j.name).replace(/&/g, "&amp;")}<div class="s" style="font-size:11px">${j.F.length} pl. · ${n(med(j.F.map(f => f.elong)), 2)} · ${n(med(j.F.map(f => f.taper)), 2)}</div></div>`).join("")}</div><div class="n" style="margin-top:10px">Pod názvem: počet plodů · protažení · zúžení (mediány).</div></div>`;
  const { default: puppeteer } = await import("puppeteer-core"), br = await puppeteer.launch({ executablePath: process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  try { for (const [f, h] of [["plody-tvary", A], ["plody-tvary-stromy", T]]) { const p = await br.newPage(); await p.setViewport({ width: 1180, height: 900, deviceScaleFactor: 2 }); await p.setContent(h); await (await p.$("#p")).screenshot({ path: `${OUT}/${f}.png` }); await p.close(); } } finally { await br.close(); }
  const st = F => `${F.length} pl. · délka ${n(med(F.map(f => f.length)), 1)} · šířka ${n(med(F.map(f => f.width)), 1)} · u stopky ${n(med(F.map(f => f.wStalk)), 1)} · u kalichu ${n(med(F.map(f => f.wCalyx)), 1)} · protažení ${n(med(F.map(f => f.elong)), 2)} · zúžení ${n(med(F.map(f => f.taper)), 2)}`;
  console.log("vše:", st(ALL)); console.log("jistý směr ke stopce:", st(ALL.filter(f => f.seen))); for (const [k, l] of K) console.log(l + ":", st(ALL.filter(f => f.kind === k)));
}
