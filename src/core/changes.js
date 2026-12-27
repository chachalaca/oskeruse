// Stručné vysvětlení ke zprávě s balíčkem stromů ve skupině Telegramu: co se v katalogu změnilo a kdo to změnil.
// Vychází z historie záznamů. Předchozí zpráva s balíčkem se ve skupině maže, proto se vypisují změny aspoň za
// posledních 24 hodin (nebo od minulého balíčku, je-li starší). Zpráva není šifrovaná: jen jména autorů, inventární
// čísla a druh změny – nikdy názvy stromů, polohy ani hodnoty.
export const FIELD_LABELS = { site: "stanoviště", measurements: "měření", fruitObs: "pozorování plodů", obs: "výška, koruna, plodnost, ohrožení", photos: "fotky", mainPhoto: "hlavní fotka", lat: "GPS", lon: "GPS", short: "název", subname: "doplňující název", visit: "seznam k návštěvě", formerNames: "dřívější názvy", name: "dlouhý název", inv: "inv. č.", alt: "nadm. výška", height: "výška", crown: "koruna", habitat: "typ", ripening: "zrání", status: "kategorie", note: "poznámka", cultivars: "kultivar", area: "lokalita", archived: "vyřazení" };
const LABELS = { ...FIELD_LABELS, measurements: "obvod kmene", name: "název", place: "lokalita", acc: "GPS", ripe: "zrání", poly: "polykormon", fruit: "plody" };
const OBS = { height: "výška", crown: "koruna", threat: "ohrožení", nofruit: "bez plodů" };
// druhy pozorování zapsaných v této změně (položky nesou stejný čas); smazané nebo mezitím přepsané druh neprozradí
const labelsOf = (rec, h, f) => {
  const k = f === "obs" ? [...new Set((rec.obs || []).filter(o => o.ts === h.at && OBS[o.kind]).map(o => OBS[o.kind]))] : [];
  return k.length ? k : [f === "obs" ? "pozorování stromu" : LABELS[f] || f];
};
const SKIP = new Set(["site", "alt", "altText", "legacy"]); // dopočítané údaje
const NEW = "nový strom", DAY = 864e5, MAX = 1000; // popisek zprávy smí mít nejvýš 1024 znaků
// údaj v balíčku → pole záznamu (změny starší než minulý balíček, které dorazily přes Syncthing až po něm)
const PACK_FIELDS = { inv: "inv", short: "short", sub: "subname", lat: "lat", lon: "lon", obv: "measurements", st: "status", ripe: "ripe", typ: "habitat", poly: "poly", ph: "photos", vis: "visit" };

const count = n => `${n} ${n === 1 ? "strom" : n > 1 && n < 5 ? "stromy" : "stromů"}`;
const byInv = (a, b) => String(a).localeCompare(String(b), "cs", { numeric: true });
function which(ids, inv) {
  const nums = ids.map(id => inv.get(id)).filter(x => x != null && x !== "").sort(byInv);
  return ids.length > 6 || nums.length < ids.length ? count(ids.length) : "č. " + nums.join(", ");
}

// trees = stromy katalogu ({ id, inv, rec }), pack = nový balíček, old = minulý balíček ze skupiny (nebo null)
export function packCaption(trees, pack, old = null, now = Date.now()) {
  const head = `🌳 Balíček stromů pro terén · ${count(pack.trees.length)}`;
  const last = Date.parse(old?.created || ""), since = Math.min(now - DAY, last || Infinity);
  const inv = new Map(trees.map(t => [t.id, t.inv])), who = new Map(); // autor → { at, what: druh změny → stromy }
  const add = (h, label, id) => {
    const k = h.from || h.by || "neznámý autor", w = who.get(k) || { at: "", what: new Map() }; who.set(k, w);
    if (h.at > w.at) w.at = h.at;
    if (!w.what.has(label)) w.what.set(label, new Set()); w.what.get(label).add(id);
  };
  const before = new Map((old?.trees || []).map(t => [t.id, t])), after = new Map(pack.trees.map(t => [t.id, t]));
  for (const t of trees) {
    const hist = t.rec.history || [];
    for (const h of hist) if (Date.parse(h.at) >= since) {
      if (h.at === t.rec.created) add(h, NEW, t.id);
      else for (const f of h.fields) if (!SKIP.has(f)) for (const l of labelsOf(t.rec, h, f)) add(h, l, t.id);
    }
    const a = before.get(t.id), b = after.get(t.id);
    if (a && b) for (const [k, f] of Object.entries(PACK_FIELDS)) if (JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)) {
      const h = hist.findLast(h => h.fields.includes(f)); if (h && Date.parse(h.at) < since) add(h, LABELS[f], t.id);
    }
  }
  const lines = [...who].sort((a, b) => a[1].at < b[1].at ? 1 : -1).map(([name, w]) => {
    const groups = new Map(); // stejné stromy → druhy změn dohromady
    for (const [label, ids] of w.what) { const k = [...ids].sort().join(); if (!groups.has(k)) groups.set(k, { ids: [...ids], labels: [] }); groups.get(k).labels.push(label); }
    return `• ${name}: ${[...groups.values()].map(g => `${g.labels.join(", ")} (${which(g.ids, inv)})`).join("; ")}`;
  });
  const gone = [...before.keys()].filter(id => !inv.has(id));
  if (gone.length) lines.push(`• smazáno: ${which(gone, new Map([...before].map(([id, t]) => [id, t.inv])))}`);
  if (pack.pending?.length) lines.push(`• nové stromy z terénu čekají na kontrolu: ${pack.pending.length}`);
  if (!lines.length) return `${head}\n\n${old ? "Přepočet priorit a potřeb sběru, údaje stromů se nezměnily." : "První seznam stromů pro telefony."}`;
  const from = last && last < now - DAY ? "od " + new Date(last).toLocaleDateString("cs-CZ") : "za posledních 24 hodin";
  let out = `${head}\n\nZměny ${from}:`;
  for (const [i, l] of lines.entries()) {
    const line = l.length > 300 ? l.slice(0, 299).trimEnd() + "…" : l;
    if (out.length + line.length > MAX - 30) { out += `\n… a další (${lines.length - i})`; break; }
    out += "\n" + line;
  }
  return out;
}
