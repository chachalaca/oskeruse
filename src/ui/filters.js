// Filtry katalogu: definice kritérií, vyhodnocení, dialog s živými počty, štítky aktivních filtrů a uložené filtry
// (osobní – jen v tomto prohlížeči). Stav filtru je i v adrese (#…&f=…), takže odkaz otevře stejný výběr.
import { app, $, esc, fmt1, plural, modal, toast, TYP_GROUPS } from "./util.js";
import { OUTSIDE } from "../core/clusters.js";
import { siteKey } from "../core/site.js";
import { ripeOptions, ripeLabel1, TRAITS, fruitTraits } from "../core/fruit.js";
import { ageClass } from "./insights.js";
import { hav } from "../core/model.js";

// stav: q = hledání, c = { klíč: hodnota }; hodnota: multi {in:[…], not}, range {min, max, not}, bool true/false, near {inv, km}, days {n}
export const FS = { q: "", c: {} };
const NOW_Y = new Date().getFullYear();
const site = t => { const s = t.rec.site; return s && s.key === siteKey(t) ? s : null; };
const ok = v => v && !v.err ? v : null;
const terr = t => ok(site(t)?.terr), clim = t => ok(site(t)?.clim);
const ASP = ["S", "SV", "V", "JV", "J", "JZ", "Z", "SZ"];
const traitsMemo = new WeakMap();
const traits = t => { let r = traitsMemo.get(t.rec); if (!r) { r = fruitTraits(t.rec.note, t.rec.ripening); traitsMemo.set(t.rec, r); } return r; };
const days = iso => iso ? (Date.now() - Date.parse(iso)) / 864e5 : Infinity;
const RIPE = ripeOptions();

