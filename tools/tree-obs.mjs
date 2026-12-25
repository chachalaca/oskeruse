#!/usr/bin/env node
// Převod pevných hodnot na pozorování (kolekce obs) a úklid kategorií:
//  · výška stromu (height) a nasazení koruny (crown) → pozorování bez data, pevné pole se vyprázdní
//  · „neplodí“ v poznámce → pozorování „bez plodů“ (rok, pokud je v poznámce u slova uveden, jinak bez data)
//  · kategorie „pojmenovaná“ se odebere
//
//   node tools/tree-obs.mjs --catalog data --dry-run     návrh: počty a stromy, nic nezapíše
//   node tools/tree-obs.mjs --catalog data               zápis přes repo (historie změn); předtím záloha stromy/ do imports/
import fs from "node:fs";
import { NodeDir } from "./nodefs.mjs";
import { Repo } from "../src/core/repo.js";
import { live, treeObsFrom } from "../src/core/model.js";
import { fruitTraits } from "../src/core/fruit.js";

const args = process.argv.slice(2), opt = k => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : null; };
const CATALOG = opt("catalog") || "data", DRY = args.includes("--dry-run");
const repo = new Repo(new NodeDir(CATALOG));
if (!(await repo.readMarker())) { console.error(`${CATALOG} není složka katalogu.`); process.exit(1); }
await repo.scan();

const NOTE = "převedeno z pevné hodnoty";
// rok u zmínky o neplodnosti: ze stejné části poznámky (oddělené , ; . |), např. „v roce 2022 jen malé zaschlé plody“
function noFruitClause(note) {
  const cl = String(note || "").split(/[,;.|]/).map(x => x.trim()).find(x => fruitTraits(x, null).yield.includes("neplodí / bez plodů"));
  const y = cl && (cl.match(/\b(19|20)\d{2}\b/) || [])[0];
  return { cl: cl || "", y: y || null };
}
const plan = [];
for (const rec of repo.list("tree")) {
  const obs = live(rec.obs), add = [], patch = {}, why = [];
  // pevné pole se vyprázdní jen tehdy, když z něj vzniklo platné pozorování
  for (const [k, f, l] of [["height", "height", "výška"], ["crown", "crown", "koruna"]]) if (rec[f] != null) {
    const o = treeObsFrom({ kind: k, value: rec[f], note: NOTE });
    if (o) { add.push(o); patch[f] = null; why.push(`${l} ${rec[f]} m`); } else console.warn(`  ${rec.inv ?? "?"} ${rec.short}: ${l} „${rec[f]}“ neplatná, pole zůstává`);
  }
  if (!obs.some(o => o.kind === "nofruit") && fruitTraits(rec.note, rec.ripening).yield.includes("neplodí / bez plodů")) {
    const { cl, y } = noFruitClause(rec.note);
    add.push(treeObsFrom({ kind: "nofruit", date: y, note: "z poznámky" })); why.push(`bez plodů ${y || "(bez data)"}: „${cl}“`);
  }
  if ((rec.status || []).includes("pojmenovaná")) { patch.status = rec.status.filter(s => s !== "pojmenovaná"); why.push("− pojmenovaná"); }
  if (add.length) patch.obs = [...obs, ...add];
  if (Object.keys(patch).length) plan.push({ rec, patch, why });
}
const n = k => plan.filter(p => p.why.some(w => w.startsWith(k))).length;
console.log(`Stromů ke změně: ${plan.length} · výška ${n("výška")} · koruna ${n("koruna")} · bez plodů ${n("bez plodů")} · odebrat „pojmenovaná“ ${n("−")}`);
for (const { rec, why } of plan.filter(p => p.why.some(w => w.startsWith("bez plodů")))) console.log(`  ${String(rec.inv ?? "?").padStart(4)} ${rec.short}: ${why.filter(w => w.startsWith("bez plodů")).join("; ")}`);
if (DRY) { console.log("\n--dry-run: nic se nezapsalo."); process.exit(0); }
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-"), bak = `imports/zaloha-stromy-${stamp}`;
fs.cpSync(`${CATALOG}/stromy`, bak, { recursive: true }); console.log("Záloha:", bak);
let k = 0; for (const { rec, patch } of plan) { await repo.update("tree", rec.id, () => patch, "pozorování místo pevných hodnot"); k++; }
console.log(`Zapsáno ${k} stromů.`);
