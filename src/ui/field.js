// Terénní režim pro telefon (Android i iPhone). Telefonní prohlížeč neumí pracovat se složkou katalogu, proto:
// 1) načte se balíček stromů (teren-balicek.json – ze Syncthingu nebo poslaný e-mailem / WhatsAppem),
// 2) v terénu se zapisují záznamy (fotky, váha, rozměry, cukernatost, zrání, obvod, poznámka, nový strom) –
//    vše jen v telefonu, funguje bez signálu,
// 3) „Odeslat“ vytvoří jeden soubor ZIP a nabídne sdílení (e-mail, WhatsApp, Disk, složka Syncthingu);
//    na počítači ho kdokoli zpracuje v Kontrole dat → Z terénu.
import { app, $, esc, toast, confirmBox } from "./util.js";
import { kv } from "../core/idb.js";
import { hav, newId } from "../core/model.js";
import { ripeOptions, ripeLabel } from "../core/fruit.js";
import { zipFiles } from "../core/zip.js";
import { processImage } from "./photos.js";
import L from "leaflet";

const K = { pack: "field.pack", recs: "field.records", photo: id => "field.photo." + id };
let PACK = null, RECS = [], GPS = null, watch = null, view = { s: "home", q: "", mode: "list" };
let fmap = null, fmapLayers = null, fmapMe = null, fmapFollow = true;
const root = () => $("field");
const fmtDist = d => d < 1 ? Math.round(d * 1000) + " m" : d.toFixed(1).replace(".", ",") + " km";
const treeLbl = t => `${t.inv ?? "–"} · ${t.short}`;
const saveRecs = () => kv.set(K.recs, RECS);

export async function startField() {
  document.body.classList.add("field-mode"); document.documentElement.classList.add("field-mode");
  PACK = await kv.get(K.pack); RECS = (await kv.get(K.recs)) || [];
  if (!app.user) app.user = (await kv.get("user")) || "";
  view.mode = (await kv.get("field.mode")) || "list";
  if (navigator.geolocation && !watch) watch = navigator.geolocation.watchPosition(p => { GPS = { lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy) }; if (view.s === "home") { if (view.mode === "map") updateMe(); else gpsTick(); } }, () => {}, { enableHighAccuracy: true, maximumAge: 15000, timeout: 30000 });
  render();
}
function render() { if (fmap && !(view.s === "home" && view.mode === "map")) { fmap.remove(); fmap = null; } view.s === "tree" ? renderTree() : view.s === "new" ? renderNew() : view.s === "out" ? renderOut() : renderHome(); }

