// Vlastnosti plodů vyčtené z volného textu poznámky a pole „zrání“.
// Hledá se jen ve větách (úsecích mezi čárkami), které mluví o plodech, a v úseku hned za nimi –
// aby se „velká rána na kmeni“ nebo „červená turistická značka“ nepočítaly jako vlastnost plodu.
const FRUIT = /plod|vybarv|zr[aá]|líč|tvář|lenticel|semen(?!á)|chu[tť]|žlutice|pupk/iu;

export const TRAITS = {
  size: { label: "velikost", opts: [["velké", /velk\p{L}* (\S+ ){0,2}plod|plody (jsou )?velk|velkoplod/iu], ["menší", /menš\p{L}* (plod|velikost)|drobn\p{L}* plod|mal\p{L}* (zaschl\p{L}* )?plod/iu]] },
  shape: { label: "tvar", opts: [["hruškovitý", /hrušk\p{L}*vit|hruštičk/iu], ["jablkovitý / kulatý", /jabl\p{L}*vit|kulovit|kulat/iu], ["oválný / protáhlý", /ovál|protáhl/iu], ["nepravidelný", /bramborovit|zvláštní tvar/iu]] },
  colour: { label: "barva", opts: [["zelenožlutý", /zelenožlut/iu], ["žlutý", /(?<!zeleno)žlut/iu], ["červený", /červen\p{L}* plod|plody? červen/iu], ["s líčkem / dvoubarevný", /(?<!jab)líč|tvářičk|dvoubarev|vybarven/iu], ["rzivý", /rziv/iu], ["zelený", /zelen(?!ožlut)\p{L}* (zloš|plod)/iu]] },
  taste: { label: "chuť", opts: [["dobrá chuť", /chuťov\p{L}* (dobr|výborn)|velmi dobr|výborn|sladk/iu]] },
  yield: { label: "plodnost", opts: [["plodí hojně", /bohat\p{L}* zaplod|mnoho plod|dobrá plodnost|velkém množství/iu], ["plodí", /(?<!ne)plodí|plodil|zaplod|\d{4}\s*-\s*plody|sbírá zvěř/iu], ["neplodí / bez plodů", /neplodí|bez plodů|zaschl\p{L}* plod/iu]] },
  other: { label: "jiné", opts: [["výrazné lenticely", /lenticel/iu], ["ojíněné", /ojíněn/iu], ["více semen", /(více|\d+)\s*semen(?!á)/iu], ["pěkné / zajímavé plody", /(pěkn|hezk|zajímav|krásn)\p{L}* (ojíněn\p{L}* )?(žlut\p{L}* |červen\p{L}* |velk\p{L}* )?plod/iu]] },
};
// zrání → pořadí (týdny od 1. 8.) a popisek; první shoda vyhrává
export const RIPE = [
  [/listopad|1[01]\s*\/\s*20\d\d|\b\d{1,2}\.\s*11\b|nejpozdnějš/iu, 15, "XI."],
  [/říj|zač\.?\s*x\b|pol\p{L}*\.? října|(^|\s)x\./iu, 10, "X."],
  [/pozdn/iu, 9, "pozdní (bez data)"],
  [/2\.\s*pol\p{L}*\.? září|konc\p{L}* září|konec ix/iu, 8, "konec IX."],
  [/pol\p{L}*\.?\s*(září|ix|9)|do pol|od pol/iu, 6, "polovina IX."],
  [/přelom\p{L}* srpna a září/iu, 4, "konec VIII. / zač. IX."],
  [/zač\p{L}*\.?\s*(září|ix)|^ix\.?$|\bix\b/iu, 5, "začátek IX."],
  [/konc\p{L}* srpna|konec srpna/iu, 3, "konec VIII."],
];
export const RIPE_ORDER = [[3, "konec VIII."], [4, "konec VIII. / zač. IX."], [5, "začátek IX."], [6, "polovina IX."], [8, "konec IX."], [9, "pozdní (bez data)"], [10, "X."], [15, "XI."]];
function ripen(txt) { for (const [rx, k, lab] of RIPE) if (txt && rx.test(txt)) return { k, lab }; return null; }

export function fruitTraits(note, ripening) {
  const cl = `${note || ""}, ${ripening || ""}`.replace(/[\n()]/g, " ").split(/[,;.!]\s+|\s+-\s+/);
  const ctx = cl.filter((c, i) => FRUIT.test(c) || (i && FRUIT.test(cl[i - 1]))).join(" | ");
  const r = {};
  for (const [k, { opts }] of Object.entries(TRAITS)) r[k] = opts.filter(([, rx]) => rx.test(ctx)).map(o => o[0]);
  if (r.yield.includes("neplodí / bez plodů") && /neplodí/i.test(ctx)) r.yield = ["neplodí / bez plodů"];
  if (r.yield.includes("plodí hojně")) r.yield = r.yield.filter(y => y !== "plodí");
  r.ripe = ripen(ripening) || (/zr|plod|pozdn/i.test(ctx) ? ripen(ctx) : null);
  r.any = !!(r.ripe || Object.keys(TRAITS).some(k => r[k].length));
  return r;
}
// hodnota pro množení: velké, chutné, hojně plodící, neobvykle rané / pozdní, pěkné plody
export function fruitScore(f) {
  let s = 2 * f.size.includes("velké") + 2 * (f.taste.length > 0) + 2 * f.yield.includes("plodí hojně") + f.yield.includes("plodí");
  s += (f.ripe && (f.ripe.k <= 4 || f.ripe.k >= 10)) ? 1 : 0;
  s += f.other.includes("pěkné / zajímavé plody") + f.colour.includes("s líčkem / dvoubarevný");
  s -= 2 * f.yield.includes("neplodí / bez plodů");
  return s;
}
