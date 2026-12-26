#!/usr/bin/env node
// Hlavní fotky stromů (velká v Přehledu) vybrané po prohlédnutí všech fotek → pole mainPhoto.
//   --from: [{ id: strom, photo: id fotky }]  (imports/, není v gitu)
//
//   node tools/main-photos.mjs --catalog data --from imports/hlavni-fotky.json --dry-run   návrh, nic nezapíše
//   node tools/main-photos.mjs --catalog data --from imports/hlavni-fotky.json             záloha do imports/ a zápis přes repo
//
// Přeskočí stromy, které už hlavní fotku vybranou mají, a fotky, které mezitím zmizely nebo nejsou fotkou stromu.
import fs from "node:fs";
import { NodeDir } from "./nodefs.mjs";
import { Repo } from "../src/core/repo.js";
import { live, isTreePhoto, mainPhotoOf } from "../src/core/model.js";

const args = process.argv.slice(2), opt = k => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : null; };
const CATALOG = opt("catalog") || "data", FROM = opt("from"), DRY = args.includes("--dry-run");
if (!FROM) { console.error("Chybí --from soubor.json"); process.exit(1); }
const repo = new Repo(new NodeDir(CATALOG));
if (!(await repo.readMarker())) { console.error(`${CATALOG} není složka katalogu.`); process.exit(1); }
await repo.scan();
const byId = new Map(repo.list("tree").map(t => [t.id, t])), plan = [], skip = [];
const blocked = (r, x) => !r ? "strom nenalezen" : r.mainPhoto ? "už má vybranou hlavní fotku" : !live(r.photos).some(p => p.id === x.photo && isTreePhoto(p)) ? "fotka u stromu není" : null;
for (const x of JSON.parse(fs.readFileSync(FROM, "utf8"))) {
  const rec = byId.get(x.id), why = blocked(rec, x);
  if (why) skip.push(`${rec ? `${rec.inv ?? "–"} ${rec.short}` : x.id}: ${why}`); else plan.push({ x, rec, same: mainPhotoOf(rec).id === x.photo });
}
for (const { x, rec, same } of plan) console.log(`${String(rec.inv ?? "–").padStart(4)} ${rec.short} · ${x.photo}${same ? " (velká už teď)" : ""}`);
console.log(`\nHlavní fotky k zápisu: ${plan.length} (velká fotka se změní u ${plan.filter(p => !p.same).length}) · přeskočeno ${skip.length}${skip.length ? "\n  " + skip.join("\n  ") : ""}`);
if (DRY) { console.log("--dry-run: nic se nezapsalo."); process.exit(0); }
if (!plan.length) process.exit(0);
const bak = `imports/zaloha-stromy-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}`;
fs.cpSync(`${CATALOG}/stromy`, bak, { recursive: true, errorOnExist: true, force: false }); console.log("Záloha:", bak);
let n = 0;
for (const { x, rec } of plan) { let ok = false; await repo.update("tree", rec.id, r => { ok = !blocked(r, x); return ok ? { mainPhoto: x.photo } : {}; }, "výběr hlavních fotek"); if (ok) n++; }
console.log(`Zapsáno ${n} stromů.`);