/* ---------- úvod: balíček, nejbližší stromy, hledání ---------- */
function renderHome(gpsOnly) {
  const el = root();
  const trees = PACK ? PACK.trees : [];
  const q = view.q.trim().toLowerCase();
  let list = trees.map(t => ({ t, d: GPS ? hav(GPS, t) : null }));
  if (q) list = list.filter(x => `${x.t.inv ?? ""} ${x.t.short} ${x.t.area}`.toLowerCase().includes(q));
  list.sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9) || String(a.t.inv).localeCompare(String(b.t.inv), "cs", { numeric: true }));
  const items = list.slice(0, q ? 40 : 8).map(x => `<li data-t="${x.t.id}"><b>${esc(treeLbl(x.t))}</b><span>${esc(x.t.area)}${x.d != null ? ` · <b>${fmtDist(x.d)}</b>` : ""}</span></li>`).join("");
  if (gpsOnly && view.mode === "list" && $("fdList")) {
    $("fdGps").innerHTML = gpsTxt();
    // přepsat seznam jen při změně – na iPhonu přepsání prvku pod prstem zastaví posouvání
    if ($("fdList").dataset.h !== items) { $("fdList").innerHTML = items; $("fdList").dataset.h = items; bindList(); }
    return;
  }
  if (fmap) { fmap.remove(); fmap = null; }
  const pending = RECS.filter(r => !r.sent).length;
  el.innerHTML = `<div class="fd-top"><b>Oskeruše · terén</b><span>${esc(app.user || "")}</span></div>
    ${!PACK ? `<div class="fd-card"><p>Nejdřív načtěte <b>balíček stromů</b> – soubor <code>teren-balicek.json</code>. Najdete ho ve složce katalogu (Syncthing), nebo vám ho kdokoli pošle z počítače (Kontrola dat → Z terénu → Poslat balíček do telefonu).</p>` : `<div class="fd-card fd-pack">Balíček: <b>${PACK.trees.length}</b> stromů · ${esc(new Date(PACK.created).toLocaleDateString("cs-CZ"))}`}
      <label class="btn fd-btn">${PACK ? "Načíst novější balíček" : "Načíst balíček"}<input type="file" id="fdPack" accept=".json,application/json,text/plain" hidden></label></div>
    <div class="fd-card"><label>Vaše jméno<input id="fdName" value="${esc(app.user || "")}" placeholder="zapisuje se k záznamům"></label></div>
    ${PACK ? `<div class="fd-seg"><button class="btn${view.mode === "list" ? " on" : ""}" data-mode="list">Seznam</button><button class="btn${view.mode === "map" ? " on" : ""}" data-mode="map">Mapa</button></div>
      <div class="fd-gps" id="fdGps">${gpsTxt()}</div>
      <input type="search" id="fdQ" placeholder="Hledat inv. č., název, lokalitu…" value="${esc(view.q)}">
      ${view.mode === "map" ? `<div id="fdMap" class="fd-map"></div><div class="fd-row"><button class="btn fd-btn" id="fdMe">◎ Moje poloha</button><button class="btn fd-btn" id="fdAll">Všechny stromy</button></div><div class="muted" style="font-size:12px">Mapa se ukládá do telefonu, kde jste ji prohlíželi – projděte si oblast předem se signálem, v terénu se pak zobrazí i bez něj.</div>` : `<ul class="fd-list" id="fdList">${items}</ul>`}
      <button class="btn fd-btn" id="fdNew">+ Strom, který v katalogu není</button>` : ""}
    <div class="fd-card fd-out"><b>Záznamy v telefonu:</b> ${pending} k odeslání${RECS.length - pending ? `, ${RECS.length - pending} odeslaných` : ""}
      <div class="fd-row"><button class="btn primary fd-btn" id="fdSend"${pending ? "" : " disabled"}>Odeslat (${pending})</button><button class="btn fd-btn" id="fdOut">Přehled</button></div></div>
    <p class="muted fd-ver">Verze ${esc(typeof __VERSION__ !== "undefined" ? __VERSION__ : "dev")}</p>`;
  if ($("fdList")) $("fdList").dataset.h = items;
  $("fdPack")?.addEventListener("change", e => loadPack(e.target.files[0]));
  $("fdName").addEventListener("change", e => { app.user = e.target.value.trim(); kv.set("user", app.user); });
  $("fdQ")?.addEventListener("input", e => { view.q = e.target.value; if (view.mode === "map") drawTrees(true); else renderHome(true); });
  root().querySelectorAll("[data-mode]").forEach(b => b.addEventListener("click", () => { view.mode = b.dataset.mode; kv.set("field.mode", view.mode); renderHome(); }));
  if (view.mode === "map" && PACK) initMap();
  $("fdNew")?.addEventListener("click", () => { view = { ...view, s: "new" }; render(); });
  $("fdOut").addEventListener("click", () => { view = { ...view, s: "out" }; render(); });
  $("fdSend").addEventListener("click", send);
  bindList();
}
/* ---------- mapa ---------- */
const pendingIds = () => new Set(RECS.filter(r => !r.sent && r.tree.id).map(r => r.tree.id));
function initMap() {
  const el = $("fdMap"); if (!el) return;
  const esri = (s, label) => L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/${s}/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 19, crossOrigin: true, attribution: "Tiles &copy; Esri" });
  const topo = esri("World_Topo_Map"), aerial = esri("World_Imagery");
  fmap = L.map(el, { zoomControl: true, attributionControl: true, tap: true }).setView(GPS ? [GPS.lat, GPS.lon] : [50.53, 14.1], GPS ? 15 : 11);
  topo.addTo(fmap); L.control.layers({ "Topografická": topo, "Letecká": aerial }, null, { position: "topright" }).addTo(fmap);
  fmapLayers = L.layerGroup().addTo(fmap); fmapMe = L.layerGroup().addTo(fmap);
  fmap.on("dragstart", () => { fmapFollow = false; });
  drawTrees(); updateMe(true);
  $("fdMe").addEventListener("click", () => { fmapFollow = true; if (GPS) fmap.setView([GPS.lat, GPS.lon], Math.max(fmap.getZoom(), 15)); else toast("Poloha zatím není zjištěná."); });
  $("fdAll").addEventListener("click", () => { fmapFollow = false; const b = L.latLngBounds(PACK.trees.map(t => [t.lat, t.lon])); if (b.isValid()) fmap.fitBounds(b, { padding: [20, 20] }); });
  setTimeout(() => fmap && fmap.invalidateSize(), 50);
}
function drawTrees(fit) {
  if (!fmap) return; fmapLayers.clearLayers();
  const q = view.q.trim().toLowerCase(), pend = pendingIds();
  const list = PACK.trees.filter(t => !q || `${t.inv ?? ""} ${t.short} ${t.area}`.toLowerCase().includes(q));
  for (const t of list) {
    const has = pend.has(t.id);
    L.circleMarker([t.lat, t.lon], { radius: has ? 8 : 6, weight: 1.5, color: "#3b2a1e", fillColor: has ? "#2e8b57" : t.ph ? "#c0502a" : "#e8b26a", fillOpacity: .9 })
      .bindPopup(() => `<b>${esc(treeLbl(t))}</b><br>${esc(t.area)}${GPS ? `<br>${fmtDist(hav(GPS, t))} od vás` : ""}${t.zr ? `<br>zrání ${esc(t.zr)}` : ""}${has ? "<br><i>záznam v telefonu</i>" : ""}<br><button class="btn primary" data-open="${t.id}" style="margin-top:6px">Zapsat</button>`)
      .on("popupopen", e => { e.popup.getElement().querySelector("[data-open]")?.addEventListener("click", () => { view = { ...view, s: "tree", tree: t.id }; render(); window.scrollTo(0, 0); }); })
      .addTo(fmapLayers);
  }
  if (fit && q && list.length) { const b = L.latLngBounds(list.map(t => [t.lat, t.lon])); fmapFollow = false; list.length === 1 ? fmap.setView(b.getCenter(), 16) : fmap.fitBounds(b, { padding: [24, 24], maxZoom: 16 }); }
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
  if (view.s === "home" && view.mode === "list") renderHome(true);
}
function bindList() { root().querySelectorAll("[data-t]").forEach(li => li.addEventListener("click", () => { view = { ...view, s: "tree", tree: li.dataset.t }; render(); window.scrollTo(0, 0); })); }
async function loadPack(f) {
  if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    if (j.app !== "oskeruse-balicek" || !Array.isArray(j.trees)) throw new Error("to není balíček stromů z aplikace Oskeruše");
    PACK = j; await kv.set(K.pack, j); toast(`Balíček načten: ${j.trees.length} stromů.`); render();
  } catch (e) { toast("Balíček nejde načíst: " + esc(e.message), "err"); }
}

