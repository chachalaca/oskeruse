// Záložka Měření v detailu stromu: tlačítka pro přidání jednotlivých druhů pozorování (jako v telefonu), malý
// formulář jen s poli daného druhu, grafy a jedna časová osa všech pozorování (obvod, plody, výška, koruna,
// bez plodů) seskupená po letech, s filtrem podle druhu a nabídkou ⋯ (Upravit / Smazat).
// Hmotnost, rozměry a cukernatost se ukládají jako samostatná pozorování plodů (stejně jako z telefonu).
import { app, esc, fmt1, fmtN, toast, confirmBox } from "./util.js";
import { live, newId, parseCirc, circText, fruitObsFrom, treeObsFrom, roughWhy } from "../core/model.js";
import { sizesFrom, parseSizes } from "../core/field.js";
import { needsFor, badgeFor } from "../core/needs.js";
import { threatObsFrom, threatText, threatNeeds, combine, LEVELS } from "../core/threat.js";
import { threatFields, readThreat } from "./threatform.js";
import { storePhotos } from "./photos.js";

export const OBS_TYPES = {
  circ: { icon: "📏", label: "Obvod" }, weight: { icon: "⚖️", label: "Hmotnost" }, size: { icon: "📐", label: "Rozměry" }, sugar: { icon: "🍯", label: "Cukr" },
  height: { icon: "🌲", label: "Výška" }, crown: { icon: "🌿", label: "Koruna" }, nofruit: { icon: "🍂", label: "Bez plodů" },
  threat: { icon: "🛡️", label: "Ohrožení" },
};
// k pozorování jde přiložit fotku (jako v telefonu): druh fotky podle druhu pozorování
const PHOTO_K = { circ: "tree", weight: "fruit", size: "fruit", sugar: "fruit", fruit: "fruit", nofruit: "tree", threat: "tree" };
const GROUPS = [["all", "Vše"], ["circ", "Obvod"], ["fruit", "Plody"], ["tree", "Výška a koruna"], ["nofruit", "Bez plodů"], ["threat", "Ohrožení"]];
const groupOf = k => k === "circ" ? "circ" : ["weight", "size", "sugar", "fruit"].includes(k) ? "fruit" : ["height", "crown"].includes(k) ? "tree" : k;
let filt = "all";                                  // filtr časové osy (pamatuje se mezi stromy)
let flashNext = false;                             // po „Uložit a další“ zvýraznit tlačítka pro další druh
const last = { date: null, year: null, author: null }; // datum, rok a autor se pamatují mezi zápisy
const today = () => new Date().toISOString().slice(0, 10);