// [klíč, popis, skupina, druh, hodnota stromu, volby/jednotka, nápověda]
// multi: get vrací klíč volby nebo pole klíčů; volby = funkce (stromy) → [[klíč, popis]] nebo pevný seznam
const C = [
  ["zone", "Hustá oblast", "Kde", "multi", t => t.zone, ts => opts(ts, t => t.zone, z => z === OUTSIDE ? "~" : z)],
  ["place", "Místo (pole Lokalita)", "Kde", "multi", t => t.area, ts => opts(ts, t => t.area)],
  ["alt", "Nadmořská výška", "Kde", "range", t => t.alt, "m"],
  ["gps", "Má GPS", "Kde", "bool", t => t.has],
  ["acc", "Přesnost GPS", "Kde", "range", t => t.acc, "m", "± metrů"],
  ["view", "Jen v zobrazené části mapy", "Kde", "bool", t => { const b = app.hooks.mapBounds?.(); return !!(b && t.has && b.contains([t.lat, t.lon])); }, null, "Mění se s posunem mapy"],
  ["near", "Blízko stromu", "Kde", "near", null, null, "Inv. č. stromu a vzdálenost v km"],
  ["obv", "Obvod kmene", "Strom", "range", t => t.obv, "cm"],
  ["h", "Výška stromu", "Strom", "range", t => t.h, "m"],
  ["kor", "Nasazení koruny", "Strom", "range", t => t.kor, "m"],
  ["age", "Věková třída", "Strom", "multi", t => ageClass(t), [["young", "mladé"], ["mature", "střední"], ["old", "staré"], ["unknown", "bez obvodu"], ["gone", "zaniklé / nenalezené"]]],
  ["growth", "Přírůstek obvodu", "Strom", "range", t => t.growth, "cm/rok"],
  ["typ", "Typ stanoviště", "Strom", "multi", t => t.tg || "", TYP_GROUPS.map(([k, l]) => [k, l])],
  ["poly", "Polykormon / vícekmen", "Strom", "bool", t => t.poly === true],
  ["status", "Kategorie", "Strom", "multi", t => t.st.map(s => s === "nenalezena" ? "zaniklá" : s), [["pojmenovaná", "pojmenované"], ["památná", "památné"], ["mladá", "mladé (výsadba)"], ["poškozená", "poškozené"], ["zaniklá", "zaniklé / nenalezené"]]],
  ["sub", "Má doplňující název", "Strom", "bool", t => !!t.sub],
  ["archived", "Vyřazené z evidence", "Strom", "bool", t => t.archived, null, "Bez filtru se vyřazené nezobrazují"],
  ["ripe", "Doba zrání", "Plody", "ripe", t => t.ripe],
  ["fw", "Hmotnost plodu", "Plody", "range", t => t.fruitW, "g"],
  ["fwid", "Šířka plodu", "Plody", "range", t => t.fruitWidth, "cm"],
  ["flen", "Délka plodu", "Plody", "range", t => t.fruitLen, "cm"],
  ["sugar", "Cukernatost", "Plody", "range", t => t.fruitSugar, "°Bx"],
  ["fmeas", "Změřené plody", "Plody", "bool", t => t.fruitW != null || t.fruitWidth != null || t.fruitLen != null || t.fruitSugar != null],
  ["traits", "Vlastnosti plodů z poznámky", "Plody", "multi", t => { const r = traits(t); return Object.keys(TRAITS).flatMap(k => r[k]); }, Object.values(TRAITS).flatMap(({ opts }) => opts.map(o => [o[0], o[0]]))],
  ["frost", "Pozdní mrazy", "Stanoviště", "range", t => clim(t)?.prob != null ? Math.round(clim(t).prob * 100) : null, "% let", "podíl let s mrazem po 20. 4."],
  ["sun", "Oslunění", "Stanoviště", "range", t => terr(t) ? Math.round(terr(t).sun) : null, "%"],
  ["slope", "Sklon", "Stanoviště", "range", t => terr(t)?.slope, "°"],
  ["aspect", "Expozice", "Stanoviště", "multi", t => { const r = terr(t); return !r ? null : r.slope < 2 ? "rovina" : ASP[Math.round(r.aspect / 45) % 8]; }, [...ASP.map(a => [a, a]), ["rovina", "rovina"]]],
  ["pos", "Poloha ve svahu", "Stanoviště", "multi", t => terr(t)?.pos, ts => opts(ts, t => terr(t)?.pos)],
  ["soil", "Půdní typ", "Stanoviště", "multi", t => ok(site(t)?.soil)?.typ?.split(" ")[0], ts => opts(ts, t => ok(site(t)?.soil)?.typ?.split(" ")[0])],
  ["bpej", "Klimatický region (BPEJ)", "Stanoviště", "multi", t => ok(site(t)?.bpej)?.krTxt, ts => opts(ts, t => ok(site(t)?.bpej)?.krTxt)],
  ["geo", "Hornina", "Stanoviště", "multi", t => ok(site(t)?.geo)?.typ, ts => opts(ts, t => ok(site(t)?.geo)?.typ)],
  ["last", "Naposledy měřeno (rok)", "Záznamy", "range", t => t.lastYear || 0, "", "nikdy neměřené = 0"],
  ["nmeas", "Počet měření", "Záznamy", "range", t => t.meas.length, ""],
  ["photo", "Fotky", "Záznamy", "multi", t => [...new Set(t.photos.map(p => p.kind || "tree"))], [["tree", "strom"], ["fruit", "plody"], ["seed", "semena"]]],
  ["by", "Naposledy změnil", "Záznamy", "multi", t => t.rec.updatedBy, ts => opts(ts, t => t.rec.updatedBy)],
  ["upd", "Změněno za posledních", "Záznamy", "days", t => days(t.rec.updated)],
  ["new", "Přidáno za posledních", "Záznamy", "days", t => days(t.rec.created)],
  ["orch", "Ve výsadbě", "Výsadby", "multi", t => app.orchards.filter(o => !o.archived && o.genotypes.some(g => g.tree === t.id)).map(o => o.id), () => app.orchards.filter(o => !o.archived).map(o => [o.id, o.name])],
  ["inorch", "V nějaké výsadbě", "Výsadby", "bool", t => app.orchards.some(o => !o.archived && o.genotypes.some(g => g.tree === t.id))],
];
const BY = Object.fromEntries(C.map(c => [c[0], c]));
const GROUPS = [...new Set(C.map(c => c[2]))];
function opts(ts, get, sortKey) {
  const s = new Map(); ts.forEach(t => { const v = get(t); if (v != null && v !== "") s.set(v, 1); });
  return [...s.keys()].sort((a, b) => (sortKey ? sortKey(a) : a).localeCompare(sortKey ? sortKey(b) : b, "cs")).map(v => [v, v]);
}
const optionsOf = (c, ts) => typeof c[5] === "function" ? c[5](ts) : c[5];