/* ---------- záznam ke stromu ---------- */
const num = v => v === "" || v == null ? null : +String(v).replace(",", ".");
const ripeSel = (name) => `<select name="${name}"><option value="">—</option>${ripeOptions().map(([i, l]) => `<option value="${i}">${l}</option>`).join("")}</select>`;
function formHTML() {
  return `<div class="fd-photos" id="fdPh"></div>
    <div class="fd-row"><label class="btn fd-btn">📷 Vyfotit<input type="file" id="fdCam" accept="image/*" capture="environment" hidden></label>
      <label class="btn fd-btn">🖼 Z galerie<input type="file" id="fdGal" accept="image/*" multiple hidden></label></div>
    <label class="fd-inline"><input type="radio" name="kind" value="fruit" checked> fotky plodů</label> <label class="fd-inline"><input type="radio" name="kind" value="tree"> fotky stromu</label>
    <fieldset><legend>Plody</legend>
      <div class="fd-grid"><label>Hmotnost (g)<input name="weightTotal" inputmode="decimal"></label><label>Počet plodů<input name="weightN" inputmode="numeric" value="10"></label>
      <label>Šířka (cm)<input name="width" inputmode="decimal"></label><label>Délka (cm)<input name="length" inputmode="decimal"></label>
      <label>Měřeno plodů<input name="sizeN" inputmode="numeric"></label><label>Cukernatost (°Bx)<input name="sugar" inputmode="decimal"></label>
      <label>Zrání od${ripeSel("ripeFrom")}</label><label>Zrání do${ripeSel("ripeTo")}</label></div></fieldset>
    <fieldset><legend>Strom</legend><label>Obvod kmene (cm)<input name="circ" placeholder="170 · 105+97 · do 20"></label></fieldset>
    <label>Poznámka<textarea name="note" rows="3"></textarea></label>`;
}
let draftPhotos = [];
function bindForm(el) {
  draftPhotos = [];
  const add = async files => {
    for (const f of files) {
      try { const pr = await processImage(f, { jpegFallback: true }); draftPhotos.push({ blob: pr.display.blob, w: pr.display.w, h: pr.display.h, date: pr.exif.date || null, gps: pr.exif.gps || null, url: URL.createObjectURL(pr.thumb.blob) }); }
      catch (e) { toast(esc(f.name) + ": " + esc(e.message), "err"); }
    }
    $("fdPh").innerHTML = draftPhotos.map((p, i) => `<span><img src="${p.url}"><button type="button" data-rm="${i}">✕</button></span>`).join("");
    $("fdPh").querySelectorAll("[data-rm]").forEach(b => b.addEventListener("click", () => { draftPhotos.splice(+b.dataset.rm, 1); add([]); }));
  };
  el.querySelector("#fdCam").addEventListener("change", e => { add([...e.target.files]); e.target.value = ""; });
  el.querySelector("#fdGal").addEventListener("change", e => { add([...e.target.files]); e.target.value = ""; });
}
async function saveRecord(form, tree) {
  const fd = new FormData(form);
  const fruit = { weightTotal: num(fd.get("weightTotal")), weightN: num(fd.get("weightN")), width: num(fd.get("width")), length: num(fd.get("length")), sizeN: num(fd.get("sizeN")), sugar: num(fd.get("sugar")) };
  if (fruit.weightTotal == null) fruit.weightN = null;
  const hasFruit = [fruit.weightTotal, fruit.width, fruit.length, fruit.sugar].some(v => v != null);
  const a = fd.get("ripeFrom"), b = fd.get("ripeTo"), ripe = a || b ? { from: Math.min(+(a || b), +(b || a)), to: Math.max(+(a || b), +(b || a)) } : null;
  const circ = String(fd.get("circ") || "").trim() || null, note = String(fd.get("note") || "").trim() || null, kind = fd.get("kind") || "fruit";
  if (!hasFruit && !ripe && !circ && !note && !draftPhotos.length && !tree.new) { toast("Záznam je prázdný.", "err"); return false; }
  const id = newId(12), photos = [];
  for (const [i, p] of draftPhotos.entries()) {
    const file = `foto/${id}-${i + 1}.${p.blob.type === "image/webp" ? "webp" : "jpg"}`;
    await kv.set(K.photo(file), p.blob); photos.push({ file, kind, w: p.w, h: p.h, date: p.date, gps: p.gps });
  }
  RECS.push({ id, at: new Date().toISOString(), author: app.user || null, gps: GPS, tree, fruit: hasFruit ? fruit : null, ripe, circ, note, photos, sent: null });
  await saveRecs(); draftPhotos = [];
  toast("Uloženo v telefonu."); return true;
}
function renderTree() {
  const t = PACK.trees.find(x => x.id === view.tree); if (!t) { view.s = "home"; return render(); }
  const mine = RECS.filter(r => r.tree.id === t.id);
  root().innerHTML = `<div class="fd-top"><button class="btn" id="fdBack">‹ Zpět</button><b>${esc(treeLbl(t))}</b></div>
    <div class="fd-card"><div><b>${esc(t.short)}</b> · ${esc(t.area)}</div>
      <div class="muted">${[t.alt != null ? t.alt + " m n. m." : "", t.obv ? "obvod " + t.obv : "", t.zr ? "zrání " + t.zr : "", t.ph ? t.ph + " fotek plodů" : "bez fotky plodů"].filter(Boolean).map(esc).join(" · ")}</div>
      ${GPS ? `<div class="muted">od vás ${fmtDist(hav(GPS, t))}</div>` : ""}${mine.length ? `<div class="muted">v telefonu ${mine.length} záznam(ů) k tomuto stromu</div>` : ""}</div>
    <form id="fdForm" class="fd-form">${formHTML()}<button class="btn primary fd-btn">Uložit záznam</button></form>`;
  $("fdBack").addEventListener("click", () => { view.s = "home"; render(); });
  bindForm(root());
  $("fdForm").addEventListener("submit", async e => { e.preventDefault(); if (await saveRecord(e.target, { id: t.id })) { view.s = "home"; render(); } });
}
function renderNew() {
  const areas = [...new Set((PACK?.trees || []).map(t => t.area))].sort((a, b) => a.localeCompare(b, "cs"));
  root().innerHTML = `<div class="fd-top"><button class="btn" id="fdBack">‹ Zpět</button><b>Nový strom</b></div>
    <form id="fdForm" class="fd-form"><div class="fd-card">Poloha: <b id="fdPos">${GPS ? `${GPS.lat.toFixed(6)}, ${GPS.lon.toFixed(6)} (±${GPS.acc} m)` : "čekám na GPS…"}</b><div class="muted">Stůjte u kmene; poloha se vezme při uložení.</div></div>
      <label>Název<input name="name" required placeholder="např. u cesty nad Radosticemi III"></label>
      <label>Lokalita<input name="area" list="fdAreas"><datalist id="fdAreas">${areas.map(a => `<option value="${esc(a)}">`).join("")}</datalist></label>
      ${formHTML()}<button class="btn primary fd-btn">Uložit nový strom</button></form>`;
  $("fdBack").addEventListener("click", () => { view.s = "home"; render(); });
  bindForm(root());
  $("fdForm").addEventListener("submit", async e => {
    e.preventDefault(); const fd = new FormData(e.target);
    if (!GPS && !await confirmBox("Poloha zatím není zjištěná. Uložit strom bez polohy?", "Uložit")) return;
    const tree = { new: { name: String(fd.get("name")).trim(), area: String(fd.get("area") || "").trim() || null, lat: GPS?.lat ?? null, lon: GPS?.lon ?? null, acc: GPS?.acc ?? null } };
    if (await saveRecord(e.target, tree)) { view.s = "home"; render(); }
  });
}

