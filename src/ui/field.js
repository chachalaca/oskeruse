// Terénní aplikace pro telefon (Android i iPhone).
// Přihlášení (jméno + QR kód z počítače) → stránky Stromy / Mapa / Synchronizace → detail stromu s jednotlivými
// akcemi (fotka stromu, plodů, semen, obvod kmene, hmotnost, rozměry, cukernatost, poznámka, upřesnění polohy)
// a nový strom. Priority sběru (co stromu chybí podle standardů katalogu) počítá počítač – viz core/needs.js.
// Každé pozorování je samostatný záznam; odesílá se hned po uložení (šifrovaně do skupiny týmu, viz core/tg.js),
// bez signálu čeká v telefonu a odešle se samo, jakmile to půjde. Na počítači ho kdokoli zkontroluje v záložce Z terénu.
import { app, $, esc, toast, confirmBox, plural, ramp, R_OBV, OBV_MAX, NODATA, txtOn } from "./util.js";
import { kv } from "../core/idb.js";
import { visitDone, hav, newId, parseCirc, nextFreeName } from "../core/model.js";
import { kuAt } from "../core/site.js";
import { zipFiles } from "../core/zip.js";
import { OBS, OBS_ACTIONS, obsKind, obsValue, derivedId, sizesFrom, localTreeVisible } from "../core/field.js";
import { processImage } from "./photos.js";
import { threatObsFrom } from "../core/threat.js";
import { threatFields, readThreat } from "./threatform.js";
import { activeNeeds, badgeFor } from "../core/needs.js";
import { WORTH, worthOf, worthLimits, worthLevel } from "../core/worth.js";
import L from "leaflet";
import jsQR from "jsqr";
import { Tg, parseInvite, chunkBySize } from "../core/tg.js";

const K = { pack: "field.pack", recs: "field.records", tg: "field.tg", user: "user", page: "field.page", vis: "field.vis", photo: id => "field.photo." + id };
let PACK = null, RECS = [], TG = null, GPS = null, watch = null, LOGIN_CFG = null;
let view = { page: "list", s: "page", tree: null, add: null, q: "", vis: false };
let fmap = null, fmapLayers = null, fmapMe = null, fmapFollow = true;
const root = () => $("field");
const fmtDist = d => d < 1 ? Math.round(d * 1000) + " m" : d.toFixed(1).replace(".", ",") + " km";
const fmtDT = s => s ? new Date(s).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
const treeLbl = t => t.inv != null ? `${t.inv} · ${t.short}` : t.short;
const saveRecs = () => kv.set(K.recs, RECS);
const loggedIn = () => !!(TG && app.user);
const pending = () => RECS.filter(r => !r.sent);
const go = (v) => { view = { ...view, ...v }; render(); window.scrollTo(0, 0); };

export async function startField() {
  document.body.classList.add("field-mode"); document.documentElement.classList.add("field-mode");
  PACK = await kv.get(K.pack); RECS = (await kv.get(K.recs)) || []; TG = (await kv.get(K.tg)) || null;
  app.user = (await kv.get(K.user)) || "";
  if (TG && !app.user && TG.user) { app.user = TG.user; await kv.set(K.user, app.user); } // jméno přišlo s kódem z počítače
  view.page = (await kv.get(K.page)) || "list"; view.vis = !!(await kv.get(K.vis));
  const inv = /pripojit=([^&]+)/.exec(location.hash); // odkaz z QR kódu (Android: fotoaparát otevře odkaz)
  if (inv) { history.replaceState(null, "", location.pathname + location.search); try { useCfg(parseInvite(decodeURIComponent(inv[1]))); } catch (e) { toast(esc(e.message), "err"); } }
  if (!startField.bound) {
    startField.bound = true;
    const kick = () => { syncPack(false, 10000); syncNow(); };
    addEventListener("online", kick);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") kick(); });
    setInterval(() => { if (document.visibilityState === "visible") syncPack(); syncNow(); }, 60000);
  }
  if (navigator.geolocation && !watch) watch = navigator.geolocation.watchPosition(p => {
    GPS = { lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy) };
    if (view.s === "page") { if (view.page === "map") updateMe(); else if (view.page === "list") gpsTick(); }
    else if (view.s === "new" || (view.s === "add" && view.add === "pos")) addFix();
    else if (view.s === "tree") drawCompass();
  }, () => {}, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  render();
  if (loggedIn()) { syncPack(); syncNow(); }
}
function render() {
  if (fmap && !(view.s === "page" && view.page === "map")) { fmap.remove(); fmap = null; }
  if (!loggedIn()) return renderLogin();
  if (view.s === "tree") return renderTree();
  if (view.s === "add") return renderAdd();
  if (view.s === "new") return renderNew();
  renderPage();
}

/* ---------- přihlášení / odhlášení ---------- */
// kód týmu načtený z QR kódu nebo odkazu: u přihlášeného rovnou platí (nový klíč), jinak čeká na jméno
function useCfg(cfg) {
  if (cfg.user || app.user) { if (cfg.user) { app.user = cfg.user; kv.set(K.user, app.user); } TG = cfg; TG_BAD = null; kv.set(K.tg, cfg); packChecked = 0; }
  else LOGIN_CFG = cfg;
}
// přihlásit kódem z počítače (jméno je v kódu; u starších kódů ho uživatel doplní)
async function doLogin(cfg, name) {
  app.user = name; await kv.set(K.user, name);
  TG = cfg; TG_BAD = null; LOGIN_CFG = null; await kv.set(K.tg, cfg); packChecked = 0;
  toast(`Přihlášeno: ${esc(name)}`); view = { ...view, s: "page" }; render(); syncPack(true); syncNow();
}
function renderLogin() {
  const cfg = LOGIN_CFG; // kód bez jména (starší) – zbývá doplnit jméno
  root().innerHTML = `<div class="fd-top"><b>Oskeruše · terén</b></div>
    <div class="fd-card fd-login"><h3>Přihlášení</h3>
      ${cfg ? `<p class="fd-ok">✓ Kód týmu načten</p><label>Vaše jméno<input id="fdTreeName" placeholder="zapisuje se ke každému záznamu" autocomplete="name"></label>
          <button class="btn primary fd-btn" id="fdLogin">Přihlásit</button>`
        : `<p class="muted" style="margin:4px 0 2px">Vyfoťte QR kód z počítače: katalog → záložka <b>Z terénu</b> → <b>Nastavit aplikaci v telefonu</b> → Připojit.</p>
          <label class="btn primary fd-btn">📷 Vyfotit QR kód<input type="file" id="fdQR" accept="image/*" capture="environment" hidden></label>
          <details><summary class="muted">Vložit kód ze zprávy</summary><textarea id="fdCode" rows="3" placeholder="OSK1.…"></textarea><button class="btn fd-btn" id="fdCodeOk">Přihlásit</button></details>`}
      <p class="muted" style="font-size:12px;margin:4px 0 0">iPhone: přihlaste se v aplikaci přidané na plochu, ne v Safari – mají oddělená data.</p></div>
    <p class="muted fd-ver">Verze ${esc(typeof __VERSION__ !== "undefined" ? __VERSION__ : "dev")}</p>`;
  const got = c => c.user ? doLogin(c, c.user) : (LOGIN_CFG = c, renderLogin());
  bindQR("fdQR", got);
  $("fdCodeOk")?.addEventListener("click", () => { try { got(parseInvite($("fdCode").value)); } catch (e) { toast(esc(e.message), "err"); } });
  $("fdLogin")?.addEventListener("click", () => {
    const name = $("fdTreeName").value.trim();
    if (!name) { $("fdTreeName").focus(); return toast("Vyplňte své jméno – zapisuje se ke každému záznamu.", "err"); }
    doLogin(cfg, name);
  });
}
async function logout() {
  const n = pending().length;
  if (!await confirmBox(n ? `<b>${plural(n, "záznam ještě nebyl odeslán", "záznamy ještě nebyly odeslány", "záznamů ještě nebylo odesláno")}</b> a odhlášením se smaže${n === 1 ? "" : "jí"}. Opravdu se odhlásit?`
    : "Odhlásit? Z telefonu se smaže připojení k týmu i seznam stromů; po novém přihlášení se stáhne znovu.", "Odhlásit", true)) return;
  for (const r of RECS) for (const p of r.photos || []) await kv.del(K.photo(p.file));
  for (const k of [K.tg, K.user, K.pack, K.recs, K.vis]) await kv.del(k);
  TG = null; PACK = null; RECS = []; app.user = ""; TG_BAD = null; LOGIN_CFG = null; syncErr = null;
  view = { page: "list", s: "page", tree: null, add: null, q: "", vis: false }; render();
}
function bindQR(id, onCfg) {
  $(id)?.addEventListener("change", async e => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    const txt = await readQR(f).catch(() => null);
    if (!txt) return toast("QR kód se na fotce nenašel. Vyfoťte ho zblízka a ostře, celý v záběru.", "err");
    try { onCfg(parseInvite(txt)); } catch (err) { toast(esc(err.message), "err"); }
  });
}
async function readQR(file) {
  let img;
  try { img = await createImageBitmap(file); }
  catch (e) { img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); }); }
  const W = img.width, H = img.height, c = document.createElement("canvas"), ctx = c.getContext("2d", { willReadFrequently: true });
  for (const max of [1000, 1600, 700, 2400]) {
    const s = Math.min(1, max / Math.max(W, H)), w = Math.round(W * s), h = Math.round(H * s);
    c.width = w; c.height = h; ctx.drawImage(img, 0, 0, w, h);
    const r = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "attemptBoth" });
    if (r && r.data) return r.data;
    if (s === 1) break;
  }
  return null;
}