/* ---------- vyhodnocení ---------- */
const isActive = (k, v) => { const c = BY[k]; if (!c || v == null) return false;
  if (c[3] === "multi") return !!v.in?.length; if (c[3] === "range" || c[3] === "ripe") return v.min != null || v.max != null;
  if (c[3] === "bool") return v === true || v === false; if (c[3] === "near") return !!v.inv && v.km > 0; if (c[3] === "days") return v.n > 0; return false; };
export const activeKeys = () => Object.keys(FS.c).filter(k => isActive(k, FS.c[k]));
function test(k, v, t) {
  const c = BY[k], kind = c[3];
  if (kind === "multi") { const x = c[4](t), xs = Array.isArray(x) ? x : x == null ? [] : [x]; const hit = xs.some(e => v.in.includes(e)); return v.not ? !hit : hit; }
  if (kind === "range") { const x = c[4](t); const hit = x != null && isFinite(x) && (v.min == null || x >= v.min) && (v.max == null || x <= v.max); return v.not ? !hit : hit; }
  if (kind === "ripe") { const r = t.ripe; const hit = !!r && (v.max == null || r.from <= v.max) && (v.min == null || (r.to ?? r.from) >= v.min); return v.not ? !hit : hit; }
  if (kind === "bool") return !!c[4](t) === v;
  if (kind === "near") { const o = app.trees.find(x => String(x.inv) === String(v.inv) && x.has); return !!(o && t.has && hav(o, t) <= v.km); }
  if (kind === "days") return c[4](t) <= v.n;
  return true;
}
let qMemo = ["", []];
const qWords = () => { if (qMemo[0] !== FS.q) qMemo = [FS.q, FS.q.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\s+/).filter(Boolean)]; return qMemo[1]; };
const qOk = t => !FS.q || qWords().every(w => (t.searchN || t.search).includes(w));
// strom projde, pokud splní hledání, všechna aktivní kritéria a není vyřazený (pokud se vyřazené nefiltrují)
export function passes(t, skip) {
  if (!qOk(t)) return false;
  if (t.archived && !isActive("archived", FS.c.archived) && skip !== "archived") return false;
  for (const k of activeKeys()) if (k !== skip && !test(k, FS.c[k], t)) return false;
  return true;
}
export const anyActive = () => !!FS.q || activeKeys().length > 0;

/* ---------- popis aktivních filtrů (štítky) ---------- */
const nf = v => String(v).replace(".", ",");
function describe(k) {
  const c = BY[k], v = FS.c[k], kind = c[3];
  if (kind === "multi") { const o = Object.fromEntries((optionsOf(c, app.trees) || []).map(([a, b]) => [a, b])); const names = v.in.map(x => o[x] || x); return `${c[1]}${v.not ? " není" : ""}: ${names.length > 2 ? names.slice(0, 2).join(", ") + ` +${names.length - 2}` : names.join(", ")}`; }
  if (kind === "range") { const u = c[5] ? " " + c[5] : ""; const r = v.min != null && v.max != null ? `${nf(v.min)}–${nf(v.max)}${u}` : v.min != null ? `≥ ${nf(v.min)}${u}` : `≤ ${nf(v.max)}${u}`; return `${c[1]}${v.not ? " mimo" : ""} ${r}`; }
  if (kind === "ripe") return `Zrání${v.not ? " mimo" : ""} ${v.min != null ? ripeLabel1(v.min) : "…"} – ${v.max != null ? ripeLabel1(v.max) : "…"}`;
  if (kind === "bool") return v ? c[1] : `${c[1]}: ne`;
  if (kind === "near") return `Do ${nf(v.km)} km od stromu ${v.inv}`;
  if (kind === "days") return `${c[1]} ${v.n} dní`;
  return c[1];
}
export function renderChips() {
  const el = $("fChips"); if (!el) return;
  const ks = activeKeys();
  el.innerHTML = ks.map(k => `<button class="achip" data-k="${k}" title="Zrušit tento filtr">${esc(describe(k))} <b>✕</b></button>`).join("");
  el.hidden = !ks.length;
  const n = ks.length; $("fOpen").innerHTML = `⚙︎ Filtry${n ? ` <b class="fbadge">${n}</b>` : ""}`;
}

