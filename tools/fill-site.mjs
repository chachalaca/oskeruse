#!/usr/bin/env node
// Doplní stanovištní údaje stromům v katalogu (stejný kód jako aplikace, src/core/site.js).
//
//   node tools/fill-site.mjs --catalog data [--parts clim,hor] [--redo] [--dry-run]
//
// --parts  které části: terr, hor, geo, soil, bpej, clim, kat (výchozí clim,hor – ty se dřív doplňovaly jen
//          při otevření stromu). Klima: jeden dotaz na bod mřížky modelu Open-Meteo, horizont: jedna dlaždice DMR 5G.
// --redo   zjistit znovu i u stromů, které údaj už mají (jinak jen chybějící nebo s chybou).
import { NodeDir } from "./nodefs.mjs";
import { Repo } from "../src/core/repo.js";
import { fetchSite, siteKey, SITE_PARTS } from "../src/core/site.js";

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : null; };
const CATALOG = opt("catalog") || "data", PARTS = (opt("parts") || "clim,hor").split(",").map(s => s.trim()).filter(Boolean);
const REDO = args.includes("--redo"), DRY = args.includes("--dry-run");
const bad = PARTS.filter(p => !SITE_PARTS.includes(p)); if (bad.length) { console.error("Neznámé části:", bad.join(", ")); process.exit(1); }

const repo = new Repo(new NodeDir(CATALOG));
if (!(await repo.readMarker())) { console.error(`${CATALOG} není složka katalogu.`); process.exit(1); }
await repo.scan();
const ok = (s, p) => s && s[p] && !s[p].err;
const todo = repo.list("tree").filter(t => !t.archived && t.lat != null).filter(t => { const s = t.site && t.site.key === siteKey(t) ? t.site : null; return REDO || PARTS.some(p => !ok(s, p)); });
console.log(`Stromů k doplnění (${PARTS.join(", ")}): ${todo.length}`);
if (DRY) process.exit(0);
let done = 0, fail = 0, i = 0; const t0 = Date.now();
async function worker() {
  while (i < todo.length) {
    const t = todo[i++], key = siteKey(t), base = t.site && t.site.key === key ? { ...t.site } : {};
    for (const p of PARTS) if (REDO || !ok(base, p)) delete base[p];
    const S = await fetchSite(t, base, null, PARTS);
    const errs = PARTS.filter(p => !ok(S, p)); if (errs.length) { fail++; console.warn(`  ! ${t.inv ?? t.id}: ${errs.map(p => p + " – " + (S[p]?.err || "?")).join("; ")}`); }
    await repo.update("tree", t.id, r => { const b = r.site && r.site.key === key ? r.site : {}; const patch = { ...b, key, at: b.at ?? null }; for (const p of [...PARTS, "terr"]) if (ok(S, p)) patch[p] = S[p]; else if (!ok(b, p) && S[p]) patch[p] = S[p]; if (S.risk) patch.risk = S.risk; return { site: patch }; }, "doplnění stanoviště");
    if (++done % 50 === 0) console.log(`  ${done} / ${todo.length} · ${Math.round((Date.now() - t0) / 1000)} s`);
  }
}
await Promise.all([worker(), worker(), worker()]); // klima jde stejně po jednom (fronta v site.js)
console.log(`Hotovo: ${done} stromů, s chybou ${fail}, ${Math.round((Date.now() - t0) / 1000)} s.`);
