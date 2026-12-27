#!/usr/bin/env node
// Najde fotky plodů, které ještě nebyly změřené, a z těch s pravítkem odečte velikost plodů (src/core/fruit-measure.js).
//
//   node tools/measure-photos.mjs --catalog data --out imports/mereni/navrh.json [--all]    návrh, katalog se nemění
//   node tools/measure-photos.mjs --catalog data --apply imports/mereni/navrh.json [--dry-run]   záloha a zápis návrhu
//
//   node tools/measure-photos.mjs --catalog data --redo --out imports/mereni/prepocet.json      přepočet dřívějších měření novou verzí (zapíše se stejně přes --apply)
//
// Přepočet: ručně opravená měření (auto.man nebo soubor v mereni/) nechá být. Měřítko z pravítka a mince se čte znovu, z talíře zůstává uložené; u fotek více stromů se měří stejné plody jako dřív.
// Mění se jen auto; co se od dřívějška hodně liší, má v návrhu warn a je dobré to prohlédnout.
// Návrh: { version, add: [nová pozorování], fill: [plody k existujícím pozorováním], check: [k posouzení], none: [id fotek bez pravítka], done: [už dříve změřené ručně],
//   relink: [{ tree, obs, photo }] – ručně doplněné: pozorování, jehož fotka v katalogu není, odkáže na jinou fotku téhož stromu }.
// lines jsou obrysy pro náhled, do katalogu nejdou. Zapíše se jen add, fill a relink; ručně odečtené měření v add má místo auto vlastní note (a approx, když měřítko není přesné); co se zapsat nemá, stačí z návrhu smazat (nebo přesunout z check do add).
// Fotky, které už prošly, si pamatuje imports/mereni/stav.json (--all je projde znovu). Smazané pozorování se nevrátí.
// Obrázky převádí ImageMagick (příkaz magick); fotky počítač neopustí.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { measure, autoOf, mean, sd, VERSION, findScale, ratioAt, prepare, detect, judge, trace, outlineSize } from "../src/core/fruit-measure.js";
import { findCoin, COINS } from "../src/core/coin-model.js";
import { autoSummary } from "../src/core/fruit.js";

const load = file => new Promise((ok, no) => execFile("magick", [file, "-auto-orient", "-depth", "8", "ppm:-"], { maxBuffer: 2e8, encoding: "buffer" }, (e, b) => {
  if (e) return no(e); let i = 0; const t = []; while (t.length < 4) { let s = ""; while (b[i] > 32) s += String.fromCharCode(b[i++]); i++; t.push(s); }
  ok({ W: +t[1], H: +t[2], d: b.subarray(i) }); }));

