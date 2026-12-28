import { threatText } from "./threat.js";
import { ripeLabel } from "./fruit.js";
// Historie změn: co se v katalogu změnilo, kdo to změnil a které změny si vyžádaly nový balíček stromů pro telefony.
// Vychází z historie jednotlivých záznamů (pole history, viz applyPatch v model.js).
const FIELD_LABELS = { site: "stanoviště", measurements: "měření", fruitObs: "pozorování plodů", obs: "výška, koruna, plodnost, ohrožení", photos: "fotky", mainPhoto: "hlavní fotka", lat: "GPS", lon: "GPS", short: "název", subname: "doplňující název", visit: "seznam k návštěvě", formerNames: "dřívější názvy", name: "dlouhý název", inv: "inv. č.", alt: "nadm. výška", height: "výška", crown: "koruna", habitat: "typ", ripening: "zrání", status: "kategorie", note: "poznámka", cultivars: "kultivar", area: "lokalita", archived: "vyřazení" };
const LABELS = { ...FIELD_LABELS, measurements: "obvod kmene", name: "název", place: "lokalita", acc: "GPS", ripe: "zrání", poly: "polykormon", fruit: "plody" };
const OBS = { height: "výška", crown: "koruna", threat: "ohrožení", nofruit: "bez plodů" };
// druhy pozorování zapsaných v této změně (položky nesou stejný čas); smazané nebo mezitím přepsané druh neprozradí
const labelsOf = (rec, h, f) => {
  const k = f === "obs" ? [...new Set((rec.obs || []).filter(o => o.ts === h.at && OBS[o.kind]).map(o => OBS[o.kind]))] : [];
  return k.length ? k : [f === "obs" ? "pozorování stromu" : LABELS[f] || f];
};
const NEW = "nový strom", MAX = 1000; // popisek zprávy smí mít nejvýš 1024 znaků

// týž člověk zapsaný pod různými jmény (jméno se v Nastavení píše ručně); data zůstávají, sjednocuje se jen zobrazení
const ALIAS = { "F": "František Blachowicz", "František": "František Blachowicz", "Frantisek": "František Blachowicz", "Frantisek Blachowicz": "František Blachowicz" };
const person = s => Object.hasOwn(ALIAS, s || "") ? ALIAS[s] : s || "";

const count = c => `${c} ${c === 1 ? "strom" : c > 1 && c < 5 ? "stromy" : "stromů"}`;
const byInv = (a, b) => String(a).localeCompare(String(b), "cs", { numeric: true });
function which(ids, inv) {
  const nums = ids.map(id => inv.get(id)).filter(x => x != null && x !== "").sort(byInv);
  if (ids.length === 1 && !nums.length) return "strom bez čísla";
  return ids.length > 6 || nums.length < ids.length ? count(ids.length) : "č. " + nums.join(", ");
}