/* ---------- stránky: Stromy / Mapa / Synchronizace ---------- */
// stromy z balíčku + nové stromy založené v telefonu (dokud je počítač nepřevezme do katalogu)
function allTrees() {
  const trees = PACK ? [...PACK.trees] : [], ids = new Set(trees.map(t => t.id));
  for (const r of RECS) if (obsKind(r) === "newtree") {
    const id = derivedId(r.id, "tree", 10), n = r.tree.new;
    if (!ids.has(id) && localTreeVisible(r, PACK, id)) { ids.add(id); trees.push({ id, inv: null, short: n.name, lat: n.lat, lon: n.lon, local: true }); }
  }
  return trees;
}
const findTree = id => allTrees().find(t => t.id === id);
// stav a poslední obvod: z balíčku, přebité pozorováním z tohoto telefonu (dokud ho počítač nepřevezme)
function treeInfo(t) {
  const mine = RECS.filter(r => (r.tree.id || derivedId(r.id, "tree", 10)) === t.id);
  const gone = mine.some(r => obsKind(r) === "gone"), circ = mine.filter(r => obsKind(r) === "circ").sort((a, b) => b.at.localeCompare(a.at))[0];
  const pc = circ ? parseCirc(circ.circ) : null;
  const oc = pc?.eq ?? t.oc ?? null, otxt = circ ? circ.circ : t.obv, oy = circ ? +circ.at.slice(0, 4) : t.obvY;
  return { st: gone ? "zaniklý" : t.st || null, oc, obv: otxt ? `obvod ${otxt} cm${oy ? ` (${oy})` : ""}` : null };
}
// potřeby sběru: z balíčku, bez těch mimo sezónu plodů a těch, které už splnilo pozorování z tohoto telefonu
const doneOf = t => new Set(RECS.filter(r => (r.tree.id || derivedId(r.id, "tree", 10)) === t.id).map(obsKind).filter(k => k !== "visited")); // „Navštíveno“ žádný údaj nedoplní
const treeNeeds = t => t.nd ? activeNeeds(t.nd, t.ripe, doneOf(t)) : [];
// priorita návštěvy: 0 nízká, 1 vysoká, 2 střední podle bodů návštěvy z balíčku (starší balíček je nemá → bez barev)
let LIM = { key: null, lim: null };
function worth(t) {
  const now = new Date(), key = `${PACK?.fetched}|${PACK?.trees.length}|${now.toDateString()}`; if (LIM.key !== key) LIM = { key, lim: worthLimits(PACK?.trees || [], now) };
  return t.vp && LIM.lim ? worthLevel(worthOf(t, doneOf(t), now), LIM.lim) : 0;
}
const legHTML = num => (PACK?.trees || []).some(t => t.vp) ? `<div class="fd-leg"><span>Priorita návštěvy:</span>${Object.values(WORTH).map(([l, c]) => `<span><i style="background:${c}"></i>${l}</span>`).join("")}${num ? `<span class="muted">číslo = kolik údajů chybí</span>` : ""}</div>` : "";
// štítek za názvem stromu: kolik údajů chybí, barva podle priority návštěvy
function needPill(act, p) {
  const n = new Set(act.map(a => a[0])).size; if (!n) return "";
  return `<em class="fd-np${p ? " p" + p : ""}" title="Chybí: ${esc([...new Set(act.sort((a, b) => a[1] - b[1]).map(a => a[2]))].join(" · "))}">${n}</em>`;
}
const obvColor = oc => oc ? ramp(R_OBV, oc / OBV_MAX) : NODATA;
// kolečko s číslem jako v katalogu na počítači – barva podle obvodu, zaniklé a vyřazené šedě přerušovaně
function dotHTML(t, big) {
  const i = treeInfo(t), c = i.st ? "#d6d0c4" : obvColor(i.oc), lbl = t.inv != null ? String(t.inv) : "•";
  return `<span class="dot fd-dot${big ? " big" : ""}${i.st ? " dead" : ""}" style="background:${c};color:${txtOn(c)}">${esc(lbl.length > 4 ? lbl.replace(/\s/g, "") : lbl)}</span>`;
}
const stTag = st => st ? ` <em class="fd-dead">${esc(st)}</em>` : "";
function pageTop() {
  const n = pending().length;
  return `<div class="fd-top"><b>Oskeruše · terén</b><span class="fd-user">${esc(app.user)}<button class="btn sm" id="fdLogout">Odhlásit</button></span></div>
    ${TG_BAD ? `<div class="fd-card fd-banner"><p class="fd-err">Spojení s týmem nefunguje: ${esc(TG_BAD)}.</p><label class="btn fd-btn">📷 Načíst nový QR kód<input type="file" id="fdQR2" accept="image/*" capture="environment" hidden></label></div>` : ""}
    <nav class="fd-tabs">${[["list", "Stromy"], ["map", "Mapa"], ["sync", "Synchronizace"]].map(([p, l]) => `<button class="${view.page === p ? "on" : ""}" data-page="${p}">${l}${p === "sync" ? `<i id="fdPend"${n ? "" : " hidden"}>${n}</i>` : ""}</button>`).join("")}</nav>`;
}
function bindTop() {
  $("fdLogout").addEventListener("click", logout);
  bindQR("fdQR2", c => { useCfg(c); toast("Kód týmu načten."); render(); syncPack(true); syncNow(); });
  root().querySelectorAll("[data-page]").forEach(b => b.addEventListener("click", () => { kv.set(K.page, b.dataset.page); go({ page: b.dataset.page, s: "page" }); }));
}
// seznam k návštěvě: připravuje se na počítači, v telefonu se na něj dá přepnout pod hledáním (když je prázdný, přepínač není)
// strom, u kterého se z tohoto telefonu po přidání na seznam cokoli zapsalo, je vyřízený hned (i bez signálu)
const onList = t => t.vis != null && !RECS.some(r => r.tree.id === t.id && visitDone(t.va, r.at));
const visN = () => (PACK?.trees || []).filter(onList).length;
const visOn = () => view.vis && visN() > 0;
// seznam je hotový nebo vyprázdněný → zpět na všechny stromy, ať se příští seznam nezapne sám; true = právě teď prázdný
function visEmpty() { if (!PACK || visN()) return false; if (view.vis) { view.vis = false; kv.set(K.vis, false); } return true; }
const findHTML = () => `<input type="search" id="fdQ" placeholder="Hledat inv. č. nebo název…" value="${esc(view.q)}"><div id="fdSeg">${segHTML()}</div>`;
const segHTML = () => visN() ? `<div class="fd-seg" role="group" aria-label="Které stromy zobrazit">${[["fdVisOff", "Všechny stromy", !visOn()], ["fdVis", `📌 K návštěvě ${visN()}`, visOn()]].map(([id, l, on]) => `<button id="${id}" class="${on ? "on" : ""}" aria-pressed="${on}">${l}</button>`).join("")}</div>` : "";
function bindSeg() { for (const b of ["fdVis", "fdVisOff"]) $(b)?.addEventListener("click", () => { view.vis = b === "fdVis"; kv.set(K.vis, view.vis); render(); }); }
function drawSeg() { const el = $("fdSeg"), h = segHTML(); if (el && el.innerHTML !== h) { el.innerHTML = h; bindSeg(); } }
// štítek stromu vybraného k návštěvě; poznámka a co chybí jsou až v detailu (když jsou vidět jen stromy ze seznamu, je zbytečný)
const visHTML = t => onList(t) && !visOn() ? `<span class="fd-vn">📌 K návštěvě</span>` : "";
function treeItems() {
  const q = view.q.trim().toLowerCase();
  let list = allTrees().map(t => ({ t, d: GPS && t.lat != null ? hav(GPS, t) : null }));
  if (visOn()) list = list.filter(x => onList(x.t));
  if (q) list = list.filter(x => `${x.t.inv ?? ""} ${x.t.short} ${x.t.sub || ""}`.toLowerCase().includes(q));
  list.sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9) || String(a.t.inv ?? "").localeCompare(String(b.t.inv ?? ""), "cs", { numeric: true }));
  return list.slice(0, visOn() ? 1e9 : q ? 40 : 10).map(x => { const i = treeInfo(x.t), p = worth(x.t);
    return `<li data-t="${x.t.id}" class="fd-tr${i.st ? " dead" : ""}${p ? ` pri p${p}` : ""}">${dotHTML(x.t)}<span class="fd-tt"><b>${esc(x.t.short)}${x.t.sub ? ` <span class="sub">${esc(x.t.sub)}</span>` : ""}${x.t.local ? ` <em class="fd-new">nový</em>` : ""}${stTag(i.st)}</b>
      <span>${[x.d != null ? `<b>${fmtDist(x.d)}</b>` : "poloha neznámá", i.obv ? esc(i.obv) : ""].filter(Boolean).join(" · ")}</span>${visHTML(x.t)}</span>${needPill(treeNeeds(x.t), p)}</li>`; }).join("");
}
function renderPage(gpsOnly) {
  visEmpty();
  if (gpsOnly) {
    if (view.page !== "list" || !$("fdList")) return;
    $("fdGps").innerHTML = gpsTxt();
    // přepsat seznam jen při změně – na iPhonu přepsání prvku pod prstem zastaví posouvání
    const items = treeItems(); if ($("fdList").dataset.h !== items) { $("fdList").innerHTML = items; $("fdList").dataset.h = items; bindList(); }
    return;
  }
  if (fmap) { fmap.remove(); fmap = null; }
  const noPack = !PACK ? `<div class="fd-card"><p>Stahuji seznam stromů… (potřebuje signál)</p><button class="btn fd-btn" id="fdPackSync">↻ Zkusit znovu</button></div>` : "";
  let body = "";
  if (view.page === "list") {
    const items = treeItems();
    body = `<button class="btn primary fd-btn" id="fdNew">+ Nový strom</button>${noPack}
      <div class="fd-gps" id="fdGps">${gpsTxt()}</div>
      ${findHTML()}
      ${legHTML(true)}<ul class="fd-list" id="fdList" data-h="${esc(items)}">${items}</ul>`;
  } else if (view.page === "map") {
    body = `${noPack}<div class="fd-gps" id="fdGps">${gpsTxt()}</div>
      ${findHTML()}
      ${legHTML(false)}<div id="fdMap" class="fd-map"></div><div class="fd-row"><button class="btn fd-btn" id="fdMe">◎ Moje poloha</button><button class="btn fd-btn" id="fdAll">${visOn() ? "Celý seznam" : "Všechny stromy"}</button></div>
      <div class="muted" style="font-size:12px">Mapa se ukládá do telefonu, kde jste ji prohlíželi – projděte si oblast předem se signálem, v terénu se pak zobrazí i bez něj.</div>`;
  } else body = syncHTML();
  root().innerHTML = pageTop() + body;
  bindTop();
  $("fdPackSync")?.addEventListener("click", () => syncPack(true));
  $("fdNew")?.addEventListener("click", () => go({ s: "new" }));
  $("fdQ")?.addEventListener("input", e => { view.q = e.target.value; if (view.page === "map") drawTrees(true); else renderPage(true); });
  bindSeg();
  if (view.page === "map" && (PACK || allTrees().length)) initMap();
  if (view.page === "sync") bindSync();
  bindList();
}
function bindList() { root().querySelectorAll("[data-t]").forEach(li => li.addEventListener("click", () => go({ s: "tree", tree: li.dataset.t }))); }

