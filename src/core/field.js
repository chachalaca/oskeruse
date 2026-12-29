// Terénní režim: výměna dat mezi katalogem (počítač, složka se Syncthingem) a telefonem.
//
// Balíček pro telefon (posílá se šifrovaně do skupiny v Telegramu, viz tg.js):
//   { app: "oskeruse-balicek", version: 1, created, upto, trees: [{ id, inv, short, sub, lat, lon, obv, obvY, oc, st, ripe, nd, ku, vp?, vw?, vis?, va? }] }
//   jen údaje, které telefon opravdu používá – každá jejich změna znamená nový balíček a zprávu ve skupině
//   vis = strom je na seznamu k návštěvě, hodnota je poznámka („“ = bez poznámky), va = kdy byl přidán
//   vp, vw = body návštěvy po složkách a známka potíží (viz worth.js)
//   nd = potřeby sběru podle standardů katalogu (needs.js): [[druh, priorita, důvod, [chybějící hodnoty]?], …]
// Záznamy z terénu (ZIP „teren-<jméno>-<datum>.zip“ přes Telegram do prichozi/: zaznamy.json + fotky v foto/…):
//   { app: "oskeruse-teren", version: 1, author, created, records: [rec] }
//   u stromu založeného v telefonu je tree: { id, of: { name, lat, lon } } (id = derivedId záznamu o založení)
//   rec = { id, at, author, gps, tree: { id } | { new: { name, area, lat, lon, acc } },
//           fruit: { weightTotal, weightN, width, length, sizeN, sugar } | null, ripe: { from, to } | null,
//           threat: { health, ext, causes } (ohrožení, viz threat.js), circ: "105+97" | null, note, photos: [{ file, kind, w, h }], pos: { lat, lon, acc, n } (upřesnění polohy) }
// Každý záznam má jedinečné id; z něj se odvozují id pozorování, měření a fotek, takže zpracování je
// opakovatelné – když stejný soubor zpracují dva lidé, nic se nezdvojí (kolekce se slučují po položkách).
import { sdOf } from "./model.js";
import { needsFor } from "./needs.js";
import { threatText, threatNeeds } from "./threat.js";
export const INBOX_DIR = "prichozi", DONE_DIR = "zpracovano";

// points = tripPoints ze visits.js (předává se, aby se výpočet tras nedostal do aplikace v telefonu)
// Stejná data musí na každém počítači dát stejný balíček, jinak by si ho počítače navzájem přepisovaly: stromy se řadí podle čísla a id
// (pořadí načtení souborů se liší) a název složky v něm není. upto = nejnovější změna v katalogu, ze kterého balíček vznikl.
const byText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
export function buildPack(all, points = () => ({})) {
  const trees = [...all].sort((a, b) => byText(a.id, b.id));
  return {
    app: "oskeruse-balicek", version: 1, upto: trees.reduce((m, t) => (t.rec.updated || "") > m ? t.rec.updated : m, ""),
    // i vyřazené a zaniklé stromy (v telefonu se zobrazí šedě se štítkem); obv = text posledního měření, oc = obvod v cm
    trees: trees.filter(t => t.has).map(t => ({
      id: t.id, inv: t.inv ?? null, short: t.short, sub: t.sub || null, lat: t.lat, lon: t.lon,
      obv: t.obvTxt || null, obvY: t.obvYear ?? null, oc: t.obv ?? null,
      st: t.archived ? "vyřazený" : t.st.includes("zaniklá") ? "zaniklý" : t.st.includes("nenalezena") ? "nenalezený" : null,
      ripe: t.ripe || null,
      ...(t.visit ? { vis: t.visit.note || "", va: t.visit.at || null } : {}),
      nd: [...needsFor(t), ...threatNeeds(t)], ...points(t),
      ku: (t.rec.site && t.rec.site.key === `${t.lat},${t.lon}` && t.rec.site.kat && t.rec.site.kat.ku) || null,
    })).sort((a, b) => String(a.inv ?? "").localeCompare(String(b.inv ?? ""), "cs", { numeric: true })),
    // názvy všech stromů (i bez GPS) – telefon podle nich navrhne volný název nového stromu
    names: trees.filter(t => !t.archived).map(t => t.short).sort(byText),
  };
}
// stabilní id odvozené z id záznamu (pozorování, měření, fotky, nového stromu)
// strom založený v telefonu: ukazovat, dokud čeká na kontrolu (balíček ho uvádí v pending), nebo dokud balíček
// není novější než jeho odeslání. Když ho počítač zahodí nebo smaže, z telefonu zmizí s dalším balíčkem.
export function localTreeVisible(r, pack, id) {
  if (!pack || !r.sent || !Array.isArray(pack.pending)) return true;
  return pack.pending.includes(id) || Date.parse(pack.created || 0) < Date.parse(r.sent);
}
export const derivedId = (recId, what, n = 8) => {
  let h = 2166136261; const s = recId + "|" + what; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  const B32 = "abcdefghijkmnpqrstuvwxyz23456789"; let o = ""; for (let i = 0; i < n; i++) { o += B32[(h >>> 0) % 32]; h = Math.imul(h ^ (h >>> 13), 2654435761); }
  return o;
};
// karta pozorování ke stromu, který v katalogu není a jehož záznam o založení tu nečeká. Fronta Telegramu vydává nejnovější zprávy
// první a část záznamů může vybrat jiný počítač, takže pozorování často dorazí dřív než samotný strom.
// recs = pozorování skupiny, state = zpracovani.json → { why: "wait" | "discarded" | "saved", name, to (strom, ke kterému byl přiřazen) }
export function orphanInfo(tid, recs, state) {
  const of = recs.map(r => r.tree.of).find(Boolean), src = Object.entries(state).find(([id]) => derivedId(id, "tree", 10) === tid)?.[1];
  const why = src?.st === "zahozeno" ? "discarded" : src?.st === "uloženo" ? "saved" : "wait";
  return { why, name: of?.name || null, to: (why === "discarded" && /^přiřazeno ke stromu (\S+)$/.exec(src.note || "")?.[1]) || null };
}
export function recordSummary(r) {
  const f = r.fruit || {}, parts = [];
  if (f.weightTotal != null) parts.push(`${f.weightTotal} g / ${f.weightN || 1} pl.`);
  if (f.width != null || f.length != null) parts.push(`${f.width ?? "?"} × ${f.length ?? "?"} cm`);
  if (f.sugar != null) parts.push(`${f.sugar} °Bx`);
  if (r.circ) parts.push(`obvod ${r.circ}`);
  if (r.photos?.length) parts.push(`${r.photos.length} foto`);
  return parts.join(" · ");
}

