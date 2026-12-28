import L from "leaflet";
import { app, $, esc, fmt1, fmtN, plural, txtOn, ramp, R_OBV, R_ALT, R_YEAR, R_VOL, VOL_MIN, VOL_MAX, OBV_MAX, NODATA, TYP_GROUPS, TYP_COL, CATS, fmtGPS, obvStr, svgEl, toast, confirmBox } from "./util.js";
import { scoreOf, scoreBand, existDoubt } from "../core/needs.js";
import { threatOf, priorityOf, causesText, LEVELS, UNRATED, PARTS, OLD_CM, youngBare, YOUNG_TXT, threatRank, staleText } from "../core/threat.js";
import { measPane, bindMeasPane, fruitSummary, obsTotal, num1 } from "./observations.js";
import { scoreColor, R_SCORE } from "./util.js";
import { hav, live, circText, STATUS, parseHabitat, HABITAT_ABOUT, mainPhotoOf, FEW_FRUITS } from "../core/model.js";
import { detailsHTML, authorHTML } from "./history.js";
import { SITE_PARTS, CLIM_Y, HOR_AZ, siteKey, fetchSite } from "../core/site.js";
import { photoSection, bindPhotoSection, openLightbox } from "./photos.js";
import { fruitTraits, TRAITS, ripeLabel, PROP_TRAITS, poolVolume, SIZE_LIMITS } from "../core/fruit.js";
import { denseAreas, DENS, zonesFor, OUTSIDE } from "../core/clusters.js";
import { openZone, renderZone } from "./zone.js";
import { ageClass, ageLimits } from "./insights.js";
import { ripeLabel1 } from "../core/fruit.js";
import { initSearch } from "./search.js";
import { treeTable } from "./treetable.js";
import { fruitCat, catHtml, scalesHtml, colourVal, lentVal, catName, catLeft, SCALES } from "./fruitcat.js";
import { renderProfile, cmpGroup, cmpValid, cmpSelect, allTrees, zoneShape, zoneTrees } from "./profile.js";
import { renderRelate, relateUsesColour } from "./relate.js";
import { treesForState, savedList, FS, passes, anyActive, activeKeys, renderChips, openFilters, renderSaved, stateToHash, stateFromHash, defaultSaved, applySaved } from "./filters.js";

let ALT_MIN = 150, ALT_MAX = 500, Y_MIN = 2000, Y_MAX = 2026, AREAS = {}, ZONES = [];
let FILT = [];

/* ======================= DATA → POHLED ======================= */
export function refreshCatalog() {
  const T = app.trees.filter(t => !t.archived);
  // oblasti = husté oblasti stromů (místo z pole Lokalita zůstává u stromu jako název místa)
  const Z = zonesFor(T.map(t => ({ id: t.id, lat: t.lat, lon: t.lon, has: t.has, area: t.area, dead: t.cat === "zaniklá" })));
  T.forEach(t => { t.zone = Z.byId.get(t.id) || OUTSIDE; }); ZONES = Z.zones;
  AREAS = {}; T.forEach(t => (AREAS[t.zone] = AREAS[t.zone] || []).push(t));
  const ALTS = T.map(t => t.alt).filter(v => v != null); ALT_MIN = ALTS.length ? Math.min(...ALTS) : 150; ALT_MAX = ALTS.length ? Math.max(...ALTS) : 500;
  if (ALT_MAX === ALT_MIN) ALT_MAX = ALT_MIN + 1;
  const YEARS = T.map(t => t.lastYear).filter(Boolean); Y_MIN = YEARS.length ? Math.min(...YEARS) : 2000; Y_MAX = YEARS.length ? Math.max(...YEARS) : 2026;
  if (Y_MAX === Y_MIN) Y_MAX = Y_MIN + 1;
  $("sAll").textContent = T.length; $("sLoc").textContent = ZONES.length; $("sOrch").textContent = app.orchards.filter(o => !o.archived).length;
  applyFilters(false);
}

const F_SCALE = { fcol: "col", flent: "len" }; // stupnice plodů z fotek v barvách mapy, řazení a filtrech
export function colorOf(t, mode) {
  mode = mode || $("colorBy").value;
  if (mode === "obv") return t.obv ? ramp(R_OBV, t.obv / OBV_MAX) : NODATA;
  if (mode === "alt") return t.alt != null ? ramp(R_ALT, (t.alt - ALT_MIN) / (ALT_MAX - ALT_MIN)) : NODATA;
  if (mode === "year") return t.lastYear ? ramp(R_YEAR, (t.lastYear - Y_MIN) / (Y_MAX - Y_MIN)) : NODATA;
  if (mode === "score") { const r = scoreOf(t); return r ? scoreColor(r.score) : NODATA; }
  if (mode === "threat") { const p = priorityOf(t), l = p && threatOf(t).level; return p && l != null ? LEVELS[l][1] : UNRATED[1]; }
  if (mode === "fvol") { const v = poolVolume(t.fobs)?.m; return v != null ? ramp(R_VOL, Math.max(0, Math.min(1, (v - VOL_MIN) / (VOL_MAX - VOL_MIN)))) : NODATA; }
  if (F_SCALE[mode]) { const S = SCALES[F_SCALE[mode]], c = S.val(t); return c ? ramp(S.ramp, c.m / 100) : NODATA; }
  if (mode === "typ") return TYP_COL[t.tg];
  if (mode === "cat") return CATS.find(c => c[0] === t.cat)[2];
  if (mode === "orch") { const o = app.byOrch[$("mapOrch").value]; const g = o && o.genotypes.find(g => g.tree === t.id); return g ? g.color : "#e8e3d8"; }
  return "#888";
}

/* ======================= FILTRY ======================= */
// kritéria, dialog a uložené filtry: ./filters.js
function resetFilters() { FS.q = ""; FS.c = {}; $("q").value = ""; $("qClear").hidden = true; applyFilters(true); }
export const filtered = () => FILT;
export function setArea(a) { FS.c.zone = { in: [a] }; applyFilters(true); }
export function setFilter(k, v) { FS.c[k] = v; applyFilters(true); }
// adresa: #strom=…&f=… (výběr stromu a filtr)
let hashReady = false; // adresa se přepisuje až po přečtení odkazu při startu
export function writeHash() {
  if (!hashReady) return;
  const h = [app.sel ? "strom=" + encodeURIComponent(app.sel) : "", stateToHash()].filter(Boolean).join("&");
  try { history.replaceState(null, "", h ? "#" + h : location.pathname + location.search); } catch (e) {}
}
export function applyFilters(fit) {
  FILT = app.trees.filter(t => passes(t));
  const total = app.trees.filter(t => !t.archived).length, active = anyActive();
  $("fCount").textContent = active ? `vybráno ${FILT.length} z ${total}` : `${total} stromů`;
  document.querySelectorAll("[data-reset]").forEach(b => { b.disabled = !active; b.title = active ? "Zrušit všechny filtry" : "Žádný filtr není aktivní"; });
  renderChips(); writeHash(); markFilterScope();
  renderList(); drawMarkers(); renderCurrentTab();
  if (fit) fitFiltered();
}

/* ======================= SEZNAM ======================= */
// řazení: [popis, hodnota, přirozený směr (1 = vzestupně), co ukázat v řádku seznamu]; chybějící hodnoty vždy na konci
const dmy = iso => { const d = new Date(iso); return isNaN(d) ? "" : `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`; };
const SORTS = {
  inv: ["inv. č.", t => t.invNum, 1],
  name: ["název", t => t.short, 1],
  zone: ["oblasti", t => t.zone && t.zone !== OUTSIDE ? t.zone : null, 1],
  obv: ["obvodu", t => t.obv, -1],
  alt: ["nadm. výšky", t => t.alt, -1],
  h: ["výšky stromu", t => t.h, -1, t => `výška ${fmtN(t.h)} m`],
  growth: ["přírůstku", t => t.growth, -1, t => `přírůstek ${fmt1(t.growth)} cm/rok`],
  fw: ["hmotnosti plodu", t => t.fruitW, -1, t => `plod ${fmt1(t.fruitW)} g`],
  flen: ["délky plodu", t => t.fruitLen, -1, t => `délka plodu ${fmt1(t.fruitLen)} cm`],
  fvol: ["objemu plodu", t => poolVolume(t.fobs)?.m, -1, t => `objem plodu ≈ ${fmt1(poolVolume(t.fobs).m)} cm³`],
  fcol: ["vybarvení plodů", t => colourVal(t)?.m, -1, t => `vybarvení ${SCALES.col.num(colourVal(t).m)}`],
  flent: ["výraznosti lenticel", t => lentVal(t)?.m, -1, t => `lenticely ${SCALES.len.num(lentVal(t).m)}`],
  sugar: ["cukernatosti", t => t.fruitSugar, -1, t => `cukr ${fmt1(t.fruitSugar)} °Bx`],
  ripe: ["doby zrání", t => t.ripe ? t.ripe.from + (t.ripe.to ?? t.ripe.from) / 100 : null, 1, t => `zraje ${t.zr}`],
  last: ["posledního měření", t => t.lastYear, -1, t => `měřeno ${t.lastYear}`],
  upd: ["poslední změny", t => t.rec.updated || null, -1, t => `změněno ${dmy(t.rec.updated)}`],
  threat: ["ohrožení", t => threatRank(t), -1, t => { const T = threatOf(t); return T.level != null ? `ohrožení ${LEVELS[T.level][0]}` : T.hints.length ? "podezření na ohrožení" : "neposouzeno"; }],
  lon: ["polohy (západ → východ)", t => t.has ? t.lon : null, 1],
};
let listLimit = 250;
let sortDir = 1; // 1 = přirozený směr, -1 = obrácený
function sortCmp(k) {
  const [, get, nat] = SORTS[k] || SORTS.inv, d = nat * sortDir;
  return (a, b) => { const x = get(a), y = get(b); if (x == null || y == null) return (x == null) - (y == null);
    return (typeof x === "string" ? x.localeCompare(y, "cs") : x - y) * d || (a.invNum ?? 1e9) - (b.invNum ?? 1e9); };
}
function syncSortUi() {
  const k = $("sort").value, nat = (SORTS[k] || SORTS.inv)[2] * sortDir, str = k === "name" || k === "zone";
  $("sortDir").textContent = nat > 0 ? "↑" : "↓";
  $("sortDir").title = `Obrátit pořadí (teď ${str ? (nat > 0 ? "A → Z" : "Z → A") : nat > 0 ? "od nejmenšího" : "od největšího"})`;
  try { localStorage.setItem("osk-sort", JSON.stringify({ k, d: sortDir })); } catch (e) {}
}
export function renderList() {
  const k = $("sort").value, arr = [...FILT].sort(sortCmp(k)), meta = (SORTS[k] || [])[3], get = (SORTS[k] || SORTS.inv)[1];
  const mode = $("colorBy").value; let lastGrp = null;
  $("list").innerHTML = arr.slice(0, listLimit).map(t => {
    const c = colorOf(t, mode);
    // u řazení podle oblasti nadpisy skupin
    let head = ""; if (k === "zone") { const g = t.zone || OUTSIDE; if (g !== lastGrp) { lastGrp = g; head = `<li class="grp">${esc(g)} <span>${AREAS[g] ? AREAS[g].filter(x => FILT.includes(x)).length : ""}</span></li>`; } }
    const sv = meta && get(t) != null ? `<b class="sv">${esc(meta(t))}</b> · ` : "";
    return `${head}<li data-id="${t.id}" class="${app.sel === t.id ? "active" : ""}${t.archived ? " arch" : ""}">
    <span class="dot" style="background:${c};color:${txtOn(c)}">${esc(t.invLbl.length > 4 ? t.invLbl.replace(/\s/g, "") : t.invLbl)}</span>
    <span style="min-width:0"><div class="nm">${esc(t.short)}${t.sub ? ` <span class="sub">${esc(t.sub)}</span>` : ""}</div><div class="meta">${sv}${t.alt != null ? t.alt + " m n. m." : "výška ?"} · ${obvStr(t)}${t.has ? "" : " · bez GPS"}</div></span>${t.photos.length ? `<span class="cam" title="Počet fotografií">📷 ${t.photos.length}</span>` : ""}</li>`;
  }).join("") +
    (arr.length > listLimit ? `<li class="more" data-more="1">… a dalších ${arr.length - listLimit} – zobrazit vše</li>` : "") + (arr.length ? "" : `<li class="more">Filtru neodpovídá žádný strom.</li>`);
}