/* ---------- grafy ---------- */
export function sparkMeas(ms) {
  const pts = ms.filter(m => m.eq && m.year); if (pts.length < 2) return "";
  const W = 300, H = 70, l = 18, r = 54, t = 10, b = 16, y0 = Math.min(...pts.map(p => p.year)), y1 = Math.max(...pts.map(p => p.year)), v0 = Math.min(...pts.map(p => p.eq)), v1 = Math.max(...pts.map(p => p.eq));
  const X = y => l + (y - y0) / Math.max(1, y1 - y0) * (W - l - r), Y = v => t + (1 - (v - v0) / Math.max(1, v1 - v0)) * (H - t - b);
  return `<svg width="100%" viewBox="0 0 ${W} ${H}" style="max-width:${W}px;margin-top:6px"><polyline points="${pts.map(p => X(p.year) + "," + Y(p.eq)).join(" ")}" fill="none" stroke="#8a3b1f" stroke-width="2"/>
    ${pts.map(p => `<circle cx="${X(p.year)}" cy="${Y(p.eq)}" r="4" fill="#8a3b1f" stroke="#fffdf8" stroke-width="1.5"/><text x="${X(p.year)}" y="${H - 3}" text-anchor="middle" font-size="10" fill="#6f6a5e">${p.year}</text>`).join("")}
    <text x="${X(y1) + 8}" y="${Y(pts[pts.length - 1].eq) + 4}" font-size="11" font-weight="600" fill="#2b2a25">${Math.round(pts[pts.length - 1].eq)} cm</text></svg>`;
}
const catMed = {};
function catalogMedian(k) {
  const key = k + "|" + app.trees.length; if (catMed[key] != null) return catMed[key];
  const v = app.trees.filter(t => !t.archived).map(t => t[k === "width" ? "fruitWidth" : "fruitW"]).filter(x => x != null).sort((a, b) => a - b);
  return (catMed[key] = v.length ? v[Math.floor(v.length / 2)] : null);
}
function yearsChart(t, k, unit, label) {
  const by = {};
  t.fobs.forEach(o => { const y = /^\d{4}/.test(String(o.date || "")) ? +String(o.date).slice(0, 4) : null; const v = o[k], n = (k === "weight" ? o.weightN : o.sizeN) || 1; if (y == null || v == null) return; (by[y] ||= { s: 0, n: 0 }); by[y].s += v * n; by[y].n += n; });
  const Y = Object.keys(by).map(Number).sort((a, b) => a - b); if (Y.length < 2) return "";
  const vals = Y.map(y => by[y].s / by[y].n), med = catalogMedian(k), lo = Math.min(...vals, med ?? Infinity) * .9, hi = Math.max(...vals, med ?? 0) * 1.08;
  const W = 300, H = 96, l = 24, r = 24, tp = 16, b = 20, X = i => l + (Y.length === 1 ? (W - l - r) / 2 : i * (W - l - r) / (Y.length - 1)), Yv = v => tp + (1 - (v - lo) / (hi - lo)) * (H - tp - b);
  const verdict = med == null ? "" : vals.every(v => v >= med) ? "trvale nad mediánem katalogu" : vals.every(v => v < med) ? "trvale pod mediánem katalogu" : "kolísá kolem mediánu katalogu";
  const fmt = v => v.toFixed(1).replace(".", ",");
  return `<div class="yrs"><div class="muted" style="font-size:12px">${label} po letech – <b>${verdict}</b></div><svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px">
    ${med != null ? `<line x1="${l}" x2="${W - r}" y1="${Yv(med)}" y2="${Yv(med)}" stroke="#b9b2a2" stroke-dasharray="4 3"/><text x="${l}" y="${Yv(med) + 12}" text-anchor="start" font-size="10" fill="#8a8478">medián katalogu ${fmt(med)} ${unit}</text>` : ""}
    <polyline points="${vals.map((v, i) => `${X(i)},${Yv(v)}`).join(" ")}" fill="none" stroke="#8a3b1f" stroke-width="1.5"/>
    ${vals.map((v, i) => `<circle cx="${X(i)}" cy="${Yv(v)}" r="4" fill="#8a3b1f"/><text x="${X(i)}" y="${Yv(v) - 7}" text-anchor="middle" font-size="10.5" fill="#2b2a25">${fmt(v)}</text><text x="${X(i)}" y="${H - 5}" text-anchor="middle" font-size="10.5" fill="#6f6a5e">${Y[i]}</text>`).join("")}
  </svg></div>`;
}

