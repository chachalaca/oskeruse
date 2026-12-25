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
// Vlastnosti plodů jako pole záznamu stromu (rec.fruit = { shape, colour: [], nice, seeds, taste }); dřív se jen
// vyčítaly z poznámky. Výchozí hodnoty doplňuje nástroj tools/fruit-props.mjs z poznámky (fruitPropsFromNote).
export const FRUIT_PROPS = {
  shape: { label: "Tvar plodu", opts: ["hruškovitý", "jablkovitý / kulatý", "oválný / protáhlý", "nepravidelný"] },
  colour: { label: "Zbarvení plodu", multi: true, opts: ["zelenožlutý", "žlutý", "červený", "s líčkem / dvoubarevný", "rzivý", "zelený"] },
  nice: { label: "Pěkné / zajímavé plody", bool: true },
  seeds: { label: "Množství semen", opts: ["málo (0–1)", "běžně (2–4)", "hodně (5 a více)"] },
  taste: { label: "Chuť plodů", opts: ["výborná", "dobrá", "nevýrazná", "horší"] },
};
// vlastnosti, které už mají vlastní pole (z poznámky se dál ukazují jen ostatní: velikost, plodnost, lenticely, ojínění)
export const PROP_TRAITS = new Set(["hruškovitý", "jablkovitý / kulatý", "oválný / protáhlý", "nepravidelný", "zelenožlutý", "žlutý", "červený", "s líčkem / dvoubarevný", "rzivý", "zelený", "dobrá chuť", "více semen", "pěkné / zajímavé plody"]);
export function normFruit(f) {
  if (!f) return null;
  const o = { shape: FRUIT_PROPS.shape.opts.includes(f.shape) ? f.shape : null, colour: (f.colour || []).filter(c => FRUIT_PROPS.colour.opts.includes(c)),
    nice: f.nice === true ? true : null, seeds: FRUIT_PROPS.seeds.opts.includes(f.seeds) ? f.seeds : null, taste: FRUIT_PROPS.taste.opts.includes(f.taste) ? f.taste : null };
  return o.shape || o.colour.length || o.nice || o.seeds || o.taste ? o : null;
}
// návrh z poznámky; vrací { fruit, ambiguous: [popis] } – fruit null, když poznámka nic nezmiňuje
export function fruitPropsFromNote(note, ripening) {
  const f = fruitTraits(note, ripening), amb = [], txt = `${note || ""} ${ripening || ""}`;
  if (f.shape.length > 1) amb.push("tvar: " + f.shape.join(" / "));
  const near = w => new RegExp(`(${w})\\p{L}*\\s+(\\p{L}+\\s+)?(chu|plod)|(chu\\p{L}*|plod\\p{L}*)\\s+(\\p{L}+\\s+)?(${w})`, "iu").test(txt);
  const taste = near("výborn") ? "výborná" : near("nevýrazn|mdl") ? "nevýrazná" : near("trpk|kysel|svírav") ? "horší" : f.taste.length ? "dobrá" : null;
  const fruit = normFruit({ shape: f.shape[0] || null, colour: f.colour, nice: f.other.includes("pěkné / zajímavé plody"), seeds: f.other.includes("více semen") ? "hodně (5 a více)" : null, taste });
  return { fruit, ambiguous: amb };
}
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