/* ---------- historie celého katalogu (otevírá se z Nastavení) ---------- */
const ORCH = { ...LABELS, genotypes: "genotypy", rows: "řady", layout: "rozvržení", suppliers: "dodavatelé", altRange: "nadm. výška" };
const dayOf = at => { const d = new Date(at), p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
// druhy změn v jedné položce historie záznamu
export function changeLabels(r, h) {
  const orch = r.type === "orchard";
  if (h.at === r.created) return [orch ? "nová výsadba" : NEW];
  return [...new Set(h.fields.flatMap(f => orch ? [ORCH[f] || f] : f === "site" || f === "alt" ? [FIELD_LABELS[f]] : labelsOf(r, h, f)))];
}
// hodnota pole (nebo položky kolekce) po dané změně: z was nejbližší další změny, jinak ze záznamu; undefined = neznámá
// (změny z doby, kdy se was ještě nezapisovalo)
const coll = (r, f) => ["measurements", "fruitObs", "obs", "photos"].includes(f) && Array.isArray(r[f]);
function valueAfter(r, i, f, id) {
  for (const h of r.history.slice(i + 1)) if (h.fields.includes(f)) {
    if (id == null) return h.was && f in h.was ? h.was[f] : undefined;
    if (h.was?.[f] && id in h.was[f]) return h.was[f][id] || undefined;
  }
  const at = r.history[i].at;
  if (id == null) return r.history[i].was || r._ts?.[f] === at ? r[f] ?? null : undefined;
  const x = r[f].find(x => x.id === id); return x?.ts === at ? x : undefined;
}
const n = v => String(v).replace(".", ","), cut = s => s.length > 160 ? s.slice(0, 159).trimEnd() + "…" : s;
const KIND = { tree: "strom", fruit: "plody", seed: "semena" };
const ITEM = {
  measurements: m => `${m.text ?? m.eq ?? "?"} cm${m.year ? ` (${m.year})` : ""}`,
  fruitObs: o => [o.weight != null ? `${n(o.weight)} g` : "", o.width != null || o.length != null ? `${o.width != null ? n(o.width) : "?"} × ${o.length != null ? n(o.length) : "?"} cm` : "", o.sugar != null ? `${n(o.sugar)} °Bx` : "", o.date ? `(${String(o.date).slice(0, 4)})` : ""].filter(Boolean).join(" "),
  obs: o => o.kind === "threat" ? threatText(o) : o.kind === "nofruit" ? (o.date ? `(${String(o.date).slice(0, 4)})` : "") : o.value != null ? `${n(o.value)} m` : "",
  photos: p => [KIND[p.kind] || "", p.caption ? `„${p.caption}“` : ""].filter(Boolean).join(" "),
};
const gps = r => r.lat == null ? "" : `${n(r.lat)}; ${n(r.lon)}`;
function valueText(f, v) {
  if (v == null || v === "" || Array.isArray(v) && !v.length) return "";
  if (f === "ripe") return ripeLabel(v);
  if (f === "visit") return v.note || "na seznamu";
  if (typeof v === "boolean") return v ? "ano" : "ne";
  if (Array.isArray(v)) return cut(v.map(x => typeof x === "object" ? x?.name || "" : x).filter(Boolean).join(", "));
  if (f === "fruit") return cut(Object.values(v).flat().filter(x => typeof x === "string" || typeof x === "number").join(", "));
  return typeof v === "object" || f === "mainPhoto" ? "" : cut(n(v));
}
const NOVAL = "(prázdné)";
const change = (label, a, b, known) => ({ label, text: known && a !== b && (a || b) ? (a ? `${a} → ${b || NOVAL}` : b) : b || "" });
// co přesně se změnilo v i-té položce historie: [{ label, text }]; text = nová hodnota, u změn s was „stará → nová“
// safe = bez poloh, názvů, poznámek a popisků (pro nešifrovanou zprávu); f = pole záznamu
const SAFE = new Set(["measurements", "fruitObs", "obs", "photos", "status", "archived", "habitat", "poly", "ripe", "visit", "inv"]);
export function changeDetails(r, i, { safe = false } = {}) {
  const out = details(r, i, safe);
  return safe ? out.map(d => SAFE.has(d.f) && !(d.f === "measurements" && /[^\d\s+,.;()×→–cm-]/.test(d.text.replace(/smazáno: |upraveno: |\(prázdné\)/g, ""))) ? d : { ...d, text: "" }) : out;
}
function details(r, i, safe) {
  const h = r.history[i], orch = r.type === "orchard", out = [];
  if (h.at === r.created) return [{ f: null, label: orch ? "nová výsadba" : NEW, text: "" }];
  const item = f => safe && f === "photos" ? p => KIND[p.kind] || "" : ITEM[f];
  const nameOf = f => orch ? ORCH[f] || f : f === "site" || f === "alt" ? FIELD_LABELS[f] : LABELS[f] || f;
  for (const f of h.fields) {
    if (coll(r, f)) {
      const w = h.was?.[f], ids = w ? Object.keys(w) : r[f].filter(x => x.ts === h.at).map(x => x.id), sum = new Map();
      for (const id of ids) {
        const o = w?.[id], x = valueAfter(r, i, f, id); if (w && !o && x?.deleted) continue; // vzniklo a zase zmizelo
        const kind = (x && !x.deleted ? x : o)?.kind, label = f === "obs" ? OBS[kind] || "pozorování stromu" : LABELS[f] || f;
        const a = o && !o.deleted ? item(f)(o) : "", b = x && !x.deleted ? item(f)(x) : "";
        let text;
        if (x?.deleted) text = `smazáno${a ? ": " + a : ""}`;
        else if (!o) text = w && f === "photos" ? `přidáno: ${b}` : b;
        else if (a !== b) text = `${a || NOVAL} → ${b || NOVAL}`;
        else text = f === "photos" && x?.gpsOrig && !o.gpsOrig ? `opravena poloha: ${b}` : `upraveno: ${b}`;
        const k = label + "|" + text; if (sum.has(k)) sum.get(k).c++; else sum.set(k, { label, text, c: 1 }); // stejné položky (víc fotek) dohromady
      }
      if (!sum.size && !(w && ids.length)) out.push({ f, label: f === "obs" ? "pozorování stromu" : LABELS[f] || f, text: "" });
      for (const { label, text, c } of sum.values()) out.push({ f, label, text: cut(text) + (c > 1 ? ` (${c}×)` : "") });
    } else if (f === "lat" || f === "lon") {
      if (out.some(x => x.label === LABELS.lat)) continue;
      const w = h.was, known = !!w, a = known ? gps({ lat: "lat" in w ? w.lat : valueAfter(r, i, "lat"), lon: "lon" in w ? w.lon : r.lon }) : "", la = valueAfter(r, i, "lat"), lo = valueAfter(r, i, "lon");
      const b = la != null || lo != null ? gps({ lat: la ?? r.lat, lon: lo ?? r.lon }) : ""; out.push({ f, ...change(LABELS.lat, a, b, known) });
    } else if (f === "acc" && h.fields.includes("lat")) continue;
    else {
      const known = !!h.was && f in h.was, v = valueAfter(r, i, f), a = known ? valueText(f, h.was[f]) : "", b = v === undefined ? "" : valueText(f, v);
      if (f === "visit") { const op = known && h.was.visit ? "upraveno" : "přidáno"; out.push({ f, label: LABELS.visit, text: v === undefined ? "" : v === null ? "odebráno" : v.note && !safe ? `${op}: ${cut(v.note)}` : op }); continue; }
      const c = { f, ...change(nameOf(f), a, b, known) };
      if (!c.text && v === null && f !== "mainPhoto" && f !== "site") c.text = "smazáno";
      if (f === "archived") c.text = v === undefined ? "" : v ? "vyřazeno" : "vráceno do evidence";
      if (!out.some(x => x.label === c.label && x.text === c.text)) out.push(c); // název a dlouhý název bývají stejné
    }
  }
  return out;
}
// Změny bez lidské ruky mají v historii jednoho autora; pod jakým názvem se zapsaly, zůstává jako důvod (why).
// Patří sem nástroje z tools/, jednorázové úpravy od AI a stanovištní údaje, které si aplikace stahuje sama (zapisují se pod
// jménem toho, kdo má katalog otevřený). Nové nástroje ať zapisují pod názvem „auto: co dělají“, seznam je jen pro starší.
export const AUTO = "automatické úpravy";
const SCRIPTS = new Set(["strukturované obvody", "normalizace názvů", "vlastnosti plodů z poznámky", "přepočet klimatu (bod mřížky)", "horizont z dlaždice DMR 5G", "doplnění klimatu", "pozorování místo pevných hodnot",
  "bez automatických poznámek", "odstranění stejných fotek", "strukturovaná doba zrání", "kódy typu stanoviště", "rozměry z fotek s měřítkem", "datum fotek z popisu", "automatické měření plodů", "výběr hlavních fotek",
  "ohrožení převzaté z poznámky", "odstranění poznámky o převzetí", "cukernatost v °Bx", "mladý strom podle poznámky", "smazání dvojího pozorování plodů", "polykormon jako samostatný znak", "sloučení sester",
  "odstranění dvojitého měření z téže fotky", "oprava osy plodu 19", "podle poznámky u stromu", "údržba dat"]);
export function authorOf(h) {
  const by = h.by || "", auto = /^auto: *(.+)/.exec(by);
  if (auto || SCRIPTS.has(by) || /^import( |$)/.test(by)) return { who: AUTO, by: null, why: auto ? auto[1] : by };
  if (h.fields.length === 1 && h.fields[0] === "site") return { who: AUTO, by: null, why: "stažení stanovištních údajů" };
  const who = person(h.from || by), adder = h.from ? person(by) : "";
  return { who: who || "neznámý autor", by: adder && adder !== who ? adder : null, why: null };
}
export const PAUSE = 30 * 60000; // po delší přestávce začíná nový blok změn téhož autora
// recs = záznamy stromů a výsadeb; keep(záznam, { who, label }) vybírá změny
// → dny od nejnovějšího: [{ day, rows: [{ who, by (kdo přidal údaj z terénu) | null, why (název automatické úpravy) | null, first, last, items: [{ id, i, at, labels }] }] }]
// sends = deník odeslaných balíčků ({ at, by, … }), v historii jako automatická úprava
export function changeLog(recs, keep = () => true, sends = []) {
  const all = sends.filter(s => keep({}, { who: AUTO, label: SENT })).map(send => ({ who: AUTO, by: null, why: "odeslání balíčku do telefonů", id: null, i: 0, at: send.at, labels: [SENT], send }));
  for (const r of recs) for (const [i, h] of (r.history || []).entries()) {
    const { who, by, why } = authorOf(h), labels = changeLabels(r, h).filter(label => keep(r, { who, label }));
    if (labels.length) all.push({ who, by, why, id: r.id, i, at: h.at, labels });
  }
  all.sort((a, b) => a.at < b.at ? 1 : a.at > b.at ? -1 : b.i - a.i);
  const open = new Map(), days = new Map();
  for (const { who, by, why, ...x } of all) {
    const day = dayOf(x.at), k = [who, by, why].join("|"); let w = open.get(k);
    if (!w || w.day !== day || Date.parse(w.first) - Date.parse(x.at) > PAUSE) {
      w = { day, who, by, why, first: x.at, last: x.at, items: [] }; open.set(k, w);
      if (!days.has(day)) days.set(day, []); days.get(day).push(w);
    }
    w.first = x.at; w.items.push(x);
  }
  return [...days].map(([day, rows]) => ({ day, rows }));
}

/* ---------- které změny si vyžádaly nový balíček ---------- */
// údaj v balíčku → pole záznamu, jejichž změna ho mění; potřeby sběru a body návštěvy závisí na většině údajů
const NEED = ["measurements", "fruitObs", "obs", "photos", "note", "status", "archived", "ripe", "ripening", "habitat", "poly", "lat", "lon", "acc", "fruit", "visit", "height", "crown"];
const DIRECT = { inv: ["inv"], short: ["short"], sub: ["subname"], lat: ["lat"], lon: ["lon"], obv: ["measurements"], obvY: ["measurements"], oc: ["measurements"], st: ["status", "archived"], ripe: ["ripe", "ripening"], vis: ["visit"], va: ["visit"], ku: ["site"] };
const GONE = new Set(["alt", "zr", "typ", "poly", "ph"]); // byly v balíčcích starších verzí
const eq = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
// víc po sobě jdoucích změn téhož autora u stromu → výsledný rozdíl (první původní hodnota → poslední nová)
function netDetails(r, idx, opt) {
  const H = idx.map(i => r.history[i]);
  if (idx.length < 2 || !H.every(h => h.was)) return idx.flatMap(i => changeDetails(r, i, opt));
  const was = {}, last = idx.at(-1);
  for (const h of H) for (const [f, v] of Object.entries(h.was)) was[f] = coll(r, f) ? { ...v, ...was[f] } : f in was ? was[f] : v;
  const history = [...r.history]; history[last] = { ...H.at(-1), fields: [...new Set(H.flatMap(h => h.fields))], was };
  return changeDetails({ ...r, history }, last, opt);
}
// trees = stromy katalogu ({ id, inv, rec }), pack a old = nový a minulý balíček → změny, kvůli kterým se balíčky liší:
// { list: [{ id, inv, who, by, why, at: [časy změn v historii], details: [{ label, text }] }], gone: [inv. č. smazaných], recalc (počet stromů jen s přepočtem) }
export function packChanges(trees, pack, old) {
  const A = new Map(old.trees.map(t => [t.id, t])), B = new Map(pack.trees.map(t => [t.id, t])), since = Date.parse(old.created) || 0;
  const list = [], names = !sameNames(old, pack); let recalc = 0;
  for (const t of trees) {
    const r = t.rec, a = A.get(t.id), b = B.get(t.id), hist = r.history || [], direct = new Set(), any = new Set();
    if (a && b) for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { if (!GONE.has(k) && !eq(a[k], b[k])) { for (const f of DIRECT[k] || NEED) any.add(f); for (const f of DIRECT[k] || []) direct.add(f); } }
    else if (a || b) for (const f of ["lat", "lon"]) { any.add(f); direct.add(f); }
    else if (names) for (const f of ["short", "archived"]) any.add(f); // strom bez GPS: v balíčku je jen jeho název
    if (!any.size) continue;
    const born = h => h.at === r.created, fresh = hist.map((h, i) => i).filter(i => Date.parse(hist[i].at) > since && (!a && born(hist[i]) || hist[i].fields.some(f => any.has(f))));
    // starší změna, která dorazila přes Syncthing až po minulém balíčku
    for (const f of direct) if (!fresh.some(i => hist[i].fields.includes(f) || born(hist[i]))) { const i = hist.findLastIndex(h => h.fields.includes(f)); if (i >= 0 && !fresh.includes(i)) fresh.push(i); }
    if (!fresh.length) { if (a || b) recalc++; continue; }
    fresh.sort((x, y) => x - y);
    const by = new Map(); for (const i of fresh) { const w = authorOf(hist[i]), k = [w.who, w.by, w.why].join("|"); if (!by.has(k)) by.set(k, { ...w, idx: [] }); by.get(k).idx.push(i); }
    for (const { idx, ...w } of by.values()) {
      const nw = idx.some(i => born(hist[i]));
      const details = nw ? [{ label: NEW, text: "" }] : netDetails(r, idx, { safe: true }).filter(d => any.has(d.f)).map(({ label, text }) => ({ label, text }));
      if (details.length) list.push({ id: t.id, inv: t.inv ?? null, ...w, at: idx.map(i => hist[i].at), details });
    }
  }
  const ids = new Set(trees.map(t => t.id));
  return { list, gone: old.trees.filter(t => !ids.has(t.id)).map(t => t.inv ?? null), recalc };
}
const sameNames = (a, b) => eq([...a.names || []].sort(), [...b.names || []].sort());
// Stojí rozdíl proti balíčku ve skupině za nové odeslání? ch = výsledek packChanges
//   "send"  = změnil se údaj, který telefon ukazuje (nebo zmizel zamítnutý nový strom)
//   "same"  = telefonům by nic nepřinesl: stejné údaje, nebo se jen jinak spočítaly priority (třeba starší verze aplikace na druhém počítači;
//             ty počkají do další změny, nejdéle RECALC). Nový strom čekající na kontrolu vidí telefon, který ho založil, i bez balíčku.
//   "stale" = balíček ve skupině vznikl z novějších dat, tady ještě nejsou (Syncthing); po STALE už se nečeká (nejnovější strom mohl být smazán)
export const STALE = 30 * 60000, RECALC = 6 * 3600000;
export function packVerdict(pack, old, ch, now = Date.now()) {
  if (!old) return "send";
  if (old.upto && old.upto > (pack.upto || "") && now - Date.parse(old.upto) < STALE) return "stale";
  const A = new Map(old.trees.map(t => [t.id, t])), B = new Map(pack.trees.map(t => [t.id, t]));
  if (ch.list.length || ch.gone.length || A.size !== B.size || !sameNames(old, pack) || (old.pending || []).some(id => !(pack.pending || []).includes(id))) return "send";
  let calc = false; for (const [id, b] of B) { const a = A.get(id); if (!a || Object.keys(DIRECT).some(k => !eq(a[k], b[k]))) return "send"; calc ||= ["nd", "vp", "vw"].some(k => !eq(a[k], b[k])); }
  return calc && now - (Date.parse(old.created) || 0) > RECALC ? "send" : "same";
}
// Text zprávy: přesně změny, kvůli kterým se balíček posílá. Zpráva není šifrovaná, proto stromy jen inventárním číslem a hodnoty
// jen u měření a výběrových údajů; u poloh, názvů, poznámek a popisků fotek je uvedeno jen to, že se změnily.
// ch = výsledek packChanges, null = minulý balíček není znám (first = žádný nebyl); waiting = autoři nových stromů čekajících na kontrolu
export function packCaption(n, ch, { first = false, waiting = [] } = {}) {
  const head = `🌳 Balíček stromů pro terén · ${count(n)}`;
  if (!ch) return `${head}\n\n${first ? "První seznam stromů pro telefony." : "Minulý balíček se nepodařilo stáhnout, změny nejde vypsat."}`;
  const who = new Map();
  for (const c of ch.list) { const k = c.why ? `${c.who} (${c.why})` : c.who; if (!who.has(k)) who.set(k, []); who.get(k).push(c); }
  const lines = [];
  for (const [name, L] of [...who].sort((a, b) => a[1].some(c => c.why) - b[1].some(c => c.why))) {
    const inv = new Map(L.map(c => [c.id, c.inv])), group = key => { const m = new Map(); for (const c of L) for (const k of key(c)) { if (!m.has(k)) m.set(k, new Set()); m.get(k).add(c.id); } return [...m].map(([k, ids]) => [which([...ids], inv), k]); };
    let g = group(c => [c.details.map(d => d.text ? `${d.label} ${d.text}` : d.label).join("; ")]);
    if (g.length > 10) g = group(c => new Set(c.details.map(d => d.label))); // hromadná úprava: jen druhy změn
    lines.push(`• ${name}`, ...g.map(([w, k]) => `   ${w}: ${k}`));
  }
  if (ch.gone.length) lines.push(`• smazáno: ${which(ch.gone.map((x, i) => i), new Map(ch.gone.map((x, i) => [i, x])))}`);
  if (waiting.length) lines.push(`• nové stromy z terénu čekají na kontrolu: ${waiting.length} (${[...new Set(waiting.map(w => person(w) || "neznámý autor"))].join(", ")})`);
  if (!lines.length) lines.push(ch.recalc ? `Přepočet priorit a potřeb sběru (${count(ch.recalc)}), údaje se nezměnily.` : "Vyřízené nové stromy z terénu, údaje ostatních stromů se nezměnily.");
  let out = `${head}\n`;
  for (const [i, l] of lines.entries()) {
    const line = l.length > 300 ? l.slice(0, 299).trimEnd() + "…" : l;
    if (out.length + line.length > MAX - 30) { out += `\n… a další (${lines.length - i})`; break; }
    out += "\n" + line;
  }
  return out;
}
export const SENT = "odeslání balíčku";