/* ---------- přehled a odeslání ---------- */
function renderOut() {
  const name = r => r.tree.new ? `nový: ${r.tree.new.name}` : (PACK?.trees.find(t => t.id === r.tree.id) ? treeLbl(PACK.trees.find(t => t.id === r.tree.id)) : r.tree.id);
  const sum = r => [r.fruit?.weightTotal != null ? `${r.fruit.weightTotal} g / ${r.fruit.weightN || 1}` : "", r.fruit?.width != null ? `${r.fruit.width} × ${r.fruit.length ?? "?"} cm` : "", r.fruit?.sugar != null ? `${r.fruit.sugar} °Bx` : "", r.ripe ? ripeLabel(r.ripe) : "", r.circ ? "obvod " + r.circ : "", r.photos.length ? r.photos.length + " foto" : ""].filter(Boolean).join(" · ");
  root().innerHTML = `<div class="fd-top"><button class="btn" id="fdBack">‹ Zpět</button><b>Záznamy v telefonu</b></div>
    <ul class="fd-list">${RECS.slice().reverse().map(r => `<li><b>${esc(name(r))}</b><span>${esc(new Date(r.at).toLocaleString("cs-CZ"))} · ${esc(sum(r) || r.note || "")}${r.sent ? " · <i>odesláno</i>" : ""}</span>${r.sent ? "" : `<button class="btn sm" data-del="${r.id}">Smazat</button>`}</li>`).join("") || "<li>Žádné záznamy.</li>"}</ul>
    ${RECS.some(r => r.sent) ? `<button class="btn fd-btn" id="fdClear">Smazat odeslané z telefonu</button>` : ""}
    ${RECS.some(r => r.sent) ? `<button class="btn fd-btn" id="fdResend">Odeslat znovu i odeslané</button>` : ""}`;
  $("fdBack").addEventListener("click", () => { view.s = "home"; render(); });
  root().querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", async () => { if (!await confirmBox("Smazat tento záznam z telefonu?", "Smazat", true)) return; const r = RECS.find(x => x.id === b.dataset.del); for (const p of r.photos) await kv.del(K.photo(p.file)); RECS = RECS.filter(x => x !== r); await saveRecs(); render(); }));
  $("fdClear")?.addEventListener("click", async () => { if (!await confirmBox("Smazat odeslané záznamy z telefonu? Ujistěte se, že soubor opravdu dorazil.", "Smazat", true)) return; for (const r of RECS.filter(x => x.sent)) for (const p of r.photos) await kv.del(K.photo(p.file)); RECS = RECS.filter(x => !x.sent); await saveRecs(); render(); });
  $("fdResend")?.addEventListener("click", () => send(true));
}
async function send(all = false) {
  const recs = RECS.filter(r => all || !r.sent); if (!recs.length) return;
  try {
    const files = [];
    for (const r of recs) for (const p of r.photos) { const b = await kv.get(K.photo(p.file)); if (b) files.push({ name: p.file, data: new Uint8Array(await b.arrayBuffer()) }); }
    const doc = { app: "oskeruse-teren", version: 1, author: app.user || null, created: new Date().toISOString(), records: recs.map(({ sent, ...r }) => r) };
    const zip = zipFiles([{ name: "zaznamy.json", data: JSON.stringify(doc, null, 1) }, ...files]);
    const fname = `teren-${(app.user || "neznamy").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase()}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.zip`;
    const file = new File([zip], fname, { type: "application/zip" });
    let shared = false;
    if (window.__fieldSend) { await window.__fieldSend(file); shared = true; } // end-to-end test
    else if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: "Oskeruše – záznamy z terénu", text: `${recs.length} záznamů z terénu. Na počítači: Kontrola dat → Z terénu.` }); shared = true; }
      catch (e) { if (e.name === "AbortError") return; }
    }
    if (!shared) { const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = fname; document.body.appendChild(a); a.click(); a.remove(); shared = true;
      toast("Soubor se stáhl – pošlete ho e-mailem nebo uložte do složky Syncthingu <b>prichozi</b>."); }
    const now = new Date().toISOString(); recs.forEach(r => { r.sent = now; }); await saveRecs();
    if (!window.__fieldSend) toast(`Odesláno ${recs.length} záznamů. V přehledu je můžete z telefonu smazat, až soubor dorazí.`);
    render();
  } catch (e) { console.error(e); toast("Odeslání se nepodařilo: " + esc(e.message || e), "err"); }
}
