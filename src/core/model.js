// Datový model katalogu – čisté funkce bez DOM, sdílené aplikací v prohlížeči i nástroji v Node.
//
// Uložení na disku (složka synchronizovaná Syncthingem):
//   oskeruse.json            značka složky katalogu
//   stromy/<id>.json         jeden soubor = jeden strom
//   sady/<id>.json           jeden soubor = jeden sad (výsadba)
//   foto/<id stromu>/<id fotky>.webp      zobrazovací velikost
//   foto/<id stromu>/<id fotky>.t.webp    náhled
//
// Každý záznam nese časové značky jednotlivých polí (_ts). Díky nim lze dvě verze téhož
// souboru (např. konfliktní kopii od Syncthingu) sloučit automaticky: u každého pole vyhrává
// novější změna. Položky seznamů s id (měření, fotky) se slučují po položkách, smazání je
// záznam "deleted" (tombstone), aby se smazaná položka při slučování nevrátila.
//
// visit = strom je na společném seznamu k návštěvě: { note: "co tam zjistit" | null, at: kdy byl přidán } nebo null.
// Odebere ho každý záznam z terénu pořízený po přidání (visitDone).

export const SCHEMA = 1;
export const APP_MARKER = "oskeruse.json";
export const DIRS = { tree: "stromy", orchard: "sady", photo: "foto" };

// pole s identifikovanými položkami – slučují se po položkách
const COLLECTIONS = { tree: ["measurements", "fruitObs", "obs", "photos"], orchard: [] };
const META = new Set(["schema", "type", "id", "_ts", "updated", "updatedBy", "created", "createdBy", "history"]);
const HISTORY_MAX = 60;

// pořadí klíčů v souboru (pro čitelnost a stabilní diffy)
const ORDER = {
  tree: ["schema", "type", "id", "inv", "name", "short", "subname", "formerNames", "area", "place", "cultivars", "lat", "lon", "acc", "alt", "altText",
    "height", "crown", "habitat", "poly", "ripening", "ripe", "fruit", "status", "archived", "note", "visit", "measurements", "fruitObs", "obs", "photos", "mainPhoto", "site", "legacy",
    "created", "createdBy", "updated", "updatedBy", "_ts", "history"],
  orchard: ["schema", "type", "id", "name", "place", "lat", "lon", "altRange", "note", "genotypes", "rows", "layout", "site",
    "archived", "created", "createdBy", "updated", "updatedBy", "_ts", "history"],
};

export const STATUS = [
  ["památná", "památná"], ["mladá", "mladý strom / výsadba"],
  ["poškozená", "poškozená"], ["zaniklá", "zaniklá"], ["nenalezena", "nenalezena"],
];
export const PHOTO_KINDS = { tree: "Strom", fruit: "Plody", seed: "Semena" };
// hlavní fotka stromu (velká v Přehledu): vybraná (mainPhoto = id fotky), jinak nejnovější fotka stromu; když je vybraná
// smazaná nebo změněná na plody / semena, platí zase nejnovější
export const isTreePhoto = p => p.kind !== "fruit" && p.kind !== "seed";
export function mainPhotoOf(rec) {
  const ph = live(rec.photos).filter(isTreePhoto);
  return ph.find(p => p.id === rec.mainPhoto) || ph[ph.length - 1] || null;
}
// druh fotky po kliknutí na „změnit na …“ (strom → plody → semena → strom)
export const nextKind = k => k === "fruit" ? "seed" : k === "seed" ? "tree" : "fruit";
const KIND_ACC = { tree: "fotku stromu", fruit: "fotku plodů", seed: "fotku semen" };
export const kindAcc = k => KIND_ACC[k] || KIND_ACC.fruit;

/* ---------------- id a čas ---------------- */
const B32 = "abcdefghijkmnpqrstuvwxyz23456789"; // bez l, o, 0, 1
export function newId(n = 10) {
  const b = new Uint8Array(n);
  globalThis.crypto.getRandomValues(b);
  let s = ""; for (const x of b) s += B32[x % 32];
  return s;
}
export const nowISO = () => new Date().toISOString();
// strom na seznamu k návštěvě (added = čas přidání) je vyřízený záznamem z terénu pořízeným později
export const visitDone = (added, recAt) => String(recAt || "") > String(added || "");

