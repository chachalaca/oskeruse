#!/usr/bin/env node
// Vlastnosti plodů z poznámek → pole stromu rec.fruit (tvar, zbarvení, pěkné plody, množství semen, chuť).
// Doplní jen stromy, které pole ještě nemají; ručně zadané hodnoty nepřepisuje.
//
//   node tools/fruit-props.mjs --catalog data --dry-run     návrh: počty a stromy ke kontrole, nic nezapíše
//   node tools/fruit-props.mjs --catalog data               zápis přes repo (historie změn); předtím záloha stromy/ do imports/
import fs from "node:fs";
import { NodeDir } from "./nodefs.mjs";
import { Repo } from "../src/core/repo.js";
import { fruitPropsFromNote, FRUIT_PROPS } from "../src/core/fruit.js";

const args = process.argv.slice(2), opt = k => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : null; };
const CATALOG = opt("catalog") || "data", DRY = args.includes("--dry-run");
const repo = new Repo(new NodeDir(CATALOG));
if (!(await repo.readMarker())) { console.error(`${CATALOG} není složka katalogu.`); process.exit(1); }
await repo.scan();

const plan = [], amb = [], skip = [];
for (const rec of repo.list("tree")) {
  const { fruit, ambiguous } = fruitPropsFromNote(rec.note, rec.ripening);
  if (!fruit) continue;
  if (rec.fruit) { skip.push(rec); continue; }
  plan.push({ rec, fruit }); if (ambiguous.length) amb.push({ rec, ambiguous, fruit });
}
const cnt = {}; for (const { fruit } of plan) for (const k of Object.keys(FRUIT_PROPS)) for (const v of [].concat(fruit[k] ?? [])) if (v !== null && v !== false) { const key = `${FRUIT_PROPS[k].label}: ${v === true ? "ano" : v}`; cnt[key] = (cnt[key] || 0) + 1; }
console.log(`Stromů s vlastnostmi plodů v poznámce: ${plan.length + skip.length}; k doplnění ${plan.length}, už vyplněno (nemění se) ${skip.length}.`);
for (const [k, n] of Object.entries(cnt).sort()) console.log(`  ${k.padEnd(48)} ${n}`);
if (amb.length) { console.log(`\nKe kontrole (víc možností – použita první):`); for (const { rec, ambiguous, fruit } of amb) console.log(`  ${rec.inv ?? "?"} ${rec.short}: ${ambiguous.join("; ")} → ${fruit.shape}`); }
const tasteEtc = plan.filter(({ fruit }) => fruit.taste || fruit.seeds);
if (tasteEtc.length) { console.log(`\nChuť a semena (řídké údaje):`); for (const { rec, fruit } of tasteEtc) console.log(`  ${rec.inv ?? "?"} ${rec.short}: ${[fruit.taste && "chuť " + fruit.taste, fruit.seeds && "semena " + fruit.seeds].filter(Boolean).join(", ")}`); }
if (DRY) { console.log("\n--dry-run: nic se nezapsalo."); process.exit(0); }
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-"), bak = `imports/zaloha-stromy-${stamp}`;
fs.cpSync(`${CATALOG}/stromy`, bak, { recursive: true }); console.log("Záloha:", bak);
let n = 0; for (const { rec, fruit } of plan) { await repo.update("tree", rec.id, () => ({ fruit }), "vlastnosti plodů z poznámky"); n++; }
console.log(`Zapsáno ${n} stromů.`);
