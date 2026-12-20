#!/usr/bin/env node
// Přidá fotky stromů ze složky do existujícího katalogu.
//
//   node tools/import-photos.mjs --catalog data --photos imports/Očíslované [--dry-run]
//
// Strom se pozná podle inv. č. na začátku názvu souboru („107 Dolní Nezly (2).JPG“).
// Více čísel na začátku („98,99,100 …“) = fotka patří ke všem těmto stromům.
// Inv. č. skupiny („396“ u stromů „396 A“ … „396 D“) = fotka patří ke všem stromům skupiny.
//
//   node tools/import-photos.mjs --catalog data --photos "imports/WhatsApp …" --map fotky-plodu-stromy.csv [--min střední]
//
// S --map se strom nebere z názvu souboru, ale z tabulky (CSV se středníky, sloupce soubor, strom_id, druh,
// jistota, autor, datum, zprava). Importují se řádky s jistotou „vysoká“ (a se --min střední i „střední“);
// druh „strom“ → fotka stromu, ostatní („plody“, „srovnání“) → fotka plodů. Popis = zpráva z chatu.
// --kind fruit / seed → fotky se uloží jako fotky plodů / semen (výchozí je fotka stromu); v tabulce druh „semena“.
// Fotky se převedou na WebP (max. 2048 px, q75 a náhled 400 px, q70) pomocí ImageMagick.
// Opakované spuštění nic nezdvojí: id fotky je odvozené z obsahu souboru, stejné soubory se přeskočí.
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { NodeDir } from "./nodefs.mjs";
import { Repo } from "../src/core/repo.js";
import { live } from "../src/core/model.js";

export const DISPLAY = { px: 2048, q: 75 }, THUMB = { px: 400, q: 70 };
const run = promisify(execFile);
const WHO = "import fotek";
const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : null; };
const home = p => p && p.replace(/^~(?=\/)/, os.homedir());
const CATALOG = home(opt("catalog") || "data"), PHOTOS = home(opt("photos")), DRY = args.includes("--dry-run");
const MAP = home(opt("map")), MIN = opt("min") || "vysoká", KIND = opt("kind") || "tree";
if (!["tree", "fruit", "seed"].includes(KIND)) throw new Error("--kind musí být tree, fruit nebo seed");
const CONF = { "vysoká": 3, "střední": 2, "nízká": 1 };

// jednoduché CSV (středníky, uvozovky "" uvnitř polí, volitelný BOM)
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
  const [h, ...rest] = rows; return rest.map(r => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ""])));
}

const B32 = "abcdefghijkmnpqrstuvwxyz23456789";
const stableId = (s, n = 8) => [...crypto.createHash("sha1").update(s).digest()].slice(0, n).map(b => B32[b % 32]).join("");

// "100, 98 Dlouhý vrch.JPG (2).JPG" → { nums: ["100","98"], caption: "Dlouhý vrch" }
function parseName(f) {
  let s = f.normalize("NFC").replace(/(\.(jpe?g|png|webp|cr2|heic))+(\s*\(\d+\))?(\.(jpe?g|png|webp|cr2|heic))?$/i, "");
  // číslo, za kterým následuje „.číslo“, je datum („60, 26.9.“), čtyřmístné 1900–2100 je rok („22, 2025“) – nejsou to inv. č.
  const isYear = n => n.length === 4 && +n >= 1900 && +n <= 2100;
  const m = s.match(/^\s*(\d+(?![\d.]\d))((?:\s*[,+]\s*\d+(?![\d]|\s*\.\s*\d))*)(.*)$/); if (!m || isYear(m[1])) return null;
  const nums = [m[1], ...m[2].split(/\s*[,+]\s*/).filter(Boolean)].filter(n => !isYear(n));
  const rest = m[2].split(/\s*[,+]\s*/).filter(n => n && isYear(n)).join(", ");
  m[2] = (rest ? ", " + rest : "") + m[3];
  const caption = m[2].replace(/\s*\(\d+\)/g, "").replace(/\.(jpe?g)/gi, "").replace(/^\s*oskeruše\b[,\s]*/i, "").replace(/^[,\-–\s]+|[,\-–\s]+$/g, "").replace(/\s+/g, " ").trim();
  return { nums, caption: caption || null };
}
// EXIF GPS "50/1, 29/1, 1234/100" → stupně
const dms = v => { const p = (v || "").split(",").map(x => { const [a, b] = x.trim().split("/").map(Number); return b ? a / b : a; }); return p.length === 3 && p.every(Number.isFinite) ? p[0] + p[1] / 60 + p[2] / 3600 : null; };