/* ======================= ZÁLOŽKY ======================= */
export function showTab(id) {
  app.tab = id;
  document.querySelectorAll(".tab").forEach(x => x.classList.toggle("on", x.dataset.v === id));
  document.querySelectorAll(".view").forEach(x => x.classList.toggle("on", x.id === id));
  if (id === "vMap") setTimeout(() => map.invalidateSize(), 50);
  markFilterScope();
  renderCurrentTab();
}
// karty řízené filtrem (data-f): odznak s počtem; na ostatních kartách je filtr v panelu potlačený s vysvětlením
function markFilterScope() {
  const active = anyActive(), tab = document.querySelector(`.tab[data-v="${app.tab}"]`);
  document.querySelector(".tabs").classList.toggle("fon", active);
  document.querySelectorAll(".tab[data-f] .tbadge").forEach(b => { b.textContent = FILT.length; b.title = `Zobrazeno podle filtru: ${FILT.length} stromů`; });
  const off = active && !tab?.hasAttribute("data-f"); // historie katalogu (z Nastavení) kartu nemá
  document.querySelector(".filters").classList.toggle("foff", !!off);
  const sc = $("fScope"); sc.hidden = !off;
  if (off) sc.textContent = `${tab ? `Karta „${tab.firstChild.textContent.trim()}“` : "Historie"} pracuje s celým katalogem – filtr se tu neuplatňuje.`;
}
export function renderCurrentTab() {
  if (app.tab === "vLoc") { renderLoc(); if (app.zoneSel) renderZone(); } if (app.tab === "vOver") renderOver(); if (app.tab === "vTbl") renderTable();
  if (app.tab === "vOrch") app.hooks.renderOrchards?.(); if (app.tab === "vCheck") app.hooks.renderCheck?.(); if (app.tab === "vField") app.hooks.renderField?.();
  if (app.tab === "vIns") app.hooks.renderInsights?.(); if (app.tab === "vPlan") app.hooks.renderPlan?.(); if (app.tab === "vHist") app.hooks.renderHistory?.();
}

/* ======================= MAPA ======================= */
export let map;
let baseLayer = null, miniMap = null, miniBase = null, reliefLayer = null, markerLayer, selLayer, orchLayer, densLayer;
export function tileLayerFor(ms) {
  const esri = s => L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/${s}/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 19, attribution: "Tiles &copy; Esri" });
  return esri(ms === "aerial" ? "World_Imagery" : "World_Topo_Map");
}
function setBase() {
  const ms = $("mapset").value; if (baseLayer) map.removeLayer(baseLayer); baseLayer = tileLayerFor(ms).addTo(map);
  if (miniMap) { if (miniBase) miniMap.removeLayer(miniBase); miniBase = tileLayerFor(ms).addTo(miniMap); }
}
function radiusOf(t) { if ($("showDens").checked) return 3; if (!$("sizeObv").checked) return 6; if (!t.obv) return 3.5; return 3 + Math.sqrt(t.obv) * 0.55; }
export function drawMarkers() {
  if (!map) return;
  markerLayer.clearLayers(); selLayer.clearLayers(); orchLayer.clearLayers(); densLayer.clearLayers();
  if ($("showDens").checked) drawDense();
  const mode = $("colorBy").value, lbl = $("showLbl").checked && map.getZoom() >= 13.5;
  const o = app.byOrch[$("mapOrch").value];
  const inOrch = o ? new Set(o.genotypes.map(g => g.tree)) : null;
  const arr = FILT.filter(t => t.has).sort((a, b) => (inOrch && mode === "orch" ? (inOrch.has(a.id) - inOrch.has(b.id)) : 0) || radiusOf(b) - radiusOf(a));
  // objem plodu má jen část stromů: body s údajem nahoru, ať je šedé nezakryjí
  const vol = mode === "fvol" ? new Map(arr.map(t => [t.id, poolVolume(t.fobs)?.m])) : null, known = t => vol.get(t.id) != null;
  if (vol) arr.sort((a, b) => known(a) - known(b));
  const hl = app.zoneHl;
  if (hl) arr.sort((a, b) => (a.zone === hl) - (b.zone === hl));
  arr.forEach(t => {
    const dead = t.cat === "zaniklá", dim = (mode === "orch" && inOrch && !inOrch.has(t.id)) || (hl && t.zone !== hl);
    const m = L.circleMarker([t.lat, t.lon], { radius: dim ? 3 : radiusOf(t), color: dead ? "#666" : dim ? "#b9b2a3" : "#2b2a25", weight: dead ? 1.2 : .9, dashArray: dead ? "2 2" : null, fillColor: colorOf(t, mode), fillOpacity: dead ? .45 : dim ? .6 : .9 });
    // popisek se vytváří až při najetí myší (u stovek bodů výrazně zrychlí vykreslení)
    if (lbl) m.bindTooltip(`${esc(t.invLbl)} · ${esc(t.short)}${t.sub ? ` <i>${esc(t.sub)}</i>` : ""}`, { permanent: true, direction: "right", offset: [radiusOf(t) + 2, 0], className: "lbl" });
    else m.once("mouseover", () => { m.bindTooltip(`<b>${esc(t.invLbl)}</b> ${esc(t.short)}${t.sub ? ` <i>${esc(t.sub)}</i>` : ""}<br>${t.alt ?? "?"} m n. m. · ${obvStr(t)}${vol && known(t) ? `<br>objem plodu ≈ ${fmt1(vol.get(t.id))} cm³` : ""}`, { direction: "right", offset: [radiusOf(t) + 2, 0] }).openTooltip(); });
    m.on("click", () => select(t.id));
    m.addTo(markerLayer);
  });
  // vybraná výsadba: domeček a spojnice k matečným stromům
  if (o && o.lat != null) {
    for (const g of o.genotypes) {
      const t = app.byId[g.tree]; if (!t || !t.has) continue;
      const isSel = app.sel === t.id;
      L.polyline([[o.lat, o.lon], [t.lat, t.lon]], { color: isSel ? "#d9481c" : g.color, weight: isSel ? 3 : 1.6, opacity: isSel ? 1 : .75, dashArray: isSel ? null : "4 4", interactive: false }).addTo(orchLayer);
      if (isSel) L.tooltip({ permanent: true, direction: "center", className: "dist-lbl" }).setLatLng([(o.lat + t.lat) / 2, (o.lon + t.lon) / 2]).setContent(fmt1(hav(o, t)) + " km").addTo(orchLayer);
    }
    L.marker([o.lat, o.lon], { icon: L.divIcon({ html: '<div style="font-size:24px;line-height:24px">🏡</div>', className: "", iconSize: [24, 24], iconAnchor: [12, 12] }), zIndexOffset: 1000 })
      .bindTooltip(esc(o.name)).on("click", () => { app.orch = o.id; showTab("vOrch"); }).addTo(orchLayer);
  }
  drawZoneHl();
  const s = app.sel && app.byId[app.sel];
  if (s && s.has) L.circleMarker([s.lat, s.lon], { radius: radiusOf(s) + 4, color: "#d9481c", weight: 3.5, fill: false, interactive: false }).addTo(selLayer);
  drawLegend();
}
// husté oblasti z právě vybraných stromů (filtry platí), zaniklé se nepočítají
let denseLast = [];
// poloha posuvníku obrysu (0–100) → vyhlazení v metrech; 100 = konvexní obal
const smoothM = v => v >= 100 ? 0 : Math.round((v / 99) ** 2 * 2500 / 50) * 50;
const fmtDist = m => m >= 1000 ? fmt1(m / 1000) + " km" : Math.round(m) + " m";
// nastavení z ovládacích prvků (počet stromů, okruh); okraj obrysu roste s okruhem
function densOpt() {
  const minPts = Math.max(3, Math.min(50, parseInt($("densN").value) || DENS.minPts)), eps = +$("densEps").value || DENS.eps, gap = +$("densGap").value || DENS.gap;
  const sm = +$("densSmooth").value;
  return { minPts, eps, gap, pad: eps / 2, convex: sm >= 100, smooth: smoothM(sm) };
}
function drawDense() {
  const A = denseLast = denseAreas(FILT.filter(t => t.has && t.cat !== "zaniklá"), densOpt());
  const ds = A.map(a => a.members.length / Math.max(.01, a.areaKm2)), dMax = Math.max(1, ...ds);
  A.forEach((a, k) => {
    const loc = {}; a.members.forEach(t => loc[t.area] = (loc[t.area] || 0) + 1);
    const top = Object.entries(loc).sort((x, y) => y[1] - x[1]), f = Math.sqrt(ds[k] / dMax);
    const col = `rgb(${Math.round(240 - 70 * f)},${Math.round(150 - 110 * f)},${Math.round(60 - 40 * f)})`;
    const pg = L.polygon(a.shape, { color: col, weight: 2, opacity: .9, fillColor: col, fillOpacity: .12 + .18 * f, dashArray: "5 4" }).addTo(densLayer);
    // oblast katalogu, do které patří většina stromů obrysu → název a stejné údaje jako na kartě v Oblastech
    const zc = {}; a.members.forEach(t => { if (t.zone && t.zone !== OUTSIDE) zc[t.zone] = (zc[t.zone] || 0) + 1; });
    const zt = Object.entries(zc).sort((x, y) => y[1] - x[1])[0], zn = zt && zt[1] >= a.members.length / 2 ? zt[0] : null;
    const tipZ = zn ? (() => { const st = zoneStat(zn); return `<b>${esc(zn)}</b>: ${plural(st.n, "strom", "stromy", "stromů")}${st.km2 != null ? ` · ${fmt1(st.km2)} km² · ${Math.round(st.dens)} stromů/km²` : ""}<br>${esc(st.places.slice(0, 4).map(([n, c]) => `${n} (${c})`).join(", "))}${st.places.length > 4 ? "…" : ""}${a.members.length !== st.live ? `<br><span style="opacity:.75">obrys podle nastavení vrstvy: ${a.members.length} stromů</span>` : ""}<br><i>Kliknutím otevřete detail oblasti</i>`; })()
      : `<b>Hustá oblast: ${plural(a.members.length, "strom", "stromy", "stromů")}</b><br>${fmt1(a.areaKm2)} km² · ${Math.round(ds[k])} stromů/km²${a.nearest != null ? ` · nejbližší oblast ${fmtDist(a.nearest)}` : ""}<br>${esc(top.slice(0, 4).map(([n, c]) => `${n} (${c})`).join(", "))}${top.length > 4 ? "…" : ""}`;
    pg.bindTooltip(tipZ, { sticky: true });
    pg.on("click", () => zn ? openZoneTab(zn) : map.fitBounds(pg.getBounds(), { padding: [30, 30] }));
    L.tooltip({ permanent: true, direction: "center", className: "dens-lbl", interactive: false }).setLatLng(a.center).setContent(`${a.members.length}`).addTo(densLayer);
  });
}
// souhrnné údaje oblasti (stejné na kartě v Oblastech i v bublině na mapě)
function zoneStat(name) {
  const ts = zoneTrees(name), sh = zoneShape(name), live = ts.filter(t => ageClass(t) !== "gone").length;
  return { n: ts.length, live, km2: sh ? sh.areaKm2 : null, dens: sh ? live / sh.areaKm2 : null, places: Object.entries(ts.reduce((m, t) => (m[t.area] = (m[t.area] || 0) + 1, m), {})).sort((x, y) => y[1] - x[1]) };
}
// detail oblasti na kartě Oblasti
export function openZoneTab(name) { app.zoneSel = name; showTab("vLoc"); $("locScroll").scrollTop = 0; }
// zvýraznění oblasti na hlavní mapě: obrys, ostatní stromy šedě, lišta s odkazem zpět na detail
export function showZoneOnMap(name) {
  app.zoneHl = name; showTab("vMap"); drawMarkers();
  const sh = zoneShape(name), pts = zoneTrees(name).filter(t => t.has).map(t => [t.lat, t.lon]);
  setTimeout(() => { const b = sh ? L.polygon(sh.shape).getBounds() : pts.length ? L.latLngBounds(pts) : null; if (b) map.fitBounds(b, { padding: [40, 40] }); }, 80);
}
function drawZoneHl() {
  const hl = app.zoneHl, bar = $("zoneHlBar");
  if (!hl) { bar.hidden = true; return; }
  const sh = zoneShape(hl); if (sh) L.polygon(sh.shape, { color: "#b5541c", weight: 3, dashArray: "6 4", fillColor: "#e08a3c", fillOpacity: .1, interactive: false }).addTo(selLayer);
  const ts = zoneTrees(hl), m = FILT.filter(t => t.zone === hl).length;
  bar.innerHTML = `Oblast <b>${esc(hl)}</b>${anyActive() ? ` · ${m} z ${ts.length} stromů odpovídá filtru` : ` · ${ts.length} stromů`} <button class="btn" id="zoneHlOpen" title="Vrátit se na detail oblasti v kartě Oblasti">← Zpět na detail</button><button class="btn" id="zoneHlOff" title="Zrušit zvýraznění">✕</button>`;
  bar.hidden = false;
  $("zoneHlOpen").onclick = () => openZoneTab(hl);
  $("zoneHlOff").onclick = () => { app.zoneHl = null; drawMarkers(); };
}
function drawLegend() {
  const mode = $("colorBy").value; let h = "";
  const grad = (st, a, b, t) => `<b>${t}</b><div class="grad" style="background:linear-gradient(90deg,${[0, .25, .5, .75, 1].map(f => ramp(st, f)).join(",")})"></div><div style="display:flex;justify-content:space-between"><span>${a}</span><span>${b}</span></div>`;
  if (mode === "obv") h = grad(R_OBV, "0 cm", OBV_MAX + "+ cm", "Obvod kmene");
  if (mode === "alt") h = grad(R_ALT, ALT_MIN + " m", ALT_MAX + " m", "Nadmořská výška");
  if (mode === "fvol") h = grad(R_VOL, `do ${VOL_MIN} cm³`, `${VOL_MAX}+ cm³`, "Objem plodu (odhad)") + `<div class="muted">údaj má ${FILT.filter(t => poolVolume(t.fobs)).length} z ${FILT.length} stromů</div>`;
  if (F_SCALE[mode]) { const S = SCALES[F_SCALE[mode]]; h = grad(S.ramp, S.ticks[0][1], S.ticks.at(-1)[1], mode === "fcol" ? "Vybarvení plodů (0–10)" : "Výraznost lenticel (0–10)") + `<div class="muted">údaj má ${FILT.filter(S.val).length} z ${FILT.length} stromů${catLeft() ? ", další se počítají z fotek" : ""}</div>`; }
  if (mode === "year") h = grad(R_YEAR, Y_MIN, Y_MAX, "Rok posledního měření");
  const cnt = fn => { const c = {}; FILT.forEach(t => { const k = fn(t); c[k] = (c[k] || 0) + 1; }); return c; };
  if (mode === "typ") { const c = cnt(t => t.tg); h = "<b>Typ stanoviště</b>" + TYP_GROUPS.map(([k, l, col]) => `<div class="row"><span class="sw" style="background:${col}"></span>${l} <span class="muted">(${c[k] || 0})</span></div>`).join(""); }
  if (mode === "cat") { const c = cnt(t => t.cat); h = "<b>Kategorie</b>" + CATS.map(([k, l, col]) => `<div class="row"><span class="sw" style="background:${col}"></span>${l} <span class="muted">(${c[k] || 0})</span></div>`).join(""); }
  if (mode === "threat") { const c = cnt(t => priorityOf(t) ? threatOf(t).level ?? "none" : "x"), s = FILT.filter(t => priorityOf(t) && threatOf(t).hints.length).length;
    h = "<b>Ohrožení</b>" + [["none", ...UNRATED], ...LEVELS.map((l, i) => [i, ...l])].map(([k, l, col]) => `<div class="row"><span class="sw" style="background:${col}"></span>${l} <span class="muted">(${c[k] || 0})</span></div>`).join("") + (s ? `<div class="muted">podezření na ohrožení: ${s}</div>` : ""); }
  if (mode === "score") { const sc = FILT.map(t => scoreOf(t)?.score).filter(v => v != null);
    h = grad(R_SCORE, "0", "100", "Úplnost údajů") + `<div class="muted">body podle standardů katalogu${sc.length ? ` · průměr ${Math.round(sc.reduce((a, b) => a + b, 0) / sc.length)}` : ""}</div>`; }
  if (mode === "orch") { const o = app.byOrch[$("mapOrch").value]; h = o ? `<b>Genotypy – ${esc(o.name)}</b><div class="muted">barvy jako v plánu výsadby, ostatní stromy šedě</div>` : `<b>Genotyp ve výsadbě</b><div class="muted">Vyberte výsadbu v nabídce „Výsadba“.</div>`; }
  if (!["typ", "cat", "orch", "threat"].includes(mode)) h += `<div class="row muted"><span class="sw" style="background:${NODATA}"></span>bez údaje</div>`;
  if ($("sizeObv").checked && mode !== "orch" && !$("showDens").checked) h += `<div class="muted" style="margin-top:4px">velikost bodu = obvod kmene</div>`;
  if ($("showDens").checked) h += `<div style="margin-top:6px"><b>Husté oblasti</b>: ${denseLast.length} <span class="muted">(${denseLast.reduce((s, a) => s + a.members.length, 0)} stromů; aspoň ${densOpt().minPts} stromů v okruhu ${densOpt().eps} m${densOpt().gap > densOpt().eps ? `, oblasti bližší než ${densOpt().gap} m sloučené` : ""}${denseLast.length > 1 ? `; nejmenší odstup ${fmtDist(Math.min(...denseLast.map(a => a.nearest)))}` : ""}; číslo = počet stromů, sytější = hustší; stromy jako malé body)</span></div>`;
  h += `<div class="row muted"><span class="sw" style="background:#ddd;border-style:dashed"></span>zaniklý / nenalezený strom</div>`;
  if ($("mapOrch").value) h += `<div class="row"><span style="font-size:14px">🏡</span> výsadba a spojnice k matečným stromům</div>`;
  const nog = FILT.filter(t => !t.has).length; if (nog) h += `<div class="muted" style="margin-top:3px">${nog} vybraných stromů bez GPS</div>`;
  $("legend").innerHTML = h;
}
function fitFiltered() {
  const pts = FILT.filter(t => t.has).map(t => [t.lat, t.lon]); if (!pts.length || !map) return;
  if (pts.length === 1) map.setView(pts[0], 15); else map.fitBounds(pts, { padding: [40, 40], maxZoom: 16 });
}
// výběr bodu v mapě (pro nový strom / změnu polohy)
export function pickOnMap() {
  return new Promise(res => {
    showTab("vMap");
    $("pickBar").classList.add("on"); $("map").classList.add("picking");
    const done = v => { $("pickBar").classList.remove("on"); $("map").classList.remove("picking"); map.off("click", onClick); $("pickCancel").onclick = null; res(v); };
    const onClick = e => done({ lat: +e.latlng.lat.toFixed(7), lon: +e.latlng.lng.toFixed(7) });
    map.on("click", onClick); $("pickCancel").onclick = () => done(null);
  });
}

