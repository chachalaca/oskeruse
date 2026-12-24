#!/usr/bin/env node
// Normalizace názvů stromů – návrh ke kontrole (nic nezapisuje do katalogu).
//
//   node tools/normalize-names.mjs --catalog data --out imports/prejmenovani.csv          návrh → tabulka ke kontrole
//   node tools/normalize-names.mjs --catalog data --apply imports/prejmenovani.csv [--dry-run]
//                                     zapíše (případně ručně upravenou) tabulku do katalogu; předtím záloha stromy/ do imports/
//
// Pravidla (dohodnutá 12/2026):
//  - krátký název  = {Lokalita} [{část}] {číslo}, jedinečný; část jen s vlastním číslováním (sady IX, les VII,
//    Knobloška I, Hrušovka II, Leštinka III, v remízku II, Chlum II, Krkavčí Skála I)
//  - doplňující název = jméno / role / poloha („Ohnivka“, „matka Kodlova“, „sestra II“, „v zahradě u chaty“);
//    jméno s velkým písmenem, popis malým; bez opakování lokality
//  - dlouhý název = Oskeruše {krátký} – {doplňující}
//  - mladá / nová / výsadba → stav mladá, dvojkmen / trojkmen / polykormon → vícekmen, zbytek do poznámky
//  - čísla: jedinečná zůstávají; u duplicit si číslo nechá strom s nejnižším inv. č., ostatní a nečíslované stromy
//    v lokalitě s více stromy dostanou další čísla od nejvyššího (podle inv. č.); jen první nečíslovaný strom dostane I,
//    pokud I v řadě chybí (byl v ní první: „Kotelice“ + „Kotelice II“ → Kotelice I, Kotelice II)
//  - skupinové záznamy (rodina N oskeruší, 50 ks, II+III …) se nemění
import fs from "node:fs";
import { NodeDir } from "./nodefs.mjs";
import { Repo } from "../src/core/repo.js";

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : null; };
const CATALOG = opt("catalog") || "data", OUT = opt("out") || "imports/prejmenovani.csv";

// ručně dohodnuté případy (inv. č. → přepis)
const OVERRIDE = {
  "231": { area: "Kocourov", supp: "Lhota" },
  "662": { area: "Radejčín", supp: "u dálnice" },
  "690": { area: "Milešovka", supp: "matka" },
  "735": { supp: "v zahradě na Desátku" },
  "688": { supp: "Bonsai na vrcholu" },
  "591": { supp: "Žlutočervená v dolíku" },
  "5": { supp: "Památná jenčická" },
  "555": { supp: "Památná radostická" },
  "4": { supp: "Lovošská solitéra" },
  "7": { supp: "Berberk šikmá", note: "vykloněná" },
  "401": { supp: "Perníčková", note: "solitéra II" },
  "17": { supp: "Indigiente na návsi" },
  "24": { supp: "matka", note: "u Křešic" },
  "193": { supp: "u ocasu" },
  "242": { supp: "matka" },
  "380": { supp: "matka" },
  "252": { supp: "v remízku" },
  "180": { supp: "matka Bílina" },
  "680": { supp: "matka Kodlova" },
  "568": { supp: "matka Strážiště" },
  "562": { supp: "u sadu" },
  "689": { supp: "" },
  "49": { supp: "Podviní-Trnovany" },
};
// lokality, které by stálo za to upravit – jen upozornění ve sloupci ke_kontrole
const AREA_REVIEW = { "u Encovanské matky": "lokalita = role/poloha?", "pod hradem Kamýk": "lokalita = poloha?", "Encovany v sadu": "samostatná lokalita vedle Encovan?",
  "na V úbočí Ostrého": "zkratka V (východní)?", "u dálnice": "lokalita = poloha", "Matka Milešovka": "lokalita = role" };

