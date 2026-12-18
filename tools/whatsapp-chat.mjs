#!/usr/bin/env node
// Z exportu chatu WhatsApp (_chat.txt + fotky) vytvoří tabulku pro přiřazení fotek ke stromům.
//
//   node tools/whatsapp-chat.mjs --chat "imports/WhatsApp Chat - …/_chat.txt" --catalog data --out fotky.csv
//
// Pro každou fotku vyplní datum, autora a zprávu, se kterou přišla, a zkusí odhadnout strom:
//   – inv. č. na začátku zprávy („232, Lhotky…“) → jistota „vysoká“,
//   – inv. č. ve zprávě bez fotky těsně před/po (do 3 minut, stejný autor) → „střední“,
//   – fotka v sérii hned po fotce s určeným stromem (do 5 min, stejný autor, bez nového popisu) → „střední“.
// Ostatní zůstanou bez stromu. Tabulku pak projděte (štítky na fotkách, názvy míst ve zprávách), opravte sloupce
// strom_id / druh / jistota a naimportujte: node tools/import-photos.mjs --photos <složka> --map fotky.csv --min střední
// Nejisté řádky lze poslat do seznamu Ke kontrole (tools/import-review.mjs).
import fs from "node:fs/promises";
import path from "node:path";
import { NodeDir } from "./nodefs.mjs";
import { Repo } from "../src/core/repo.js";

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : null; };
const CHAT = opt("chat"), CATALOG = opt("catalog") || "data", OUT = opt("out") || "fotky-z-chatu.csv";
if (!CHAT) { console.error("Chybí --chat"); process.exit(1); }
const repo = new Repo(new NodeDir(CATALOG));
if (!(await repo.readMarker())) { console.error(`${CATALOG} není složka katalogu.`); process.exit(1); }
await repo.scan();
const trees = repo.list("tree").filter(t => !t.archived), byInv = new Map(trees.map(t => [String(t.inv ?? "").trim(), t]));

// [26.09.2025 10:37:40] Jméno: text ‎<příloha: 00000011-PHOTO-2025-09-26-10-37-40.jpg>
const msgs = [];
for (const line of (await fs.readFile(CHAT, "utf8")).replace(/\r/g, "").split("\n")) {
  const m = line.match(/^\W*\[(\d\d)\.(\d\d)\.(\d{4}) (\d{1,2}):(\d\d):(\d\d)\] ([^:]+): (.*)$/);
  if (!m) { if (msgs.length) msgs[msgs.length - 1].text += " " + line.trim(); continue; }
  const [, d, mo, y, h, mi, s, who, rest] = m, att = rest.match(/<(?:příloha|attached): ([^>]+)>/);
  msgs.push({ t: Date.UTC(+y, +mo - 1, +d, +h, +mi, +s), date: `${y}-${mo}-${d}`, who: who.replace(/[~‪‬‎]/g, "").trim(),
    text: rest.replace(/‎?<(?:příloha|attached):[^>]+>/, "").replace(/‎/g, "").trim(), file: att ? att[1].trim() : null });
}
// číslo stromu na začátku zprávy – ne míra nebo rozsah („5-7 m nad stromem“, „40 cm“)
const invOf = txt => { const m = (txt || "").match(/^(?:č\.\s*)?(\d{1,3})(?=[\s,.:]|$)(?!\s*(?:[-–]\s*\d|m\b|cm|kg|g\b|%|ks\b))/); return m ? byInv.get(m[1]) || null : null; };
const rows = []; let prev = null;
msgs.forEach((m, k) => {
  if (!m.file || !/\.(jpe?g|png|webp)$/i.test(m.file) || /STICKER/i.test(m.file)) return;
  let t = invOf(m.text), conf = t ? "vysoká" : "", why = t ? "číslo ve zprávě" : "";
  if (!t) for (const o of [msgs[k - 1], msgs[k + 1], msgs[k + 2]].filter(Boolean)) if (!o.file && o.who === m.who && Math.abs(o.t - m.t) < 180000) { const x = invOf(o.text); if (x) { t = x; conf = "střední"; why = "číslo ve zprávě vedle"; break; } }
  if (!t && prev && prev.who === m.who && m.t - prev.t < 300000 && !m.text) { t = prev.tree; conf = t ? "střední" : ""; why = t ? "série fotek" : ""; }
  rows.push({ soubor: m.file, datum: m.date, autor: m.who, strom_id: t ? t.id : "", strom: t ? `${t.inv} ${t.short}` : "", druh: "plody", jistota: conf, podle: why, zduvodneni: "", zprava: m.text });
  prev = { who: m.who, t: m.t, tree: t };
});
const esc = v => /[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
const cols = ["soubor", "datum", "autor", "strom_id", "strom", "druh", "jistota", "podle", "zduvodneni", "zprava"];
await fs.writeFile(OUT, "﻿" + [cols.join(";"), ...rows.map(r => cols.map(c => esc(r[c] ?? "")).join(";"))].join("\n") + "\n");
console.log(`Fotek: ${rows.length}, s odhadnutým stromem: ${rows.filter(r => r.strom_id).length} → ${path.resolve(OUT)}`);