/* ======================= TOOLTIP (grafy) ======================= */
function initTip() {
  const tip = $("tip");
  document.addEventListener("mousemove", e => {
    const el = e.target.closest && e.target.closest("[data-tip]"); if (!el) { tip.style.display = "none"; return; }
    tip.innerHTML = el.dataset.tip; tip.style.display = "block"; const w = tip.offsetWidth; tip.style.left = Math.min(window.innerWidth - w - 8, e.clientX + 12) + "px"; tip.style.top = (e.clientY + 14) + "px";
  });
  document.addEventListener("click", e => {
    const el = e.target.closest && e.target.closest("[data-sel],[data-area]"); if (!el || !el.closest(".charts")) return;
    if (el.dataset.sel) select(el.dataset.sel, { fly: false }); else if (el.dataset.area) openZoneTab(el.dataset.area);
  });
}

/* ======================= LOKALITY ======================= */
function renderLoc() {
  // lokality s jediným stromem v katalogu se jako karty nezobrazují (počítá se celý katalog, ne filtr)
  // husté oblasti (+ stromy mimo ně jako poslední karta)
  // vždy všechny oblasti; při filtru počet vybraných / všech, oblasti bez shody šedě
  const act = anyActive(), inF = new Set(FILT.map(t => t.id));
  const groups = {}; app.trees.filter(t => !t.archived || inF.has(t.id)).forEach(t => (groups[t.zone] = groups[t.zone] || []).push(t));
  const L_ = Object.entries(groups).map(([a, ts]) => {
    const al = ts.map(t => t.alt).filter(v => v != null), ob = ts.map(t => t.obv).filter(Boolean), g = ts.filter(t => t.has);
    return { a, ts, n: ts.length, amin: al.length ? Math.min(...al) : null, amax: al.length ? Math.max(...al) : null, omax: ob.length ? Math.max(...ob) : 0, ob, lon: g.length ? g.reduce((s, t) => s + t.lon, 0) / g.length : 99, cv: ts.filter(t => t.sub && /^\p{Lu}/u.test(t.sub)).map(t => t.sub),
      places: Object.entries(ts.reduce((m, t) => (m[t.area] = (m[t.area] || 0) + 1, m), {})).sort((x, y) => y[1] - x[1]), m: ts.filter(t => inF.has(t.id)).length,
      vol: ts.filter(t => !t.archived).map(t => poolVolume(t.fobs)?.m).filter(v => v != null).sort((x, y) => x - y) };
  });
  const s = $("locSort").value;
  const out = L_.findIndex(l => l.a === OUTSIDE), outL = out >= 0 ? L_.splice(out, 1)[0] : null;
  L_.sort({ n: (a, b) => (act ? b.m - a.m : 0) || b.n - a.n || a.a.localeCompare(b.a, "cs"), name: (a, b) => a.a.localeCompare(b.a, "cs"), obv: (a, b) => b.omax - a.omax, alt: (a, b) => (b.amax ?? 0) - (a.amax ?? 0), lon: (a, b) => a.lon - b.lon }[s]);
  if (outL) L_.push(outL);
  $("locGrid").innerHTML = L_.map(l => {
    // proužek obvodů: při filtru barevně jen vybrané stromy, ostatní šedě
    const W = 226, H = 16, ticks = l.ts.filter(t => t.obv).sort((a, b) => inF.has(a.id) - inF.has(b.id)).map(t => { const on = !act || inF.has(t.id); return `<rect x="${Math.min(W - 2, t.obv / 400 * W).toFixed(1)}" y="2" width="2" height="${H - 4}" rx="1" fill="${on ? ramp(R_OBV, t.obv / OBV_MAX) : "#d8d2c4"}" stroke="${on ? "#2b2a25" : "none"}" stroke-width=".3"/>`; }).join("");
    return `<div class="loc${l.a === OUTSIDE ? " out" : ""}${act && !l.m ? " none" : ""}" data-a="${esc(l.a)}" title="${act ? `${l.m} z ${l.n} stromů odpovídá filtru` : ""}"><h5>${esc(l.a)}<span>${act ? `<b>${l.m}</b>/${l.n}` : l.n}</span></h5>
    <div class="lp">${l.a === OUTSIDE ? `${l.places.length} míst · stromy, které do žádné husté oblasti nepatří` : esc(l.places.slice(0, 6).map(([p, n]) => `${p} ${n}`).join(" · ")) + (l.places.length > 6 ? " …" : "")}</div>
    ${l.a !== OUTSIDE ? (() => { const st = zoneStat(l.a); return st.km2 != null ? `<div class="lm">${fmt1(st.km2)} km² · ${Math.round(st.dens)} stromů/km²</div>` : ""; })() : ""}
    <div class="lm">${l.amin != null ? (l.amin === l.amax ? l.amin : l.amin + "–" + l.amax) + " m n. m." : "výška neuvedena"} · největší ${l.omax ? Math.round(l.omax) + " cm" : "—"}</div>
    ${l.vol.length >= 3 ? `<div class="lm" title="Medián odhadu objemu plodu u ${l.vol.length} stromů oblasti, které ho mají">plod ≈ ${fmt1((l.vol[(l.vol.length - 1) >> 1] + l.vol[l.vol.length >> 1]) / 2)} cm³ <span class="muted">(${l.vol.length} stromů)</span></div>` : ""}
    <svg width="${W}" height="${H}"><rect x="0" y="0" width="${W}" height="${H}" rx="3" fill="#f1ece0"/>${ticks}</svg>
    ${l.cv.length ? `<div class="cvs">${[...new Set(l.cv)].slice(0, 8).map(c => `<i>${esc(c)}</i>`).join("")}${l.cv.length > 8 ? `<i>+${l.cv.length - 8}</i>` : ""}</div>` : ""}</div>`;
  }).join("") || `<p class="muted">Žádné oblasti.</p>`;
}

