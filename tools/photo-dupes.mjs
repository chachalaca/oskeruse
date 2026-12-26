#!/usr/bin/env node
// Odstranění stejných a skoro stejných snímků u jednoho stromu (tatáž fotka víckrát nebo snímky těsně po sobě). Zůstane vybraná fotka.
//   --from: [{ tree, keep, drop: [id fotky], set: { caption, date, gps, author } }]  (připravené po prohlédnutí; imports/, není v gitu)
//
//   node tools/photo-dupes.mjs --catalog data --from imports/stejne-fotky.json --dry-run   návrh, nic nezapíše
//   node tools/photo-dupes.mjs --catalog data --from imports/stejne-fotky.json             záloha záznamů i odebraných souborů a zápis
//
// Hlavní fotka a odkazy z pozorování se přepojí na ponechanou fotku. Odebrané soubory se nejdřív zkopírují do imports/.
import fs from "node:fs";
import path from "node:path";
import { NodeDir } from "./nodefs.mjs";
import { Repo } from "../src/core/repo.js";
import { live } from "../src/core/model.js";

const args = process.argv.slice(2), opt = k => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : null; };
const CATALOG = opt("catalog") || "data", FROM = opt("from"), DRY = args.includes("--dry-run");
if (!FROM) { console.error("Chybí --from soubor.json"); process.exit(1); }
const repo = new Repo(new NodeDir(CATALOG));
if (!(await repo.readMarker())) { console.error(`${CATALOG} není složka katalogu.`); process.exit(1); }
await repo.scan();
const plan = [], skip = [];
for (const x of JSON.parse(fs.readFileSync(FROM, "utf8"))) {
  const r = repo.get("tree", x.tree), ph = new Map(live(r?.photos).map(p => [p.id, p])), all = [x.keep, ...x.drop];
  if (!r || !all.every(id => ph.has(id) && fs.existsSync(path.join(CATALOG, ph.get(id).file))) || x.drop.includes(x.keep) || new Set(all.map(id => ph.get(id).kind)).size > 1) skip.push(`${r?.short || x.tree}: ${x.keep} – záznam se změnil nebo soubor chybí`);
  else plan.push({ ...x, r, ph });
}
let bytes = 0;
const filesOf = p => [p.file, p.thumb].filter(Boolean);
for (const { r, ph, keep, drop, set } of plan) {
  const k = ph.get(keep), d = drop.map(id => ph.get(id)); for (const p of d) for (const f of filesOf(p)) try { bytes += fs.statSync(path.join(CATALOG, f)).size; } catch {}
  console.log(`${String(r.inv ?? "–").padStart(4)} ${r.short} · ${k.kind} · zůstane ${keep} ${k.w}×${k.h}, odebrat ${d.map(p => `${p.id} ${p.w}×${p.h}`).join(", ")}`);
  for (const [f, v] of Object.entries(set || {})) console.log(`       ${f}: ${JSON.stringify(k[f] ?? null)} → ${JSON.stringify(v)}`);
}
console.log(`\nOdebrat ${plan.reduce((a, p) => a + p.drop.length, 0)} fotek u ${new Set(plan.map(p => p.tree)).size} stromů (${(bytes / 1048576).toFixed(0)} MB) · přeskočeno ${skip.length}${skip.length ? "\n  " + skip.join("\n  ") : ""}`);
if (DRY) { console.log("--dry-run: nic se nezapsalo."); process.exit(0); }
if (!plan.length) process.exit(0);
const bak = `imports/zaloha-stejne-fotky-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}`;
fs.cpSync(`${CATALOG}/stromy`, `${bak}/stromy`, { recursive: true, errorOnExist: true, force: false });
for (const { ph, drop } of plan) for (const id of drop) for (const f of filesOf(ph.get(id))) if (fs.existsSync(path.join(CATALOG, f))) { fs.mkdirSync(path.join(bak, path.dirname(f)), { recursive: true }); fs.copyFileSync(path.join(CATALOG, f), path.join(bak, f)); }
console.log("Záloha:", bak);
let n = 0;
for (const { r, ph, keep, drop, set } of plan) {
  const D = new Set(drop), re = o => D.has(o.photo) ? { ...o, photo: keep } : o;
  await repo.update("tree", r.id, c => ({
    photos: live(c.photos).filter(p => !D.has(p.id)).map(p => p.id === keep ? { ...p, ...set } : p),
    ...(D.has(c.mainPhoto) ? { mainPhoto: keep } : {}),
    ...Object.fromEntries(["measurements", "fruitObs", "obs"].filter(k => live(c[k]).some(o => D.has(o.photo))).map(k => [k, live(c[k]).map(re)])),
  }), "odstranění stejných fotek");
  for (const id of drop) for (const f of filesOf(ph.get(id))) await repo.removePhotoFile(f);
  n += drop.length;
}
console.log(`Odebráno ${n} fotek.`);