/* ---------- časová osa ---------- */
const fmtD = d => !d ? "" : /^\d{4}$/.test(d) ? "" : new Date(d).toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric" });
const yearOf = d => /^\d{4}/.test(String(d || "")) ? +String(d).slice(0, 4) : null;
const srcLbl = m => m.source === "Kripner" ? "měření Kripner" : m.source === "poznámka" ? "z poznámky" : m.source === "starší" ? "starší měření" : m.source ? m.source : "";
// druh pozorování plodů: samostatné (jedna hodnota) nebo starší kombinované
export const fruitKind = o => { const ks = [o.weight != null && "weight", (o.width != null || o.length != null) && "size", o.sugar != null && "sugar"].filter(Boolean); return ks.length === 1 ? ks[0] : "fruit"; };
// rozptyl mezi plody (SD), počet plodů a u kolika z nich je změřená délka
const sd2 = v => v == null ? "?" : v.toFixed(2).replace(".", ",");
function sizeMeta(o) {
  const p = [o.widthSd != null || o.lengthSd != null ? `SD ${sd2(o.widthSd)}${o.length != null ? ` × ${sd2(o.lengthSd)}` : ""}` : "", o.sizeN > 1 ? `${o.sizeN} pl.` : "", o.lengthN ? `délka z ${o.lengthN}` : ""].filter(Boolean);
  return p.length ? ` <span class="muted" title="SD = směrodatná odchylka mezi plody (šířka × délka, cm): asi dvě třetiny plodů se od průměru liší nejvýš o tolik">(${p.join(" · ")})</span>` : "";
}
const rough = (o, k) => { const w = roughWhy(o, k); return w ? ` <span class="tl-rough" title="${esc("Orientační: " + w)}">orientační</span>` : ""; };
function items(t) {
  const out = [];
  for (const m of t.meas) out.push({ k: "circ", src: "m", id: m.id, y: m.year || null, d: m.date && m.year && String(m.date).startsWith(String(m.year)) ? m.date : null,
    v: `<b>${esc(circText(m))} cm</b>${m.members ? ` <span class="muted">(${m.members.length} stromů, největší ekv. ${m.eq} cm)</span>` : (m.stems || []).length > 1 ? ` <span class="muted">(ekv. ${m.eq} cm)</span>` : ""}`,
    meta: [srcLbl(m), m.author, m.note].filter(Boolean), photo: m.photo && t.photos.some(p => p.id === m.photo) ? m.photo : null });
  for (const o of t.fobs) { const k = fruitKind(o);
    const v = [o.weight != null ? `<b>${fmt1(o.weight)} g</b>${o.weightN > 1 ? ` <span class="muted">(${fmtN(o.weightTotal)} g / ${o.weightN} pl.)</span>` : ""}${rough(o, "weight")}` : "",
      o.width != null || o.length != null ? `<b>${o.width != null ? fmt1(o.width) : "?"} × ${o.length != null ? fmt1(o.length) : "?"} cm</b>${sizeMeta(o)}${rough(o)}` : "",
      o.sugar != null ? `<b>${fmtN(o.sugar)} °Bx</b>` : ""].filter(Boolean).join(" · ");
    out.push({ k, src: "f", id: o.id, y: yearOf(o.date), d: o.date, v, meta: [o.author, o.note], photo: o.photo && t.photos.some(p => p.id === o.photo) ? o.photo : null }); }
  for (const o of t.tobs) out.push({ k: o.kind, src: "o", id: o.id, y: yearOf(o.date), d: o.date, v: o.kind === "threat" ? `<b>${esc(threatText(o))}</b>` : o.value != null ? `<b>${fmtN(o.value)} m</b>` : "", meta: [o.author, o.note], photo: o.photo && t.photos.some(p => p.id === o.photo) ? o.photo : null });
  for (const k of ["height", "crown"]) if (t.rec[k] != null) out.push({ k, src: "o", id: "legacy-" + k, y: null, d: null, v: `<b>${fmtN(t.rec[k])} m</b>`, meta: [] });
  return out.sort((a, b) => (b.y ?? -1) - (a.y ?? -1) || String(b.d || "").localeCompare(String(a.d || "")));
}
const LBL = { ...Object.fromEntries(Object.entries(OBS_TYPES).map(([k, v]) => [k, v.label])), fruit: "Plody", circ: "Obvod", height: "Výška stromu", crown: "Nasazení koruny" };
const ICON = { ...Object.fromEntries(Object.entries(OBS_TYPES).map(([k, v]) => [k, v.icon])), fruit: "🍎" };