/* ======================= PŘEHLED ======================= */
// podzáložky (pamatují se): sum, trees a fruit = části profilu (profile.js, data-pane), rel = souvislosti údajů (relate.js)
const PANES = ["sum", "trees", "fruit", "rel"]; let pane = (() => { try { const p = localStorage.getItem("oskeruse.over"); return PANES.includes(p) ? p : "sum"; } catch { return "sum"; } })();
function setPane(p) { pane = p; try { localStorage.setItem("oskeruse.over", p); } catch {} renderOver(); $("overWrap").scrollTop = 0; }
let overCmp = ""; // klíč srovnání (viz profile.js): "" = celý katalog, "s:…" uložený filtr, "z:…" oblast
function renderOver() {
  $("overWrap").dataset.pane = pane; $("ovTabs").querySelectorAll("button").forEach(b => { b.classList.toggle("on", b.dataset.pane === pane); b.setAttribute("aria-current", b.dataset.pane === pane); });
  renderRel(); if (pane === "rel") return;
  const act = anyActive(); if (!cmpValid(overCmp, { filter: false })) overCmp = "";
  const A = act ? { ts: FILT, name: "výběr filtrem" } : { ts: allTrees(), name: "celý katalog" }, B = act ? cmpGroup(overCmp) : null;
  renderProfile($("overProfile"), A, B, { zones: true, noun: "Výběr", indOpen: true,
    note: !act ? "Všechny evidované stromy. Po nastavení filtru se tu zobrazí srovnání s celým katalogem, uloženým filtrem nebo hustou oblastí." : `Výběr filtrem vlevo (${FILT.length} stromů) ve srovnání s: ${esc(B.name)} (${B.ts.length} stromů).`,
    cmp: act ? cmpSelect("overCmpSel", overCmp, { filter: false }) : "" });
  $("overCmpSel")?.addEventListener("change", e => { overCmp = e.target.value; renderOver(); });
}
// souvislost dvou údajů: vždy z právě platných stromů a filtru, počítá se jen zobrazená
function renderRel() { if (pane === "rel") { const act = anyActive(); renderRelate(act ? FILT : allTrees(), act); } else $("insRel").replaceChildren(); }

/* ======================= TABULKA ======================= */
let tblMain = null;
function renderTable() { tblMain.render(); }
const threatCsv = t => { const p = priorityOf(t); if (!p) return ["", "", "", "", ""]; const T = threatOf(t), l = x => x ? x.level : "";
  return [T.level ?? "", l(T.parts.health), l(T.parts.ext), Object.values(T.parts).filter(Boolean).map(x => causesText(x.causes)).filter(Boolean).join(", "), T.due ? "ano" : "ne"]; };