// Pozorování z telefonu: každý záznam nese jeden druh (kind) – stejný tvar záznamu jako dřív, vyplněná je jen
// jeho část (fruit / circ / note / photos). Staré záznamy bez kind (vše v jednom) se zobrazují jako „záznam“.
export const OBS = {
  newtree: { label: "Nový strom", icon: "🌱" },
  photo_tree: { label: "Fotka stromu", icon: "🌳", photo: "tree", needPhoto: true },
  photo_fruit: { label: "Fotka plodů", icon: "🍎", photo: "fruit", needPhoto: true },
  photo_seed: { label: "Fotka semen", icon: "🌰", photo: "seed", needPhoto: true },
  circ: { label: "Obvod kmene", icon: "📏", photo: "tree" },
  weight: { label: "Hmotnost plodů", icon: "⚖️", photo: "fruit" },
  size: { label: "Rozměry plodů", icon: "📐", photo: "fruit", needPhoto: true }, // jen fotka s pravítkem, rozměry se z ní odečtou při přidání do katalogu (ui/measure.js)
  sugar: { label: "Cukernatost", icon: "🍯", photo: "fruit" },
  nofruit: { label: "Letos bez plodů", icon: "🍂", photo: "tree" },
  note: { label: "Poznámka", icon: "📝" },
  threat: { label: "Ohrožení", icon: "🛡️", photo: "tree" },
  pos: { label: "Upřesnit polohu", icon: "📍" },
  gone: { label: "Zaniklý strom", icon: "🪦", photo: "tree" },
  visited: { label: "Navštíveno", icon: "✔️" }, // jen strom ze seznamu k návštěvě, bez dalších údajů
  mixed: { label: "Záznam", icon: "📋" },
};
// návod k fotce, ze které jdou odečíst rozměry (odpovídá podmínkám ve fruit-measure.js); telefon i počítač
export const SIZE_HOW = `<ol><li>Vezměte asi 20 zralých plodů (aspoň 10) <b>tak, jak přijdou pod ruku</b>, jen ne scvrklé ani nahnilé.</li>
      <li>Na <b>bílý papír nebo talíř</b> položte do řady <b>5 až 8 plodů</b>, na bok, stopkou od pravítka a <b>s mezerami</b>.</li><li>Pod ně dejte rovné <b>pravítko s milimetry</b>. Když ho nemáte, položte mezi plody <b>českou minci</b>, nejlépe 10, 20 nebo 50 Kč.</li>
      <li>Foťte kolmo shora. Zbylé plody vyfoťte stejně na další fotku.</li></ol><div>Nic neměřte ani nepište, rozměry se z fotek odečtou samy.</div>`;