const cap = s => s ? s[0].toLocaleUpperCase("cs") + s.slice(1) : s;
const low = s => s ? s[0].toLocaleLowerCase("cs") + s.slice(1) : s;
const GROUP = /rodina\s+\d|rodina oskeruší|\d+\s*(ks|stromy|stromů)(?![\p{L}])|dva stromy|tři oskeruše|mladé oskeruše|rodina \d+\p{L}* stromů|rodina pod|[IVX]+\s*\+\s*[IVX]+|skupina stromů|,\s*rodina [IVX]+/iu;
const ROMAN = /(?<![\p{L}])([IVXL]+)(?![\p{L}])/u;
const PARTW = /^(sady|les|Chlum|Knobloška|Hrušovka|Leštinka|Krkavčí Skála|v remízku)(?:\s+([IVXL]+))?(?:\s+(.*))?$/u;
const PREP = /^(u|v|ve|na|nad|pod|za|při|mezi|k|ke|před|po|vedle|západně|východně|severně|jižně|Z od|V od|S od|J od)\s/i;
const POLYW = /^(polykormon|dvojkmen|trojkmen|vícekmen)$/i;
const YOUNG = /^(mladý strom(ek)?|mladá|mladý|nová|nové výsadby.*|nová výsadba.*|výsadba.*|nová)$/i;
const MAP = [[/^remízek$/i, "v remízku"], [/^zahrada$/i, "v zahradě"], [/^zahrádky$/i, "v zahrádkách"], [/^silnice$/i, "u silnice"], [/^nádraží$/i, "u nádraží"], [/^lůmek$/i, "v lůmku"],
  [/^školka$/i, "ve školce"], [/^zahr\. osada$/i, "v zahrádkářské osadě"], [/^cesta( [IVX]+)?$/i, m => "u cesty"], [/^Z od (.*)$/, (m, x) => "západně od " + x]];
const toInt = r => { const v = { I: 1, V: 5, X: 10, L: 50 }; let n = 0; for (let i = 0; i < r.length; i++) { const a = v[r[i]], b = v[r[i + 1]] || 0; n += a < b ? -a : a; } return n; };
const toRom = n => [[50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]].reduce((s, [v, r]) => { while (n >= v) { s += r; n -= v; } return s; }, "");
const FIX = s => s.replace(/Šebin(?![\p{L}])/gu, "Šebín").replace(/Košťalov/g, "Košťálov").replace(/V\.\s*Újezd/g, "Velkého Újezd").replace(/^Oskeuše\s+/, "").replace(/^Oskeruše\s*[-–]?\s*/, "").replace(/\s+/g, " ").trim();