function exportCSV() {
  const rows = [["inv_c", "nazev", "lokalita", "lat", "lon", "presnost_gps_m", "nadm_vyska_m", "vyska_stromu_m", "nasazeni_koruny_m", "typ", "polykormon", "obvod_posledni", "obvod_ekviv_cm", "rok_mereni", "prirustek_cm_rok", "vsechna_mereni", "mereni_json", "doba_zrani", "zrani_od", "zrani_do", "kategorie", "pocet_fotek", "poznamka", "id", "ohrozeni", "zdravotni_stav", "vnejsi_rizika", "priciny_ohrozeni", "ohrozeni_k_overeni", "kategorie_plodu", "kategorie_plodu_jistota", "vybarveni_0_10", "vybarveni_sd", "vybarveni_plodu", "lenticely_0_10", "lenticely_sd", "lenticely_plodu", "kategorie_velikosti", "velikost_podle"]];
  [...FILT].sort((a, b) => (a.invNum ?? Infinity) - (b.invNum ?? Infinity) || 0).forEach(t => rows.push([t.invLbl, t.name, t.area, t.lat ?? "", t.lon ?? "", t.acc ?? "", t.altTxt || t.alt || "", t.h ?? "", t.kor ?? "", t.typ || "", t.poly == null ? "" : t.poly ? "ano" : "ne", t.obvTxt || "", t.obv ? Math.round(t.obv) : "", t.obvYear || "", t.growth != null ? t.growth.toFixed(2) : "",
    t.meas.map(m => `${m.year || "?"}: ${circText(m)}${m.author ? " (" + m.author + ")" : ""}`).join(" | "), JSON.stringify(t.meas.map(m => ({ rok: m.year ?? null, kmeny: m.stems || [], ekv: m.eq ?? null, ...(m.members ? { stromy: m.members } : {}), ...(m.sprouts ? { vymladky: m.sprouts } : {}), ...(m.bound ? { mez: m.bound } : {}), ...(m.approx ? { odhad: true } : {}) }))), t.zr || "", t.ripe ? ripeLabel({ from: t.ripe.from }) : "", t.ripe ? ripeLabel({ from: t.ripe.to ?? t.ripe.from }) : "", t.st.join(", "), t.photos.length, t.note || "", t.id, ...threatCsv(t), catName(t) || "", catName(t) ? fruitCat(t).conf.toFixed(2) : "", ...Object.values(SCALES).flatMap(S => { const c = S.val(t); return c ? [S.num(c.m), c.sd == null ? "" : S.num(c.sd), c.n] : ["", "", ""]; }), t.sizeCat?.cat || "", t.sizeCat ? t.sizeCat.by === "weight" ? "hmotnost" : "objem" : ""]));
  const csv = "﻿" + rows.map(r => r.map(v => /[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(";")).join("\n");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = "katalog-oskerusi.csv"; a.click();
}

/* ======================= STANOVIŠTĚ ======================= */
const siteMem = {}, siteBusy = {};
function siteFor(t) { const s = t.rec.site; return siteMem[siteKey(t)] || (s && s.key === siteKey(t) ? s : null); }
async function ensureSite(t, force) {
  if (!t.has) return;
  const key = siteKey(t); if (siteBusy[key]) return;
  let cur = siteFor(t);
  // klima z Open-Meteo často selže jen dočasně (limit požadavků) – zkusí se znovu samo, nejdřív po 10 minutách
  const climRetry = cur && cur.clim && cur.clim.err && (!cur.at || Date.now() - Date.parse(cur.at) > 6e5);
  if (cur && !force && !climRetry && (cur.at || SITE_PARTS.every(p => cur[p] && !cur[p].err))) return; // už zjištěno (ostatní chyby jen na vyžádání)
  if (!navigator.onLine) return;
  cur = { ...(cur || {}) };
  if (force) SITE_PARTS.forEach(p => { if (cur[p] && cur[p].err) delete cur[p]; });
  else if (climRetry) delete cur.clim;
  siteBusy[key] = 1; renderSiteBlocks(t);
  const S = await fetchSite(t, cur, (p, v, S) => { siteMem[key] = { ...S }; if (app.sel === t.id) renderSiteBlocks(app.byId[t.id] || t); });
  delete siteBusy[key];
  const site = { key, at: new Date().toISOString(), ...S };
  siteMem[key] = site;
  if (!app.readOnly) {
    // uloží se na pozadí; detail se nepřekresluje celý (aby se neztratil rozepsaný formulář), jen bloky stanoviště
    // chybí-li nadmořská výška, doplní se z modelu terénu
    let filledAlt = false;
    try {
      await app.repo.update("tree", t.id, r => { const p = { site }; if (r.alt == null && !r.altText && S.terr && !S.terr.err) { p.alt = Math.round(S.terr.elev); filledAlt = true; } return p; }, app.user);
      delete siteMem[key]; app.hooks.dataChanged?.(new Set([t.id]), { keepDetail: !filledAlt });
      if (filledAlt) toast("Nadmořská výška doplněna z modelu terénu DMR 5G.");
    }
    catch (e) { console.warn("uložení stanovištních údajů", e); }
  }
  if (app.sel === t.id) renderSiteBlocks(app.byId[t.id] || t);
}
const ASP8 = ["S", "SV", "V", "JV", "J", "JZ", "Z", "SZ"], ASP8L = ["sever", "severovýchod", "východ", "jihovýchod", "jih", "jihozápad", "západ", "severozápad"];
export function aspName(r, long) { if (!r) return "—"; if (r.slope < 2) return "rovina"; const k = Math.round(r.aspect / 45) % 8; return long ? ASP8L[k] : ASP8[k]; }
export function aspectColor(a) { return `hsl(${Math.round((a + 200) % 360)},62%,52%)`; }
function compassSVG(r, size) {
  const c = size / 2, R = c - 14; let s = `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${c}" cy="${c}" r="${R}" fill="#f7f2e6" stroke="#d8d0bd"/>`;
  ASP8.forEach((l, k) => { if (k % 2) return; const a = k * Math.PI / 4; s += `<text x="${c + Math.sin(a) * (R + 8)}" y="${c - Math.cos(a) * (R + 8) + 3.5}" text-anchor="middle" font-size="10" font-weight="700" fill="#6f6a5e">${l}</text>`; });
  if (r && r.slope >= 2) { const a = r.aspect * Math.PI / 180, L_ = R * Math.min(1, .35 + r.slope / 25 * .65), x = c + Math.sin(a) * L_, y = c - Math.cos(a) * L_; s += `<line x1="${c}" y1="${c}" x2="${x}" y2="${y}" stroke="${aspectColor(r.aspect)}" stroke-width="4" stroke-linecap="round"/><circle cx="${x}" cy="${y}" r="5" fill="${aspectColor(r.aspect)}" stroke="#333"/>`; }
  return s + `<circle cx="${c}" cy="${c}" r="3" fill="#333"/></svg>`;
}
function horizonSVG(h, size) {
  const c = size / 2, R = c - 14, maxA = 20, rr = a => R * (1 - Math.min(maxA, Math.max(0, a)) / maxA);
  let s = `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${c}" cy="${c}" r="${R}" fill="#eaf2fb" stroke="#d8d0bd"/>`;
  [5, 10, 15].forEach(a => s += `<circle cx="${c}" cy="${c}" r="${rr(a)}" fill="none" stroke="#d9e3ee" stroke-dasharray="2 2"/>`);
  const pts = HOR_AZ.map(az => { const a = az * Math.PI / 180, r = rr(h.ang[az] ?? 0); return [c + Math.sin(a) * r, c - Math.cos(a) * r]; });
  s += `<path d="M${c - R},${c}A${R},${R} 0 1,0 ${c + R},${c}A${R},${R} 0 1,0 ${c - R},${c}Z M${pts.map(p => p.join(",")).join(" L")}Z" fill="#8a7a5c" fill-opacity=".55" fill-rule="evenodd"/>`;
  ["S", "V", "J", "Z"].forEach((l, k) => { const a = k * Math.PI / 2; s += `<text x="${c + Math.sin(a) * (R + 8)}" y="${c - Math.cos(a) * (R + 8) + 3.5}" text-anchor="middle" font-size="10" font-weight="700" fill="#6f6a5e">${l}</text>`; });
  return s + `</svg>`;
}
function doyStr(n) { const d = new Date(Date.UTC(2021, 0, 1) + (Math.round(n) - 1) * 864e5); return d.getUTCDate() + ". " + (d.getUTCMonth() + 1) + "."; }
const riskBadge = r => r ? `<span class="risk ${r.k}">${r.label}</span>` : "—";
function renderSiteBlocks(t) {
  if (!$("blkTerr")) return;
  const S = siteFor(t) || {}, busy = !!siteBusy[siteKey(t)], anyErr = SITE_PARTS.some(p => S[p] && S[p].err), missing = SITE_PARTS.some(p => !S[p]);
  const LOADING = busy ? `<span class="muted" style="font-size:12.5px">Načítám…</span>` : `<span class="muted" style="font-size:12.5px">${navigator.onLine ? "Nezjištěno." : "Nezjištěno – zařízení je offline."}</span>`;
  const errMsg = (x, what) => `<span class="muted" style="font-size:12.5px">${what} se nepodařilo načíst${x && x.err ? " (" + esc(x.err) + ")" : ""}.</span>`;
  const r = S.terr, h = S.hor, g = S.geo, so = S.soil, b = S.bpej, c = S.clim, k = S.kat;
  $("blkTerr").innerHTML = !r ? LOADING : r.err ? errMsg(r, "Terén DMR 5G") : `<div class="compass">${compassSVG(r, 92)}<dl class="kv" style="flex:1">
    <dt>Sklon</dt><dd>${fmt1(r.slope)}°</dd><dt>Expozice</dt><dd>${aspName(r, true)}${r.slope >= 2 ? ` <span class="muted">${Math.round(r.aspect)}°</span>` : ""}</dd>
    <dt>Poloha</dt><dd>${r.pos}</dd><dt>Oslunění</dt><dd>${Math.round(r.sun)} % <span class="muted">roviny</span></dd><dt>Výška DMR</dt><dd>${fmt1(r.elev)} m <span class="muted">(evidence ${t.alt ?? "?"} m)</span></dd></dl></div>
    <div class="hint">Oslunění = intenzita přímého slunce v poledne o rovnodennosti vůči vodorovné ploše. Poloha v reliéfu z rozdílu výšky oproti okolí ve vzdálenosti 150 m.</div>`;
  const sunW = 90 - t.lat - 23.44;
  $("blkHor").innerHTML = !h ? (r && r.err ? errMsg(r, "Horizont (chybí terén)") : LOADING) : h.err ? errMsg(h, "Horizont") : `<div class="compass">${horizonSVG(h, 92)}<dl class="kv" style="flex:1">
    <dt>Otevřenost</dt><dd>${Math.round(h.svf * 100)} % oblohy</dd><dt>Horizont J</dt><dd>${fmt1(Math.max(0, h.south))}° <span class="muted">(JV–J–JZ)</span></dd>
    <dt>Zimní slunce</dt><dd>${h.south > sunW ? `<span style="color:#a23b1b">v prosinci zakryto</span>` : "v prosinci nezakryto"} <span class="muted">(v poledne ${fmt1(sunW)}°)</span></dd></dl></div>
    <div class="hint">Hnědá plocha = terén nad obzorem v 8 směrech (do 2 km). Okraj kruhu = 0°, střed = 20°.</div>`;
  const bp = !b ? LOADING : b.err ? `<span class="muted">nezjištěno – ${esc(b.err)}; BPEJ najdete u parcely v Nahlížení do KN</span>` : b.none ? `<span class="muted">bez BPEJ (nezemědělská půda – les, ostatní plocha, intravilán)</span>` : `${b.kod}${b.alt && b.alt.length ? ` <span class="muted">(na hranici s ${b.alt.join(", ")})</span>` : ""}`;
  $("blkSoil").innerHTML = `<dl class="kv"><dt>BPEJ</dt><dd>${bp}</dd>
    ${b && b.kod ? `<dt>Klim. region</dt><dd>${b.kr} – ${b.krTxt}</dd><dt>Sklon/expozice</dt><dd>${b.seTxt}</dd><dt>HPJ</dt><dd>${b.hpj} <span class="muted">(hlavní půdní jednotka)</span></dd>` : ""}
    <dt>Půdní typ</dt><dd>${!so ? LOADING : so.err ? `<span class="muted">nezjištěno (${esc(so.err)})</span>` : `${esc(so.typ || "—")}${so.wrb ? ` <span class="muted">(${esc(so.wrb)})</span>` : ""}`}</dd>
    ${so && !so.err && so.dopr ? `<dt>Doprovodný</dt><dd>${esc(so.dopr)}</dd>` : ""}${so && !so.err && so.substrat ? `<dt>Substrát</dt><dd>${esc(so.substrat)}</dd>` : ""}
    <dt>Hornina</dt><dd>${!g ? LOADING : g.err ? `<span class="muted">nezjištěno (${esc(g.err)})</span>` : esc(g.hornina || "—")}</dd>
    ${g && !g.err && g.geneze ? `<dt>Geneze</dt><dd>${esc(g.geneze)}</dd>` : ""}${g && !g.err ? `<dt>Stáří</dt><dd>${esc([g.utvar, g.oddeleni].filter(Boolean).join(", ").toLowerCase() || "—")}</dd>` : ""}
  </dl><div class="hint">Zdroje: ČGS – geologická a půdní mapa 1 : 50 000; BPEJ z LPIS (Ministerstvo zemědělství).</div>`;
  $("blkClim").innerHTML = !c ? LOADING : c.err ? errMsg(c, "Klimatická data") : `<dl class="kv">
    <dt>Srážky</dt><dd>${c.precip != null ? Math.round(c.precip) + " mm/rok" : "—"}</dd>
    <dt>Mráz po 20. 4.</dt><dd>${c.prob != null ? Math.round(c.prob * 100) + " % let" : "—"} <span class="muted">(Tmin ≤ −1 °C)</span></dd>
    ${c.lateN != null ? `<dt>Dnů s mrazem</dt><dd>${fmt1(c.lateN)} <span class="muted">ročně mezi 20. 4. a 31. 5.</span></dd>` : ""}
    <dt>Posl. jarní mráz</dt><dd>${c.last ? "průměrně " + doyStr(c.last) : "—"}</dd><dt>Riziko pozdních mrazů</dt><dd>${riskBadge(S.risk)}</dd></dl>
    ${S.risk ? `<div class="hint">${S.risk.why.join("; ")}.</div>` : ""}
    <div class="hint">Reanalýza ERA5/ERA5-Land přes Open-Meteo, rozlišení zhruba 9–25 km, teplota přepočtena na výšku ${c.elev} m. Berte jako orientační srovnání mezi stromy.</div>`;
  $("blkKat").innerHTML = !k ? LOADING : k.err ? errMsg(k, "Katastr (RÚIAN)") : `<dl class="kv"><dt>Kat. území</dt><dd>${esc(k.ku || "—")} <span class="muted">(${k.kuKod})</span></dd>
    <dt>Parcela</dt><dd>${esc(k.cislo)} · <a href="https://nahlizenidokn.cuzk.gov.cz/ZobrazObjekt.aspx?typ=parcela&id=${k.id}" target="_blank" rel="noopener" style="color:var(--accent)">Nahlížení do KN ↗</a></dd>
    <dt>Druh pozemku</dt><dd>${esc(k.druh)}</dd><dt>Výměra</dt><dd>${k.vymera != null ? Math.round(k.vymera).toLocaleString("cs-CZ") + " m²" : "—"}</dd></dl>
    <div class="hint">Parcela podle GPS bodu stromu – u hranic pozemků ověřte v katastrální mapě.</div>`;
  const rb = $("siteRetry"); if (rb) { rb.style.display = !busy && (anyErr || missing) ? "inline-block" : "none"; rb.textContent = missing && !anyErr ? "Zjistit stanovištní údaje" : "Načíst chybějící údaje znovu"; }
  const si = $("siteInfo"); if (si) si.textContent = S.at ? `Zjištěno ${new Date(S.at).toLocaleDateString("cs-CZ")} a uloženo v katalogu.` : "";
}

/* ======================= DETAIL ======================= */
const ST_LBL = Object.fromEntries(STATUS);
let dTab = (() => { try { return localStorage.getItem("osk-dtab") || "p"; } catch { return "p"; } })(); // záložka detailu (pamatuje se)
// změnily se jiné stromy: v otevřeném detailu se obnoví jen srovnání s katalogem (percentily, rozpětí), zbytek zůstane, jak je
export function refreshCompare() {
  const t = app.byId[app.sel]; if (!t || !$("fsize")) return; const s = fruitSummary(t); $("fsize").innerHTML = s.size; $("fsugar").innerHTML = s.sugar; if ($("fcol")) $("fcol").innerHTML = scalesHtml(t);
}
export function renderDetail() {
  const el = $("detail");
  if (miniMap) { miniMap.remove(); miniMap = null; miniBase = null; }
  const t = app.byId[app.sel]; if (!t) { el.innerHTML = '<div class="empty">Vyberte strom v seznamu, na mapě nebo v tabulce.</div>'; el.classList.remove("mob"); return; }
  const c = colorOf(t), lo = Math.floor(ALT_MIN / 50) * 50, hi = Math.ceil(ALT_MAX / 50) * 50, f = a => ((a - lo) / (hi - lo) * 100).toFixed(1) + "%";
  const GEO = app.trees.filter(o => o.has && !o.archived);
  const near = t.has ? GEO.filter(o => o.id !== t.id).map(o => ({ o, d: hav(t, o) })).sort((a, b) => a.d - b.d).slice(0, 6) : [];
  const same = (AREAS[t.zone] || []).length;
  const inOrch = app.orchards.filter(o => !o.archived).map(o => ({ o, pos: o.rows.flatMap(r => r.positions.map((p, i) => ({ code: r.id + i, ...p }))).filter(p => p.tree === t.id), g: o.genotypes.find(g => g.tree === t.id) })).filter(x => x.pos.length || x.g);
  const ro = app.readOnly;
  // hlavička se souhrnem (vždy vidět), pod ní záložky Přehled · Měření · Fotky · Místo (lepí se nahoru)
  const zoneLink = t.zone && t.zone !== OUTSIDE ? `<a href="#" data-area="${esc(t.zone)}">${esc(t.zone)}</a> <span class="muted">(${plural(same, "strom", "stromy", "stromů")})</span>` : `<span class="muted">${OUTSIDE}</span>`;
  const facts1 = [t.typ ? `<span title="${esc(t.hab?.full || "")}">${esc(t.typ)}</span>` : "", t.alt != null ? `${esc(String(t.altTxt || t.alt))} m n. m.` : "", zoneLink].filter(Boolean).join(" · ");
  const facts2 = [t.obv ? `obvod <b>${esc(obvStr(t))}</b>${t.obvYear ? ` <span class="muted">(${t.obvYear})</span>` : ""}` : `<span class="muted">${youngBare(t) ? YOUNG_TXT : "obvod neměřen"}</span>`, t.zr ? `zrání ${esc(t.zr)}` : "", t.photos.length ? `${t.photos.length} foto` : ""].filter(Boolean).join(" · ");
  const doubt = existDoubt(t), nMeas = obsTotal(t);
  const tabs = [["p", "Přehled", ""], ["m", "Měření", nMeas], ["f", "Fotky", t.photos.length], ...(t.has ? [["s", "Místo", ""]] : [])];
  if (!tabs.some(x => x[0] === dTab)) dTab = "p";
  const pane = (k, html) => `<div class="dpane" data-pane="${k}"${dTab === k ? "" : " hidden"}>${html}</div>`;
  const hero = mainPhotoOf(t.rec), rest = t.photos.filter(x => x !== hero).slice(-4).reverse(); // vedle hlavní fotky čtyři nejnovější
  const strip = t.photos.length ? `<section class="dstrip">${hero ? `<button class="hero${hero.h > hero.w ? " tall" : ""}" data-ph="${hero.id}"><img data-photo="${esc(hero.file)}" alt="strom" loading="lazy"></button>` : ""}
      <div class="thumbs">${rest.map(x => `<button data-ph="${x.id}"><img data-photo="${esc(x.thumb || x.file)}" alt="" loading="lazy"></button>`).join("")}<button class="more" data-goto="f">${t.photos.length > rest.length + (hero ? 1 : 0) ? `všech ${t.photos.length} →` : "Fotky →"}</button></div></section>`
    : `<section class="dstrip none"><span class="muted">Zatím žádné fotografie.</span> ${ro ? "" : `<a href="#" data-goto="f">Přidat fotky →</a>`}</section>`;
  el.innerHTML = `
   <div class="hd"><span class="dot" style="background:${c};color:${txtOn(c)}">${esc(t.invLbl)}</span>
     <div style="flex:1;min-width:0"><h2>${esc(t.short)}</h2>${t.sub ? `<div class="full sub">${esc(t.sub)}</div>` : ""}</div>
     ${scoreRing(t)}<button class="btn" id="dClose" title="Zavřít">✕</button></div>
   <div class="dsum"><div class="dfacts">${facts1}</div><div class="dfacts">${facts2}</div>
     ${threatChips(t)}${t.archived || t.st.length ? `<div class="chips" style="margin-top:6px">${t.archived ? `<span class="chip st-zaniklá">vyřazený z evidence</span>` : ""}${t.st.map(s => `<span class="chip st-${s}">${ST_LBL[s] || esc(s)}</span>`).join("")}</div>` : ""}
     <div class="hd-actions">${ro ? "" : `<button class="btn sm" id="dEdit">✎ Upravit</button>`}${t.has ? `<button class="btn sm" id="dOnMap">Na mapě</button>` : ""}${!ro && t.has && !t.visit && !t.archived && !t.st.includes("zaniklá") ? `<button class="btn sm" id="dVisit" title="Přidat na společný seznam, který vidí i telefony">+ K návštěvě</button>` : ""}</div>
     ${t.visit ? `<div class="dvisit" id="dVis">${visitHTML(t)}</div>` : ""}</div>
   ${t.note ? `<div class="note dnote${doubt ? " warn" : ""}" title="Kliknutím zobrazíte celou poznámku">${doubt ? "⚠ " : ""}${esc(t.note)}</div>` : ""}
   <nav class="dtabs">${tabs.map(([k, l, n]) => `<button data-dtab="${k}" class="${dTab === k ? "on" : ""}">${l}${n ? ` <span>${n}</span>` : ""}</button>`).join("")}</nav>
   ${pane("p", `${strip}
   <section><h4>Strom</h4><dl class="kv">
     <dt>GPS</dt><dd>${t.has ? `<span class="copy" title="Kliknutím zkopírujete" data-copy="${t.lat}, ${t.lon}">${fmtGPS(t)}</span>${t.acc ? ` <span class="muted">(± ${t.acc} m)</span>` : ""}` : `<span class="muted">neuvedeno</span>`}</dd>
     <dt>Nadm. výška</dt><dd>${t.alt != null ? `${t.altTxt || t.alt} m n. m.<div class="altbar" title="Nadmořská výška stromu v rozpětí katalogu"><i style="left:${f(t.alt)}"></i></div><div class="altax"><span>${lo}</span><span>${hi} m</span></div>` : "—"}</dd>
     ${t.h != null ? `<dt>Výška stromu</dt><dd>${fmtN(t.h)} m${t.hYear ? ` <span class="muted">(${t.hYear})</span>` : ""}</dd>` : ""}${t.kor != null ? `<dt>Nasazení koruny</dt><dd>${fmtN(t.kor)} m${t.korYear ? ` <span class="muted">(${t.korYear})</span>` : ""}</dd>` : ""}
     ${t.typ ? `<dt>Typ stanoviště</dt><dd title="${esc(HABITAT_ABOUT)}">${esc(t.hab.full ? t.hab.full.charAt(0).toUpperCase() + t.hab.full.slice(1) : t.typ)} <span class="muted">(${esc(t.typ)})</span></dd>` : ""}${t.poly != null ? `<dt>Polykormon</dt><dd>${t.poly ? "ano – polykormon / vícekmen" : "ne"}</dd>` : ""}
   </dl>
   </section>
   ${fruitCard(t)}
   ${threatSection(t)}
   ${scoreSection(t)}
   ${inOrch.length ? `<section class="orch-detail-sec"><h4>Ve výsadbách</h4>${inOrch.map(x => `<div style="margin-bottom:6px"><a href="#" data-orch="${x.o.id}" style="color:var(--accent);font-weight:600">${esc(x.o.name)}</a>
      <div class="chips" style="margin-top:4px">${x.pos.map(p => `<span class="chip">${p.code}</span>`).join("") || `<span class="muted">genotyp bez pozice v plánu</span>`}</div></div>`).join("")}</section>` : ""}
   ${t.has ? `<section><h4>Poloha</h4><div id="mini"></div>
     <div class="links"><a href="https://mapy.cz/turisticka?x=${t.lon}&y=${t.lat}&z=17&source=coor&id=${t.lon}%2C${t.lat}" target="_blank" rel="noopener">Mapy.com ↗</a>
     <a href="https://www.google.com/maps/search/?api=1&query=${t.lat},${t.lon}" target="_blank" rel="noopener">Google Maps ↗</a>
     <a href="https://www.google.com/maps/dir/?api=1&destination=${t.lat},${t.lon}" target="_blank" rel="noopener">Navigovat ↗</a></div></section>
   <section><h4>Nejbližší evidované stromy</h4><ul class="near">${near.map(({ o, d }) => `<li data-id="${o.id}"><span>${esc(o.invLbl)} · ${esc(o.short)}</span><span>${d < 1 ? Math.round(d * 1000) + " m" : fmt1(d) + " km"}</span></li>`).join("")}</ul></section>` : ""}`)}
   ${pane("m", measPane(t, ro))}
   ${pane("f", photoSection(t))}
   ${t.has ? pane("s", `<section><h4>Terén stanoviště (DMR 5G)</h4><div id="blkTerr"></div></section>
   <section><h4>Horizont a zastínění</h4><div id="blkHor"></div></section>
   <section><h4>Půda a geologie</h4><div id="blkSoil"></div></section>
   <section><h4>Klima (reanalýza ERA5, ${CLIM_Y[0]}–${CLIM_Y[1]})</h4><div id="blkClim"></div></section>
   <section><h4>Katastr</h4><div id="blkKat"></div><div class="hint" id="siteInfo"></div><button class="btn" id="siteRetry" style="display:none;margin-top:10px">Načíst chybějící údaje znovu</button></section>`) : ""}
   <div class="edited">${t.rec.updated ? `Naposledy upraveno ${new Date(t.rec.updated).toLocaleString("cs-CZ")}${t.rec.updatedBy ? " · " + esc(t.rec.updatedBy) : ""}` : ""}${t.rec.history && t.rec.history.length > 1 ? ` · <a href="#" id="histBtn" style="color:var(--accent)">historie změn</a>` : ""}<div id="hist"></div></div>`;
  el.querySelector("#dClose").onclick = () => select(null);
  const goTab = k => { dTab = k; try { localStorage.setItem("osk-dtab", k); } catch {}
    el.querySelectorAll("[data-dtab]").forEach(b => b.classList.toggle("on", b.dataset.dtab === k));
    el.querySelectorAll("[data-pane]").forEach(p => p.hidden = p.dataset.pane !== k);
    if (k === "p" && miniMap) setTimeout(() => miniMap && miniMap.invalidateSize(), 30);
    const nav = el.querySelector(".dtabs"); if (el.scrollTop > nav.offsetTop) el.scrollTop = nav.offsetTop; };
  el.querySelectorAll("[data-dtab]").forEach(b => b.addEventListener("click", () => goTab(b.dataset.dtab)));
  el.querySelectorAll("[data-goto]").forEach(b => b.addEventListener("click", e => { e.preventDefault(); goTab(b.dataset.goto); }));
  el.querySelector(".dnote")?.addEventListener("click", e => e.currentTarget.classList.toggle("open"));
  el.querySelector("#dOnMap")?.addEventListener("click", () => { showTab("vMap"); select(t.id, { fly: true }); });
  el.querySelector(".sc-ring")?.addEventListener("click", e => { e.preventDefault(); goTab("p"); el.querySelector("#dScore")?.scrollIntoView({ behavior: "smooth", block: "start" }); });
  el.querySelectorAll("[data-thgo]").forEach(a => a.addEventListener("click", e => { e.preventDefault(); goTab("p"); el.querySelector("#dThreat")?.scrollIntoView({ behavior: "smooth", block: "start" }); }));
  el.querySelector("#dVisit")?.addEventListener("click", () => setVisit([t.id], true));
  bindVisit(el.querySelector("#dVis"), t);
  el.querySelector("#dEdit")?.addEventListener("click", () => app.hooks.editTree(t));
  el.querySelectorAll(".near li").forEach(li => li.addEventListener("click", () => select(li.dataset.id, { fly: true })));
  el.querySelectorAll("[data-area]").forEach(a => a.addEventListener("click", e => { e.preventDefault(); app.zoneSel = a.dataset.area; showTab("vLoc"); $("locScroll").scrollTop = 0; }));
  el.querySelectorAll("[data-orch]").forEach(a => a.addEventListener("click", e => { e.preventDefault(); app.orch = a.dataset.orch; showTab("vOrch"); }));
  el.querySelectorAll("[data-copy]").forEach(s => s.addEventListener("click", () => { navigator.clipboard && navigator.clipboard.writeText(s.dataset.copy); s.textContent = "zkopírováno ✓"; }));
  el.querySelector("#siteRetry")?.addEventListener("click", () => ensureSite(t, true));
  el.querySelector("#histBtn")?.addEventListener("click", e => {
    e.preventDefault(); const box = $("hist"); if (box.innerHTML) { box.innerHTML = ""; return; }
    box.innerHTML = `<ul style="margin:6px 0 0;padding-left:16px">${t.rec.history.map((h, i) => [h, i]).reverse().map(([h, i]) => `<li>${new Date(h.at).toLocaleString("cs-CZ")} · ${authorHTML(h)}<br>${detailsHTML(t.rec, i)}</li>`).join("")}</ul>`;
    box.parentElement.scrollIntoView({ block: "start", behavior: "smooth" }); // odkaz je úplně dole, seznam by se otevřel pod okrajem
  });
  el.querySelectorAll("[data-fophoto]").forEach(a => a.addEventListener("click", e => { e.preventDefault(); openLightbox(t.id, a.dataset.fophoto); }));
  // nabídka ⋯ u řádku pozorování (Upravit / Smazat) – vždy vidět, funguje i na dotykovém displeji
  el.querySelectorAll(".rm-btn").forEach(b => b.addEventListener("click", e => { e.stopPropagation(); const m = b.parentElement, was = m.classList.contains("open");
    el.querySelectorAll(".rmenu.open").forEach(x => x.classList.remove("open")); if (!was) m.classList.add("open"); }));
  el.addEventListener("click", e => { if (!e.target.closest(".rmenu")) el.querySelectorAll(".rmenu.open").forEach(x => x.classList.remove("open")); });
  el.querySelectorAll(".rm-list button").forEach(b => b.addEventListener("click", () => b.closest(".rmenu").classList.remove("open")));
  const obsUI = bindMeasPane(el, t, { goTab, rerender: renderDetail });
  // „Co doplnit“ → příslušný formulář nebo záložka
  el.querySelectorAll("[data-fix]").forEach(a => a.addEventListener("click", e => {
    e.preventDefault(); const k = a.dataset.fix;
    if (k === "edit" || k.startsWith("edit:")) return app.hooks.editTree(t, k.slice(5) || null);
    if (k === "site") { goTab("s"); return ensureSite(t, true); }
    if (k.startsWith("ph:")) { goTab("f"); const kind = el.querySelector("#phKind"); if (kind) kind.value = k.slice(3); el.querySelector("#phDrop")?.scrollIntoView({ block: "center" }); el.querySelector("#phDrop")?.classList.add("flash"); setTimeout(() => el.querySelector("#phDrop")?.classList.remove("flash"), 1500); return; }
    if (k.startsWith("add:")) { goTab("m"); obsUI.open(k.slice(4)); }
  }));
  bindPhotoSection(el, t);
  if (t.has) {
    miniMap = L.map("mini", { zoomControl: true, scrollWheelZoom: false }).setView([t.lat, t.lon], 16);
    miniBase = tileLayerFor($("mapset").value).addTo(miniMap);
    near.filter(n => n.d < 1.5).forEach(({ o }) => L.circleMarker([o.lat, o.lon], { radius: 6, color: "#333", weight: 1, fillColor: colorOf(o), fillOpacity: .9 }).bindTooltip(`${esc(o.invLbl)} ${esc(o.short)}`).on("click", () => select(o.id, { fly: true })).addTo(miniMap));
    L.circleMarker([t.lat, t.lon], { radius: 9, color: "#d9481c", weight: 3, fillColor: c, fillOpacity: 1 }).addTo(miniMap);
    if (t.acc) L.circle([t.lat, t.lon], { radius: t.acc, color: "#d9481c", weight: 1, dashArray: "3 3", fill: false }).addTo(miniMap);
    setTimeout(() => miniMap && miniMap.invalidateSize(), 60);
    renderSiteBlocks(t); ensureSite(t);
  }
  el.classList.add("mob");
}
// plody v kostce: zrání, vlastnosti z poznámky, průměr z pozorování a náhledy fotek plodů na jednom místě
// úplnost údajů: kroužek v hlavičce (klik → sekce) a sekce „Co doplnit“ seřazená podle ztracených bodů
function scoreRing(t) {
  const r = scoreOf(t); if (!r) return "";
  const b = scoreBand(r.score), C = 2 * Math.PI * 15;
  return `<a href="#" class="sc-ring" title="Úplnost údajů ${r.score} / 100 – ${b[2]}. Kliknutím zobrazíte, co doplnit."><svg viewBox="0 0 36 36" width="40" height="40"><circle cx="18" cy="18" r="15" fill="none" stroke="var(--line)" stroke-width="4"/>
    <circle cx="18" cy="18" r="15" fill="none" stroke="${scoreColor(r.score)}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${(C * r.score / 100).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 18 18)"/><text x="18" y="22.5" text-anchor="middle">${r.score}</text></svg></a>`;
}
// „Co doplnit“: odkaz rovnou na formulář, kde se mezera doplní; 📱 = sbírá se v terénu (telefon)
const FIX = {
  pos: [["edit:gps", "upravit GPS"]], exist: [], circ: [["add:circ", "přidat měření"]], ptree: [["ph:tree", "přidat fotku"]],
  wt: [["add:weight", "přidat vážení"]], sz: [["add:size", "přidat rozměry"], ["ph:fruit", "fotka s měřítkem"]], pfruit: [["ph:fruit", "přidat fotku"]],
  seeds: [["ph:seed", "fotka semen"], ["edit:fp_seeds", "množství semen"]], taste: [["edit:fp_taste", "doplnit chuť"]],
  ripe: [["edit:ripeFrom", "doplnit dobu zrání"]], yield: [["add:nofruit", "zapsat rok bez plodů"], ["edit:note", "poznámka"]],
};
const FIELD = new Set(["pos", "exist"]); // jen v terénu (upřesnění polohy, ověření existence)
function fixLinks(t, p) {
  let acts = FIX[p.k] || [];
  if (p.k === "site") acts = [...(!t.typ || t.poly == null ? [[!t.typ ? "edit:habitat" : "edit:poly", "doplnit typ / vícekmen"]] : []), ...(/půda/.test(p.why) ? [["site", "zjistit půdu"]] : [])];
  if (p.k === "seeds" && t.fp.seeds) acts = acts.filter(a => !a[0].startsWith("edit"));
  const links = app.readOnly ? [] : acts.map(([a, l]) => `<a href="#" data-fix="${a}">${l}\u00a0→</a>`);
  if (FIELD.has(p.k)) links.push(`<span class="sc-field" title="Jen v terénu – aplikací v telefonu">📱 ověřit v terénu</span>`);
  return links.length ? `<div class="sc-fix">${links.join("")}</div>` : "";
}
function scoreSection(t) {
  const r = scoreOf(t); if (!r) return "";
  const b = scoreBand(r.score), lost = p => p.w * (1 - p.got), miss = r.parts.filter(p => p.got < 1).sort((a, c) => lost(c) - lost(a)), okP = r.parts.filter(p => p.got >= 1);
  const pts = v => (Math.round(v * 10) / 10).toString().replace(".", ",");
  return `<section id="dScore"><h4>Úplnost údajů</h4>
    <div class="sc-head sc-big"><b>${r.score}</b><span class="sc-of">/100</span><span class="sc-sd">${b[2]}${t.st.includes("nenalezena") ? " (nenalezený strom: nejvýš 30)" : ""}</span></div>
    ${miss.length ? `<table class="sc-tbl"><tr><th>Co doplnit</th><th></th><th class="num">body</th></tr>${miss.map(p => `<tr><td>${esc(p.label)}</td><td><span class="muted">${esc(p.why)}</span> ${fixLinks(t, p)}</td><td class="num">−${pts(lost(p))}<span class="sc-bar"><i style="width:${(p.got * 100).toFixed(0)}%"></i></span></td></tr>`).join("")}</table>` : `<div class="muted">Strom splňuje všechny standardy katalogu.</div>`}
    ${okP.length ? `<div class="muted sc-note">Splněno: ${okP.map(p => esc(p.label)).join(", ")}</div>` : ""}
    <div class="muted sc-note">Body podle standardů katalogu (poloha ± 5 m, změřený obvod, fotka stromu ne starší 5 let, plody ze 3 let po 10 kusech a focené aspoň ve 2 dnech …). Tvar, vybarvení a lenticely se počítají z rozměrů a fotek, body za ně zvlášť nejsou${r.parts.some(p => p.k === "wt") ? "" : ". Plody se u tohoto stromu nehodnotí"}.</div></section>`;
}
// ohrožení: štítky v hlavičce (klik → sekce) a sekce s oběma částmi, podezřením a odkazem na posouzení
// strom na seznamu k návštěvě: poznámka jako text, pole jen při úpravě
function visitHTML(t, edit) {
  const n = t.visit.note, ro = app.readOnly;
  return `<div class="dv-h"><b>📌 K návštěvě</b>${ro || edit ? "" : `${n ? "" : `<button class="dv-add" data-dvedit>+ poznámka</button>`}<span class="pl-acts">${n ? `<button class="btn icon" data-dvedit title="Upravit poznámku" aria-label="Upravit poznámku">✎</button>` : ""}<button class="btn icon" id="dVDel" title="Odebrat ze seznamu" aria-label="Odebrat ze seznamu k návštěvě">✕</button></span>`}</div>
    ${edit ? `<input id="dVNote" value="${esc(n || "")}" placeholder="Co tam zjistit – ukáže se v telefonu" aria-label="Poznámka k návštěvě">` : n ? `<div class="dv-n"${ro ? "" : ` data-dvedit title="Upravit poznámku"`}>${esc(n)}</div>` : ""}`;
}
function bindVisit(box, t) {
  if (!box || app.readOnly) return;
  box.addEventListener("click", e => {
    if (e.target.closest("#dVDel")) return setVisit([t.id], false);
    if (!e.target.closest("[data-dvedit]")) return;
    box.innerHTML = visitHTML(t, true); const i = box.querySelector("#dVNote"); i.focus(); i.select(); let done = false;
    const close = save => { if (done) return; done = true; const v = i.value.trim(), ch = save && v !== (t.visit.note || "");
      if (ch) t.visit = { ...t.visit, note: v || null }; box.innerHTML = visitHTML(t); if (ch) setVisit([t.id], true, v); };
    i.addEventListener("keydown", k => { if (k.key === "Enter") close(true); if (k.key === "Escape") close(false); });
    i.addEventListener("blur", () => close(true));
  });
}
function threatChips(t) {
  if (!priorityOf(t)) return "";
  const T = threatOf(t), chip = (txt, col, title = "") => `<a href="#" class="chip th-chip" data-thgo title="${esc(title)}">${col ? `<i style="background:${col}"></i>` : ""}${txt}</a>`;
  const c = [t.obv >= OLD_CM && chip("starý strom", null, `obvod ${Math.round(t.obv)} cm`),
    T.level != null ? chip(`ohrožení ${LEVELS[T.level][0]}${T.stale ? ` (${staleText(T, true)})` : ""}`, LEVELS[T.level][1]) : T.hints.length ? chip("podezření na ohrožení", UNRATED[1], T.hints.map(h => h.why).join(" · ")) : ""].filter(Boolean);
  return c.length ? `<div class="chips" style="margin-top:6px">${c.join("")}</div>` : "";
}
function threatSection(t) {
  if (!priorityOf(t)) return "";
  const T = threatOf(t), l = T.level == null ? UNRATED : LEVELS[T.level], d = s => /^\d{4}$/.test(s) ? s : dmy(s);
  const row = k => { const x = T.parts[k], h = T.hints.find(h => h.part === k), c = x && causesText(x.causes);
    return `<dt>${PARTS[k].label}</dt><dd>${x ? `<b>${x.level} – ${LEVELS[x.level][0]}</b> <span class="muted">${esc(PARTS[k].levels[x.level])}</span>${c ? `<div>${esc(c)}</div>` : ""}${x.note ? `<div>„${esc(x.note)}“</div>` : ""}
      <div class="muted" style="font-size:12px">${esc([x.date ? d(x.date) : null, x.author].filter(Boolean).join(" · "))}${x.stale ? `${x.date || x.author ? " · " : ""}<b class="th-due">${x.date ? "dlouho neaktualizováno" : "bez data"}</b>` : x.until ? ` · platí do ${dmy(x.until)}` : ""}</div>` : `<span class="muted">neposouzeno</span>${h ? `<div class="th-hint">podezření – ${esc(h.why)}</div>` : ""}`}</dd>`; };
  const link = app.readOnly ? "" : `<a href="#" data-fix="add:threat">${T.due ? "posoudit ohrožení" : "nové hodnocení"} →</a>`;
  if (T.level == null && !T.parts.health && !T.parts.ext && !T.hints.length) return `<section id="dThreat"><h4>Ohrožení</h4><div class="sc-fix th-none"><span class="muted">zatím neposouzeno</span>${link}</div></section>`;
  return `<section id="dThreat"><h4>Ohrožení</h4>
    <div class="sc-head sc-big sc-word"><i class="col-sw" style="background:${l[1]}"></i><b>${l[0]}</b></div>
    <dl class="kv">${row("health")}${row("ext")}</dl>
    ${link ? `<div class="sc-fix">${link}</div>` : ""}</section>`;
}
const sizeTitle = s => `Podle ${s.by === "weight" ? "hmotnosti" : "objemu odhadnutého z fotek (plody se nevážily, nebo jen pár)"}: ${s.by === "weight" ? "" : "≈ "}${num1(s.m)} ${s.by === "weight" ? "g" : "cm³"}, průměr z ${s.n} ${s.n === 1 ? "plodu" : "plodů"}${s.n < FEW_FRUITS ? `; méně než ${FEW_FRUITS} plodů, jen orientačně` : ""}. Malé = pod ${SIZE_LIMITS.small}, velké = od ${SIZE_LIMITS.large} (g nebo cm³).`;
function fruitCard(t) {
  const f = fruitTraits(t.rec.note, t.rec.ripening), ph = t.photos.filter(x => x.kind === "fruit"), ob = t.fobs;
  const fp = t.fp, props = [["Zbarvení", (fp.colour || []).join(", ")], ["Chuť", fp.taste], ["Semena", fp.seeds], ["Pěkné plody", fp.nice ? "ano – pěkné / zajímavé" : null]].filter(([, v]) => v);
  if (!t.zr && !f.any && !props.length && !fp.shape && !ph.length && !ob.length) return "";
  const sum = fruitSummary(t), size = t.sizeCat;
  const traits = Object.keys(TRAITS).flatMap(k => f[k]).filter(l => !PROP_TRAITS.has(l)); // tvar, barva, chuť, semena, pěkné mají vlastní pole
  const ripe = t.zr ? `${esc(t.zr)}${t.rec.ripening && t.rec.ripening !== t.zr ? ` <span class="muted">(${esc(t.rec.ripening)})</span>` : ""}${t.ripe && t.ripe.src && t.ripe.src !== "formulář" && t.ripe.src !== "pole zrání" ? ` <span class="muted" title="odkud se doba zrání převzala">· ${esc(t.ripe.src)}</span>` : ""}` : f.ripe ? esc(f.ripe.lab) + ` <span class="muted">(z poznámky)</span>` : "";
  const many = ph.length > 6, strip = ph.slice(0, many ? 5 : 6).map(x => `<button data-ph="${x.id}" title="${esc(x.caption || "")}${x.date ? " · " + esc(String(x.date).slice(0, 10)) : ""}"><img data-photo="${esc(x.thumb || x.file)}" alt="plody" loading="lazy"></button>`).join("");
  // řádek fotek plodů je tu vždy, i když jsou některé vidět i v pruhu nahoře
  const photos = !ph.length ? `<div class="muted sc-note">Bez fotky plodů.</div>` : `<div class="fstrip">${strip}${many ? `<button class="more" data-goto="f" title="Všechny fotky">+${ph.length - 5}</button>` : ""}</div>`;
  return `<section class="fcard"><h4>Plody</h4>${photos}<dl class="kv">
    ${fruitCat(t) ? `<dt title="Podle barvy, určuje se sama z fotek">Kategorie vybarvení</dt><dd id="fcat">${catHtml(t)}</dd>` : ""}
    ${size ? `<dt title="Malé, střední nebo velké podle hmotnosti, a kde chybí, podle objemu">Kategorie velikosti</dt><dd id="fsizecat" title="${esc(sizeTitle(size))}">${size.cat}</dd>` : ""}
    ${sum.shape || fp.shape ? `<dt title="Podle změřených plodů; kde nejsou, zadaný ručně nebo z poznámky">Tvar</dt><dd id="fshape">${sum.shape || esc(fp.shape)}</dd>` : ""}
    ${ripe ? `<dt>Doba zrání</dt><dd>${ripe}</dd>` : ""}
    ${props.map(([l, v]) => `<dt>${l}</dt><dd>${esc(v)}</dd>`).join("")}
    ${traits.length ? `<dt>Z poznámky</dt><dd><span class="fchips">${traits.map(l => `<i>${esc(l)}</i>`).join("")}</span></dd>` : ""}
   </dl><div id="fsize">${sum.size}</div>${fruitCat(t) ? `<div id="fcol">${scalesHtml(t)}</div>` : ""}<div id="fsugar">${sum.sugar}</div></section>`;
}
// porovnání let: průměr za rok (vážený počtem plodů) proti mediánu katalogu – je strom trvale velký, nebo měl dobrý rok?
export async function saveTree(id, patchFn, msg) {
  try {
    await app.repo.update("tree", id, patchFn, app.user);
    app.hooks.dataChanged(new Set([id]));
    if (msg) toast(msg);
    return true;
  } catch (e) { console.error(e); toast("Uložení se nepodařilo: " + esc(e.message || e), "err"); return false; }
}

// společný seznam k návštěvě: note = text, null = odebrat; víc stromů najednou se překreslí jednou
export async function setVisit(ids, on, note = null) {
  const done = new Set();
  try { for (const id of ids) { await app.repo.update("tree", id, r => ({ visit: on ? { note: (typeof note === "string" ? note.trim() : r.visit?.note) || null, at: r.visit?.at || new Date().toISOString() } : null }), app.user); done.add(id); } }
  catch (e) { console.error(e); toast("Uložení se nepodařilo: " + esc(e.message || e), "err"); }
  if (done.size) app.hooks.dataChanged(done);
  return done.size === ids.length;
}

/* ======================= VÝBĚR ======================= */
export function select(id, opt = {}) {
  const prevScroll = app.sel === id ? $("detail").scrollTop : 0;
  app.sel = id && app.byId[id] ? id : null;
  writeHash();
  renderList(); drawMarkers(); renderDetail();
  $("detail").scrollTop = prevScroll;
  if (app.tab === "vTbl") document.querySelectorAll("#tbl tr[data-id]").forEach(tr => tr.classList.toggle("active", tr.dataset.id === app.sel));
  if (app.tab === "vOver") renderOver();
  if (app.tab === "vOrch") app.hooks.renderOrchards?.();
  if (!app.sel) return;
  const t = app.byId[app.sel];
  if (opt.fly && t.has) { if (app.tab !== "vMap") { showTab("vMap"); map.invalidateSize(false); } map.flyTo([t.lat, t.lon], Math.max(map.getZoom(), 15), { duration: .6 }); }
  const li = document.querySelector(`#list li[data-id="${CSS.escape(app.sel)}"]`); if (li) li.scrollIntoView({ block: "nearest" });
}

/* ======================= INIT ======================= */
export function initCatalog() {
  initSearch(v => { FS.q = v.trim().toLowerCase(); applyFilters(false); });
  // řazení: volby z SORTS, směr, zapamatování v prohlížeči
  $("sort").innerHTML = Object.entries(SORTS).map(([k, [l]]) => `<option value="${k}">dle ${l}</option>`).join("");
  try { const v = JSON.parse(localStorage.getItem("osk-sort") || "null"); if (v && SORTS[v.k]) { $("sort").value = v.k; sortDir = v.d === -1 ? -1 : 1; } } catch (e) {}
  $("sortDir").addEventListener("click", () => { sortDir = -sortDir; syncSortUi(); renderList(); });
  syncSortUi();
  $("fOpen").addEventListener("click", () => openFilters(() => applyFilters(false)));
  $("fChips").addEventListener("click", e => { const b = e.target.closest("[data-k]"); if (!b) return; delete FS.c[b.dataset.k]; applyFilters(false); });
  renderSaved(fit => applyFilters(fit));
  document.querySelectorAll("[data-reset]").forEach(b => b.addEventListener("click", resetFilters));
  $("list").addEventListener("click", e => { const li = e.target.closest("li"); if (!li) return; if (li.dataset.more) { listLimit = 1e9; renderList(); return; } if (li.dataset.id) select(li.dataset.id, { fly: true }); });
  $("sort").addEventListener("change", () => { sortDir = 1; syncSortUi(); renderList(); });
  document.querySelectorAll(".tab").forEach(b => b.addEventListener("click", () => showTab(b.dataset.v)));
  map = L.map("map", { zoomSnap: .5, preferCanvas: true }).setView([50.53, 14.05], 11);
  densLayer = L.layerGroup().addTo(map); markerLayer = L.layerGroup().addTo(map); orchLayer = L.layerGroup().addTo(map); selLayer = L.layerGroup().addTo(map);
  setBase();
  $("mapset").addEventListener("change", setBase);
  $("relief").addEventListener("change", e => {
    if (reliefLayer) { map.removeLayer(reliefLayer); reliefLayer = null; } if (!e.target.value) return;
    reliefLayer = L.tileLayer.wms("https://ags.cuzk.gov.cz/arcgis2/services/dmr5g/ImageServer/WMSServer", { layers: e.target.value, format: "image/png", transparent: true, version: "1.3.0", opacity: e.target.value.includes("Hillshade") ? .5 : .55, attribution: 'DMR 5G &copy; <a href="https://geoportal.cuzk.gov.cz" target="_blank">ČÚZK</a>' }).addTo(map);
  });
  map.on("zoomend", () => { if ($("showLbl").checked) drawMarkers(); });
  ["colorBy", "sizeObv", "showLbl", "showDens"].forEach(id => $(id).addEventListener("change", () => { drawMarkers(); renderList(); }));
  // husté oblasti: nastavení se pamatuje v prohlížeči
  const DK = "osk-dens3", dSave = () => { try { localStorage.setItem(DK, JSON.stringify({ n: $("densN").value, e: $("densEps").value, g: $("densGap").value, s: $("densSmooth").value })); } catch (e) {} };
  try { const v = JSON.parse(localStorage.getItem(DK) || "null"); if (v) { $("densN").value = v.n; $("densEps").value = v.e; $("densGap").value = v.g; $("densSmooth").value = v.s ?? 0; } } catch (e) {}
  const dUi = () => { $("densOpts").hidden = !$("showDens").checked; $("densEpsV").textContent = $("densEps").value + " m";
    $("densGapV").textContent = +$("densGap").value > +$("densEps").value ? $("densGap").value + " m" : "neslučovat";
    const sm = +$("densSmooth").value; $("densSmoothV").textContent = sm >= 100 ? "konvexní" : sm <= 0 ? "podle stromů" : "vyhlazení " + smoothM(sm) + " m"; };
  $("showDens").addEventListener("change", dUi); dUi();
  let dT = 0; const dRedraw = () => { dUi(); dSave(); clearTimeout(dT); dT = setTimeout(drawMarkers, 120); };
  ["densN", "densEps", "densGap"].forEach(id => $(id).addEventListener("input", dRedraw)); $("densSmooth").addEventListener("input", dRedraw);
  $("mapOrch").addEventListener("change", () => { if ($("mapOrch").value && $("colorBy").value !== "orch") $("colorBy").value = "orch"; drawMarkers(); renderList(); });
  $("fitBtn").addEventListener("click", fitFiltered);
  $("locSort").addEventListener("change", renderLoc);
  $("locGrid").addEventListener("click", e => { const c = e.target.closest(".loc"); if (!c) return; openZone(c.dataset.a); $("locScroll").scrollTop = 0; });
  tblMain = treeTable($("tblWrap"), $("tbl"), () => FILT, { info: n => { $("tblInfo").textContent = `${n} stromů · kliknutím na záhlaví seřadíte, kliknutím na řádek otevřete detail`; } });
  $("csvBtn").addEventListener("click", exportCSV);
  initTip();
  $("ovTabs").addEventListener("click", e => { const b = e.target.closest("[data-pane]"); if (b) setPane(b.dataset.pane); });
  app.hooks.renderRelate = renderRel;
  window.addEventListener("resize", () => { if (app.tab === "vOver") renderOver(); });
  app.hooks.select = select; app.hooks.showTab = showTab; app.hooks.pickOnMap = pickOnMap; app.hooks.saveTree = saveTree;
  app.hooks.fruitCat = id => app.byId[id] && fruitCat(app.byId[id]);
  app.hooks.fruitCatsChanged = () => { if (activeKeys().some(k => ["fcat", "flent", "fcol", "ftop"].includes(k))) applyFilters(false); else {
    const byCol = F_SCALE[$("colorBy").value]; if (byCol) drawMarkers(); if (byCol || F_SCALE[$("sort").value]) renderList(); if (app.tab === "vTbl") renderTable();
    if (!catLeft() && (app.tab === "vOver" || app.tab === "vLoc")) renderCurrentTab(); else if (app.tab === "vOver" && pane === "rel" && relateUsesColour()) renderRel(); } }; // grafy až po dopočítání všech fotek, ať se průběžně nepřekreslují pod rukama
  app.hooks.setVisit = setVisit;
  app.hooks.colorOf = t => colorOf(t, $("colorBy").value);
  app.hooks.filterActive = () => anyActive();
  app.hooks.filteredCount = () => FILT.length; app.hooks.filteredTrees = () => FILT;
  app.hooks.setArea = setArea; app.hooks.showZoneOnMap = showZoneOnMap; app.hooks.openZone = openZoneTab; app.hooks.setFilter = setFilter; app.hooks.mapBounds = () => map.getBounds();
  // filtr „jen v zobrazené části mapy“ se mění s posunem mapy
  map.on("moveend", () => { const v = FS.c.view; if (v === true || v === false) applyFilters(false); }); app.hooks.tileLayer = tileLayerFor;
  app.hooks.redrawMap = drawMarkers; app.hooks.ensureSite = t => ensureSite(t);
  app.hooks.fitPoints = pts => pts.length === 1 ? map.setView(pts[0], 14) : map.fitBounds(pts, { padding: [40, 40] });
}
export function fitAll() { fitFiltered(); }

// při startu: filtr z adresy, jinak výchozí uložený filtr
export function initFilterState() {
  hashReady = true;
  if (!stateFromHash(location.hash)) { const d = defaultSaved(); if (d) { applySaved(d, fit => applyFilters(fit)); return; } }
  applyFilters(false);
}
