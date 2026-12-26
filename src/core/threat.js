// Ohrožení stromu = zdravotní stav + vnější rizika; s obvodem kmene dává prioritu A–D pro sběr dat a ochranu.
// Hodnocení je pozorování v kolekci obs: { id, kind: "threat", date, health: 0–3 | null, ext: 0–3 | null,
//   causes: [klíče CAUSES], author, note, photo? } – stačí vyplnit jednu část, u každé platí poslední zapsaná.
// Celkový stupeň = vyšší z obou, a o jeden víc, když jsou oba aspoň 2 (nejvýš 4 = kritické). Chybějící hodnocení
// není nula. Stav „poškozená“ a slova v poznámce dávají jen podezření: posunou strom v pořadí, stupeň neurčují.
// Priorita nemění úplnost údajů (needs.js) – ta zůstává samostatná.
export const LEVELS = [["žádné", "#3f9b4f"], ["nízké", "#a9c23f"], ["střední", "#f0a81a"], ["vysoké", "#d63a2f"], ["kritické", "#7d1128"]];
export const UNRATED = ["neposouzeno", "#d6d0c4"];
export const PARTS = {
  health: { label: "Zdravotní stav", levels: ["vitální, bez poškození", "drobné poškození", "suché větve, dutina, částečné rozlomení", "silné prosychání, hniloba kmene, rozlamuje se"] },
  ext: { label: "Vnější rizika", levels: ["nic nezpozorováno", "možné v delším výhledu", "působí už teď, pomalu", "strom může do 2 let zahynout"] },
};
export const CAUSES = {
  dry: ["health", "prosychání"], brk: ["health", "zlomení"], rot: ["health", "dutina / hniloba"], fun: ["health", "houby"], bark: ["health", "poškozená kůra"],
  pest: ["health", "škůdci"], lean: ["health", "náklon / obnažené kořeny"],
  fell: ["ext", "kácení"], build: ["ext", "stavba / cesta"], plough: ["ext", "orba / postřik"], game: ["ext", "zvěř / dobytek"], ero: ["ext", "eroze / sesuv"],
  owner: ["ext", "záměry vlastníka"], other: ["ext", "jiné"],
};
export const OLD_CM = 200;                 // starý strom: poslední obvod aspoň 200 cm
// mladý strom bez měření: velikost zhruba známe, i když obvod chybí
export const youngBare = t => !t.obv && t.st.includes("mladá");
export const YOUNG_TXT = "mladý strom, obvod nezměřen";
export const VALID_Y = [5, 5, 2, 1, 1];    // platnost hodnocení v letech podle stupně

// Přednost starých a ohrožených v záložce K návštěvě: násobí to, co u stromu chybí, sama body nepřidává. Skoro úplný strom
// tak návštěvu nepřitáhne, ani když je velký. Přirážka = S(obvod) × násobek podle ohrožení (neposouzený strom nejvýš 1, tedy body × 2);
// S = plynulá křivka 0–1 mezi from a to cm (nejstrmější u 200 cm), factor podle stupně 0–4.
// sign / routine = body za úkol posoudit ohrožení: strom se známkou potíží / ostatní (srovnatelné s váhami v needs.js).
export const ASSESS = { from: 100, to: 300, factor: [.5, .75, 1.5, 2, 2.5], unrated: 1, hint: 1.5, sign: 12, routine: 3 };

const lvl = v => v === "" || v == null || !Number.isInteger(+v) || +v < 0 || +v > 3 ? null : +v;
// hodnoty z formuláře nebo z telefonu → položka kolekce obs, null = nic nevyplněno
export function threatObsFrom({ date, health, ext, causes, author, note, photo }, id) {
  const h = lvl(health), e = lvl(ext); if (h == null && e == null) return null;
  // příčiny jen k vyplněné části s nenulovým stupněm
  const cs = [...new Set(causes || [])].filter(c => CAUSES[c] && ({ health: h, ext: e })[CAUSES[c][0]] > 0);
  return { id, kind: "threat", date: date ? String(date) : null, value: null, health: h, ext: e, causes: cs, author: author || null, note: note || null, ...(photo ? { photo } : {}) };
}
export const combine = (h, e) => h == null && e == null ? null : Math.min(4, Math.max(h ?? 0, e ?? 0) + (h >= 2 && e >= 2 ? 1 : 0));
export const causesText = (causes, part) => (causes || []).filter(c => CAUSES[c] && (!part || CAUSES[c][0] === part)).map(c => CAUSES[c][1]).join(", ");
export const threatText = o => Object.keys(PARTS).filter(p => o[p] != null).map(p => { const c = causesText(o.causes, p); return `${p === "health" ? "zdraví" : "rizika"} ${o[p]} – ${p === "ext" && !o[p] ? PARTS.ext.levels[0] : LEVELS[o[p]][0]}${c ? ` (${c})` : ""}`; }).join(" · ");

