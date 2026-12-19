// Terénní režim: výměna dat mezi katalogem (počítač, složka se Syncthingem) a telefonem.
//
// Balíček pro telefon (teren-balicek.json ve složce katalogu, posílá se i e-mailem / WhatsAppem):
//   { app: "oskeruse-balicek", version: 1, created, catalog, trees: [{ id, inv, short, area, lat, lon, alt, obv, zr, ripe, typ, poly, ph }] }
// Záznamy z terénu (ZIP „teren-<jméno>-<datum>.zip“: zaznamy.json + fotky v foto/…):
//   { app: "oskeruse-teren", version: 1, author, created, records: [rec] }
//   rec = { id, at, author, gps, tree: { id } | { new: { name, area, lat, lon, acc } },
//           fruit: { weightTotal, weightN, width, length, sizeN, sugar } | null, ripe: { from, to } | null,
//           circ: "105+97" | null, note, photos: [{ file, kind, w, h }] }
// Každý záznam má jedinečné id; z něj se odvozují id pozorování, měření a fotek, takže zpracování je
// opakovatelné – když stejný soubor zpracují dva lidé, nic se nezdvojí (kolekce se slučují po položkách).
export const PACK_FILE = "teren-balicek.json", INBOX_DIR = "prichozi", DONE_DIR = "zpracovano";

export function buildPack(trees, catalogName) {
  return {
    app: "oskeruse-balicek", version: 1, catalog: catalogName || null,
    trees: trees.filter(t => !t.archived && t.has).map(t => ({
      id: t.id, inv: t.inv ?? null, short: t.short, area: t.area, lat: t.lat, lon: t.lon, alt: t.alt ?? null,
      obv: t.obvTxt ? `${t.obvTxt} (${t.obvYear ?? "?"})` : null, zr: t.zr || null, ripe: t.ripe || null, typ: t.typ || null, poly: t.poly ?? null,
      ph: t.photos.filter(p => p.kind === "fruit").length,
    })).sort((a, b) => String(a.inv ?? "").localeCompare(String(b.inv ?? ""), "cs", { numeric: true })),
  };
}
// stabilní id odvozené z id záznamu (pozorování, měření, fotky, nového stromu)
export const derivedId = (recId, what, n = 8) => {
  let h = 2166136261; const s = recId + "|" + what; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  const B32 = "abcdefghijkmnpqrstuvwxyz23456789"; let o = ""; for (let i = 0; i < n; i++) { o += B32[(h >>> 0) % 32]; h = Math.imul(h ^ (h >>> 13), 2654435761); }
  return o;
};
export function recordSummary(r) {
  const f = r.fruit || {}, parts = [];
  if (f.weightTotal != null) parts.push(`${f.weightTotal} g / ${f.weightN || 1} pl.`);
  if (f.width != null || f.length != null) parts.push(`${f.width ?? "?"} × ${f.length ?? "?"} cm`);
  if (f.sugar != null) parts.push(`${f.sugar} °Bx`);
  if (r.circ) parts.push(`obvod ${r.circ}`);
  if (r.photos?.length) parts.push(`${r.photos.length} foto`);
  return parts.join(" · ");
}