/* ---------- synchronizace ---------- */
const stateHTML = r => r.sent ? `<span class="fd-st ok">✓ odesláno ${fmtDT(r.sent)}</span>` : syncing ? `<span class="fd-st">odesílá se…</span>` : syncErr ? `<span class="fd-st err">čeká – ${esc(syncErr)}</span>` : `<span class="fd-st">čeká na odeslání</span>`;
const stwHTML = r => stateHTML(r) + (r.sent ? "" : ` <button class="btn sm" data-del="${r.id}">Smazat</button>`);
function obsItem(r, withTree) {
  const k = obsKind(r), t = r.tree.id ? findTree(r.tree.id) : null;
  return `<li class="fd-ob"><b>${OBS[k].icon} ${esc(OBS[k].label)}${withTree && k !== "newtree" ? ` · ${esc(t ? treeLbl(t) : r.tree.id)}` : ""}</b>
    <span>${esc(obsValue(r))}</span><span>${fmtDT(r.at)} · <span class="fd-stw" data-sw="${r.id}">${stwHTML(r)}</span></span></li>`;
}
const syncStHTML = () => { const n = pending().length;
  return `${syncing ? "Odesílám…" : n ? `${plural(n, "záznam čeká", "záznamy čekají", "záznamů čeká")} na odeslání${syncErr ? ` – ${esc(syncErr)}. Odešle se samo, jakmile to půjde.` : "."}` : "✓ Vše je odesláno."}
    ${n && !syncing ? `<button class="btn fd-btn" id="fdSyncNow">Odeslat teď</button>` : ""}`; };
