#!/usr/bin/env node
// Ohrožení stromů převzaté z poznámek → pozorování kind "threat" (viz src/core/threat.js).
// Poznámky se neposuzují podle slov („dub prosychá“ není o oskeruši), hodnocení je připravené v souboru po přečtení:
//   [{ id, inv, health, ext, causes, date, guess, source: poznámka, ze které vzniklo }]  (imports/, není v gitu)
//
//   node tools/threat-notes.mjs --catalog data --from imports/ohrozeni-z-poznamek.json --dry-run   návrh, nic nezapíše
//   node tools/threat-notes.mjs --catalog data --from imports/ohrozeni-z-poznamek.json             záloha do imports/ a zápis přes repo
//
// Přeskočí stromy, které už hodnocení mají, jsou zaniklé nebo se jim poznámka mezitím změnila. Poznámky nemění.
import fs from "node:fs";
import { NodeDir } from "./nodefs.mjs";
import { Repo } from "../src/core/repo.js";
import { live, newId } from "../src/core/model.js";
import { threatObsFrom, threatText } from "../src/core/threat.js";

const args = process.argv.slice(2), opt = k => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : null; };
const CATALOG = opt("catalog") || "data", FROM = opt("from"), DRY = args.includes("--dry-run");
if (!FROM) { console.error("Chybí --from soubor.json"); process.exit(1); }
const repo = new Repo(new NodeDir(CATALOG));
if (!(await repo.readMarker())) { console.error(`${CATALOG} není složka katalogu.`); process.exit(1); }
await repo.scan();
const byId = new Map(repo.list("tree").map(t => [t.id, t])), plan = [], skip = [];
const blocked = (r, x) => !r ? "strom nenalezen" : r.archived || (r.status || []).includes("zaniklá") ? "zaniklý nebo vyřazený" : live(r.obs).some(o => o.kind === "threat") ? "už má hodnocení" : (r.note || "") !== x.source ? "poznámka se změnila" : null;
for (const x of JSON.parse(fs.readFileSync(FROM, "utf8"))) {
  const rec = byId.get(x.id), why = blocked(rec, x);
  const o = !why && threatObsFrom({ ...x, author: null, note: x.guess ? "Stupeň je odhad." : null }, newId(8));
  if (why || !o) skip.push(`${x.inv}: ${why || "neplatné hodnocení"}`); else plan.push({ x, rec, o });
}
for (const { x, rec, o } of plan) console.log(`${String(x.inv).padStart(4)} ${rec.short} · ${o.date || "bez data"} · ${threatText(o)}${x.guess ? " (odhad)" : ""}\n       „${x.source.replace(/\s+/g, " ").slice(0, 160)}“`);
console.log(`\nHodnocení k zápisu: ${plan.length} (z toho odhad ${plan.filter(p => p.x.guess).length}) · přeskočeno ${skip.length}${skip.length ? "\n  " + skip.join("\n  ") : ""}`);
if (DRY) { console.log("--dry-run: nic se nezapsalo."); process.exit(0); }
if (!plan.length) process.exit(0);
const bak = `imports/zaloha-stromy-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}`;
fs.cpSync(`${CATALOG}/stromy`, bak, { recursive: true, errorOnExist: true, force: false }); console.log("Záloha:", bak);
let n = 0;
for (const { x, rec, o } of plan) { let ok = false; await repo.update("tree", rec.id, r => { ok = !blocked(r, x); return ok ? { obs: [...(r.obs || []), o] } : {}; }, "ohrožení převzaté z poznámky"); if (ok) n++; }
console.log(`Zapsáno ${n} stromů.`);