export function measPane(t, ro) {
  const all = items(t), cnt = g => g === "all" ? all.length : all.filter(i => groupOf(i.k) === g).length;
  if (!GROUPS.some(([g]) => g === filt) || !cnt(filt)) filt = "all";
  const shown = all.filter(i => filt === "all" || groupOf(i.k) === filt);
  const nd = ro ? [] : [...needsFor(t), ...threatNeeds(t)];
  const btn = k => { const b = badgeFor(nd, k === "photo" ? "photo_tree" : k);
    return `<button class="oa${b ? " need p" + b.p : ""}" data-oadd="${k}" title="${b ? esc(`Proč doplnit: ${b.why.join(" · ")}`) : ""}"><b>+</b> ${OBS_TYPES[k].icon} ${OBS_TYPES[k].label}${b ? `<i class="oa-dot"></i>` : ""}</button>`; };
  let lastY;
  const rows = shown.map(i => { const head = i.y !== lastY ? `<tr class="tl-y"><td colspan="3">${i.y ?? "bez data"}</td></tr>` : ""; lastY = i.y;
    return `${head}<tr data-k="${i.k}" data-g="${groupOf(i.k) === "fruit" || i.k === "nofruit" ? "fruit" : "tree"}"><td class="tl-k" title="${esc(LBL[i.k])}">${ICON[i.k]}</td>
      <td><span class="tl-l">${esc(LBL[i.k])}</span> ${i.v}${i.d && fmtD(i.d) ? ` <span class="muted">${fmtD(i.d)}</span>` : ""}
        ${i.meta.filter(Boolean).length || i.photo ? `<div class="muted tl-m">${[...i.meta.filter(Boolean).map(esc), i.photo ? `<a href="#" data-fophoto="${i.photo}">foto</a>` : ""].filter(Boolean).join(" · ")}</div>` : ""}</td>
      <td>${ro ? "" : `<span class="rmenu"><button class="rm-btn" title="Upravit nebo smazat">⋯</button><span class="rm-list"><button class="del ed" data-oed="${i.src}:${i.id}:${i.k}">✎ Upravit</button><button class="del" data-odel="${i.src}:${i.id}">✕ Smazat</button></span></span>`}</td></tr>`; }).join("");
  const charts = [sparkMeas(t.meas), t.growth != null ? `<div style="font-size:12.5px;margin-top:2px">Průměrný přírůstek obvodu <b>${fmt1(t.growth)} cm/rok</b></div>` : "", yearsChart(t, "width", "cm", "Šířka plodu"), yearsChart(t, "weight", "g", "Hmotnost plodu")].join("");
  const fl = flashNext; flashNext = false;
  return `${ro ? "" : `<section class="oadd"><h4>Přidat pozorování</h4><div class="oa-rows${fl ? " hint" : ""}">
      <div class="oa-row"><span class="oa-g">Strom</span><div class="oa-bs">${["circ", "height", "crown", "threat"].map(btn).join("")}</div></div>
      <div class="oa-row"><span class="oa-g">Plody</span><div class="oa-bs">${["weight", "size", "sugar", "nofruit"].map(btn).join("")}</div></div>
      <div class="oa-row"><span class="oa-g"></span><div class="oa-bs"><button class="oa oa-link" data-goto="f">📷 Fotky stromu, plodů a semen →</button></div></div></div><div id="obsF"></div></section>`}
    ${charts.trim() ? `<section class="ocharts">${charts}</section>` : ""}
    <section class="otl"><h4>Pozorování</h4>${all.length ? `<div class="tl-f">${GROUPS.filter(([g]) => cnt(g)).map(([g, l]) => `<button data-ofilt="${g}" class="${filt === g ? "on" : ""}">${l} <span>${cnt(g)}</span></button>`).join("")}</div>
      <table class="meas tl">${rows}</table>` : `<span class="muted">Zatím žádná pozorování.</span>`}
      ${t.meas.some(m => (m.stems || []).length > 1) ? `<div class="muted" style="font-size:11.5px;margin-top:4px">U vícekmenů je ekvivalentní obvod √(součet čtverců obvodů kmenů).</div>` : ""}</section>`;
}

