// Detail husté oblasti: hlavička (místa, náhled obrysu, odkaz na hlavní mapu), profil oblasti ve srovnání
// (profile.js – stejné grafy jako Přehled) a tabulka jejích stromů (treetable.js – stejná jako karta Tabulka).
import { app, $, esc, ramp, R_OBV, OBV_MAX } from "./util.js";
import { OUTSIDE } from "../core/clusters.js";
import { ageClass } from "./insights.js";
import { renderProfile, cmpGroup, cmpValid, cmpSelect, zoneTrees, zoneShape, FSEL } from "./profile.js";
import { treeTable } from "./treetable.js";

let cmpKey = "", cmpAuto = true, tblTrees = [], tblIn = null;

export function openZone(name) { app.zoneSel = name; renderZone(); }
export function closeZone() { app.zoneSel = null; $("zoneView").hidden = true; $("locList").hidden = false; $("locBar").style.display = ""; }
export function renderZone() {
  const name = app.zoneSel; if (!name) return closeZone();
  const ts = zoneTrees(name); if (!ts.length) return closeZone();
  $("locList").hidden = true; $("locBar").style.display = "none"; const el = $("zoneView"); el.hidden = false;
  const shape = name === OUTSIDE ? null : zoneShape(name);
  // srovnání: při aktivním filtru výchozí s výběrem filtrem (dokud uživatel nevybere jiné)
  const fAct = app.hooks.filterActive(), inF = fAct ? new Set(app.hooks.filteredTrees().map(t => t.id)) : null;
  if (cmpAuto && fAct) cmpKey = FSEL;
  if (!cmpValid(cmpKey, { self: name })) cmpKey = "";
  const B = cmpGroup(cmpKey), mIn = fAct ? ts.filter(t => inF.has(t.id)).length : null;
  const places = Object.entries(ts.reduce((m, t) => (m[t.area] = (m[t.area] || 0) + 1, m), {})).sort((a, b) => b[1] - a[1]);
  el.innerHTML = `
    <div class="z-head"><button class="btn" id="zBack">← Všechny oblasti</button>
      <div style="flex:1;min-width:0"><h2>${esc(name)}</h2><div class="muted" style="font-size:12.5px">${esc(places.slice(0, 10).map(([p, n]) => `${p} ${n}`).join(" · "))}${places.length > 10 ? " …" : ""}</div>
        ${fAct ? `<div class="z-fnote">Filtru odpovídá <b>${mIn} z ${ts.length}</b> stromů oblasti – ostatní jsou v náhledu a v tabulce šedě.</div>` : ""}</div>
      <div class="z-mini">${outlineSvg(ts, shape, inF)}<button class="btn" id="zMapBtn" title="Zvýraznit oblast na hlavní mapě">Na mapě</button></div></div>
    <div id="zProfile"></div>
    <h3>Stromy v oblasti</h3><p class="note muted" id="zTblInfo"></p>
    <div class="z-tblscroll" id="zTblWrap"><table class="tbl" id="zTrees"></table></div>`;
  $("zBack").onclick = closeZone;
  $("zMapBtn").onclick = () => app.hooks.showZoneOnMap(name);
  renderProfile($("zProfile"), { ts, name, shape }, B, { noun: "Hustá oblast", indOpen: true, cmp: cmpSelect("zCmp", cmpKey, { self: name }), extra: fAct ? [[`${mIn}/${ts.length}`, "odpovídá filtru"]] : [] });
  $("zCmp").onchange = e => { cmpKey = e.target.value; cmpAuto = false; renderZone(); };
  el.querySelectorAll(".z-outline [data-sel]").forEach(c => c.addEventListener("click", () => app.hooks.select(c.dataset.sel)));
  tblTrees = ts; tblIn = inF;
  treeTable($("zTblWrap"), $("zTrees"), () => tblTrees, { sort: { k: "obv", dir: -1 }, dim: () => tblIn, info: n => { $("zTblInfo").textContent = `${n} stromů · kliknutím na záhlaví seřadíte, kliknutím na řádek otevřete detail`; } }).render();
}
// náhled obrysu a stromů (orientační, bez podkladové mapy); body barvou podle obvodu, mimo filtr šedě
function outlineSvg(ts, shape, inF) {
  const geo = ts.filter(t => t.has); if (!geo.length) return `<div class="muted" style="font-size:12px">Žádný strom oblasti nemá GPS.</div>`;
  const pts = [...geo.map(t => [t.lat, t.lon]), ...(shape ? shape.shape.flat(2) : [])];
  const lat0 = pts.reduce((s, p) => s + p[0], 0) / pts.length, kx = Math.cos(lat0 * Math.PI / 180);
  const xs = pts.map(p => p[1] * kx), ys = pts.map(p => -p[0]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(1e-6, Math.max(...xs) - x0), h = Math.max(1e-6, Math.max(...ys) - y0);
  const W = 220, H = 150, pad = 8, sc = Math.min((W - 2 * pad) / w, (H - 2 * pad) / h), ox = (W - w * sc) / 2, oy = (H - h * sc) / 2;
  const P = (lat, lon) => [(ox + (lon * kx - x0) * sc).toFixed(1), (oy + (-lat - y0) * sc).toFixed(1)];
  const poly = shape ? shape.shape.map(pg => `<path d="${pg.map(r => "M" + r.map(([a, b]) => P(a, b).join(",")).join("L") + "Z").join("")}" fill="#e08a3c" fill-opacity=".14" stroke="#b5541c" stroke-width="1.5" stroke-dasharray="4 3" fill-rule="evenodd"/>`).join("") : "";
  const dots = [...geo].sort((a, b) => (inF ? inF.has(a.id) - inF.has(b.id) : 0)).map(t => { const [x, y] = P(t.lat, t.lon), off = inF && !inF.has(t.id), gone = ageClass(t) === "gone";
    return `<circle cx="${x}" cy="${y}" r="${t.obv ? 2 + Math.sqrt(t.obv) * .22 : 2.5}" fill="${off ? "#e4dfd3" : gone ? "#ccc" : t.obv ? ramp(R_OBV, t.obv / OBV_MAX) : "#d6d0c4"}" stroke="${off ? "#b9b2a3" : "#2b2a25"}" stroke-width=".6" data-sel="${t.id}" data-tip="${esc(`<b>${esc(t.invLbl)}</b> ${esc(t.short)}<br>${t.obv ? Math.round(t.obv) + " cm" : "obvod neuveden"} · ${t.alt ?? "?"} m n. m.`)}" style="cursor:pointer"/>`; }).join("");
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="z-outline">${poly}${dots}</svg>`;
}
