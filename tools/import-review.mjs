#!/usr/bin/env node
// Přidá do katalogu položky „Ke kontrole“ – nejisté nebo nepřiřazené věci z importů (fotky bez jistého stromu,
// otázky k údajům). V aplikaci je najdete v záložce Kontrola dat, kde je lze jedním kliknutím přiřadit ke stromu.
//
//   node tools/import-review.mjs --catalog data --list ke-kontrole.csv --photos-root imports [--dry-run]
//
// CSV se středníky, sloupce:
//   soubor     cesta k fotce relativně k --photos-root (prázdné = otázka bez fotky)
//   druh       plody | strom (jako co se fotka uloží po přiřazení; výchozí plody)
//   nadpis     krátký popis („Holý vrch sestry – lepší“)
//   popis      proč je to nejisté, co je potřeba rozhodnout
//   kandidati  inv. č. nebo id stromů oddělené čárkou (nabídnou se jako tlačítka)
//   autor, datum, zdroj   volitelné
// Fotky se převedou na WebP (jako tools/import-photos.mjs) do foto/_ke-kontrole/, seznam je v souboru
// ke-kontrole.json ve složce katalogu. Opakované spuštění nic nezdvojí (id je odvozené z obsahu / textu).
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { NodeDir } from "./nodefs.mjs";
import { Repo } from "../src/core/repo.js";
const DISPLAY = { px: 2048, q: 75 }, THUMB = { px: 400, q: 70 }; // stejně jako tools/import-photos.mjs

export const REVIEW_FILE = "ke-kontrole.json", REVIEW_DIR = "_ke-kontrole";
const run = promisify(execFile);
const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : null; };
const CATALOG = opt("catalog") || "data", LIST = opt("list"), ROOT = opt("photos-root") || ".", DRY = args.includes("--dry-run");
const B32 = "abcdefghijkmnpqrstuvwxyz23456789";
const stableId = (s, n = 10) => [...crypto.createHash("sha1").update(s).digest()].slice(0, n).map(b => B32[b % 32]).join("");

function parseCSV(txt) {
  const rows = [], s = txt.replace(/^\uFEFF/, ""); let row = [], f = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ";") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(f); f = ""; if (row.some(x => x)) rows.push(row); row = []; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [h, ...rest] = rows; return rest.map(r => Object.fromEntries(h.map((k, i) => [k.trim(), (r[i] ?? "").trim()])));
}
// najde soubor i když se liší normalizace Unicode (macOS ukládá názvy v NFD)
async function findFile(rel) {
  let dir = path.resolve(ROOT);
  for (const part of rel.split("/")) {
    const names = await fs.readdir(dir); const hit = names.find(n => n.normalize("NFC") === part.normalize("NFC"));
    if (!hit) return null; dir = path.join(dir, hit);
  }
  return dir;
}

async function main() {
  if (!LIST) throw new Error("Chybí --list");
  const repo = new Repo(new NodeDir(CATALOG));
  if (!(await repo.readMarker())) throw new Error(`${CATALOG} není složka katalogu.`);
  await repo.scan();
  const trees = repo.list("tree").filter(t => !t.archived), byInv = new Map(trees.map(t => [String(t.inv ?? "").trim(), t])), byId = new Map(trees.map(t => [t.id, t]));
  const doc = (await repo.readAux(REVIEW_FILE)) || { about: "Nejisté a nepřiřazené položky z importů – rozhoduje se v záložce Kontrola dat.", items: [] };
  const have = new Set(doc.items.map(i => i.id));
  const rows = parseCSV(await fs.readFile(LIST, "utf8"));
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "osk-review-")); let added = 0; const warn = [];
  for (const r of rows) {
    const cands = (r.kandidati || "").split(",").map(x => x.trim()).filter(Boolean).map(x => byId.get(x) || byInv.get(x)).filter(Boolean).map(t => t.id);
    const missingC = (r.kandidati || "").split(",").map(x => x.trim()).filter(x => x && !byId.get(x) && !byInv.get(x));
    if (missingC.length) warn.push(`${r.nadpis}: kandidát ${missingC.join(", ")} není v katalogu`);
    let item = { kind: r.druh === "strom" ? "tree" : r.druh === "semena" ? "seed" : "fruit", title: r.nadpis || r.soubor, hint: r.popis || null, candidates: cands,
      author: r.autor || null, date: /^\d{4}(-\d\d-\d\d)?$/.test(r.datum || "") ? r.datum : null, source: r.zdroj || null, created: new Date().toISOString(), resolved: null };
    if (r.soubor) {
      const src = await findFile(r.soubor); if (!src) { warn.push(`${r.soubor}: soubor nenalezen`); continue; }
      const hash = crypto.createHash("sha1").update(await fs.readFile(src)).digest("hex");
      const id = stableId("review|" + hash); if (have.has(id)) continue;
      item = { id, ...item, original: path.basename(r.soubor), file: `foto/${REVIEW_DIR}/${id}.webp`, thumb: `foto/${REVIEW_DIR}/${id}.t.webp` };
      if (!DRY) {
        const base = path.join(tmp, id);
        await run("magick", [src + "[0]", "-auto-orient", "-strip", "-resize", `${DISPLAY.px}x${DISPLAY.px}>`, "-quality", String(DISPLAY.q), "-define", "webp:method=6", base + ".webp"]);
        await run("magick", [base + ".webp", "-thumbnail", `${THUMB.px}x${THUMB.px}>`, "-quality", String(THUMB.q), base + ".t.webp"]);
        const { stdout } = await run("magick", ["identify", "-format", "%w %h|%[EXIF:DateTimeOriginal]", base + ".webp"]).catch(() => ({ stdout: "" }));
        const [wh] = stdout.split("|"); const [w, h] = wh.split(" ").map(Number); item.w = w || null; item.h = h || null;
        if (!item.date) { const { stdout: dt } = await run("magick", ["identify", "-format", "%[EXIF:DateTimeOriginal]", src + "[0]"]).catch(() => ({ stdout: "" })); if (/^\d{4}:\d\d:\d\d/.test(dt)) item.date = dt.slice(0, 10).replace(/:/g, "-"); }
        await repo.writePhoto(REVIEW_DIR, id + ".webp", new Blob([await fs.readFile(base + ".webp")]));
        await repo.writePhoto(REVIEW_DIR, id + ".t.webp", new Blob([await fs.readFile(base + ".t.webp")]));
      }
    } else {
      const id = stableId("review-note|" + (r.nadpis || "") + "|" + (r.popis || "")); if (have.has(id)) continue;
      item = { id, ...item };
    }
    doc.items.push(item); have.add(item.id); added++;
    console.log(`  + ${item.title}${item.file ? " [foto]" : ""} · kandidáti: ${cands.map(id => byId.get(id).inv ?? id).join(", ") || "–"}`);
  }
  await fs.rm(tmp, { recursive: true, force: true });
  warn.forEach(w => console.warn("  ! " + w));
  if (!DRY && added) await repo.writeAux(REVIEW_FILE, doc);
  console.log(`${DRY ? "(zkouška) " : ""}přidáno ${added} položek, celkem ${doc.items.length}, upozornění ${warn.length}.`);
}
main().catch(e => { console.error("Chyba:", e.message); process.exit(1); });