function syncHTML() {
  return `<div class="fd-pack">Seznam stromů aktualizován ${PACK ? fmtDT(PACK.fetched || PACK.created) : "—"} <button class="btn sm" id="fdPackSync">↻ Aktualizovat</button></div>
    <div class="fd-card fd-syncst" id="fdSyncSt">${syncStHTML()}</div>
    <ul class="fd-list fd-obs">${RECS.slice().reverse().map(r => obsItem(r, true)).join("") || `<li class="muted">Zatím žádné záznamy.</li>`}</ul>
    <p class="muted fd-ver">Verze ${esc(typeof __VERSION__ !== "undefined" ? __VERSION__ : "dev")}</p>`;
}
function bindDel(scope = root()) {
  scope.querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", async e => {
    e.stopPropagation(); if (!await confirmBox("Smazat tento záznam z telefonu? Ještě nebyl odeslán.", "Smazat", true)) return;
    const r = RECS.find(x => x.id === b.dataset.del); if (!r || r.sent) return render();
    for (const p of r.photos || []) await kv.del(K.photo(p.file));
    RECS = RECS.filter(x => x !== r); await saveRecs(); render();
  }));
}
function bindSync() { $("fdSyncNow")?.addEventListener("click", () => syncNow(true)); bindDel(); }
// po změně stavu odesílání jen přepsat stavy na místě – překreslení stránky by spolklo klepnutí a posunulo seznam
function refreshSync() {
  const n = pending().length, b = $("fdPend"); if (b) { b.textContent = n; b.hidden = !n; }
  const st = $("fdSyncSt"); if (st) { st.innerHTML = syncStHTML(); $("fdSyncNow")?.addEventListener("click", () => syncNow(true)); }
  root().querySelectorAll("[data-sw]").forEach(el => { const r = RECS.find(x => x.id === el.dataset.sw); if (r) { el.innerHTML = stwHTML(r); bindDel(el); } });
}

/* ---------- mapa ---------- */
const pendingIds = () => new Set(pending().map(r => r.tree.id || derivedId(r.id, "tree", 10)));
function initMap() {
  const el = $("fdMap"); if (!el) return;
  const esri = s => L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/${s}/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 19, crossOrigin: true, attribution: "Tiles &copy; Esri" });
  const topo = esri("World_Topo_Map"), aerial = esri("World_Imagery");
  fmap = L.map(el, { zoomControl: true, attributionControl: true, tap: true }).setView(GPS ? [GPS.lat, GPS.lon] : [50.53, 14.1], GPS ? 15 : 11);
  topo.addTo(fmap); L.control.layers({ "Topografická": topo, "Letecká": aerial }, null, { position: "topright" }).addTo(fmap);
  fmapLayers = L.layerGroup().addTo(fmap); fmapMe = L.layerGroup().addTo(fmap);
  fmap.on("dragstart", () => { fmapFollow = false; });
  drawTrees(visOn()); updateMe(true);
  $("fdMe").addEventListener("click", () => { fmapFollow = true; if (GPS) fmap.setView([GPS.lat, GPS.lon], Math.max(fmap.getZoom(), 15)); else toast("Poloha zatím není zjištěná."); });
  $("fdAll").addEventListener("click", () => { fmapFollow = false; const only = visOn(), b = L.latLngBounds(allTrees().filter(t => t.lat != null && (!only || onList(t))).map(t => [t.lat, t.lon])); if (b.isValid()) fmap.fitBounds(b, { padding: [20, 20] }); });
  setTimeout(() => fmap && fmap.invalidateSize(), 50);
}
function drawTrees(fit) {
  if (!fmap) return; fmapLayers.clearLayers();
  const q = view.q.trim().toLowerCase(), pend = pendingIds(), only = visOn();
  const list = allTrees().filter(t => t.lat != null && (!only || onList(t)) && (!q || `${t.inv ?? ""} ${t.short}`.toLowerCase().includes(q)));
  for (const t of list) {
    const has = pend.has(t.id), i = treeInfo(t), p = worth(t);
    // priorita návštěvy: barevný prstenec s bílým lemem, aby byl vidět na kruhu stromu i na podkladu mapy
    if (p) { const r = has ? 8 : 7;
      L.circleMarker([t.lat, t.lon], { radius: r + 5, weight: 3, color: WORTH[p][1], opacity: 1, fill: false, interactive: false }).addTo(fmapLayers);
      L.circleMarker([t.lat, t.lon], { radius: r + 2, weight: 3, color: "#fff", opacity: 1, fill: false, interactive: false }).addTo(fmapLayers); }
    L.circleMarker([t.lat, t.lon], { radius: has ? 8 : 7, weight: has ? 3 : i.st ? 1.2 : 1.2, color: has ? "#2e8b57" : i.st ? "#666" : "#2b2a25", dashArray: i.st ? "2 2" : null, fillColor: i.st ? "#d6d0c4" : obvColor(i.oc), fillOpacity: i.st ? .5 : .9 })
      .bindPopup(() => `<b>${esc(treeLbl(t))}</b>${stTag(i.st)} ${needPill(treeNeeds(t), p)}<br>${[GPS ? `${fmtDist(hav(GPS, t))} od vás` : "", i.obv ? esc(i.obv) : ""].filter(Boolean).join(" · ")}${onList(t) && !visOn() ? `<br>${visHTML(t)}` : ""}${has ? "<br><i>neodeslaný záznam</i>" : ""}<br><button class="btn primary" data-open="${t.id}" style="margin-top:6px">Otevřít</button>`, { autoPanPaddingTopLeft: [10, 96], autoPanPaddingBottomRight: [10, 10] }) // pod tlačítka mapy
      .on("popupopen", e => { fmapFollow = false; // sledování polohy by okénko odsunulo zpátky pod tlačítka
        e.popup.getElement().querySelector("[data-open]")?.addEventListener("click", () => go({ s: "tree", tree: t.id })); })
      .addTo(fmapLayers);
  }
  if (fit && (q || only) && list.length) { const b = L.latLngBounds(list.map(t => [t.lat, t.lon])); fmapFollow = false; list.length === 1 ? fmap.setView(b.getCenter(), 16) : fmap.fitBounds(b, { padding: [24, 24], maxZoom: 16 }); }
}
function updateMe(first) {
  if (!fmap) return; if ($("fdGps")) $("fdGps").innerHTML = gpsTxt(); fmapMe.clearLayers(); if (!GPS) return;
  L.circle([GPS.lat, GPS.lon], { radius: GPS.acc, color: "#1a73e8", weight: 1, fillOpacity: .12, interactive: false }).addTo(fmapMe);
  L.circleMarker([GPS.lat, GPS.lon], { radius: 7, color: "#fff", weight: 2, fillColor: "#1a73e8", fillOpacity: 1, interactive: false }).addTo(fmapMe);
  if (fmapFollow && !first) fmap.panTo([GPS.lat, GPS.lon], { animate: true });
}
const gpsTxt = () => GPS ? `📍 poloha ±${GPS.acc} m – nejbližší stromy` : navigator.geolocation ? "Zjišťuji polohu… (povolte prohlížeči přístup k poloze)" : "Poloha není k dispozici – vyhledejte strom.";
// poloha z GPS chodí i několikrát za sekundu – během dotyku a posouvání seznam nepřekreslovat
let touching = false, lastScroll = 0, tickTimer = null;
addEventListener("touchstart", () => { touching = true; }, { passive: true });
addEventListener("touchend", () => { touching = false; }, { passive: true });
addEventListener("touchcancel", () => { touching = false; }, { passive: true });
addEventListener("scroll", () => { lastScroll = Date.now(); }, { passive: true });
function gpsTick() {
  clearTimeout(tickTimer);
  if (touching || Date.now() - lastScroll < 1500) { tickTimer = setTimeout(gpsTick, 1000); return; }
  if (view.s === "page" && view.page === "list") renderPage(true);
}