/* ---------------- nové záznamy ---------------- */
// Názvy stromu: krátký „Název“ (jedinečný, např. „Berberk XI“), nepovinný doplňující název („Ohnivka“, „sestra II“,
// „v zahradě u chaty“) a dlouhý název pro vyhledávání a export – vždy „Oskeruše {Název} – {doplňující}“ (nezobrazuje se).
export const longName = (short, sub) => "Oskeruše " + String(short || "").trim() + (sub && String(sub).trim() ? " – " + String(sub).trim() : "");
export const fromRoman = r => { const v = { I: 1, V: 5, X: 10, L: 50, C: 100 }; let n = 0; for (let i = 0; i < r.length; i++) { const a = v[r[i]], b = v[r[i + 1]] || 0; n += a < b ? -a : a; } return n; };
export const toRoman = n => [[100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]].reduce((s, [v, r]) => { while (n >= v) { s += r; n -= v; } return s; }, "");
// návrh volného názvu: stejný základ (bez římského čísla na konci) s dalším číslem po nejvyšším použitém
export function nextFreeName(short, area, allShorts) {
  const base = String(short || "").trim().replace(/\s+[IVXLC]+$/, "") || String(area || "").trim(); if (!base) return null;
  const low = base.toLocaleLowerCase("cs"); let max = 0;
  for (const s of allShorts) { const m = String(s || "").trim().match(/^(.*?)\s+([IVXLC]+)$/); if (m && m[1].toLocaleLowerCase("cs") === low) max = Math.max(max, fromRoman(m[2])); else if (String(s || "").trim().toLocaleLowerCase("cs") === low) max = Math.max(max, 1); }
  return base + " " + toRoman(max + 1);
}
export function emptyTree(id = newId()) {
  return { schema: SCHEMA, type: "tree", id, inv: null, name: "", short: "", subname: null, formerNames: [], area: "", place: null, cultivars: [],
    lat: null, lon: null, acc: null, alt: null, altText: null, height: null, crown: null, habitat: null, poly: null, ripening: null, ripe: null, fruit: null,
    status: [], archived: false, note: null, measurements: [], fruitObs: [], obs: [], photos: [], mainPhoto: null, site: null, _ts: {}, history: [] };
}
export function emptyOrchard(id = newId()) {
  return { schema: SCHEMA, type: "orchard", id, name: "", place: null, lat: null, lon: null, altRange: null, note: null,
    genotypes: [], rows: [], layout: { gaps: [], top: null, bottom: null }, archived: false, _ts: {}, history: [] };
}