// slova v poznámce; (?<!\p{L}) = začátek slova
const W = s => new RegExp(`(?<!\\p{L})(?:${s})\\p{L}*`, "iu");
const HINT = {
  health: W("prosych|usych|odum|dutin|vyhnil|hnilob|trouchn|choroš|houb|zlom|rozlom|vylom|polom|vyvrác|vyvrat"),
  ext: W("pokácen|kácen|vykác|těžb(?!u kamene)|výstavb|stavb|postřik|herbicid|orba|orbou|přiorá|rozorá|okus|ohryz|loupán|zvěří|od zvěř|sesuv|eroz|podemlet"),
};
const addY = (d, n) => { const x = new Date(d); x.setFullYear(x.getFullYear() + n); return x; };

// t = odvozený strom → { level, atLeast, stale, parts: { health, ext }, hints: [{ part, why }], due, eff } ;
// due = je co posoudit: chybí zdravotní stav, hodnocení je zastaralé, nebo je z poznámky konkrétní podezření. Samotná chybějící
// vnější rizika důvodem nejsou – kdo u stromu nějaké viděl, zapsal je, a prioritu to nezvyšuje.
// level = poslední známý stupeň (i prošlý), eff = stupeň pro prioritu (prošlý jen, když byl aspoň vysoký)
export function threatFor(t, now = new Date()) {
  const obs = t.tobs.filter(o => o.kind === "threat"), parts = {};
  for (const p of Object.keys(PARTS)) { const o = [...obs].reverse().find(o => lvl(o[p]) != null);
    parts[p] = o ? { level: lvl(o[p]), date: o.date || null, causes: (o.causes || []).filter(c => CAUSES[c]?.[0] === p), note: o.note || null, author: o.author || null, id: o.id } : null; }
  const all = Object.values(parts).filter(Boolean), level = combine(parts.health?.level, parts.ext?.level);
  // platnost podle stupně části, u kritického stromu rok pro obě; bez data = prošlé
  for (const p of all) { p.until = p.date ? addY(p.date.length === 4 ? p.date + "-12-31" : p.date, level === 4 ? 1 : VALID_Y[p.level]) : null; p.stale = !p.until || p.until < now; }
  const ok = p => p && (!p.stale || p.level >= 3) ? p.level : null, eff = combine(ok(parts.health), ok(parts.ext));
  const hints = [], note = t.rec.note || "";
  for (const p of Object.keys(PARTS)) if (!parts[p]) {
    const why = [], short = []; // short = krátce k úkolu
    if (p === "health" && t.st.includes("poškozená")) { why.push("stav „poškozená“"); short.push("stav: poškozená"); }
    const m = note.match(HINT[p]); if (m) short.push(`poznámka: ${m[0].toLowerCase()}`);
    if (m) why.push(`poznámka: „${note.slice(Math.max(0, m.index - 20), m.index + m[0].length + 20).replace(/\s+/g, " ").trim()}“`);
    if (why.length) hints.push({ part: p, why: why.join(" · "), short });
  }
  const stale = all.some(p => p.stale);
  const years = all.filter(p => p.stale && p.date).map(p => p.date.slice(0, 4)).sort();
  return { level, eff, atLeast: all.length === 1, stale, staleYear: years[0] || null, parts, hints, due: !parts.health || stale || hints.length > 0 };
}

// popis zastaralého hodnocení (T = threatFor): rok nejstarší zastaralé části; u hodnocení bez data nevíme, jak je staré
export const staleText = (T, short) => !T.stale ? "" : !T.staleYear ? "bez data" : short ? T.staleYear : `${T.staleYear}, dlouho neaktualizováno`;