/* ---------- kompas: směr a vzdálenost ke stromu ---------- */
// Směr ke stromu z GPS (azimut), natočení telefonu z čidla orientace: iPhone webkitCompassHeading (po povolení),
// Android deviceorientationabsolute (alpha vůči severu). Bez čidla šipka ukazuje azimut vůči severu.
let cmp = { on: false, tree: null }, HEAD = null, headAt = 0, headAcc = null, oriBound = false, cmpRaf = 0;
const bearing = (a, b) => { const r = Math.PI / 180, f1 = a.lat * r, f2 = b.lat * r, dl = (b.lon - a.lon) * r;
  return (Math.atan2(Math.sin(dl) * Math.cos(f2), Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl)) / r + 360) % 360; };
const DIRS8 = ["S", "SV", "V", "JV", "J", "JZ", "Z", "SZ"];
async function startCompass() {
  const D = window.DeviceOrientationEvent;
  if (D && typeof D.requestPermission === "function") {
    try { if (await D.requestPermission() !== "granted") return toast("Bez povolení přístupu k pohybu a orientaci kompas nefunguje.", "err"); }
    catch (e) { return toast("Kompas: " + esc(e.message), "err"); }
  }
  if (!oriBound) { oriBound = true; addEventListener("deviceorientationabsolute", onOri, true); addEventListener("deviceorientation", onOri, true); }
  cmp.on = true; cmp.since = Date.now(); drawCompass(); setTimeout(drawCompass, 3200);
}
function onOri(e) {
  let h = null;
  if (typeof e.webkitCompassHeading === "number" && !isNaN(e.webkitCompassHeading)) { h = e.webkitCompassHeading; headAcc = e.webkitCompassAccuracy; }
  else if ((e.absolute || e.type === "deviceorientationabsolute") && e.alpha != null) h = 360 - e.alpha;
  if (h == null) return;
  h = (h + (screen.orientation?.angle ?? window.orientation ?? 0) + 360) % 360;
  // vyhlazení (kruhově), ať šipka necuká
  HEAD = HEAD == null || Date.now() - headAt > 2000 ? h : (HEAD + (((h - HEAD + 540) % 360) - 180) * 0.35 + 360) % 360; headAt = Date.now();
  if (cmp.on && !cmpRaf) cmpRaf = requestAnimationFrame(() => { cmpRaf = 0; drawCompass(); });
}
function drawCompass() {
  const t = view.s === "tree" ? findTree(view.tree) : null; if (!t) return;
  const dEl = $("fdDist"); if (dEl && GPS && t.lat != null) dEl.textContent = `${fmtDist(hav(GPS, t))} od vás`;
  const box = $("fdCmp"), btn = $("fdCmpBtn"); if (!box) return;
  if (btn) btn.textContent = cmp.on ? "Skrýt kompas" : "🧭 Kompas";
  if (!cmp.on) { box.innerHTML = ""; return; }
  if (!GPS) { box.innerHTML = `<p class="muted">Čekám na polohu z GPS…</p>`; return; }
  const d = hav(GPS, t) * 1000, b = bearing(GPS, t), near = d <= Math.max(5, GPS.acc), fresh = HEAD != null && Date.now() - headAt < 3000;
  if (!box.querySelector(".fd-cmp")) box.innerHTML = `<div class="fd-cmp"><svg viewBox="-50 -50 100 100" class="fd-rose"><circle r="46" class="ring"/>
      <g id="fdNorth"><text y="-34" text-anchor="middle" dominant-baseline="middle">S</text></g><g id="fdArrow"><path d="M0,-38 L12,10 L0,3 L-12,10 Z"/></g></svg>
    <div><div class="fd-cmp-d" id="fdCmpD"></div><div class="muted" id="fdCmpI"></div></div></div>`;
  $("fdArrow").setAttribute("transform", `rotate(${(fresh ? b - HEAD : b).toFixed(1)})`);
  $("fdArrow").classList.toggle("off", !fresh);
  $("fdNorth").setAttribute("transform", `rotate(${fresh ? (-HEAD).toFixed(1) : 0})`);
  $("fdNorth").firstElementChild.setAttribute("transform", `rotate(${fresh ? HEAD.toFixed(1) : 0} 0 -34)`); // písmeno S zůstane svisle
  $("fdCmpD").textContent = near ? "Jste u stromu" : d < 1000 ? Math.round(d) + " m" : (d / 1000).toFixed(2).replace(".", ",") + " km";
  $("fdCmpI").textContent = [`směr ${DIRS8[Math.round(b / 45) % 8]} (${Math.round(b)}°)`, `GPS ±${GPS.acc} m`,
    fresh ? (headAcc > 25 ? "kompas je nepřesný – opište telefonem ve vzduchu osmičku" : "") : Date.now() - (cmp.since || 0) > 3000 ? "kompas telefonu není k dispozici – šipka ukazuje směr od severu" : "zapínám kompas…"].filter(Boolean).join(" · ");
}