/* ---------------- typ stanoviště ---------------- */
// Růstové vlastnosti stromu a jeho životní strategie (metodika Z. Špíška, měření s J. Kripnerem).
// Písmena se kombinují, první je hlavní typ a další doplňují: „LV“ = lesní výstavek, „SE“ = solitéra s rysy
// ekotonového stromu, „EL“ = ekotonový strom s rysy lesního. Starší zápisy („VL“, „S (E)“, „E(L)“, s písmenem P)
// se čtou také; P (polykormon) je samostatné pole poly.
export const HABITAT = {
  S: ["solitéra", "solitéra – volně stojící strom"],
  L: ["lesní", "lesní oskeruše"],
  E: ["ekotonový", "ekotonový strom – okraj lesa, remízek apod."],
  V: ["výstavek", "výstavek v lese – cíleně ponechaný při těžbě nebo uvolněný od tlaku okolních stromů"],
};
// polykormon / vícekmen je samostatný znak stromu (pole poly: true / false / null = nezjištěno), ne součást typu
export const POLY_LABEL = "polykormon / vícekmen";
export const HABITAT_ABOUT = "Typ stanoviště: růstové vlastnosti stromu a jeho životní strategie. S – solitéra, L – lesní oskeruše, E – ekotonový strom (okraje lesa, remízky apod.), V – výstavek v lese (cíleně ponechaný při těžbě nebo uvolňovaný od tlaku okolních stromů). Písmena se kombinují, první je hlavní typ (LV = lesní výstavek, SE = solitéra s rysy ekotonu, EL = ekoton s rysy lesa). Polykormon / vícekmen (dříve písmeno P) je samostatný znak.";
export function parseHabitat(s) {
  if (!s) return null;
  const txt = String(s).toUpperCase(), inner = (txt.match(/\(([^)]*)\)/g) || []).join(""), outer = txt.replace(/\([^)]*\)/g, "");
  const pick = x => [...new Set((x.match(/[A-Z]/g) || []))];
  const all = pick(outer), poly = all.includes("P") || pick(inner).includes("P");
  const letters = all.filter(l => l !== "P"), sec = pick(inner).filter(l => l !== "P" && !letters.includes(l)), unknown = [...letters, ...sec].filter(l => !HABITAT[l]);
  // hlavní typ pro barvy a skupiny: výstavek > solitéra / lesní / ekoton podle pořadí; samotný polykormon je „P“
  const main = letters.find(l => HABITAT[l]) || "";
  const label = letters.filter(l => HABITAT[l]).map(l => HABITAT[l][0]).join(" · ") + (sec.length ? ` (${sec.filter(l => HABITAT[l]).map(l => HABITAT[l][0]).join(", ")})` : "") + (unknown.length ? `${letters.some(l => HABITAT[l]) ? " · " : ""}neznámý kód ${unknown.join("")}` : "");
  // kód bez P (P se přesouvá do samostatného pole poly)
  const clean = String(s).trim().replace(/\s*\(\s*P\s*\)/gi, "").replace(/P/gi, "").replace(/\(\s*\)/g, "").trim() || null;
  // plný název pro detail: „lesní oskeruše, výstavek v lese – …“
  const full = [...letters, ...sec].filter(l => HABITAT[l]).map(l => HABITAT[l][1]).join("; ") + (unknown.length ? `${letters.some(l => HABITAT[l]) ? "; " : ""}neznámý kód ${unknown.join("")}` : "");
  return { code: String(s).trim(), clean, letters, sec, main, poly, label, full, unknown };
}