/* ---------- strukturovaná doba zrání ---------- */
// Doba zrání se ukládá jako rozpětí třetin měsíce: index = měsíc * 3 + t (t: 0 = začátek, 1 = polovina, 2 = konec),
// pole ripe = { from, to } – např. „konec září – začátek října“ = { from: 29, to: 30 }. Dá se řadit i filtrovat.
const ROM = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
const THIRD = ["zač.", "pol.", "kon."];
export const ripeIdx = (m, t) => m * 3 + t;
export const ripeLabel1 = i => `${THIRD[i % 3]} ${ROM[Math.floor(i / 3)]}.`;
export function ripeLabel(r) {
  if (!r || r.from == null) return "";
  const a = r.from, b = r.to ?? r.from, ma = Math.floor(a / 3), mb = Math.floor(b / 3);
  if (a === b) return ripeLabel1(a);
  if (ma === mb && a % 3 === 0 && b % 3 === 2) return `${ROM[ma]}.`; // celý měsíc
  return `${ripeLabel1(a)} – ${ripeLabel1(b)}`;
}
export function ripeOptions(m0 = 7, m1 = 11) { const o = []; for (let m = m0; m <= m1; m++) for (let t = 0; t < 3; t++) o.push([ripeIdx(m, t), ripeLabel1(ripeIdx(m, t))]); return o; }
// měsíc z tokenu (římsky, číslem nebo česky)
const MON = [[/^(srp|viii$|8$)/, 8], [/^(zář|zari|ix$|9$)/, 9], [/^(říj|rij|x$|10$)/, 10], [/^(listop|xi$|11$)/, 11], [/^(vii$|7$)/, 7]];
const monOf = s => { for (const [rx, m] of MON) if (rx.test(s)) return m; return null; };
const M = "(srp\\p{L}*|zář\\p{L}*|zari|říj\\p{L}*|rij\\p{L}*|listop\\p{L}*|xi|x|ix|viii|vii|11|10|9|8)(?![\\p{L}\\d])\\.?";
// strict = jen fráze s určením části měsíce (z poznámek a zpráv, kde samotné „9.“ může být datum)
export function parseRipe(text, { strict = false } = {}) {
  if (!text) return null;
  const s = " " + String(text).toLowerCase().replace(/\s+/g, " ") + " ";
  const hits = [];
  const add = (a, b) => hits.push([a, b ?? a]);
  let m;
  const rx = (p) => new RegExp(p, "giu");
  for (m of s.matchAll(rx(`přelom\\p{L}* ${M}\\s*(?:a|-|–|\\/)\\s*${M}`))) { const a = monOf(m[1]), b = monOf(m[2]); if (a && b) add(ripeIdx(a, 2), ripeIdx(b, 0)); }
  for (m of s.matchAll(rx(`(?:1\\.|první)\\s*pol\\p{L}*\\.?\\s*${M}`))) { const a = monOf(m[1]); if (a) add(ripeIdx(a, 0), ripeIdx(a, 1)); }
  for (m of s.matchAll(rx(`(?:od\\s*)?(?:2\\.|druh\\p{L}*)\\s*pol\\p{L}*\\.?\\s*${M}`))) { const a = monOf(m[1]); if (a) add(ripeIdx(a, 1), ripeIdx(a, 2)); }
  for (m of s.matchAll(rx(`(?:po|od)\\s*pol\\p{L}*\\.?\\s*${M}`))) { const a = monOf(m[1]); if (a) add(ripeIdx(a, 1), ripeIdx(a, 2)); }
  for (m of s.matchAll(rx(`do\\s*pol\\p{L}*\\.?\\s*${M}`))) { const a = monOf(m[1]); if (a) add(ripeIdx(a, 0), ripeIdx(a, 1)); }
  const used = s.replace(rx(`(?:přelom\\p{L}* ${M}\\s*(?:a|-|–|\\/)\\s*${M}|(?:1\\.|první|2\\.|druh\\p{L}*|po|od|do)\\s*pol\\p{L}*\\.?\\s*${M})`), " ");
  for (m of used.matchAll(rx(`(zač\\p{L}*|pol\\p{L}*|půl\\p{L}*|kon\\p{L}*|konc\\p{L}*)\\.?\\s*(?:\\d{1,2}\\.\\s*)?${M}`))) {
    const a = monOf(m[2]); if (!a) continue; const w = m[1];
    add(ripeIdx(a, /^zač/.test(w) ? 0 : /^(pol|půl)/.test(w) ? 1 : 2));
  }
  for (m of s.matchAll(rx(`(?:^|[\\s,(])(viii|ix|x|xi)\\.?\\s*[-–]\\s*(viii|ix|x|xi)(?![\\p{L}\\d])`))) { const a = monOf(m[1]), b = monOf(m[2]); if (a && b && b > a) add(ripeIdx(a, 2), ripeIdx(b, 0)); }
  if (!hits.length && !strict) { // samotný měsíc („IX.“, „září“, „9“) = celý měsíc
    const t = s.trim().match(new RegExp(`^${M}`, "iu")); const a = t && monOf(t[1]);
    if (a) add(ripeIdx(a, 0), ripeIdx(a, 2));
  }
  if (!hits.length) return null;
  return { from: Math.min(...hits.map(h => h[0])), to: Math.max(...hits.map(h => h[1])) };
}

// převod na kódy, se kterými pracuje graf zrání v Poznatcích (RIPE_ORDER)
export function ripeToK(r) {
  if (!r || r.from == null) return null;
  const mid = (r.from + (r.to ?? r.from)) / 2;
  const k = mid < 26.25 ? 3 : mid < 26.75 ? 4 : mid < 27.25 ? 5 : mid < 28.25 ? 6 : mid < 29.75 ? 8 : mid < 33 ? 10 : 15;
  return { k, lab: ripeLabel(r) };
}