export const OBS_ACTIONS = ["photo_tree", "photo_fruit", "photo_seed", "circ", "weight", "size", "sugar", "nofruit", "threat", "note", "pos", "gone"];
// rozměry jednotlivých plodů [[šířka, délka], …] → průměry pro pozorování plodů (+ seznam pro kontrolu)
export function sizesFrom(pairs) {
  const ok = pairs.map(([w, l]) => [w > 0 ? +w : null, l > 0 ? +l : null]).filter(([w, l]) => w != null || l != null);
  if (!ok.length) return null;
  const avg = i => { const v = ok.map(p => p[i]).filter(x => x != null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 100) / 100 : null; };
  return { width: avg(0), length: avg(1), sizeN: ok.length, widthSd: sdOf(ok.map(p => p[0])), lengthSd: sdOf(ok.map(p => p[1])), lengthN: ok.filter(p => p[1] != null).length || null, sizes: ok };
}
export const sizesText = sizes => sizes.map(([w, l]) => `${w != null ? n1(w) : "?"}×${l != null ? n1(l) : "?"}`).join("; ");
export function parseSizes(txt) {
  return String(txt || "").split(/[;\n]+/).map(s => s.trim()).filter(Boolean).map(s => { const m = s.replace(/,/g, ".").match(/(\d+(?:\.\d+)?|\?)\s*[x×*]\s*(\d+(?:\.\d+)?|\?)/i) || [null, s.replace(",", "."), "?"];
    return [m[1] === "?" ? null : +m[1], m[2] === "?" ? null : +m[2]]; });
}
export function obsKind(r) {
  if (r.kind && OBS[r.kind]) return r.kind;
  const f = r.fruit || {}, has = [f.weightTotal != null, f.width != null || f.length != null, f.sugar != null, !!r.circ, !!r.note, !!r.ripe].filter(Boolean).length;
  if (!has && r.tree?.new) return "newtree";
  if (!has && r.photos?.length) return "photo_" + (r.photos[0].kind || "fruit");
  if (has > 1) return "mixed";
  return f.weightTotal != null ? "weight" : f.width != null || f.length != null ? "size" : f.sugar != null ? "sugar" : r.circ ? "circ" : r.note ? "note" : "mixed";
}
function n1(v) { return String(Math.round(v * 100) / 100).replace(".", ","); }
export function obsValue(r) {
  const k = obsKind(r), f = r.fruit || {}, ph = r.photos?.length ? ` · ${r.photos.length} foto` : "";
  switch (k) {
    case "newtree": { const n = r.tree.new; return `${n.name}${n.area ? ", " + n.area : ""}${n.lat != null ? ` (±${n.acc ?? "?"} m)` : " – bez polohy"}`; }
    case "photo_tree": case "photo_fruit": case "photo_seed": return `${r.photos.length} foto`;
    case "circ": return `${r.circ} cm${ph}`;
    case "weight": return `${n1(f.weightTotal)} g / ${f.weightN || 1} pl. = ${n1(f.weightTotal / (f.weightN || 1))} g/plod${ph}`;
    case "size": if (f.width == null && f.length == null) return `${r.photos?.length || 0} foto – rozměry se odečtou z fotky`;
      return f.sizes?.length > 1 ? `ø ${f.width != null ? n1(f.width) : "?"} × ${f.length != null ? n1(f.length) : "?"} cm z ${f.sizes.length} plodů (${sizesText(f.sizes)})${ph}`
      : `${f.width != null ? n1(f.width) : "?"} × ${f.length != null ? n1(f.length) : "?"} cm${f.sizeN > 1 ? ` (${f.sizeN} pl.)` : ""}${ph}`;
    case "gone": case "nofruit": return `${r.note ? `„${r.note}“` : "bez komentáře"}${ph}`;
    case "threat": return `${r.threat ? threatText(r.threat) : "bez hodnocení"}${ph}`;
    case "sugar": return `${n1(f.sugar)} °Bx${ph}`;
    case "note": return `„${r.note}“`;
    case "visited": return "nic nového, odebere strom ze seznamu k návštěvě";
    case "pos": return r.pos ? `± ${r.pos.acc} m${r.pos.n > 1 ? ` (z ${r.pos.n} měření)` : ""}` : "bez polohy";
    default: return recordSummary(r) + (r.note ? ` · „${r.note}“` : "");
  }
}
