#!/usr/bin/env node
// Přidá stromům pozorování plodů (hmotnost, rozměry, cukernatost) z tabulky.
//
//   node tools/import-fruitobs.mjs --catalog data --list pozorovani.csv [--dry-run]
//
// CSV se středníky, sloupce (prázdné = neuvedeno):
//   strom        inv. č. nebo id stromu; více stromů oddělených čárkou (plody několika stromů dohromady)
//   datum        2026-09-20 nebo jen rok 2025
//   autor, poznamka
//   hmotnost_g   celková hmotnost vážených plodů      pocet_vazenych   počet vážených plodů
//   sirka_cm     průměrná šířka plodu                  delka_cm         průměrná délka
//   pocet_merenych   počet měřených plodů              cukr_bx          cukernatost ve °Bx
//   foto         původní název souboru fotky – pokud ji strom má, pozorování na ni odkáže
// Opakované spuštění nic nezdvojí (přeskočí pozorování se stejným datem a hodnotami).
import fs from "node:fs/promises";
import crypto from "node:crypto";
import { NodeDir } from "./nodefs.mjs";
import { Repo } from "../src/core/repo.js";
import { live, fruitObsFrom } from "../src/core/model.js";

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : null; };
const CATALOG = opt("catalog") || "data", LIST = opt("list"), DRY = args.includes("--dry-run");
if (!LIST) { console.error("Chybí --list"); process.exit(1); }
function parseCSV(txt) {
  const rows = [], s = txt.replace(/^﻿/, ""); let row = [], f = "", q = false;
  for (let i = 0; i < s.length; i++) { const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ";") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(f); f = ""; if (row.some(x => x)) rows.push(row); row = []; } else f += c; }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [h, ...rest] = rows; return rest.map(r => Object.fromEntries(h.map((k, i) => [k.trim(), (r[i] ?? "").trim()])));
}
const num = v => v === "" || v == null ? null : +String(v).replace(",", ".");
const repo = new Repo(new NodeDir(CATALOG));
if (!(await repo.readMarker())) { console.error(`${CATALOG} není složka katalogu.`); process.exit(1); }
await repo.scan();
const trees = repo.list("tree").filter(t => !t.archived), byId = new Map(trees.map(t => [t.id, t])), byInv = new Map(trees.map(t => [String(t.inv ?? "").trim(), t]));
const add = new Map(); let n = 0; const warn = [];
for (const r of parseCSV(await fs.readFile(LIST, "utf8"))) {
  const ts = (r.strom || "").split(",").map(x => x.trim()).filter(Boolean).map(x => byId.get(x) || byInv.get(x));
  if (!ts.length || ts.some(t => !t)) { warn.push(`strom „${r.strom}“ není v katalogu`); continue; }
  for (const t of ts) {
    const photo = r.foto ? live(t.photos).find(p => (p.original || "").normalize("NFC") === r.foto.normalize("NFC"))?.id || null : null;
    if (r.foto && !photo) warn.push(`${t.inv}: fotka „${r.foto}“ u stromu není`);
    const id = crypto.createHash("sha1").update(["fobs", t.id, r.datum, r.foto, r.hmotnost_g, r.sirka_cm, r.cukr_bx].join("|")).digest("hex").slice(0, 8);
    const o = fruitObsFrom({ date: r.datum || null, author: r.autor || null, weightTotal: num(r.hmotnost_g), weightN: num(r.pocet_vazenych), width: num(r.sirka_cm), length: num(r.delka_cm),
      sizeN: num(r.pocet_merenych), sugar: r.cukr_bx || null, note: [r.poznamka, ts.length > 1 ? "plody více stromů dohromady" : ""].filter(Boolean).join("; ") || null, photo }, id);
    if (!o) { warn.push(`${t.inv}: řádek bez hodnot`); continue; }
    const eq = (a, b) => (a ?? null) === (b ?? null);
    const same = x => x.id === id || (eq(x.date, o.date) && eq(x.weightTotal, o.weightTotal) && eq(x.width, o.width) && eq(x.length, o.length) && eq(x.sugar, o.sugar));
    if (live(t.fruitObs).some(same)) continue;
    (add.get(t.id) || add.set(t.id, []).get(t.id)).push(o); n++;
    console.log(`  ${String(t.inv).padEnd(6)} ${o.date ?? "?"}  ${o.weight != null ? o.weight + " g" : ""} ${o.width != null ? o.width + "×" + (o.length ?? "?") + " cm" : ""} ${o.sugar != null ? o.sugar + " °Bx" : ""}`);
  }
}
warn.forEach(w => console.warn("  ! " + w));
if (!DRY) for (const [id, xs] of add) await repo.update("tree", id, r => ({ fruitObs: [...live(r.fruitObs), ...xs] }), "import pozorování plodů");
console.log(`${DRY ? "(zkouška) " : ""}pozorování: ${n}, stromů: ${add.size}, upozornění: ${warn.length}`);