/* ---------- detail stromu a jednotlivé akce ---------- */
function renderTree() {
  const t = findTree(view.tree); if (!t) return go({ s: "page" });
  const mine = RECS.filter(r => (r.tree.id || derivedId(r.id, "tree", 10)) === t.id), info = treeInfo(t), act = treeNeeds(t);
  if (cmp.tree !== t.id) cmp = { on: false, tree: t.id };
  root().innerHTML = `<div class="fd-top"><button class="btn" id="fdBack">‹ Zpět</button><b>${esc(treeLbl(t))}</b></div>
    <div class="fd-card"><div class="fd-dh">${dotHTML(t, true)}<div><b>${esc(t.short)}</b>${t.local ? ` <em class="fd-new">nový strom</em>` : ""}${stTag(info.st)}${t.sub ? `<div class="sub">${esc(t.sub)}</div>` : ""}
        ${info.obv ? `<div class="muted">${esc(info.obv)}</div>` : ""}<div class="muted" id="fdDist">${GPS && t.lat != null ? `${fmtDist(hav(GPS, t))} od vás` : ""}</div></div></div>
      ${t.lat != null ? `<div class="fd-row"><a class="btn fd-btn" href="https://mapy.com/fnc/v1/showmap?mapset=outdoor&center=${t.lon},${t.lat}&zoom=17&marker=true" target="_blank" rel="noopener">🗺 Mapy.com</a>
        <button class="btn fd-btn" id="fdCmpBtn">🧭 Kompas</button></div><div id="fdCmp"></div>` : ""}</div>
    ${onList(t) ? `<div class="fd-card fd-vcard"><b>📌 K návštěvě</b>${t.vis ? `<div>${esc(t.vis)}</div>` : ""}
      <button class="btn fd-btn" id="fdVisited">✓ Navštíveno, nic k zápisu</button><div class="muted">Strom ze seznamu zmizí i po jakémkoli jiném záznamu.</div></div>` : ""}
    <div class="fd-acts">${OBS_ACTIONS.map(k => { const b = badgeFor(act, k); if (b && k === "threat" && t.vw) b.why = [t.vw.split(" – ").slice(1).join(" – ") || t.vw]; // známka potíží
      return `<button class="fd-act${b ? " need p" + b.p : ""}" data-add="${k}"><span>${OBS[k].icon}</span>${esc(OBS[k].label)}${b ? `<em class="fd-need p${b.p}">${esc(b.why.join(" · "))}${k === "gone" ? " · nebo jakékoli pozorování" : ""}</em>` : ""}</button>`; }).join("")}</div>
    ${mine.length ? `<h4 class="fd-h">Zapsáno z tohoto telefonu</h4><ul class="fd-list fd-obs">${mine.slice().reverse().map(r => obsItem(r, false)).join("")}</ul>` : ""}`;
  $("fdBack").addEventListener("click", () => { cmp.on = false; go({ s: "page" }); });
  root().querySelectorAll("[data-add]").forEach(b => b.addEventListener("click", () => go({ s: "add", add: b.dataset.add })));
  $("fdVisited")?.addEventListener("click", async () => { await saveVisited(t.id); cmp.on = false; go({ s: "page" }); });
  $("fdCmpBtn")?.addEventListener("click", () => cmp.on ? (cmp.on = false, drawCompass()) : startCompass());
  drawCompass();
  bindDel();
}
const num = v => v === "" || v == null ? null : +String(v).replace(",", ".");
const sizeRow = n => `<div class="fd-grid fd-size"><label>${n}. plod – šířka (cm)<input name="w" inputmode="decimal"></label><label>délka (cm)<input name="l" inputmode="decimal"></label></div>`;
// jak vybrat plody, aby průměr vypovídal o stromu
const sampleHTML = k => `<div class="fd-card fd-how"><b>Jak na to</b><ol><li>Vezměte asi 20 plodů (aspoň 10) <b>tak, jak přijdou pod ruku</b> – ne ty nejhezčí.</li><li>Jen zralé, ne scvrklé ani nahnilé.</li>
  ${k === "weight" ? "<li>Zvažte je <b>všechny najednou</b> a zadejte celkovou hmotnost a počet.</li>" : "<li>Při focení je položte <b>na bok</b>, vedle pravítko, a foťte kolmo shora.</li><li>Pokud můžete, plody i zvažte – hmotnost vypovídá o velikosti nejlépe.</li>"}</ol></div>`;