async function main() {
  if (!PHOTOS) throw new Error("Chybí --photos");
  const repo = new Repo(new NodeDir(CATALOG));
  if (!(await repo.readMarker())) throw new Error(`${CATALOG} není složka katalogu.`);
  await repo.scan();
  const trees = repo.list("tree").filter(t => !t.archived);
  const byInv = new Map(), byGroup = new Map();
  for (const t of trees) {
    if (t.inv == null) continue; const k = String(t.inv).trim();
    (byInv.get(k) || byInv.set(k, []).get(k)).push(t);
    const g = k.match(/^(\d+)\s+\S/); if (g) (byGroup.get(g[1]) || byGroup.set(g[1], []).get(g[1])).push(t);
  }
  const treesFor = n => byInv.get(n) || byGroup.get(n) || [];

  /* ---------- přiřazení souborů ke stromům ---------- */
  const files = (await fs.readdir(PHOTOS)).filter(f => /\.(jpe?g|png|webp|cr2)$/i.test(f) && !f.startsWith(".")).sort((a, b) => a.localeCompare(b, "cs", { numeric: true }));
  const jobs = [], skipped = [];
  if (MAP) {
    const byId = new Map(trees.map(t => [t.id, t])), have = new Map(files.map(f => [f.normalize("NFC"), f])); // macOS: názvy mohou být v NFD
    for (const r of parseCSV(await fs.readFile(MAP, "utf8"))) {
      if (!CONF[r.jistota] || CONF[r.jistota] < CONF[MIN]) continue;
      const real = have.get((r.soubor || "").normalize("NFC")); if (!real) { skipped.push(`${r.soubor}: soubor chybí`); continue; }
      const ts = r.strom_id.split(/\s+/).filter(Boolean).map(id => byId.get(id));
      if (ts.some(t => !t)) { skipped.push(`${r.soubor}: strom ${r.strom_id} není v katalogu`); continue; }
      jobs.push({ src: path.join(PHOTOS, real), name: r.soubor, trees: ts, kind: r.druh === "strom" ? "tree" : r.druh === "semena" ? "seed" : "fruit",
        caption: (r.druh === "srovnání" ? "Srovnání plodů: " + r.strom + (r.zprava ? " – " + r.zprava : "") : r.zprava) || null,
        author: r.autor || null, date: /^\d{4}-\d\d-\d\d$/.test(r.datum) ? r.datum : null });
    }
  }
  for (const f of MAP ? [] : files) {
    const p = parseName(f); if (!p) { skipped.push(`${f}: chybí inv. č. na začátku názvu`); continue; }
    const ts = [...new Map(p.nums.flatMap(treesFor).map(t => [t.id, t])).values()];
    const unknown = p.nums.filter(n => !treesFor(n).length);
    if (unknown.length) skipped.push(`${f}: inv. č. ${unknown.join(", ")} není v katalogu${ts.length ? " (ostatním stromům přiřazeno)" : ""}`);
    if (ts.length) jobs.push({ src: path.join(PHOTOS, f), name: f, trees: ts, caption: p.caption, kind: KIND });
  }
  console.log(`Souborů: ${files.length}, ke zpracování: ${jobs.length}, přiřazení ke stromům: ${jobs.reduce((s, j) => s + j.trees.length, 0)}`);
  if (DRY) { for (const j of (process.env.ALL ? jobs : jobs.slice(0, 30))) console.log(`  ${j.name} → ${j.trees.map(t => t.inv).join(", ")} [${j.kind || "tree"}] · ${j.author ?? ""} · ${(j.caption ?? "–").slice(0, 70)}`); skipped.forEach(s => console.warn("  ! " + s)); return; }

  /* ---------- převod ---------- */
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "oskeruse-foto-"));
  const added = new Map(); // id stromu → [fotky]
  let i = 0, done = 0, dup = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(6, os.cpus().length - 1)) }, async () => {
    while (i < jobs.length) {
      const k = i++, j = jobs[k];
      try {
        const hash = crypto.createHash("sha1").update(await fs.readFile(j.src)).digest("hex");
        const todo = j.trees.filter(t => { const pid = stableId(`photo|${hash}|${t.id}`); return !live(t.photos).some(x => x.id === pid) && !(added.get(t.id) || []).some(x => x.id === pid); });
        if (!todo.length) { dup++; continue; }
        const base = path.join(tmp, `${hash}-${k}`); // vlastní dočasný soubor pro každý soubor (i se stejným obsahem)
        await run("magick", [j.src + "[0]", "-auto-orient", "-strip", "-resize", `${DISPLAY.px}x${DISPLAY.px}>`, "-quality", String(DISPLAY.q), "-define", "webp:method=6", base + ".webp"]);
        await run("magick", [base + ".webp", "-thumbnail", `${THUMB.px}x${THUMB.px}>`, "-quality", String(THUMB.q), base + ".t.webp"]);
        const { stdout } = await run("magick", ["identify", "-format", "%[EXIF:DateTimeOriginal]|%[EXIF:GPSLatitude]|%[EXIF:GPSLatitudeRef]|%[EXIF:GPSLongitude]|%[EXIF:GPSLongitudeRef]", j.src + "[0]"]).catch(() => ({ stdout: "" }));
        const [dt, la, laR, lo, loR] = stdout.split("|");
        const date = dt && /^\d{4}:\d\d:\d\d/.test(dt) ? dt.slice(0, 10).replace(/:/g, "-") : (j.date || null);
        let lat = dms(la), lon = dms(lo); if (lat != null && /S/i.test(laR)) lat = -lat; if (lon != null && /W/i.test(loR)) lon = -lon;
        const gps = lat != null && lon != null && (lat || lon) ? { lat: +lat.toFixed(7), lon: +lon.toFixed(7) } : null;
        const { stdout: wh } = await run("magick", ["identify", "-format", "%w %h", base + ".webp"]);
        const [w, h] = wh.split(" ").map(Number);
        for (const t of todo) {
          const pid = stableId(`photo|${hash}|${t.id}`), dir = path.join(CATALOG, "foto", t.id);
          await fs.mkdir(dir, { recursive: true });
          await fs.copyFile(base + ".webp", path.join(dir, pid + ".webp"));
          await fs.copyFile(base + ".t.webp", path.join(dir, pid + ".t.webp"));
          (added.get(t.id) || added.set(t.id, []).get(t.id)).push({ id: pid, kind: j.kind || "tree", file: `foto/${t.id}/${pid}.webp`, thumb: `foto/${t.id}/${pid}.t.webp`,
            caption: j.caption, date, w, h, author: j.author || null, gps, original: j.name });
        }
        await fs.rm(base + ".webp"); await fs.rm(base + ".t.webp");
      } catch (e) { skipped.push(`${j.name}: ${(e.stderr || e.message || "").toString().split("\n")[0]}`); }
      if (++done % 25 === 0) console.log(`  ${done} / ${jobs.length}`);
    }
  }));
  await fs.rm(tmp, { recursive: true, force: true });

  /* ---------- zápis do záznamů stromů ---------- */
  let n = 0;
  for (const [tid, all] of added) {
    const ps = [...new Map(all.map(p => [p.id, p])).values()]; // stejný obsah pod dvěma názvy
    ps.sort((a, b) => a.original.localeCompare(b.original, "cs", { numeric: true }));
    await repo.update("tree", tid, r => ({ photos: [...live(r.photos), ...ps.filter(p => !live(r.photos).some(x => x.id === p.id))] }), WHO);
    n += ps.length;
  }
  skipped.forEach(s => console.warn("  ! " + s));
  console.log(`Hotovo: ${n} fotek u ${added.size} stromů${dup ? `, ${dup} souborů už v katalogu bylo` : ""}, ${skipped.length} upozornění.`);
}
main().catch(e => { console.error("Chyba:", e.message); process.exit(1); });