/* ---------- formuláře jednotlivých druhů ---------- */
const sizeRow = (w = "", l = "") => `<span class="osz"><input name="w" inputmode="decimal" placeholder="šířka" value="${w}"> × <input name="l" inputmode="decimal" placeholder="délka" value="${l}"></span>`;
const dec = v => v == null || v === "" ? "" : String(v).replace(".", ",");
function formHTML(k, it) {
  const o = it || {}, Y = o.year ?? last.year ?? new Date().getFullYear(), D = o.date ?? last.date ?? today(), A = it ? (o.author || "") : (last.author ?? app.user ?? ""); // úprava: autor zůstává původní
  const yearF = `<label>Rok<input name="year" type="number" min="1900" max="2100" value="${esc(String(Y ?? ""))}" style="width:72px"></label>`;
  const dateF = `<label>Datum<input name="date" type="date" value="${/^\d{4}-\d\d-\d\d$/.test(D) ? D : ""}"${/^\d{4}$/.test(String(o.date || "")) ? ` title="původně jen rok ${o.date} – nevyplněné datum ho ponechá"` : ""}></label>`;
  const who = `<label>${k === "circ" ? "Měřil" : "Autor"}<input name="author" class="w" value="${esc(A || "")}"></label>`;
  const note = `<label>Poznámka<input name="note" class="w" value="${esc(o.note || "")}"></label>`;
  let f = "";
  if (k === "circ") f = `${yearF}<label>Obvod (cm)<input name="text" class="w" value="${esc(o.text || "")}" placeholder="170 · 105+97 · cca 170 · do 20" title="+ kmeny jednoho stromu; středník odděluje stromy skupiny; „výmladky“ = kořenové výmladky; „do“ = horní mez; „cca“ = odhad" required></label>${who}${note}`;
  if (k === "weight") f = `${dateF}<label>Hmotnost celkem (g)<input name="weightTotal" inputmode="decimal" value="${dec(o.weightTotal)}" style="width:80px" required></label><label>Počet plodů<input name="weightN" type="number" min="1" value="${o.weightN ?? 10}" style="width:60px"></label>${who}${note}`;
  if (k === "size") f = `${dateF}<div class="osizes"><span class="muted">Plody (cm):</span><span id="oszRows">${o.width != null || o.length != null ? sizeRow(dec(o.width), dec(o.length)) + sizeRow() : sizeRow()}</span><span class="muted" style="font-size:11.5px">další řádek přibude sám</span></div>
      <p class="muted of-hint">Asi 20 zralých plodů vybraných náhodně (aspoň 10). U plodu, který nejde změřit na délku, nechte délku prázdnou.</p>
      <label class="full">nebo vložte<input name="paste" class="w" placeholder="2,5×3; 2,6×3,1; …"></label>${o.sizeN > 1 ? `<div class="muted" style="font-size:12px">Původně průměr z ${o.sizeN} plodů – po úpravě se uloží jako průměr zadaných hodnot (počet ${o.sizeN} zůstane, pokud zadáte jen jeden řádek).</div>` : ""}<label class="full of-chk"><input type="checkbox" name="approx"${o.approx ? " checked" : ""}> měřítko je jen odhad (ne podle pravítka, mince ani změřeného talíře)</label>${who}${note}`;
  if (k === "sugar") f = `${dateF}<label>Cukernatost (°Bx)<input name="sugar" inputmode="decimal" value="${dec(o.sugar)}" style="width:70px" required></label>${who}${note}`;
  if (k === "fruit") f = `${dateF}<label>Hmotnost (g)<input name="weightTotal" inputmode="decimal" value="${dec(o.weightTotal)}" style="width:70px"></label><label>Počet plodů<input name="weightN" type="number" min="1" value="${o.weightN ?? ""}" style="width:56px"></label>
      <label>Šířka (cm)<input name="width" inputmode="decimal" value="${dec(o.width)}" style="width:60px"></label><label>Délka (cm)<input name="length" inputmode="decimal" value="${dec(o.length)}" style="width:60px"></label><label>Cukernatost (°Bx)<input name="sugar" inputmode="decimal" value="${dec(o.sugar)}" style="width:60px"></label>${who}${note}`;
  if (k === "height" || k === "crown") f = `${yearF}<label>${k === "height" ? "Výška stromu" : "Nasazení koruny"} (m)<input name="value" inputmode="decimal" value="${dec(o.value)}" style="width:70px" required></label>${who}${note}`;
  if (k === "threat") f = `<p class="muted" style="font-size:12px;margin:0;flex-basis:100%">Vyberte zdravotní stav. Vnější rizika změňte, jen když nějaké vidíte; při posuzování z fotky nebo po paměti zvolte „neposouzeno“.</p>${threatFields(it)}${dateF}${who}${note}`;
  if (k === "nofruit") f = `${yearF}<p class="muted" style="font-size:12px;margin:0;flex-basis:100%">Strom v tomto roce neměl plody (nebo jen ojediněle) – rok se počítá jako úplný rok pozorování plodů.</p>${who}${note}`;
  return `<form class="inline-form oform" id="oForm" data-k="${k}"${it ? ` data-edit="${it.src}:${it.id}"` : ""}>
    <div class="of-h">${ICON[k]} <b>${it ? "Úprava – " : ""}${esc(LBL[k])}</b><button type="button" class="of-x" title="Zavřít (Esc)">✕</button></div>
    ${f}${PHOTO_K[k] ? `<label class="of-ph">📷 Fotka ${PHOTO_K[k] === "fruit" ? "plodů" : "stromu"} (nepovinná)<input type="file" name="photo" accept="image/*" multiple>${o.photo ? `<span class="muted">už připojená – nová se přidá ke stromu a pozorování odkáže na ni</span>` : ""}</label>` : ""}
    <div class="of-live muted" id="oLive"></div>
    <div class="of-b"><button class="btn sm primary">${it ? "Uložit změny" : "Uložit"}</button>${it ? "" : `<button type="button" class="btn sm" id="oNext">Uložit a další</button>`}</div></form>`;
}
// živá kontrola: obvod proti předchozímu měření, průměr plodu, průměr rozměrů
function liveCheck(form, t) {
  const k = form.dataset.k, out = form.querySelector("#oLive"), num = v => { const x = +String(v || "").replace(",", "."); return v !== "" && v != null && isFinite(x) ? x : null; };
  const fd = new FormData(form); let txt = "";
  if (k === "circ") { const pc = parseCirc(String(fd.get("text") || "")), y = +fd.get("year"), ed = form.dataset.edit?.split(":")[1];
    const prev = t.meas.filter(m => m.eq && m.year && m.id !== ed && m.year < y).pop();
    if (pc && pc.eq && prev) { const d = pc.eq - prev.eq, dy = y - prev.year, g = dy > 0 ? d / dy : null;
      txt = `${d >= 0 ? "o " + Math.round(d) + " cm víc" : "o " + Math.round(-d) + " cm méně"} než ${prev.year}${g != null ? ` (≈ ${fmt1(g)} cm/rok)` : ""}`;
      if (d < -15 || (g != null && g > 6)) txt = `⚠ ${txt} – nevypadá věrohodně`; }
    else if (pc && pc.eq) txt = `ekvivalentní obvod ${pc.eq} cm`; }
  if (k === "weight") { const w = num(fd.get("weightTotal")), n = num(fd.get("weightN")) || 1; if (w) { const a = w / n; txt = `= ${fmt1(a)} g/plod${a > 60 || a < 2 ? " – ⚠ neobvyklé" : ""}`; } }
  if (k === "size") { const s = readSizes(form); if (s) txt = `průměr ${s.width != null ? fmt1(s.width) : "?"} × ${s.length != null ? fmt1(s.length) : "?"} cm z ${s.sizeN} ${s.sizeN === 1 ? "plodu" : "plodů"}${s.widthSd != null || s.lengthSd != null ? `, SD ${sd2(s.widthSd)} × ${sd2(s.lengthSd)}` : ""}${(s.width || 0) > 6 || (s.length || 0) > 7 ? " – ⚠ neobvyklý rozměr" : ""}`; }
  if (k === "threat") { const v = readThreat(form), c = combine(v.health, v.ext); if (c != null) txt = `celkové ohrožení: ${LEVELS[c][0]}`; }
  if (k === "sugar") { const s = num(fd.get("sugar")); if (s != null && (s < 5 || s > 35)) txt = "⚠ neobvyklá cukernatost (obvykle 10–30 °Bx)"; }
  out.textContent = txt; out.classList.toggle("warn", txt.startsWith("⚠"));
}
const dnum = v => v === "" || v == null ? null : +String(v).replace(",", ".");
const pickSpread = s => ({ widthSd: s?.widthSd, lengthSd: s?.lengthSd, lengthN: s?.lengthN });
const keptSpread = (old, s) => ({ widthSd: s.width === old.width ? old.widthSd : null, lengthSd: s.length === old.length ? old.lengthSd : null, lengthN: old.lengthN });
function readSizes(form) {
  const fd = new FormData(form), paste = String(fd.get("paste") || "").trim();
  const n = v => v === "" || v == null ? null : +String(v).replace(",", ".");
  const pairs = paste ? parseSizes(paste) : fd.getAll("w").map((w, i) => [n(w), n(fd.getAll("l")[i])]);
  return sizesFrom(pairs);
}