const repo = new Repo(new NodeDir(CATALOG));
if (!(await repo.readMarker())) { console.error(`${CATALOG} není složka katalogu.`); process.exit(1); }
await repo.scan();
if (opt("apply")) { await apply(opt("apply"), args.includes("--dry-run")); process.exit(0); }
const T = repo.list("tree").sort((a, b) => (parseInt(a.inv) || 1e9) - (parseInt(b.inv) || 1e9) || String(a.id).localeCompare(b.id));
const rows = [];
for (const t of T) {
  const o = OVERRIDE[String(t.inv)] || {}, area0 = t.area || "", area = o.area || area0;
  const src = FIX((t.name || "").replace(/^Oskeruše\s*[-–]?\s*/, "") || t.short || "");
  const R = { t, area0, area, src, review: [], status: new Set(), notes: [], poly: false, group: false };
  rows.push(R);
  if (GROUP.test(src) || GROUP.test(t.short || "")) { R.group = true; continue; }
  // 1) uvozovky, závorky, přezdívky z pole Odrůdy → úseky
  let s = src; const toks = [];
  s = s.replace(/[´"“„‚]\s*([^´"“”‘’]+?)\s*[´"“”‘’]/g, (m, q) => { toks.push({ v: q.trim(), quoted: true }); return " , "; });
  s = s.replace(/\(([^)]*)\)/g, (m, q) => { for (const x of q.split(/,\s*/)) toks.push({ v: x.trim() }); return " , "; });
  const segs = s.split(/\s*,\s*|\s+[-–]\s*|\s*[-–]\s+|(?<=\p{L})-(?=\p{L})/u).map(x => x.trim()).filter(Boolean);
  for (const c of t.cultivars || []) if (!toks.some(x => x.v.toLowerCase() === c.toLowerCase())) toks.push({ v: c.trim(), quoted: true, cv: true });
  // 2) hlava: lokalita [část] [číslo] [zbytek]
  let head = segs.shift() || "", part = "", num = "";
  const al = area0.toLowerCase(), alNoPP = al.replace(/^pp\s+/, "");
  if (head.toLowerCase().startsWith(al)) head = head.slice(al.length).trim();
  else if (alNoPP !== al && head.toLowerCase().startsWith(alNoPP)) head = head.slice(alNoPP.length).trim();
  else if (o.area && head.toLowerCase().startsWith(o.area.toLowerCase())) head = head.slice(o.area.length).trim();
  else { if (!o.supp) R.review.push("název nezačíná lokalitou"); toks.unshift({ v: head }); head = ""; }
  const hm = ROMAN.exec(head); if (hm) { num = hm[1]; head = (head.slice(0, hm.index) + head.slice(hm.index + hm[1].length)).trim(); }
  const pm = head && PARTW.exec(head); if (pm) { part = pm[1]; if (pm[2] && !num) num = pm[2]; head = pm[3] || ""; }
  if (head) toks.unshift({ v: head });
  // první úsek může být část s číslem („sady IX“, „Knobloška I“, „Knobloška v zahradě“)
  if (!part && segs.length) { const m = PARTW.exec(segs[0]); if (m) { segs.shift(); part = m[1]; if (m[2] && !num) num = m[2]; if (m[3]) segs.unshift(m[3]); } }
  for (const x of segs) toks.push({ v: x });
  Object.assign(R, { part, num, toks });
}
// 3) část platí jen tam, kde má vlastní číslování
const partNumbered = new Set(rows.filter(r => !r.group && r.part && r.num).map(r => r.area + "|" + r.part));
for (const r of rows) if (!r.group && r.part && !partNumbered.has(r.area + "|" + r.part)) { r.toks.unshift({ v: r.part }); r.part = ""; }
// 4) úseky → doplňující název / stav / vícekmen / poznámka
const areaWord = r => !/\s/.test(r.area) && r.area.length >= 4 ? r.area.slice(0, 4).toLowerCase() : null;
for (const r of rows) {
  if (r.group) continue;
  const o = OVERRIDE[String(r.t.inv)] || {}, out = [];
  for (let { v, quoted } of r.toks) {
    v = v.replace(/\s+/g, " ").trim(); if (!v) continue;
    const vl = v.toLowerCase();
    if (vl === r.area.toLowerCase() || vl === r.area0.toLowerCase() || vl === r.area.replace(/^(u|v|ve|na|nad|pod|za)\s+/i, "").toLowerCase()) continue;
    if (POLYW.test(v)) { r.poly = true; r.notes.push(vl); continue; }
    if (YOUNG.test(v)) { r.status.add("mladá"); if (!/^(mladý strom(ek)?|mladá|mladý|nová)$/i.test(v)) r.notes.push(v); continue; }
    if (/^nenalezen[ay]?$/i.test(v)) { r.status.add("nenalezena"); continue; }
    if (/^solitéra [IVX]+$/i.test(v) || /^rouby/i.test(v)) { r.notes.push(v); continue; }
    for (const [re, to] of MAP) if (re.test(v)) { v = v.replace(re, to); break; }
    if (/^(tři|čtyři|\d+) sestry$/i.test(v)) v = "sestry";
    if (/^sestry [IVX]+$/i.test(v)) v = v.replace(/^sestry/i, "sestra");
    if (/^matka$/i.test(v)) v = "matka";
    if (/^matka\s+/i.test(v)) { const rest = v.replace(/^matka\s+/i, ""); v = rest.toLowerCase().startsWith((areaWord(r) || "\u0000")) ? "matka" : "matka " + rest; }
    if (/^bonsai$/i.test(v)) v = "Bonsai";
    if (PREP.test(v)) {
      v = low(v);
      const aw = areaWord(r); if (aw) v = v.split(" ").filter((w, i) => !i || !w.toLowerCase().startsWith(aw)).join(" ");
    } else if (quoted && /^[a-zá-ž]/.test(v) && !/^(matka|sestr|památná|solitéra)/.test(v)) v = cap(v);
    if (/^[A-Z]{1,2}( [IVX]+)?$/.test(v)) r.review.push(`nejasná zkratka „${v}“`);
    if (!out.some(x => x.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  r.supp = "supp" in o ? o.supp : out.join(", ");
  if (o.note) r.notes.push(o.note);
  if (!("supp" in o) && out.length > 1) r.review.push("víc částí doplňujícího názvu");
}
// 5) sestry v několika záznamech jedné lokality → sestra I, II, … (podle inv. č.)
const sis = new Map(); for (const r of rows) if (!r.group && r.supp === "sestry") { const k = r.area + "|" + r.part; (sis.get(k) || sis.set(k, []).get(k)).push(r); }
for (const arr of sis.values()) if (arr.length > 1) arr.forEach((r, i) => { r.supp = "sestra " + toRom(i + 1); });
// 6) číslování – krátký název musí být jedinečný
const ns = new Map(); for (const r of rows) if (!r.group) { r.nsk = [cap(r.area), r.part].filter(Boolean).join(" "); (ns.get(r.nsk) || ns.set(r.nsk, []).get(r.nsk)).push(r); }
for (const arr of ns.values()) {
  if (arr.length === 1) { arr[0].newNum = arr[0].num; continue; }
  let max = Math.max(0, ...arr.filter(x => x.num).map(x => toInt(x.num))); const used = new Set();
  // první strom bez čísla (podle inv. č.) dostane I, pokud I nikdo nemá – původně byl v řadě první („Kotelice“, „Kotelice II“ → I, II)
  let freeI = !arr.some(x => x.num === "I");
  for (const r of arr) {
    if (r.num && !used.has(r.num)) { used.add(r.num); r.newNum = r.num; continue; }
    if (!r.num && freeI) { freeI = false; r.newNum = "I"; used.add("I"); max = Math.max(max, 1); continue; }
    r.newNum = toRom(++max); used.add(r.newNum);
  }
}
for (const r of rows) if (!r.group) { r.short = [r.nsk, r.newNum].filter(Boolean).join(" "); r.long = "Oskeruše " + r.short + (r.supp ? " – " + r.supp : ""); }
// kontrola jedinečnosti
const seen = new Map(); for (const r of rows) if (!r.group) seen.set(r.short, (seen.get(r.short) || 0) + 1);
for (const r of rows) if (!r.group && seen.get(r.short) > 1) r.review.push("duplicitní krátký název");
for (const r of rows) if (AREA_REVIEW[r.area0] && !r.group && r.area === r.area0) r.review.push(AREA_REVIEW[r.area0]);
for (const r of rows) if (r.notes) r.notes = [...new Set(r.notes)];
if (!rows.every(r => r.group || r.short)) console.warn("prázdný krátký název!");

// 7) výstup
const csvq = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
const H = ["inv", "id", "lokalita", "nova_lokalita", "dosavadni_kratky", "dosavadni_dlouhy", "novy_kratky", "novy_dlouhy", "doplnujici_nazev", "cislo", "pridat_stav", "vicekmen", "do_poznamky", "zmena", "ke_kontrole"];
const sortKey = r => [cap(r.area).toLocaleLowerCase("cs"), r.part || "", String(r.newNum ? toInt(r.newNum) : 0).padStart(4, "0")];
const lines = rows.slice().sort((a, b) => { const x = sortKey(a), y = sortKey(b); return x[0].localeCompare(y[0], "cs") || x[1].localeCompare(y[1], "cs") || x[2].localeCompare(y[2]); }).map(r => {
  const t = r.t;
  if (r.group) return [t.inv, t.id, r.area0, "", t.short, t.name, t.short, t.name, "", "", "", "", "", "beze změny (skupinový záznam)", ""];
  const numCh = r.num === r.newNum ? "" : r.num ? `${r.num} → ${r.newNum} (duplicita)` : `nové ${r.newNum}`;
  const stat = [...r.status].filter(s => !(t.status || []).includes(s));
  const changed = r.short !== (t.short || "") || r.long !== t.name || stat.length || (r.poly && t.poly !== true) || r.area !== r.area0;
  return [t.inv, t.id, r.area0, r.area !== r.area0 ? r.area : "", t.short, t.name, r.short, r.long, r.supp, numCh, stat.join(", "), r.poly && t.poly !== true ? "ano" : "", r.notes.join("; "),
    changed ? "změna" : "beze změny", r.review.join("; ")];
});
fs.mkdirSync(OUT.replace(/\/[^/]+$/, ""), { recursive: true });
fs.writeFileSync(OUT, "﻿" + [H, ...lines].map(l => l.map(csvq).join(";")).join("\n") + "\n");
const nonGroup = rows.filter(r => !r.group);
const st = { stromu: rows.length, skupinove: rows.length - nonGroup.length, zmena: lines.filter(l => l[13] === "změna").length,
  nove_cislo: nonGroup.filter(r => !r.num && r.newNum).length, precislovano: nonGroup.filter(r => r.num && r.num !== r.newNum).length,
  doplnujici: nonGroup.filter(r => r.supp).length, ke_kontrole: nonGroup.filter(r => r.review.length).length, zmena_lokality: nonGroup.filter(r => r.area !== r.area0).length,
  duplicity: [...seen.values()].filter(v => v > 1).length };
console.log(JSON.stringify(st, null, 1));
console.log("Zapsáno:", OUT);

/* ---------- zápis schválené tabulky do katalogu ---------- */
function parseCSV(txt) {
  const rows = []; let row = [], cur = "", q = false;
  txt = txt.replace(/^﻿/, "");
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (q) { if (c === '"' && txt[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ";") { row.push(cur); cur = ""; } else if (c === "\n" || c === "\r") { if (c === "\r" && txt[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const H = rows.shift(); return rows.filter(r => r.length > 1).map(r => Object.fromEntries(H.map((h, i) => [h, r[i] ?? ""])));
}
async function apply(file, dry) {
  const { longName } = await import("../src/core/model.js");
  const rows = parseCSV(fs.readFileSync(file, "utf8")), recs = new Map(repo.list("tree").map(r => [r.id, r]));
  // kontrola: jedinečné krátké názvy ve výsledku (i po ručních úpravách tabulky)
  // (skupinové záznamy zůstávají, jak jsou – mezi nimi jsou i starší shodné názvy)
  const groupIds = new Set(rows.filter(r => /^beze změny \(skupinov/.test(r.zmena)).map(r => r.id));
  const finalShort = new Map(repo.list("tree").filter(r => !groupIds.has(r.id)).map(r => [r.id, r.short]));
  for (const row of rows) if (!groupIds.has(row.id) && row.novy_kratky) finalShort.set(row.id, row.novy_kratky.trim());
  const cnt = new Map(); for (const v of finalShort.values()) { const k = String(v || "").toLocaleLowerCase("cs"); cnt.set(k, (cnt.get(k) || 0) + 1); }
  const dups = [...cnt].filter(([k, n]) => k && n > 1);
  if (dups.length) { console.error("Duplicitní názvy v tabulce – oprav je a spusť znovu:\n  " + dups.map(([k, n]) => `${k} ×${n}`).join("\n  ")); process.exit(1); }
  const plan = [];
  for (const row of rows) {
    const rec = recs.get(row.id); if (!rec) { console.warn("strom nenalezen:", row.id, row.inv); continue; }
    const group = /^beze změny \(skupinov/.test(row.zmena), p = {};
    if (!group && (!row.novy_kratky.trim() || /^\(/.test(row.novy_kratky.trim()))) { console.warn("přeskočeno (doplňte ručně):", row.inv || row.id, row.dosavadni_kratky); continue; }
    if (!group) {
      const short = row.novy_kratky.trim(), sub = row.doplnujici_nazev.trim() || null;
      if (short && short !== rec.short) { p.short = short; if (rec.short) p.formerNames = [...new Set([...(rec.formerNames || []), rec.short])]; }
      if ((rec.subname || null) !== sub) p.subname = sub;
      const ln = longName(short || rec.short, sub); if (ln !== rec.name) { p.name = ln; if (!p.formerNames && rec.name && rec.name !== longName(rec.short)) p.formerNames = [...new Set([...(rec.formerNames || []), rec.name.replace(/^Oskeruše\s*/, "")])]; }
      if (row.nova_lokalita.trim() && row.nova_lokalita.trim() !== rec.area) p.area = row.nova_lokalita.trim();
      const add = row.pridat_stav.split(",").map(x => x.trim()).filter(Boolean).filter(x => !(rec.status || []).includes(x)); if (add.length) p.status = [...(rec.status || []), ...add];
      if (row.vicekmen === "ano" && rec.poly !== true) p.poly = true;
      const note = row.do_poznamky.trim(); if (note && !(rec.note || "").includes(note)) p.note = [rec.note, note].filter(Boolean).join(" | ");
    }
    if ((rec.cultivars || []).length) { p.cultivars = []; if (group && !rec.subname) p.subname = rec.cultivars.join(", "); }
    if (Object.keys(p).length) plan.push({ rec, p });
  }
  console.log(`Ke změně: ${plan.length} stromů (z ${rows.length} řádků tabulky).`);
  for (const { rec, p } of plan.slice(0, 8)) console.log("  ", rec.inv, rec.short, "→", JSON.stringify(p));
  if (dry) { console.log("--dry-run: nic se nezapsalo."); return; }
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-"), bak = `imports/zaloha-stromy-${stamp}`;
  fs.cpSync(`${CATALOG}/stromy`, bak, { recursive: true }); console.log("Záloha:", bak);
  let n = 0; for (const { rec, p } of plan) { await repo.update("tree", rec.id, () => p, "normalizace názvů"); n++; }
  console.log(`Zapsáno ${n} stromů.`);
}