// Jen pro výpočet návštěv a výzev k posouzení – v aplikaci se písmena neukazují, místo nich důvody (prioText).
// priorita A–D: { k, why, rank } (rank = pořadí v tabulce, vyšší dřív) nebo null u zaniklých a vyřazených
export function priorityFor(t, now = new Date()) {
  if (t.archived || t.st.includes("zaniklá")) return null;
  const T = threatFor(t, now), old = t.obv >= OLD_CM, e = T.eff ?? 0, susp = T.hints.length > 0 || (T.stale && T.level >= 2);
  const k = old ? (e >= 2 ? "A" : T.due ? "B" : "C") : e >= 3 ? "B" : e === 2 ? "C" : T.due && susp ? "C" : "D";
  const why = [old ? `obvod ${Math.round(t.obv)} cm (starý strom)` : t.obv ? null : "obvod neznámý – změřit",
    T.level == null ? "ohrožení neposouzeno" : `ohrožení ${LEVELS[T.level][0]}${T.stale ? ` (${staleText(T)})` : ""}`,
    T.hints.length ? "podezření na ohrožení" : null].filter(Boolean);
  return { k, why, old, rank: (3 - "ABCD".indexOf(k)) * 1e6 + e * 1e5 + (susp ? 5e4 : 0) + Math.min(9999, t.obv || 0) };
}
export const girthWeight = cm => { const u = Math.max(0, Math.min(1, (cm - ASSESS.from) / (ASSESS.to - ASSESS.from))); return u * u * (3 - 2 * u); };
// Posoudit ohrožení má smysl u starých a podezřelých stromů (a po vypršení vysokého stupně), když hodnocení chybí nebo je zastaralé.
export function assessDue(t, now = new Date()) { const p = priorityFor(t, now); return !!p && p.k !== "D" && threatFor(t, now).due; }
export function assessWhy(t, now = new Date()) {
  const T = threatFor(t, now), w = T.hints.flatMap(h => h.short);
  if (w.length) return [...new Set(w)].join(", ");
  if (T.stale) return `aktualizovat hodnocení ${T.staleYear ? `z roku ${T.staleYear}` : "bez data"}`;
  return T.atLeast ? "chybí zdravotní stav" : "starý strom, zatím neposouzený";
}
// posouzení ohrožení při návštěvě: null = není co posuzovat, jinak { pts, verify, why }. Důvod jet je jen známka potíží: podezření
// z poznámky, nebo zastaralé vysoké či kritické hodnocení (verify = ověřit stav). Jinak je to drobnost při cestě, bez důvodu (why null).
export function assessTask(t, now = new Date()) {
  if (!assessDue(t, now)) return null;
  const T = threatFor(t, now); if (T.hints.length) return { pts: ASSESS.sign, verify: false, why: assessWhy(t, now) };
  const bad = T.level >= 3 ? Object.values(T.parts).filter(p => p?.stale && p.level >= 2) : [];
  if (!bad.length) return { pts: ASSESS.routine, verify: false, why: null };
  const y = bad.map(p => p.date?.slice(0, 4)).filter(Boolean).sort()[0], l = `ohrožení ${LEVELS[T.level][0]}`;
  return { pts: ASSESS.sign, verify: true, why: y ? `v roce ${y} ${l}` : `${l}, bez data` };
}
// přirážka 0–2,5 k bodům návštěvy; girth = náhradní obvod stromu bez měření (plán dává medián katalogu), u mladých výsadeb se nepoužije
export function prioBoost(t, now = new Date(), girth = 0) {
  if (!priorityFor(t, now)) return 0;
  const T = threatFor(t, now), f = T.level == null ? ASSESS.unrated : ASSESS.factor[T.level];
  return girthWeight(youngBare(t) ? 0 : t.obv || girth) * (T.hints.length ? Math.max(f, ASSESS.hint) : f);
}
// proč má strom přednost, jednou větou do seznamu návrhu; pts = body priority v návrhu. null = žádnou přednost nemá
export function prioText(t, pts, now = new Date()) {
  const p = priorityFor(t, now), yb = youngBare(t); if (!p || (p.k === "D" && !yb && !(pts > 0))) return null;
  const T = threatFor(t, now), stems = t.meas?.[t.meas.length - 1]?.stems?.length > 1;
  const g = t.obv ? `${stems ? "přepočtený obvod kmenů" : "obvod"} ${Math.round(t.obv)} cm` : yb ? YOUNG_TXT : "obvod neznámý";
  const cap = s => s[0].toUpperCase() + s.slice(1);
  if (p.k === "D") return yb ? `${cap(YOUNG_TXT)}.` : t.obv ? `Přednost podle velikosti: ${g}.` : null;
  const w = [p.old ? `starý strom (${g})` : g];
  if (T.level != null) w.push(`ohrožení ${LEVELS[T.level][0]}${T.stale ? ` (${staleText(T)})` : ""}`);
  if (T.hints.length) w.push("podezření na ohrožení");
  return `${cap(w.join(", "))}.`;
}
// potřeba sběru „posoudit ohrožení“ ve tvaru needsFor (needs.js) – telefon a tlačítka v Měření; skóre úplnosti ji nezná
export function threatNeeds(t, now = new Date()) {
  return assessDue(t, now) ? [["threat", priorityFor(t, now).k === "C" ? 2 : 1, assessWhy(t, now)]] : [];
}
// s mezipamětí na objektu stromu (odvozený strom se při změně dat vytváří znovu)
const TC = new WeakMap(), PC = new WeakMap();
export function threatOf(t) { if (!TC.has(t)) TC.set(t, threatFor(t)); return TC.get(t); }
export function priorityOf(t) { if (!PC.has(t)) PC.set(t, priorityFor(t)); return PC.get(t); }
// řazení podle ohrožení: stupeň, pak podezření, pak obvod; neposouzené až za posouzenými, zaniklé null
export function threatRank(t) { if (!priorityOf(t)) return null; const T = threatOf(t); return (T.level ?? -1) * 1e5 + (T.hints.length ? 5e4 : 0) + Math.min(9999, t.obv || 0); }