export function bindMeasPane(el, t, { goTab, rerender }) {
  const box = el.querySelector("#obsF");
  const save = (patchFn, msg) => app.hooks.saveTree(t.id, patchFn, msg);
  const find = (src, id) => src === "m" ? t.meas.find(x => x.id === id) : src === "f" ? t.fobs.find(x => x.id === id) : id.startsWith("legacy-") ? { kind: id.slice(7), value: t.rec[id.slice(7)], date: null } : t.tobs.find(x => x.id === id);
  const open = (k, it) => {
    if (!box) return;
    el.querySelectorAll("[data-oadd]").forEach(b => b.classList.toggle("on", b.dataset.oadd === k && !it));
    const o = it ? { ...it.obj, year: it.obj.year ?? yearOf(it.obj.date), src: it.src, id: it.id } : null;
    box.innerHTML = formHTML(k, o); const form = box.querySelector("form");
    // rozměry: do posledního řádku se začne psát → přibude další prázdný (jeden plod = jeden řádek)
    form.addEventListener("input", e => {
      const row = e.target.closest(".osz"), rows = form.querySelector("#oszRows");
      if (row && rows && row === rows.lastElementChild && e.target.value) rows.insertAdjacentHTML("beforeend", sizeRow());
      liveCheck(form, t); });
    liveCheck(form, t);
    form.querySelector(".of-x").onclick = close;
    form.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
    form.addEventListener("submit", e => { e.preventDefault(); submit(form, false); });
    form.querySelector("#oNext")?.addEventListener("click", () => form.reportValidity() && submit(form, true));
    box.scrollIntoView({ block: "nearest", behavior: "smooth" });
    setTimeout(() => form.querySelector(k === "circ" ? "[name=text]" : k === "weight" ? "[name=weightTotal]" : k === "size" ? "[name=w]" : k === "sugar" ? "[name=sugar]" : k === "height" || k === "crown" ? "[name=value]" : k === "threat" ? "[name=health]" : "[name=note]")?.focus(), 50);
  };
  const close = () => { if (box) box.innerHTML = ""; el.querySelectorAll("[data-oadd]").forEach(b => b.classList.remove("on")); };
  async function submit(form, next) {
    const k = form.dataset.k, fd = Object.fromEntries(new FormData(form)), [src, id] = (form.dataset.edit || "").split(":"), old = id ? find(src, id) : null;
    const author = String(fd.author || "").trim() || null, note = String(fd.note || "").trim() || null;
    // přiložené fotky: zapíší se do složky stromu a uloží spolu s pozorováním (jedna změna)
    const files = [...(form.querySelector("[name=photo]")?.files || [])];
    if (files.length && !form.reportValidity()) return;
    form.querySelectorAll("button").forEach(b => b.disabled = true);
    const ph = files.length ? await storePhotos(t.id, files, PHOTO_K[k], { caption: note, author, date: fd.date || (fd.year ? String(fd.year) : null) }, txt => { const l = form.querySelector("#oLive"); if (l && txt) l.textContent = txt; }) : [];
    form.querySelectorAll("button").forEach(b => b.disabled = false);
    if (files.length && !ph.length) return;
    const phId = ph[0]?.id || old?.photo || null, withPh = (r, p) => ph.length ? { ...p, photos: [...live(r.photos), ...ph] } : p;
    let ok = false, msg = old ? "Pozorování upraveno." : `${LBL[k]} – uloženo.`;
    if (k === "circ") {
      const text = String(fd.text || "").trim(), pc = parseCirc(text); if (!pc || !pc.eq) return toast("Obvod se nepodařilo přečíst – zadejte číslo v cm, u vícekmenů např. 105+97.", "err");
      const m = { ...(old || { source: null, date: today() }), id: old ? old.id : newId(8), year: +fd.year || null, text, ...pc, author, note, photo: phId };
      if (!m.note) delete m.note; if (!m.photo) delete m.photo;
      ["stems", "members", "sprouts", "approx", "bound"].forEach(x => { if (!(x in pc)) delete m[x]; });
      ok = await save(r => withPh(r, { measurements: old ? live(r.measurements).map(x => x.id === old.id ? m : x) : [...live(r.measurements), m] }), msg);
    } else if (["weight", "size", "sugar", "fruit"].includes(k)) {
      const date = fd.date || old?.date || null; let o;
      if (k === "size") { const s = readSizes(form); if (!s) return toast("Zadejte šířku nebo délku aspoň jednoho plodu.", "err");
        // jeden řádek při úpravě = starý průměr: počet zůstává, rozptyl jen když se průměr nezměnil
        const keep = s.sizeN === 1 && old?.sizeN > 1, spread = keep ? keptSpread(old, s) : s;
        o = fruitObsFrom({ date, width: s.width, length: s.length, sizeN: keep ? old.sizeN : s.sizeN, ...pickSpread(spread), approx: !!fd.approx, author, note, photo: phId }, old?.id); }
      else if (k === "weight") o = fruitObsFrom({ date, weightTotal: String(fd.weightTotal || "").replace(",", "."), weightN: fd.weightN, author, note, photo: phId }, old?.id);
      else if (k === "sugar") o = fruitObsFrom({ date, sugar: fd.sugar, author, note, photo: phId }, old?.id);
      else o = fruitObsFrom({ date, weightTotal: String(fd.weightTotal || "").replace(",", "."), weightN: fd.weightN, width: String(fd.width || "").replace(",", "."), length: String(fd.length || "").replace(",", "."), sizeN: old?.sizeN, ...pickSpread(old && keptSpread(old, { width: dnum(fd.width), length: dnum(fd.length) })), approx: old?.approx, sugar: fd.sugar, author, note, photo: phId }, old?.id);
      if (!o) return toast(k === "weight" ? "Vyplňte hmotnost." : k === "sugar" ? "Cukernatost je v °Bx (obvykle 10–30)." : "Vyplňte aspoň jednu hodnotu.", "err");
      ok = await save(r => withPh(r, { fruitObs: old ? live(r.fruitObs).map(x => x.id === old.id ? o : x) : [...live(r.fruitObs), o] }), msg);
      if (ok) last.date = date;
    } else {
      const legacy = id && id.startsWith("legacy-");
      const o = k === "threat" ? threatObsFrom({ ...readThreat(form), date: fd.date || old?.date || today(), author, note, photo: phId }, old?.id || newId(8)) : treeObsFrom({ kind: k, date: fd.year || null, value: fd.value, author, note, photo: phId }, old && !legacy ? old.id : undefined);
      if (!o) return toast(k === "threat" ? "Vyplňte zdravotní stav, nebo vyberte riziko, které jste zpozorovali." : "Zadejte hodnotu v metrech.", "err");
      ok = await save(r => withPh(r, { obs: old && !legacy ? live(r.obs).map(x => x.id === old.id ? o : x) : [...live(r.obs), o], ...(legacy ? { [id.slice(7)]: null } : {}) }), msg);
    }
    if (!ok) return;
    if (!old) { if (fd.year) last.year = +fd.year; last.author = author; } // úprava nemění zapamatované hodnoty
    if (next) { flashNext = true; rerender(); }
  }
  el.querySelectorAll("[data-oadd]").forEach(b => b.addEventListener("click", () => b.classList.contains("on") ? close() : open(b.dataset.oadd)));
  el.querySelectorAll("[data-ofilt]").forEach(b => b.addEventListener("click", () => { filt = b.dataset.ofilt; rerender(); }));
  el.querySelectorAll("[data-oed]").forEach(b => b.addEventListener("click", () => {
    const [src, id, k] = b.dataset.oed.split(":"), obj = find(src, id); if (!obj) return;
    open(k, { src, id, obj }); }));
  el.querySelectorAll("[data-odel]").forEach(b => b.addEventListener("click", async () => {
    const [src, id] = b.dataset.odel.split(":");
    if (!await confirmBox("Smazat toto pozorování?", "Smazat", true)) return;
    await save(r => src === "m" ? { measurements: live(r.measurements).filter(m => m.id !== id) } : src === "f" ? { fruitObs: live(r.fruitObs).filter(o => o.id !== id) }
      : id.startsWith("legacy-") ? { [id.slice(7)]: null } : { obs: live(r.obs).filter(o => o.id !== id) }, "Pozorování smazáno.");
  }));
  return { open };
}