/* ---------- stav ↔ adresa ---------- */
export function stateToHash() { const s = { q: FS.q || undefined, c: Object.fromEntries(activeKeys().map(k => [k, FS.c[k]])) }; return Object.keys(s.c).length || s.q ? "f=" + encodeURIComponent(JSON.stringify(s)) : ""; }
export function stateFromHash(h) { const m = /(?:^|[#&])f=([^&]+)/.exec(h || ""); if (!m) return false; try { const s = JSON.parse(decodeURIComponent(m[1])); setState(s); return true; } catch (e) { return false; } }
export function setState(s) { FS.q = s.q || ""; FS.c = JSON.parse(JSON.stringify(s.c || {})); if ($("q")) { $("q").value = FS.q; if ($("qClear")) $("qClear").hidden = !FS.q; } }
export const getState = () => JSON.parse(JSON.stringify({ q: FS.q, c: Object.fromEntries(activeKeys().map(k => [k, FS.c[k]])) }));

/* ---------- dialog ---------- */
let dlg = null;
export function openFilters(apply) {
  if (dlg) return;
  const snap = getState();
  const all = app.trees;
  const body = GROUPS.map(g => `<details class="fgrp" open data-g="${esc(g)}"><summary><h4>${esc(g)}</h4><span class="fg-n"></span></summary><div class="fgrid">
    ${C.filter(c => c[2] === g).map(c => critHtml(c, all)).join("")}</div></details>`).join("");
  const m = modal(`<div class="mhead"><h3>Filtry</h3><span class="muted" id="fdCount" style="margin-left:auto;margin-right:12px"></span><button class="btn icon" data-close title="Zavřít">✕</button></div>
    <div class="mbody fdlg"><p class="muted" style="margin:0 0 8px;font-size:12.5px">Seznam i mapa se mění hned. Volby v jednom kritériu platí kterákoli (nebo), různá kritéria všechna (a); „není“ výběr obrátí. Číslo u volby = kolik stromů by přibylo do výběru.</p>${body}</div>
    <div class="mfoot"><button class="btn left" id="fdClear">Zrušit všechny</button><button class="btn" id="fdCancel">Vrátit původní</button><button class="btn primary" data-close>Hotovo</button></div>`, { wide: true, onClose: () => { dlg = null; } });
  dlg = m; const el = m.el;
  const set = (k, v) => { FS.c[k] = v; apply(); refreshDlg(); };
  const val = k => FS.c[k] || {};
  el.addEventListener("change", e => {
    const row = e.target.closest("[data-crit]"); if (!row) return; const k = row.dataset.crit, c = BY[k];
    if (e.target.matches(".fnot")) { set(k, { ...val(k), not: e.target.checked }); return; }
    if (c[3] === "multi" && e.target.matches("input[type=checkbox][value]")) { const cur = new Set(val(k).in || []); e.target.checked ? cur.add(e.target.value) : cur.delete(e.target.value); set(k, { ...val(k), in: [...cur] }); return; }
    if (c[3] === "ripe") { const [a, b] = row.querySelectorAll("select"); set(k, { ...val(k), min: a.value === "" ? null : +a.value, max: b.value === "" ? null : +b.value }); return; }
    if (c[3] === "bool") { const v = row.querySelector("input:checked")?.value; set(k, v === "1" ? true : v === "0" ? false : null); return; }
  });
  el.addEventListener("input", e => {
    const row = e.target.closest("[data-crit]"); if (!row) return; const k = row.dataset.crit, c = BY[k];
    const num = x => x.value.trim() === "" ? null : +x.value.replace(",", ".");
    if (c[3] === "range") { const [a, b] = row.querySelectorAll("input[type=text]"); set(k, { ...val(k), min: num(a), max: num(b) }); }
    if (c[3] === "near") { const [a, b] = row.querySelectorAll("input[type=text]"); set(k, { inv: a.value.trim(), km: num(b) }); }
    if (c[3] === "days") { set(k, { n: num(row.querySelector("input[type=text]")) }); }
    if (e.target.matches(".fsearch")) { const q = e.target.value.toLowerCase(); row.querySelectorAll(".fopt").forEach(o => o.hidden = q && !o.textContent.toLowerCase().includes(q)); }
  });
  el.addEventListener("click", e => {
    const b = e.target.closest("[data-clr]"); if (!b) return; const k = b.dataset.clr; delete FS.c[k];
    const row = el.querySelector(`[data-crit="${k}"]`); row.outerHTML = critHtml(BY[k], app.trees); apply(); refreshDlg();
  });
  el.querySelector("#fdClear").onclick = () => { FS.c = {}; el.querySelectorAll("[data-crit]").forEach(r => r.outerHTML = critHtml(BY[r.dataset.crit], app.trees)); apply(); refreshDlg(); };
  el.querySelector("#fdCancel").onclick = () => { setState(snap); apply(); m.close(); };
  refreshDlg();
}
function critHtml(c, all) {
  const [k, label, , kind, , unit, hint] = c, v = FS.c[k] || {}, on = isActive(k, FS.c[k]);
  const head = `<div class="fc-h"><b>${esc(label)}</b>${hint ? `<span class="muted" title="${esc(hint)}">ⓘ</span>` : ""}<span class="fc-n" data-cnt="${k}"></span>
    ${["multi", "range", "ripe"].includes(kind) ? `<label class="fc-not" title="Obrátit výběr"><input type="checkbox" class="fnot"${v.not ? " checked" : ""}> není</label>` : ""}
    <button class="fc-x" data-clr="${k}" title="Zrušit"${on ? "" : " hidden"}>✕</button></div>`;
  let bd = "";
  if (kind === "multi") { const o = optionsOf(c, all) || []; bd = `${o.length > 14 ? `<input type="search" class="fsearch" placeholder="hledat…">` : ""}<div class="fopts${o.length > 14 ? " long" : ""}">${o.map(([a, b]) => `<label class="fopt"><input type="checkbox" value="${esc(a)}"${(v.in || []).includes(a) ? " checked" : ""}> ${esc(b || "neuvedeno")} <i data-oc="${esc(a)}"></i></label>`).join("") || `<span class="muted">žádné údaje</span>`}</div>`; }
  if (kind === "range") bd = `<span class="rng"><input type="text" inputmode="decimal" placeholder="od" value="${v.min ?? ""}"><input type="text" inputmode="decimal" placeholder="do" value="${v.max ?? ""}"></span> <span class="muted">${esc(unit || "")}</span>`;
  if (kind === "ripe") bd = `<span class="rng">${["min", "max"].map(x => `<select><option value="">${x === "min" ? "od" : "do"}</option>${RIPE.map(([i, l]) => `<option value="${i}"${v[x] === i ? " selected" : ""}>${l}</option>`).join("")}</select>`).join("")}</span>`;
  if (kind === "bool") { const cur = FS.c[k]; bd = `<span class="seg">${[["", "jedno"], ["1", "ano"], ["0", "ne"]].map(([x, l]) => `<label><input type="radio" name="b-${k}" value="${x}"${(x === "1" && cur === true) || (x === "0" && cur === false) || (x === "" && cur !== true && cur !== false) ? " checked" : ""}> ${l}</label>`).join("")}</span>`; }
  if (kind === "near") bd = `<span class="rng"><input type="text" placeholder="inv. č." value="${esc(v.inv || "")}"><input type="text" inputmode="decimal" placeholder="km" value="${v.km ?? ""}"></span>`;
  if (kind === "days") bd = `<span class="rng"><input type="text" inputmode="numeric" placeholder="počet" value="${v.n ?? ""}"></span> <span class="muted">dní</span>`;
  return `<div class="fc${on ? " on" : ""}" data-crit="${k}">${head}<div class="fc-b">${bd}</div></div>`;
}
// počty: kolik stromů projde se zapnutým kritériem (u voleb: kolik stromů má danou volbu, ostatní filtry platí)
function refreshDlg() {
  if (!dlg) return; const el = dlg.el;
  const sel = app.trees.filter(t => passes(t)).length;
  el.querySelector("#fdCount").textContent = `vybráno ${sel} stromů`;
  for (const c of C) {
    const k = c[0], row = el.querySelector(`[data-crit="${k}"]`); if (!row) continue;
    const on = isActive(k, FS.c[k]); row.classList.toggle("on", on); row.querySelector(".fc-x").hidden = !on;
    const base = app.trees.filter(t => passes(t, k));
    if (c[3] === "multi") {
      const cnt = {}; base.forEach(t => { const x = c[4](t); (Array.isArray(x) ? x : x == null ? [] : [x]).forEach(e => cnt[e] = (cnt[e] || 0) + 1); });
      row.querySelectorAll("[data-oc]").forEach(i => { i.textContent = cnt[i.dataset.oc] || 0; i.parentElement.classList.toggle("zero", !cnt[i.dataset.oc]); });
      row.querySelector(`[data-cnt="${k}"]`).textContent = on ? `${base.filter(t => test(k, FS.c[k], t)).length}` : "";
    } else row.querySelector(`[data-cnt="${k}"]`).textContent = on ? `${base.filter(t => test(k, FS.c[k], t)).length} z ${base.length}` : "";
  }
  el.querySelectorAll(".fgrp").forEach(g => { const n = [...g.querySelectorAll(".fc.on")].length; g.querySelector(".fg-n").textContent = n ? `${n} aktivní` : ""; });
}

/* ---------- uložené filtry (osobní, v prohlížeči) ---------- */
const SK = "osk-saved-filters";
const STARTER = [
  { name: "Velké plody (≥ 12 g)", f: { c: { fw: { min: 12 } } }, sort: "obv" },
  { name: "Kandidáti mimo výsadby (plod ≥ 10 g)", f: { c: { fw: { min: 10 }, inorch: false } } },
  { name: "Neměřené 5 a více let", f: { c: { last: { max: NOW_Y - 5 }, archived: false } } },
  { name: "Mohutné stromy (obvod ≥ 200 cm)", f: { c: { obv: { min: 200 } } }, sort: "obv" },
  { name: "Mladé stromy", f: { c: { age: { in: ["young"] } } } },
  { name: "Zaniklé a nenalezené", f: { c: { status: { in: ["zaniklá"] } } } },
];
export function savedList() { try { const v = JSON.parse(localStorage.getItem(SK) || "null"); if (Array.isArray(v)) return v; } catch (e) {} return STARTER.map(s => ({ ...s })); }
function saveList(arr) { try { localStorage.setItem(SK, JSON.stringify(arr)); } catch (e) { toast("Uložení v prohlížeči se nepodařilo.", "err"); } }
export function defaultSaved() { return savedList().find(s => s.def) || null; }
export function applySaved(s, apply) {
  setState(s.f || {}); if (s.sort && $("sort")) { $("sort").value = s.sort; $("sort").dispatchEvent(new Event("change")); } if (s.color && $("colorBy")) $("colorBy").value = s.color;
  apply(true); toast(`Filtr „${esc(s.name)}“`);
}
export function renderSaved(apply) {
  const el = $("fSaved"); if (!el) return;
  const L = savedList();
  el.innerHTML = `<option value="">Uložené filtry…</option>${L.map((s, i) => `<option value="${i}">${s.def ? "★ " : ""}${esc(s.name)}</option>`).join("")}<option value="save">＋ Uložit současný…</option><option value="manage">Spravovat…</option>`;
  el.onchange = () => { const v = el.value; el.value = ""; if (v === "save") saveDialog(apply); else if (v === "manage") manageDialog(apply); else if (v !== "") applySaved(L[+v], apply); };
}
function saveDialog(apply) {
  if (!anyActive()) { toast("Není nastaven žádný filtr."); return; }
  const m = modal(`<div class="mhead"><h3>Uložit filtr</h3><button class="btn icon" data-close>✕</button></div>
    <div class="mbody"><form class="form" id="sf"><label class="full">Název<input name="name" required placeholder="např. Velké plody v Malíči"></label>
      <label class="full chk"><input type="checkbox" name="view"> uložit i řazení seznamu a barvu bodů na mapě</label>
      <label class="full chk"><input type="checkbox" name="def"> otevírat aplikaci s tímto filtrem</label>
      <p class="muted full" style="margin:0;font-size:12px">${esc(activeKeys().map(describe).concat(FS.q ? [`hledání „${FS.q}“`] : []).join(" · "))}</p></form>
      <p class="muted" style="font-size:12px">Uložené filtry jsou jen vaše – zůstávají v tomto prohlížeči.</p></div>
    <div class="mfoot"><button class="btn" data-close>Zrušit</button><button class="btn primary" id="sfOk">Uložit</button></div>`);
  m.el.querySelector("#sfOk").onclick = () => {
    const f = m.el.querySelector("#sf"), name = f.name.value.trim(); if (!name) { toast("Zadejte název.", "err"); return; }
    let L = savedList(); if (f.def.checked) L = L.map(s => ({ ...s, def: false }));
    const item = { name, f: getState(), ...(f.view.checked ? { sort: $("sort").value, color: $("colorBy").value } : {}), ...(f.def.checked ? { def: true } : {}) };
    const i = L.findIndex(s => s.name === name); i >= 0 ? L[i] = item : L.push(item);
    saveList(L); renderSaved(apply); m.close(); toast(`Filtr „${esc(name)}“ uložen.`);
  };
}
function manageDialog(apply) {
  const draw = m => { const L = savedList();
    m.el.querySelector("#mfList").innerHTML = L.map((s, i) => `<tr data-i="${i}"><td><input value="${esc(s.name)}" data-ren></td><td class="muted" style="font-size:11.5px">${esc(Object.keys(s.f?.c || {}).map(k => BY[k]?.[1] || k).join(", "))}</td>
      <td><button class="btn sm" data-def title="Otevírat aplikaci s tímto filtrem">${s.def ? "★" : "☆"}</button> <button class="btn sm" data-upd title="Nahradit současným nastavením">přepsat</button> <button class="btn sm danger" data-del>smazat</button></td></tr>`).join("") || `<tr><td class="muted">Žádné uložené filtry.</td></tr>`; };
  const m = modal(`<div class="mhead"><h3>Uložené filtry</h3><button class="btn icon" data-close>✕</button></div>
    <div class="mbody"><table class="tbl ins-tbl" id="mfList"></table><p class="muted" style="font-size:12px">Jen v tomto prohlížeči. ★ = výchozí filtr při otevření aplikace.</p></div>
    <div class="mfoot"><button class="btn left" id="mfReset">Obnovit výchozí sadu</button><button class="btn primary" data-close>Hotovo</button></div>`, { wide: true, onClose: () => renderSaved(apply) });
  draw(m);
  m.el.addEventListener("change", e => { if (!e.target.matches("[data-ren]")) return; const L = savedList(), i = +e.target.closest("tr").dataset.i; L[i].name = e.target.value.trim() || L[i].name; saveList(L); });
  m.el.addEventListener("click", e => { const tr = e.target.closest("tr[data-i]"); if (!tr) return; let L = savedList(); const i = +tr.dataset.i;
    if (e.target.closest("[data-del]")) L.splice(i, 1);
    else if (e.target.closest("[data-def]")) { const was = L[i].def; L = L.map(s => ({ ...s, def: false })); L[i].def = !was; }
    else if (e.target.closest("[data-upd]")) { L[i] = { ...L[i], f: getState() }; toast("Filtr přepsán současným nastavením."); }
    else return;
    saveList(L); draw(m); });
  m.el.querySelector("#mfReset").onclick = () => { saveList(STARTER.map(s => ({ ...s }))); draw(m); };
}

// stromy, které by prošly jiným (uloženým) filtrem – pro srovnání v Přehledu; aktuální filtr se nemění
export function treesForState(state, trees) {
  const save = { q: FS.q, c: FS.c };
  FS.q = state?.q || ""; FS.c = state?.c || {};
  try { return trees.filter(t => passes(t)); } finally { FS.q = save.q; FS.c = save.c; }
}