/* ---------------- obvod kmene ---------------- */
// Měření obvodu je strojově čitelné, text je jen původní zápis:
//   stems   obvody kmenů jednoho stromu v cm ([170] nebo [105, 97] u dvojkmene)
//   eq      ekvivalentní obvod √(součet čtverců) – s ním počítají grafy, přírůstek a filtry
//   members u záznamu za skupinu stromů (rodina, sestry, polykormon): pole stromů, každý své stems;
//           stems/eq jsou pak největšího stromu skupiny
//   sprouts obvody kořenových výmladků (do eq se nepočítají)
//   approx  odhad („cca“), bound: "max" = horní mez („do 20 cm“)
// Zápis do formuláře: "170" | "105+97" | "cca 200" | "do 20" | "33; 66; 72+20" (stromy skupiny) | "190, výmladky 29+37"
const NUM = /\d+(?:[.,]\d(?!\d))?/g; // „12,5“ je desetinné číslo, „12,18“ jsou dvě čísla
const nums = p => (String(p).match(NUM) || []).map(x => +x.replace(",", ".")).filter(v => v > 0 && v < 2000);
export const eqOf = st => st && st.length ? Math.round(Math.sqrt(st.reduce((a, c) => a + c * c, 0))) : null;
export function parseCirc(text) {
  if (text == null) return null;
  let s = String(text).trim();
  if (!s) return null;
  const approx = /cca|~|asi|odhad|přibl/i.test(s) || null;
  const bound = /(^|[\s;,(])(do|max\.?|<)\s*\d/i.test(s) ? "max" : null;
  let sprouts = null;
  const sm = s.match(/(?:kořenov\S*\s+)?výmlad\S*\s*:?\s*([\d\s+,.a]+)/i);
  if (sm) { sprouts = nums(sm[1].replace(/(\d)\s*a\s*(\d)/g, "$1+$2")); s = s.replace(sm[0], " "); if (!sprouts.length) sprouts = null; }
  s = s.replace(/(\d)\s*a\s*(\d)/g, "$1+$2"); // „47a54“ = dvojkmen
  let stems, members = null;
  if (s.includes(";")) {
    members = s.split(";").map(nums).filter(a => a.length);
    stems = members.length ? members.reduce((b, m) => eqOf(m) > eqOf(b) ? m : b) : [];
    if (members.length < 2) members = null;
  } else stems = nums(s);
  const r = { stems, eq: eqOf(stems), approx };
  if (bound) r.bound = bound;
  if (members) r.members = members;
  if (sprouts) r.sprouts = sprouts;
  return r;
}
// čitelný zápis ze strukturovaných hodnot (ne z textu)
export function circText(m) {
  if (!m) return "";
  const st = a => (a || []).map(v => String(v).replace(".", ",")).join("+");
  let t = m.members && m.members.length ? m.members.map(st).join("; ") : st(m.stems);
  if (!t && !(m.sprouts || []).length) return m.text || "";
  t = (m.bound === "max" ? "do " : "") + (m.approx ? "cca " : "") + t;
  if ((m.sprouts || []).length) t += (t ? ", " : "") + "výmladky " + st(m.sprouts);
  return t;
}

/* ---------------- souřadnice ---------------- */
// přijme "50.5272475N, 14.0108600E", "50.52 14.01", "50°31'38.1\"N 14°0'39.1\"E", odkaz mapy.cz / Google
export function parseCoords(input) {
  if (!input) return null;
  let s = String(input).trim();
  const url = s.match(/[?&](?:x=)(-?\d+\.\d+).*?[?&]y=(-?\d+\.\d+)/); // mapy.cz: x=lon, y=lat
  if (url) return check(+url[2], +url[1]);
  const g = s.match(/(?:query=|@|q=)(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
  if (g) return check(+g[1], +g[2]);
  const dms = [...s.matchAll(/(\d+(?:[.,]\d+)?)\s*°\s*(?:(\d+(?:[.,]\d+)?)\s*['′]\s*)?(?:(\d+(?:[.,]\d+)?)\s*(?:"|″|''))?\s*([NSEWVZJ])?/gi)];
  if (dms.length >= 2) {
    const v = dms.slice(0, 2).map(m => {
      let d = +m[1].replace(",", ".") + (m[2] ? +m[2].replace(",", ".") / 60 : 0) + (m[3] ? +m[3].replace(",", ".") / 3600 : 0);
      if (m[4] && /[SWZ]/i.test(m[4])) d = -d;
      return { d, h: (m[4] || "").toUpperCase() };
    });
    if (/[EV]/.test(v[0].h) || /[N]/.test(v[1].h)) return check(v[1].d, v[0].d);
    return check(v[0].d, v[1].d);
  }
  const nums = s.replace(/(\d),(\d)/g, "$1.$2").match(/-?\d+(?:\.\d+)?/g);
  if (nums && nums.length >= 2) {
    let a = +nums[0], b = +nums[1];
    if (/^\s*-?\d+(?:\.\d+)?\s*[EV]/i.test(s)) [a, b] = [b, a];
    return check(a, b);
  }
  return null;
  function check(lat, lon) {
    if (!(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180)) return null;
    if (lat < 40 && lon > 40) [lat, lon] = [lon, lat]; // prohozené pořadí (ČR)
    return { lat: +lat.toFixed(7), lon: +lon.toFixed(7) };
  }
}

export function hav(a, b) {
  const R = 6371, dLa = (b.lat - a.lat) * Math.PI / 180, dLo = (b.lon - a.lon) * Math.PI / 180;
  const x = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/* ---------------- úpravy se značkami ---------------- */
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// Aplikuje změny polí (patch) na záznam, označí čas změny jednotlivých polí a zapíše historii.
// Položky kolekcí (měření, fotky) dostanou vlastní značku ts.
// Předchozí hodnoty do historie (was): pole → stará hodnota, u kolekcí { id položky: null (nová) | stará položka }.
// Nová hodnota se neukládá – je v záznamu, nebo v was další změny. Bez velkých a dopočítaných částí, ať záznam neroste.
const WAS_SKIP = new Set(["site", "layout", "rows", "genotypes"]), WAS_DROP = new Set(["ts", "auto", "fm", "file", "thumb", "original", "w", "h"]);
const small = i => Object.fromEntries(Object.entries(i).filter(([k, v]) => v != null && !WAS_DROP.has(k)));
function previous(rec, out, changed) {
  const was = {};
  for (const k of changed) if (!WAS_SKIP.has(k)) {
    if (!COLLECTIONS[rec.type]?.includes(k)) { was[k] = rec[k] ?? null; continue; }
    const old = new Map((rec[k] || []).map(i => [i.id, i])), d = {};
    for (const i of out[k]) { const o = old.get(i.id); if (!o || !same(o, i)) d[i.id] = o ? small(o) : null; }
    if (Object.keys(d).length) was[k] = d;
  }
  return Object.keys(was).length ? { was } : {};
}
// from = kdo údaj pořídil v terénu, když ho do katalogu přidal někdo jiný (who)
export function applyPatch(rec, patch, who, now = nowISO(), from = null) {
  const out = structuredClone(rec);
  out._ts = out._ts || {}; out.history = out.history || [];
  const changed = [];
  for (const [k, v] of Object.entries(patch)) {
    if (META.has(k)) continue;
    if (COLLECTIONS[rec.type]?.includes(k)) {
      const old = new Map((out[k] || []).map(i => [i.id, i]));
      const next = (v || []).map(i => {
        const o = old.get(i.id); const { ts, ...a } = i; const { ts: ots, ...b } = o || {};
        return o && same(a, b) ? o : { ...i, ts: now };
      });
      // položky, které v novém seznamu chybí, se označí jako smazané
      for (const [id, o] of old) if (!next.some(i => i.id === id) && !o.deleted) next.push({ id, deleted: true, ts: now });
      for (const [id, o] of old) if (o.deleted && !next.some(i => i.id === id)) next.push(o);
      if (!same(next, out[k])) { out[k] = next; changed.push(k); }
      continue;
    }
    if (!same(out[k], v)) { out[k] = v ?? null; out._ts[k] = now; changed.push(k); }
  }
  if (!changed.length) return { rec, changed };
  const isNew = !out.created;
  out.updated = now; out.updatedBy = who || null;
  if (!out.created) { out.created = now; out.createdBy = who || null; }
  out.history = [...out.history, { at: now, by: who || null, ...(from && from !== who ? { from } : {}), fields: changed, ...(isNew ? {} : previous(rec, out, changed)) }].slice(-HISTORY_MAX);
  return { rec: out, changed };
}

// živé položky kolekce (bez smazaných)
export const live = arr => (arr || []).filter(i => !i.deleted);

/* ---------------- slučování dvou verzí ---------------- */
const tsOf = (r, k) => (r._ts && r._ts[k]) || "";
// deterministické: obě strany dojdou ke stejnému výsledku bez ohledu na pořadí
function pick(a, b, ta, tb) {
  if (ta !== tb) return ta > tb ? a : b;
  return JSON.stringify(a ?? null) >= JSON.stringify(b ?? null) ? a : b;
}
export function mergeRecords(a, b) {
  if (!a) return b; if (!b) return a;
  if (a.id !== b.id) throw new Error(`Nelze sloučit různé záznamy ${a.id} a ${b.id}`);
  const type = a.type || b.type;
  const out = { ...a, _ts: { ...(a._ts || {}) } };
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (META.has(k)) continue;
    if (COLLECTIONS[type]?.includes(k)) {
      const m = new Map();
      for (const i of [...(a[k] || []), ...(b[k] || [])]) {
        const o = m.get(i.id);
        m.set(i.id, o ? pick(o, i, o.ts || "", i.ts || "") : i);
      }
      const order = [...(a[k] || []), ...(b[k] || [])].map(i => i.id);
      out[k] = [...new Set(order)].map(id => m.get(id));
      continue;
    }
    const ta = tsOf(a, k), tb = tsOf(b, k);
    out[k] = pick(a[k], b[k], ta, tb) ?? null;
    const t = ta > tb ? ta : tb; if (t) out._ts[k] = t;
  }
  out.updated = (a.updated || "") > (b.updated || "") ? a.updated : b.updated;
  out.updatedBy = out.updated === a.updated ? a.updatedBy : b.updatedBy;
  out.created = [a.created, b.created].filter(Boolean).sort()[0] || null;
  const h = new Map();
  for (const e of [...(a.history || []), ...(b.history || [])]) h.set(e.at + "|" + e.by + "|" + e.fields.join(","), e);
  out.history = [...h.values()].sort((x, y) => x.at < y.at ? -1 : 1).slice(-HISTORY_MAX);
  return out;
}

/* ---------------- serializace ---------------- */
export function serialize(rec) {
  const order = ORDER[rec.type] || [];
  const o = {};
  for (const k of order) if (k in rec) o[k] = rec[k];
  for (const k of Object.keys(rec).sort()) if (!(k in o)) o[k] = rec[k];
  return JSON.stringify(o, null, 1) + "\n";
}
export function parseRecord(text, path) {
  let r;
  try { r = JSON.parse(text); } catch (e) { throw new Error(`${path}: neplatný JSON (${e.message})`); }
  if (!r || typeof r !== "object" || !r.id || !r.type) throw new Error(`${path}: chybí id nebo typ záznamu`);
  if (r.schema > SCHEMA) throw new Error(`${path}: záznam je z novější verze aplikace (schéma ${r.schema}) – aktualizujte aplikaci`);
  return upgrade(r);
}
// převod starších verzí formátu (zatím jen jedna verze)
function upgrade(r) { return r; }

/* ---------------- další pozorování stromu ---------------- */
// Položka kolekce obs: { id, kind, date ("2026-09-20", jen rok "2025" nebo null = neznámé), value, author, note, photo? (id fotky) }
//   kind: "height" = výška stromu (m), "crown" = nasazení koruny (m), "nofruit" = v daném roce bez plodů (value null)
// Výška a nasazení koruny dřív byly pevná pole stromu (height, crown) – čtou se jako pozorování bez data.
export const TREE_OBS = { height: { label: "Výška stromu", unit: "m" }, crown: { label: "Nasazení koruny", unit: "m" }, nofruit: { label: "Bez plodů", unit: "" } };
export function treeObsFrom({ kind, date, value, author, note, photo }, id = newId(8)) {
  if (!TREE_OBS[kind]) return null;
  const v = value === "" || value == null ? null : +String(value).replace(",", ".");
  if (kind === "height" && !(v > 0 && v < 60)) return null;
  if (kind === "crown" && !(v >= 0 && v < 60)) return null; // 0 = koruna od země
  return { id, kind, date: date ? String(date) : null, value: kind === "nofruit" ? null : v, author: author || null, note: note || null, ...(photo ? { photo } : {}) };
}

/* ---------------- pozorování plodů ---------------- */
// Položka kolekce fruitObs: { id, date ("2026-09-20" nebo jen rok "2025"), author, weight (průměr g/plod),
//   weightTotal (g), weightN (počet vážených plodů), width, length (průměr cm), sizeN (počet měřených plodů),
//   sugar (cukernatost ve °Bx), note, photo (id fotky u stromu, volitelně) }
//   jen když jsou známé: widthSd, lengthSd (směrodatná odchylka mezi plody, cm), lengthN (u kolika plodů je změřená délka,
//   když to nejsou všechny – plody otočené stopkou k fotoaparátu délku neukážou), approx: true (měřítko jen odhadnuté),
//   auto: { v (verze programu), px (bodů fotky na mm), man (true = opravené nebo potvrzené ručně v measure-tool.js), fruits: [{ len, w, ws, wc, min, max, x, y, up (1 = směr ke stopce je změřený, ne odvozený z užšího konce) }] } – jednotlivé plody
//   (mm: délka stopka–kalich, největší šířka, šířka ve čtvrtině délky od stopky a od kalichu, nejmenší a největší průměr; x, y = střed na fotce;
//   obrys se neukládá, skládá ho fruitOutline ve fruit.js), odečtené programem z připojené fotky (tools/measure-photos.mjs); aplikace pak místo width a length
//   používá průměry programu (withMeasured ve fruit.js)
export const FEW_FRUITS = 10; // z méně plodů je průměr jen orientační
export function sdOf(vals) {
  const v = vals.filter(x => x != null); if (v.length < 2) return null;
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.round(Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (v.length - 1)) * 100) / 100;
}
// proč jsou rozměry (hmotnost) jen orientační; null = nejsou
export function roughWhy(o, k = "size") {
  const n = (k === "weight" ? o.weightN : o.sizeN) || 1, why = [];
  if (n < FEW_FRUITS) why.push(`jen ${n} ${n === 1 ? "plod" : n < 5 ? "plody" : "plodů"}, spolehlivý průměr chce aspoň ${FEW_FRUITS}`);
  if (k === "size" && o.approx) why.push("měřítko je jen odhad");
  return why.length ? why.join("; ") : null;
}
// "100 g / 10" → průměr; vrací null, když nic nedává smysl
export function fruitObsFrom({ date, author, weightTotal, weightN, width, length, sizeN, sugar, note, photo, widthSd, lengthSd, lengthN, approx, auto }, id = newId(8)) {
  const num = v => (v === "" || v == null || !isFinite(+v) || +v <= 0) ? null : +v;
  const wt = num(weightTotal), wn = num(weightN) ?? (wt != null ? 1 : null);
  const o = { id, date: date || null, author: author || null, weight: wt != null && wn ? Math.round(wt / wn * 10) / 10 : null,
    weightTotal: wt, weightN: wt != null ? wn : null, width: num(width), length: num(length), sizeN: num(sizeN),
    sugar: num(String(sugar ?? "").replace(",", ".")) != null && +String(sugar).replace(",", ".") < 50 ? +String(sugar).replace(",", ".") : null, note: note || null, photo: photo || null };
  if (o.width != null || o.length != null) o.sizeN = o.sizeN ?? 1; else o.sizeN = null;
  const sd = v => v === "" || v == null || !isFinite(+v) || +v < 0 ? null : Math.round(+v * 100) / 100;
  if (o.width != null && o.sizeN > 1 && sd(widthSd) != null) o.widthSd = sd(widthSd);
  if (o.length != null && (num(lengthN) ?? o.sizeN) > 1 && sd(lengthSd) != null) o.lengthSd = sd(lengthSd);
  if (o.length != null && num(lengthN) != null && +lengthN < o.sizeN) o.lengthN = +lengthN;
  if (approx && o.sizeN != null) o.approx = true;
  if (auto?.fruits?.length && o.photo && o.sizeN != null) o.auto = auto;
  return o.weight == null && o.width == null && o.length == null && o.sugar == null ? null : o;
}

// Syncthing pojmenovává konfliktní kopie "<jméno>.sync-conflict-20261121-101500-ABCDEFG.json"
export const CONFLICT_RE = /^(.+?)\.sync-conflict-\d{8}-\d{6}-[A-Z0-9]{7}(\.[^.]+)?$/;
export function conflictBase(name) { const m = name.match(CONFLICT_RE); return m ? m[1] + (m[2] || "") : null; }
export const isTempName = n => n.startsWith(".") || n.startsWith("~") || n.endsWith(".tmp") || n.endsWith(".crswap");

/* ---------------- kontrola záznamu ---------------- */
export function validateTree(r, all = []) {
  const e = [];
  const hb = parseHabitat(r.habitat); if (hb && hb.unknown.length) e.push({ lvl: "warn", f: "habitat", msg: `Typ stanoviště „${r.habitat}“ obsahuje neznámý kód ${hb.unknown.join("")} (S, L, E, V).` });
  if (!r.name && !r.short) e.push({ lvl: "err", f: "name", msg: "Chybí název stromu." });
  if ((r.lat == null) !== (r.lon == null)) e.push({ lvl: "err", f: "gps", msg: "Souřadnice jsou neúplné." });
  if (r.lat != null && !(r.lat > 48.4 && r.lat < 51.2 && r.lon > 12 && r.lon < 19)) e.push({ lvl: "warn", f: "gps", msg: "Souřadnice leží mimo Českou republiku." });
  if (r.inv) {
    const dup = all.filter(o => o.id !== r.id && !o.archived && o.inv && String(o.inv).trim() === String(r.inv).trim());
    if (dup.length) e.push({ lvl: "warn", f: "inv", msg: `Inventární číslo ${r.inv} už má: ${dup.map(d => d.short || d.name).join(", ")}.` });
  }
  if (r.alt != null && !(r.alt > 100 && r.alt < 1000)) e.push({ lvl: "warn", f: "alt", msg: "Nadmořská výška vypadá neobvykle." });
  if (r.height != null && !(r.height > 0 && r.height < 40)) e.push({ lvl: "warn", f: "height", msg: "Výška stromu vypadá neobvykle." });
  for (const m of live(r.measurements)) {
    if (m.eq != null && !(m.eq > 0 && m.eq < 800)) e.push({ lvl: "warn", f: "measurements", msg: `Měření ${m.year || ""}: obvod ${circText(m)} vypadá neobvykle.` });
  }
  return e;
}