function fieldsHTML(k) {
  switch (k) {
    case "circ": return `<label>Obvod kmene (cm)<input name="circ" required placeholder="170 · 105+97 · do 20" autocomplete="off"></label><p class="muted fd-hint">Ve výšce 1,3 m; u vícekmene obvody jednotlivých kmenů oddělte +.</p>`;
    case "weight": return `<div class="fd-grid"><label>Hmotnost plodů (g)<input name="weightTotal" inputmode="decimal" required></label><label>Počet vážených plodů<input name="weightN" inputmode="numeric" value="10"></label></div>${sampleHTML("weight")}`;
    case "size": return `<div id="fdSizes">${sizeRow(1)}</div><button type="button" class="btn fd-btn" id="fdSizeAdd">+ Další plod</button>
      <p class="muted fd-hint">Každý plod zvlášť: šířka = menší rozměr, délka = od stopky ke kalichu (stačí jeden z nich). Uloží se průměr a rozptyl mezi plody.</p>${sampleHTML("size")}`;
    case "gone": return `<p class="muted fd-hint">Strom se na počítači označí jako <b>zaniklý</b> (zůstane v katalogu).</p><label>Komentář (nepovinný)<textarea name="note" rows="3" placeholder="např. pokácen, vyvrácen, na místě jen pařez"></textarea></label>`;
    case "nofruit": return `<p class="muted fd-hint">Strom letos <b>nemá plody</b> (nebo jen ojediněle). </p><label>Komentář (nepovinný)<textarea name="note" rows="3" placeholder="např. jen pár plodů, opadaly, po mrazu"></textarea></label>`;
    case "threat": return `<p class="muted fd-hint">Vyberte zdravotní stav. Vnější rizika změňte, jen když nějaké vidíte; při posuzování z fotky nebo po paměti zvolte „neposouzeno“.</p>${threatFields()}<label>Komentář (nepovinný)<textarea name="note" rows="3" placeholder="např. vlastník chce kácet, čerstvě zlomená větev"></textarea></label>`;
    case "sugar": return `<label>Cukernatost (°Bx)<input name="sugar" inputmode="decimal" required></label>`;
    case "note": return `<label>Poznámka<textarea name="note" rows="5" required></textarea></label>`;
    default: return "";
  }
}
let draftPhotos = [];
function renderAdd() {
  const t = findTree(view.tree), k = view.add, o = OBS[k]; if (!t || !o) return go({ s: "tree" });
  root().innerHTML = `<div class="fd-top"><button class="btn" id="fdBack">‹ Zpět</button><b>${o.icon} ${esc(o.label)}</b></div>
    <div class="muted fd-sub">${esc(treeLbl(t))}</div>
    ${missHTML(t, k)}
    <form id="fdForm" class="fd-form">${k === "pos" ? posHTML(t) : fieldsHTML(k)}
      ${o.photo ? `<div class="fd-phbox">${o.needPhoto ? "" : `<div class="muted">Fotka (nepovinná)</div>`}<div class="fd-photos" id="fdPh"></div>
        <div class="fd-row"><label class="btn fd-btn">📷 Vyfotit<input type="file" id="fdCam" accept="image/*" capture="environment" hidden></label>
        <label class="btn fd-btn">🖼 Z galerie<input type="file" id="fdGal" accept="image/*" multiple hidden></label></div></div>` : ""}
      <button class="btn primary fd-btn" id="fdSave">Uložit</button></form>`;
  $("fdBack").addEventListener("click", () => go({ s: "tree" }));
  draftPhotos = [];
  if (k === "pos") { FIXES = []; addFix(); }
  if (o.photo) bindPhotos();
  $("fdSizeAdd")?.addEventListener("click", () => { const box = $("fdSizes"); box.insertAdjacentHTML("beforeend", sizeRow(box.children.length + 1)); box.lastElementChild.querySelector("input").focus(); });
  $("fdForm").addEventListener("submit", async e => { e.preventDefault();
    let extra = {};
    if (k === "pos") { const f = refinedFix(); if (!f) return bad("Poloha zatím není zjištěná."); extra = { pos: { lat: +f.lat.toFixed(7), lon: +f.lon.toFixed(7), acc: f.acc, n: f.n } }; }
    if (await saveObs(k, e.target, { id: t.id }, extra)) go({ s: "tree" }); });
}
// co katalogu chybí a k čemu pozorování poslouží (podle potřeb sběru)
function missHTML(t, k) {
  const b = badgeFor(treeNeeds(t), k); if (!b) return "";
  return `<div class="fd-card fd-miss p${b.p}"><b>Chybí v katalogu</b><ul>${b.why.map(w => `<li>${esc(w)}</li>`).join("")}</ul>
    ${b.miss.length ? `<div>Pomůže doplnit: <b>${b.miss.map(esc).join(", ")}</b></div>` : ""}</div>`;
}
// upřesnění polohy: průměr měření z GPS (jako u nového stromu), posun proti poloze v katalogu
function posHTML(t) {
  return `<div class="fd-card">Poloha: <b id="fdPos">${posTxt()}</b><div id="fdPosD" class="muted">${posDiff(t)}</div>
    <div class="muted">Stůjte u kmene a počkejte, až přesnost klesne na 5 m (nejvýš asi minutu). Na počítači se poloha změní až po kontrole.</div></div>`;
}
function posDiff(t) { const f = refinedFix(); if (!f || t.lat == null) return ""; return `posun ${fmtDist(hav(f, t))} od polohy v katalogu${f.acc <= 5 ? " · ✓ přesnost dosažena" : ""}`; }
function bindPhotos() {
  const add = async files => {
    for (const f of files) {
      try { const pr = await processImage(f, { jpegFallback: true }); draftPhotos.push({ blob: pr.display.blob, w: pr.display.w, h: pr.display.h, date: pr.exif.date || null, gps: pr.exif.gps || null, url: URL.createObjectURL(pr.thumb.blob) }); }
      catch (e) { toast(esc(f.name) + ": " + esc(e.message), "err"); }
    }
    $("fdPh").innerHTML = draftPhotos.map((p, i) => `<span><img src="${p.url}"><button type="button" data-rm="${i}">✕</button></span>`).join("");
    $("fdPh").querySelectorAll("[data-rm]").forEach(b => b.addEventListener("click", () => { draftPhotos.splice(+b.dataset.rm, 1); add([]); }));
  };
  $("fdCam").addEventListener("change", e => { add([...e.target.files]); e.target.value = ""; });
  $("fdGal").addEventListener("change", e => { add([...e.target.files]); e.target.value = ""; });
}
// jedno pozorování = jeden záznam; uloží se do telefonu a hned se zkusí odeslat
async function saveObs(k, form, tree, extra = {}) {
  const fd = new FormData(form), o = OBS[k];
  let fruit = null, circ = null, note = null;
  if (k === "weight") { const wt = num(fd.get("weightTotal")); if (!(wt > 0)) return bad("Vyplňte hmotnost."); fruit = { weightTotal: wt, weightN: num(fd.get("weightN")) || 1 }; }
  if (k === "size") { const ws = fd.getAll("w").map(num), ls = fd.getAll("l").map(num); fruit = sizesFrom(ws.map((w, i) => [w, ls[i]])); if (!fruit) return bad("Vyplňte šířku nebo délku aspoň jednoho plodu."); }
  if (k === "sugar") { const s = num(fd.get("sugar")); if (!(s > 0 && s < 50)) return bad("Cukernatost je v °Bx (obvykle 10–30)."); fruit = { sugar: s }; }
  if (k === "circ") { circ = String(fd.get("circ") || "").trim(); if (!circ) return bad("Vyplňte obvod."); }
  if (k === "note") { note = String(fd.get("note") || "").trim(); if (!note) return bad("Poznámka je prázdná."); }
  if (k === "threat") { const o = threatObsFrom(readThreat(form)); if (!o) return bad("Vyplňte zdravotní stav, nebo vyberte riziko, které jste zpozorovali."); extra = { ...extra, threat: { health: o.health, ext: o.ext, causes: o.causes } }; }
  if (k === "gone" || k === "nofruit" || k === "threat") note = String(fd.get("note") || "").trim() || null;
  if (o.needPhoto && !draftPhotos.length) return bad("Přidejte fotku.");
  const id = newId(12), photos = [];
  for (const [i, p] of draftPhotos.entries()) {
    const file = `foto/${id}-${i + 1}.${p.blob.type === "image/webp" ? "webp" : "jpg"}`;
    await kv.set(K.photo(file), p.blob); photos.push({ file, kind: o.photo, w: p.w, h: p.h, date: p.date, gps: p.gps });
  }
  const had = visN();
  RECS.push({ id, kind: k, at: new Date().toISOString(), author: app.user || null, gps: GPS, tree, fruit, ripe: null, circ, note, photos, sent: null, ...extra });
  await saveRecs(); draftPhotos = [];
  toast(had && visEmpty() ? "Uloženo. To byl poslední strom ze seznamu k návštěvě." : "Uloženo – odesílá se."); syncNow();
  return id;
}
// strom ze seznamu k návštěvě, u kterého nebylo co zapsat
async function saveVisited(id) {
  const had = visN();
  RECS.push({ id: newId(12), kind: "visited", at: new Date().toISOString(), author: app.user || null, gps: GPS, tree: { id }, fruit: null, ripe: null, circ: null, note: null, photos: [], sent: null });
  await saveRecs(); toast(had && visEmpty() ? "Hotovo, to byl poslední strom ze seznamu k návštěvě." : "Navštíveno – strom zmizel ze seznamu."); syncNow();
}
const bad = msg => { toast(msg, "err"); return false; };
// nový strom: poloha se během vyplňování průběžně zpřesňuje – vážený průměr měření z GPS (váha 1/přesnost²),
// započítají se jen měření nejvýš dvakrát horší než to nejlepší
let FIXES = [];
function refinedFix() {
  if (!FIXES.length) return null;
  const best = Math.min(...FIXES.map(f => f.acc)), use = FIXES.filter(f => f.acc <= Math.max(5, best * 2));
  let sw = 0, la = 0, lo = 0; for (const f of use) { const w = 1 / Math.max(1, f.acc) ** 2; sw += w; la += f.lat * w; lo += f.lon * w; }
  return { lat: la / sw, lon: lo / sw, acc: Math.max(1, Math.round(best / Math.sqrt(use.length))), n: use.length };
}
const posTxt = () => { const f = refinedFix(); return f ? `${f.lat.toFixed(6)}, ${f.lon.toFixed(6)} <span class="muted">(±${f.acc} m${f.n > 1 ? `, z ${f.n} měření` : ""})</span>` : "čekám na GPS…"; };
function addFix() {
  if (!GPS || !(view.s === "new" || (view.s === "add" && view.add === "pos"))) return;
  FIXES.push({ ...GPS, t: Date.now() }); FIXES = FIXES.filter(f => Date.now() - f.t < 3 * 60000).slice(-60);
  const el = $("fdPos"); if (el) el.innerHTML = posTxt();
  if (view.s === "new") suggestName();
  const d = $("fdPosD"), t = view.s === "add" ? findTree(view.tree) : null; if (d && t) d.textContent = posDiff(t);
}
// návrh názvu nového stromu: „{katastrální území} {římské číslo}“ s prvním volným číslem. Území podle RÚIAN
// (se signálem), jinak podle nejbližšího stromu z balíčku. Ručně upravený název se nepřepisuje.
let NAME_SUG = { at: null, ku: null, src: null, busy: false, dirty: false };
async function suggestName() {
  const f = refinedFix(), inp = $("fdTreeName"); if (!f || !inp || NAME_SUG.dirty) return;
  if (!NAME_SUG.rk || hav(NAME_SUG.at, f) * 1000 > 30) {
    const near = (PACK?.trees || []).filter(t => t.ku && t.lat != null).map(t => ({ t, d: hav(f, t) })).sort((a, b) => a.d - b.d)[0];
    if (near && near.d < 3 && !NAME_SUG.ku) NAME_SUG = { ...NAME_SUG, ku: near.t.ku, src: `podle nejbližšího stromu (${near.t.short}, ${Math.round(near.d * 1000)} m) – bez signálu ověřte` };
    // bez signálu se dotaz zkusí znovu nejdřív za 30 s
    if (!NAME_SUG.busy && !(NAME_SUG.failAt > Date.now() - 30000)) { NAME_SUG.busy = true; NAME_SUG.at = { lat: f.lat, lon: f.lon };
      try { const ku = await kuAt(f.lat, f.lon); NAME_SUG = { ...NAME_SUG, ku, src: "katastrální území podle RÚIAN", rk: true }; }
      catch { NAME_SUG.failAt = Date.now(); if (!NAME_SUG.rk) NAME_SUG.at = null; }
      NAME_SUG.busy = false; }
  }
  if (!NAME_SUG.ku || NAME_SUG.dirty || !$("fdTreeName")) return;
  const names = [...(PACK?.names || (PACK?.trees || []).map(t => t.short)), ...allTrees().filter(t => t.local).map(t => t.short)];
  $("fdTreeName").value = nextFreeName(NAME_SUG.ku, null, names) || "";
  $("fdTreeNameHint").textContent = `Návrh: ${NAME_SUG.src}. Název můžete přepsat.`;
}
function renderNew() {
  FIXES = []; addFix();
  root().innerHTML = `<div class="fd-top"><button class="btn" id="fdBack">‹ Zpět</button><b>🌱 Nový strom</b></div>
    <form id="fdForm" class="fd-form"><div class="fd-card">Poloha: <b id="fdPos">${posTxt()}</b><div class="muted">Stůjte u kmene – poloha se během vyplňování sama zpřesňuje.</div></div>
      <label>Název<input name="name" id="fdTreeName" required placeholder="katastrální území a římské číslo, např. Velemín XIII" autocomplete="off"></label>
      <div class="muted fd-hint" id="fdTreeNameHint"></div>
      <p class="muted fd-hint">Po založení můžete ke stromu hned přidat fotky, obvod a další údaje.</p>
      <button class="btn primary fd-btn">Založit strom</button></form>`;
  $("fdBack").addEventListener("click", () => go({ s: "page" }));
  NAME_SUG = { at: null, ku: null, src: null, busy: false, dirty: false };
  $("fdTreeName").addEventListener("input", () => { NAME_SUG.dirty = !!$("fdTreeName").value.trim(); });
  suggestName();
  $("fdForm").addEventListener("submit", async e => {
    e.preventDefault(); const fd = new FormData(e.target), f = refinedFix();
    if (!f && !await confirmBox("Poloha zatím není zjištěná. Založit strom bez polohy?", "Založit")) return;
    draftPhotos = [];
    const tree = { new: { name: String(fd.get("name")).trim(), lat: f?.lat ?? null, lon: f?.lon ?? null, acc: f?.acc ?? null } };
    const id = await saveObs("newtree", e.target, tree);
    if (id) go({ s: "tree", tree: derivedId(id, "tree", 10) });
  });
}

