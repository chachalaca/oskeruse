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
// Souhrn plodů změřených programem z fotky (pozorování.auto): průměry a SD (cm) a tvar podle průměrného protažení a zúžení.
// Meze tvaru: zúžení (šířka u stopky ÷ u kalichu) pod taper = hruškovitý, jinak protažení (délka ÷ šířka) od elong = oválný, jinak kulatý.
export const SHAPE_LIMITS = { taper: .88, elong: 1.08 };
// Nahoře je stopka. Kde ji měření opravdu našlo (up), platí změřený směr; u starších měření se za konec u stopky bere užší, uložená data se nemění
export const narrowUp = f => !f.up && f.ws > f.wc ? { ...f, ws: f.wc, wc: f.ws } : f;
export function autoSummary(auto) {
  const F = (auto?.fruits || []).filter(f => f.len && f.w && f.ws && f.wc).map(narrowUp); if (!F.length) return null;
  const st = g => { const v = F.map(g), m = v.reduce((a, b) => a + b, 0) / v.length; return { m, sd: v.length > 1 ? Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (v.length - 1)) : null }; };
  const elong = st(f => f.len / f.w), taper = st(f => f.ws / f.wc), r2 = v => Math.round(v * 100) / 100; // porovnává se zaokrouhlené, jak se zobrazuje
  return { n: F.length, fruits: F, len: st(f => f.len / 10), w: st(f => f.w / 10), ws: st(f => f.ws / 10), wc: st(f => f.wc / 10), elong, taper,
    shape: r2(taper.m) < SHAPE_LIMITS.taper ? "hruškovitý" : r2(elong.m) >= SHAPE_LIMITS.elong ? "oválný" : "kulatý" };
}
// Tvar plodu podle všech změřených plodů stromu, zapsaný stejně jako volby pole „Tvar plodu“; null = nic změřeného, platí ručně zadaný tvar
export function measuredShape(obs) {
  const s = autoSummary({ fruits: (obs || []).flatMap(o => o.auto?.fruits || []) });
  return s ? { "kulatý": "jablkovitý / kulatý", "oválný": "oválný / protáhlý" }[s.shape] || s.shape : null;
}
// Pozorování s plody změřenými z fotky: jako rozměry platí průměry programu, dřívější ručně odečtené se nepoužijí
export function withMeasured(o) {
  const s = autoSummary(o.auto); if (!s) return o;
  const r2 = v => v == null ? null : Math.round(v * 100) / 100, { widthSd, lengthSd, lengthN, ...x } = o;
  return { ...x, width: r2(s.w.m), length: r2(s.len.m), sizeN: s.n, ...(s.n > 1 ? { widthSd: r2(s.w.sd), lengthSd: r2(s.len.sd) } : {}) };
}
// Souhrn hodnoty k přes víc pozorování: průměr vážený počtem plodů a SD všech plodů dohromady (uvnitř pozorování i mezi nimi);
// sd = null, když u některého pozorování s víc plody rozptyl není známý
export function poolObs(obs, k) {
  const N = o => (k === "weight" ? o.weightN : k === "length" ? o.lengthN || o.sizeN : k === "width" || k === "volume" ? o.sizeN : 1) || 1, X = obs.filter(o => o[k] != null); if (!X.length) return null;
  const n = X.reduce((a, o) => a + N(o), 0), m = X.reduce((a, o) => a + o[k] * N(o), 0) / n, sd = o => N(o) > 1 ? o[k + "Sd"] : 0;
  return { n, m, obs: X.length, sd: n > 1 && X.every(o => sd(o) != null) ? Math.sqrt(X.reduce((a, o) => a + (N(o) - 1) * sd(o) ** 2 + N(o) * (o[k] - m) ** 2, 0) / (n - 1)) : null };
}
// Obrys plodu složený ze čtyř rozměrů: polovina šířky v místě t (0 = stopka, 1 = kalich) v násobcích délky.
// Elipsa √(t(1−t)) krát parabola, která projde oběma šířkami ve čtvrtinách a jejíž největší šířka je w; souměrný podle osy.
export function fruitOutline({ len, w, ws, wc }) {
  const e = t => Math.sqrt(Math.max(0, t * (1 - t))), a = ws / len / 2 / e(.25), c = wc / len / 2 / e(.75), W = w / len / 2;
  const h = b => t => { const u = (t - .5) / .25; return e(t) * Math.max(0, b + (c - a) / 2 * u + ((a + c) / 2 - b) * u * u); }; // u = −1 a 1 ve čtvrtinách
  const top = b => { const f = h(b); let m = 0; for (let t = .04; t < .97; t += .02) m = Math.max(m, f(t)); return m; };
  // největší šířka v závislosti na b nejdřív klesá (nadmuté konce), pak roste (břicho uprostřed); hledá se řešení na rostoucí straně
  let p = 0, q = 4 * W; for (let i = 0; i < 40; i++) { const x = p + (q - p) / 3, y = q - (q - p) / 3; if (top(x) < top(y)) q = y; else p = x; }
  let lo = p, hi = 4 * W; for (let i = 0; i < 30; i++) { const b = (lo + hi) / 2; if (top(b) < W) lo = b; else hi = b; }
  return h((lo + hi) / 2);
}
// Odhad objemu plodu (cm³): těleso vzniklé otočením složeného obrysu kolem osy stopka–kalich (rozměry v mm). Skládání obrysu chvíli trvá, výsledek se pamatuje.
const VOL = new WeakMap();
export function fruitVolume(f) {
  let v = VOL.get(f); if (v != null) return v;
  const h = fruitOutline(f), K = 32; let s = 0; for (let i = 0; i < K; i++) s += h((i + .5) / K) ** 2;
  VOL.set(f, v = Math.PI * s / K * f.len ** 3 / 1000); return v;
}
// Objem u pozorování: z plodů změřených z fotky průměr a SD; kde je ručně odečtená jen šířka a délka, elipsoid z průměrů × 0,98
// (medián poměru obou odhadů u plodů změřených z fotky), rozptyl není známý. null = nejde odhadnout.
export function obsVolume(o) {
  const v = (o.auto?.fruits || []).filter(f => f.len && f.w && f.ws && f.wc).map(fruitVolume), n = v.length;
  if (n) { const m = v.reduce((a, b) => a + b, 0) / n; return { n, m, sd: n > 1 ? Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1)) : null }; }
  return o.width && o.length ? { n: o.sizeN || 1, m: Math.PI / 6 * o.width ** 2 * o.length * .98, sd: null } : null;
}
// objem přes všechna pozorování stromu, vážený počtem plodů
export const poolVolume = obs => poolObs(obs.map(obsVolume).filter(Boolean).map(v => ({ volume: v.m, volumeSd: v.sd, sizeN: v.n })), "volume");
// Kategorie velikosti plodů: malé / střední / velké. Přednost má hmotnost (měří se přímo; objem je odhad z fotky a mezi focením téhož stromu se liší i o třetinu),
// objem platí, když se nevážilo, nebo když se vážily jen jednotlivé plody a změřených je dost. Hranice jsou v g i cm³ stejné (1 cm³ plodu váží zhruba 1 g) a dělí katalog asi na čtvrtinu, polovinu a čtvrtinu.
export const SIZE_LIMITS = { small: 7, large: 12 };
export function sizeCategory(obs) {
  const w = poolObs(obs, "weight"), v = poolVolume(obs), by = w && !(w.n < 5 && v?.n >= 10) ? "weight" : v ? "volume" : null; if (!by) return null;
  const { m, n } = by === "weight" ? w : v, r = Math.round(m * 10) / 10; // porovnává se zaokrouhlené, jak se zobrazuje
  return { cat: r < SIZE_LIMITS.small ? "malé" : r >= SIZE_LIMITS.large ? "velké" : "střední", by, m, n };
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