// znovu změřit fotku podle dřívějšího měření o; kind = z čeho je měřítko, kc = hodnota mince, keep = měřit jen stejné plody
function again(img, { px: px0, fruits: old, kind, kc, keep }) {
  let px = px0, s = null, src = "uložené"; const P0 = prepare(img, 3), c = kind === "coin" ? findCoin(img, P0.wb) : null, near = (v, t) => Math.abs(Math.log(v / px0)) < t;
  if (kind === "ruler") { const f = findScale(img); if (f && near(f.px, .25)) { s = f; px = f.px; src = "pravítko"; } else if (f) src = `uložené (nové čtení ${f.px.toFixed(2)} se liší)`; }
  if (c) { const v = 2 * c.a / COINS[kc]; if (near(v, .1)) { px = v; src = "mince"; } else src = `uložené (mince ${v.toFixed(2)} se liší)`; }
  let F;
  if (keep) { const k = px < 4 ? 1 : px < 6 ? 2 : 3, P = prepare(img, k); F = trace(P, px, old.map(f => ({ x: f.x, y: f.y, r: f.min / 2 * px0 * .95 }))).map(({ P: L }) => { const line = L.map(q => q.map(v => Math.round(v * k))), z = outlineSize(line); return { line, x: Math.round(z.x), y: Math.round(z.y), min: z.min / px, max: z.max / px, eq: z.eq / px }; }); judge(img, F); F.forEach(f => { f.skip = null; }); }
  else F = judge(img, detect(img, px).fruits.filter(f => !c || Math.hypot(f.x - c.x, f.y - c.y) > c.b));
  for (const f of F) { f.k = ratioAt(s, f.x, f.y); f.min /= f.k; f.max /= f.k; f.eq /= f.k; }
  const ok = F.filter(f => !f.skip); return { px, src, bent: s?.bent || 0, fruits: ok, left: F.filter(f => f.skip) };
}
if (!isMainThread) {
  parentPort.on("message", async ({ i, file, redo }) => { try { const img = await load(file); parentPort.postMessage({ i, r: redo ? again(img, redo) : measure(img) }); } catch (e) { parentPort.postMessage({ i, r: { ok: false, why: "fotku nejde načíst: " + String(e.message).slice(0, 120), fruits: [] } }); } });
} else {
  const { NodeDir } = await import("./nodefs.mjs"), { Repo } = await import("../src/core/repo.js"), { live, fruitObsFrom } = await import("../src/core/model.js");
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : null; };
  const CATALOG = opt("catalog") || "data", OUT = opt("out"), APPLY = opt("apply"), DRY = args.includes("--dry-run"), STATE = opt("state") || "imports/mereni/stav.json";
  if (!OUT && !APPLY) { console.error("Chybí --out nebo --apply soubor.json"); process.exit(1); }
  const repo = new Repo(new NodeDir(CATALOG)); if (!(await repo.readMarker())) { console.error(`${CATALOG} není složka katalogu.`); process.exit(1); }
  await repo.scan();
  const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : {};
  const obsId = photo => crypto.createHash("sha1").update("auto-mereni|" + photo).digest("hex").slice(0, 8);
  if (OUT && args.includes("--redo")) await redo(); else if (OUT) await propose(); else await apply();

  async function redo() {
    const jobs = [], man = [], shared = new Map(), trees = repo.list("tree");
    for (const t of trees) for (const p of live(t.photos)) if (p.original) shared.set(p.original, (shared.get(p.original) || new Set()).add(t.id));
    for (const t of trees) for (const o of live(t.fruitObs)) { if (!o.auto || o.auto.v >= VERSION) continue; const p = live(t.photos).find(p => p.id === o.photo), n = o.note || "", x = { tree: t.id, inv: t.inv ?? null, name: t.short || t.name, photo: o.photo, obs: o.id };
      if (o.auto.man || fs.existsSync(path.join(CATALOG, "mereni", o.photo + ".json"))) { man.push(x); continue; } if (!p) continue;
      const kc = +(/mince (\d+) Kč/.exec(n) || [])[1] || null, many = shared.get(p.original)?.size || 1; // „dohromady“ u dvojice stromů = celá fotka, na fotce s řadou stromů jen jejich skupina
      jobs.push({ x: { ...x, file: p.file }, o, redo: { px: o.auto.px, fruits: o.auto.fruits, kind: kc ? "coin" : /měřítko: talíř/.test(n) ? "plate" : "ruler", kc, keep: /několika stromů/.test(n) || many > 2 || (many > 1 && !/dohromady/.test(n)) } }); }
    const res = await pool(jobs.map(j => path.join(CATALOG, j.x.file)), jobs.map(j => j.redo)), fill = [], failed = [], n1 = v => (v * 10).toFixed(1).replace(".", ",");
    jobs.forEach(({ x, o, redo }, i) => { const r = res[i], a = autoSummary(o.auto); if (!r.fruits.length) return failed.push({ ...x, why: r.why || "žádný plod vhodný k měření" });
      const auto = autoOf(r), b = autoSummary(auto), d = Math.max(Math.abs(b.w.m / a.w.m - 1), Math.abs(b.len.m / a.len.m - 1)), eq = r.fruits.map(f => f.eq), warn = [d > .08 && `velikost o ${Math.round(d * 100)} %`, b.n < Math.min(3, a.n) && "málo plodů", eq.length > 2 && sd(eq) / mean(eq) > .2 && "různě velké plody", r.bent > .02 && "ohnutý metr", /liší/.test(r.src) && r.src].filter(Boolean);
      fill.push({ ...x, auto, kind: redo.kind, keep: redo.keep, src: r.src, old: { n: a.n, w: a.w.m, len: a.len.m, shape: a.shape, px: o.auto.px }, now: { n: b.n, w: b.w.m, len: b.len.m, shape: b.shape, px: auto.px }, warn, lines: r.fruits.map(f => f.line.filter((_, i) => i % 3 === 0)), left: r.left.map(f => ({ x: f.x, y: f.y, r: f.max * r.px / 2, why: f.skip })) }); });
    fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify({ version: VERSION, created: new Date().toISOString(), add: [], fill, check: [], none: [], failed, man }));
    for (const f of fill) if (f.warn.length) console.log(`  ? ${String(f.inv ?? "–").padEnd(5)} ${f.name} · ${f.old.n} pl. ${n1(f.old.w)}×${n1(f.old.len)} → ${f.now.n} pl. ${n1(f.now.w)}×${n1(f.now.len)} mm · ${f.warn.join(", ")}`);
    for (const f of failed) console.log(`  ✗ ${f.inv ?? "–"} ${f.name} · ${f.photo} · ${f.why}`);
    console.log(`Přepočteno ${fill.length} měření (k prohlédnutí ${fill.filter(f => f.warn.length).length}), nepodařilo se ${failed.length}, ručně opravená beze změny ${man.length} → ${OUT}`);
  }

  async function propose() {
    const trees = repo.list("tree").filter(t => !t.archived), shared = new Map();
    for (const t of trees) for (const p of live(t.photos)) if (p.kind === "fruit" && p.original) shared.set(p.original, (shared.get(p.original) || new Set()).add(t.id));
    const jobs = [];
    for (const t of trees) for (const p of live(t.photos)) { if (p.kind !== "fruit" || p.fm || (!args.includes("--all") && state[p.id])) continue; // fm = fotka z telefonu, měří ji aplikace
      if ((t.fruitObs || []).some(o => o.id === obsId(p.id) || (o.photo === p.id && (o.auto?.man || o.auto?.v >= 4)))) continue; // už zapsané nebo uživatelem smazané
      jobs.push({ t, p, old: live(t.fruitObs).find(o => o.photo === p.id && o.width != null) }); }
    const res = await pool(jobs.map(j => path.join(CATALOG, j.p.file)));
    const out = { version: VERSION, created: new Date().toISOString(), add: [], fill: [], check: [], none: [], done: [] }, r2 = v => Math.round(v * 100) / 100, r1 = v => Math.round(v * 10) / 10;
    jobs.forEach(({ t, p, old }, i) => {
      const r = res[i], many = shared.get(p.original)?.size > 1 || /srovn[áa]/i.test(p.caption || "");
      const x = { tree: t.id, inv: t.inv ?? null, name: t.short || t.name, photo: p.id, file: p.file, date: p.date || null };
      if (r.fruits.length) { const mn = r.fruits.map(f => f.min / 10), mx = r.fruits.map(f => f.max / 10);
        Object.assign(x, { n: mn.length, min: r2(mean(mn)), max: r2(mean(mx)), minSd: r2(sd(mn) ?? 0), maxSd: r2(sd(mx) ?? 0), auto: autoOf(r), lines: r.fruits.map(f => f.line.filter((_, i) => i % 3 === 0)) }); }
      if (old) { x.obs = old.id; x.known = [Math.min(old.width, old.length ?? old.width), Math.max(old.width, old.length ?? old.width), old.sizeN]; }
      if (!r.ok) { if (old) return out.done.push(p.id); if (r.ruler === false) out.none.push(p.id); else out.check.push({ ...x, why: r.why }); return; }
      if (many) { if (old) out.done.push(p.id); else out.check.push({ ...x, why: "plody více stromů na jedné fotce" }); return; }
      if (old) { const d = Math.max(Math.abs(x.min - x.known[0]), Math.abs(x.max - x.known[1]));
        if (d > .3 || x.n !== old.sizeN) out.check.push({ ...x, why: x.n !== old.sizeN ? `jiný počet plodů než v pozorování (${old.sizeN})` : `liší se od pozorování o ${(d * 10).toFixed(1).replace(".", ",")} mm` }); else out.fill.push(x); return; }
      if (live(t.fruitObs).some(o => o.width != null && o.date && o.date === p.date)) out.check.push({ ...x, why: "strom už má rozměry ze stejného dne" });
      else if (!p.date) out.check.push({ ...x, why: "fotka nemá datum" }); else out.add.push(x);
    });
    fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
    for (const x of out.add) console.log(`  + ${String(x.inv ?? "–").padEnd(5)} ${x.name} · ${x.date} · ${x.min}–${x.max} cm · ${x.n} plodů`);
    for (const x of out.check) console.log(`  ? ${String(x.inv ?? "–").padEnd(5)} ${x.name} · ${x.photo} · ${x.why}`);
    console.log(`Prošlo ${jobs.length} fotek: nová měření ${out.add.length}, jednotlivé plody k dřívějším měřením ${out.fill.length}, k posouzení ${out.check.length}, bez pravítka ${out.none.length} → ${OUT}`);
  }

  async function apply() {
    const x = JSON.parse(fs.readFileSync(APPLY, "utf8")), by = new Map(), skip = [], T = id => by.get(id) || by.set(id, { add: [], fill: new Map(), link: new Map() }).get(id);
    for (const a of x.add) { const t = repo.get("tree", a.tree), id = obsId(a.photo), p = live(t?.photos).find(p => p.id === a.photo);
      if (!p || (t.fruitObs || []).some(o => o.id === id)) { skip.push(`${a.name}: ${a.photo} – fotka chybí, nebo už je měření zapsané či smazané`); continue; }
      T(a.tree).add.push({ ...fruitObsFrom({ date: a.date, author: p.author, width: a.min, length: a.max, sizeN: a.n, widthSd: a.minSd, lengthSd: a.maxSd, note: a.note || "automaticky změřeno z fotky", approx: a.approx, photo: a.photo }, id), ...(a.auto && !a.note ? { auto: a.auto } : {}) }); }
    for (const a of x.fill) { const o = live(repo.get("tree", a.tree)?.fruitObs).find(o => o.id === a.obs);
      if (!o || (o.photo !== a.photo && !(x.relink || []).some(r => r.obs === a.obs && r.photo === a.photo))) skip.push(`${a.name}: pozorování ${a.obs} se změnilo`); else if (!(o.auto?.man || o.auto?.v >= a.auto.v)) T(a.tree).fill.set(a.obs, a.auto); }
    for (const a of x.relink || []) { const t = repo.get("tree", a.tree), ph = new Set(live(t?.photos).map(p => p.id)), o = live(t?.fruitObs).find(o => o.id === a.obs);
      if (!o || !ph.has(a.photo) || ph.has(o.photo)) skip.push(`${a.name}: odkaz pozorování ${a.obs} není třeba opravit`); else T(a.tree).link.set(a.obs, a.photo); }
    const n = f => [...by.values()].reduce((s, v) => s + f(v), 0);
    skip.forEach(s => console.warn("  ! " + s));
    console.log(`${DRY ? "(zkouška) " : ""}nová měření ${n(v => v.add.length)}, doplněné plody ${n(v => v.fill.size)}, opravené odkazy ${n(v => v.link.size)}, stromů ${by.size}, přeskočeno ${skip.length}`);
    if (DRY) return;
    if (by.size) { const bak = `imports/zaloha-mereni-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}`; fs.cpSync(`${CATALOG}/stromy`, `${bak}/stromy`, { recursive: true, errorOnExist: true, force: false }); console.log("Záloha:", bak); }
    for (const [id, v] of by) await repo.update("tree", id, r => ({ fruitObs: [...live(r.fruitObs).map(o => ({ ...o, ...(v.fill.has(o.id) ? { auto: v.fill.get(o.id) } : {}), ...(v.link.has(o.id) ? { photo: v.link.get(o.id) } : {}) })), ...v.add] }), "automatické měření plodů");
    for (const p of [...x.add, ...x.fill, ...x.check].map(a => a.photo).concat(x.none, x.done || [])) state[p] = x.version;
    fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(state));
  }

  function pool(files, redo = []) { return new Promise(done => { const R = []; let next = 0, left = files.length; if (!left) return done(R);
    const ws = Array.from({ length: Math.min(files.length, Math.max(1, os.cpus().length - 4)) }, () => { const w = new Worker(new URL(import.meta.url)), go = () => { if (next < files.length) { w.postMessage({ i: next, redo: redo[next], file: files[next++] }); } };
      w.on("message", ({ i, r }) => { R[i] = r; if (!--left) { ws.forEach(w => w.terminate()); done(R); } else go(); });
      go(); return w; }); }); }
}