/* ---------- tým: seznam stromů a odesílání ---------- */
const tgClient = () => new Tg(TG, { onMigrate: c => kv.set(K.tg, c), onProxy: c => kv.set(K.tg, c) });
// nový seznam se ukáže bez překreslení toho, co má uživatel rozdělané: formulář zůstane, hledání i mapa také
function showPack(old) {
  if (view.s === "tree") { const was = old?.trees.find(t => t.id === view.tree), now = PACK.trees.find(t => t.id === view.tree); if (JSON.stringify(was) !== JSON.stringify(now)) render(); return; }
  if (view.s !== "page") return;
  if (!old || view.page === "sync") return render();
  visEmpty(); drawSeg();
  if (view.page === "list") gpsTick(); else if (!document.querySelector("#fdMap .leaflet-popup")) drawTrees(false); // otevřené okénko nezavírat
}
let packBusy = false, packChecked = 0, TG_BAD = null, syncing = false, syncErr = null;
// chyba, kterou neopraví čekání na signál (neplatný token, bot odebrán, jiný klíč) → nabídnout nový QR kód
const fatal = e => !e.offline && (e.code === 401 || e.code === 403 || /skupina nenalezena|rozšifrovat|neplatný|chybí adresa/.test(e.message));
// seznam stromů z týmu: stáhne se jen, když se na počítači změnil (otisk v popisu skupiny); samo nejvýš jednou
// za minutu (otevřená aplikace) nebo za 10 s (návrat do aplikace, signál), tlačítkem Aktualizovat hned. Dotaz je malý, celý
// seznam se stahuje jen po změně.
async function syncPack(manual = false, gap = 55000) {
  if (!loggedIn() || packBusy || (!manual && Date.now() - packChecked < gap)) return;
  packBusy = true;
  try {
    const r = await tgClient().fetchPack(PACK?.tgHash || null); packChecked = Date.now();
    if (TG_BAD) { TG_BAD = null; render(); }
    if (!r) { if (manual || !PACK) toast("Tým zatím nemá seznam stromů – stačí na počítači otevřít katalog (pošle se do minuty).", "err"); }
    else if (r.pack) {
      if (r.pack.app !== "oskeruse-balicek" || !Array.isArray(r.pack.trees)) throw new Error("neplatný balíček");
      const old = PACK; PACK = { ...r.pack, tgHash: r.hash, fetched: new Date().toISOString() }; await kv.set(K.pack, PACK);
      if (manual) toast(`Seznam stromů aktualizován: ${PACK.trees.length} stromů.`);
      showPack(old);
    } else {
      PACK = { ...PACK, fetched: new Date().toISOString() }; await kv.set(K.pack, PACK);
      if (manual) { toast("Seznam stromů je aktuální."); render(); }
    }
  } catch (e) { if (fatal(e)) { TG_BAD = e.message; render(); } if (manual || !PACK) toast("Seznam stromů: " + esc(e.message), "err"); }
  finally { packBusy = false; }
}
async function buildZip(recs, part = null) {
  const files = [];
  for (const r of recs) for (const p of r.photos || []) { const b = await kv.get(K.photo(p.file)); if (b) files.push({ name: p.file, data: new Uint8Array(await b.arrayBuffer()) }); }
  const doc = { app: "oskeruse-teren", version: 2, author: app.user || null, created: new Date().toISOString(), records: recs.map(({ sent, ...r }) => r) };
  const zip = zipFiles([{ name: "zaznamy.json", data: JSON.stringify(doc, null, 1) }, ...files]);
  const fname = `teren-${(app.user || "neznamy").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase()}-${new Date().toISOString().slice(0, 23).replace(/[:T.]/g, "-")}${part ? "-" + part : ""}.zip`;
  return { zip, fname };
}
// odeslat všechny neodeslané (po dávkách pod 15 MB); po doručení se fotky z telefonu smažou – jsou u týmu
async function syncNow(manual = false) {
  if (!loggedIn() || syncing || TG_BAD) return;
  const recs = pending(); if (!recs.length) return;
  syncing = true; refreshSync();
  try {
    const size = new Map();
    for (const r of recs) { let s = 4000; for (const p of r.photos || []) s += (await kv.get(K.photo(p.file)))?.size || 0; size.set(r.id, s); }
    const parts = chunkBySize(recs, r => size.get(r.id)), tg = tgClient();
    for (const [i, part] of parts.entries()) {
      const { zip, fname } = await buildZip(part, parts.length > 1 ? i + 1 : null), ph = part.reduce((a, r) => a + (r.photos?.length || 0), 0);
      await tg.sendRecords(zip, fname, `📥 ${app.user || "?"} · ${plural(part.length, "záznam", "záznamy", "záznamů")}${ph ? ` · ${ph} foto` : ""}`);
      const now = new Date().toISOString();
      for (const r of part) { r.sent = now; for (const p of r.photos || []) await kv.del(K.photo(p.file)); }
      await saveRecs();
    }
    syncErr = null;
  } catch (e) {
    syncErr = e.offline ? "bez signálu" : e.message;
    if (fatal(e)) TG_BAD = e.message;
    if (manual) toast("Odeslání se nepodařilo: " + esc(syncErr), "err");
  } finally { syncing = false; refreshSync(); if (TG_BAD && view.s === "page" && view.page !== "map") render(); }
}
