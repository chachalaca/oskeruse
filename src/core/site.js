// Stanovištní údaje stromu z veřejných služeb (převzato z původního katalogu).
// Výsledek se ukládá do souboru stromu (pole "site"), takže se pro každý strom zjišťuje jen jednou
// a pak je k dispozici všem přes Syncthing i bez internetu.
export const SITE_PARTS = ["terr", "hor", "geo", "soil", "bpej", "clim", "kat"];
export const CLIM_Y = [2011, 2025];
export const HOR_AZ = [0, 45, 90, 135, 180, 225, 270, 315];
const HOR_D = [100, 250, 500, 1000, 2000];
const STEP = 15, RING = 150;
const DMR_EP = ["https://ags.cuzk.gov.cz/arcgis2/rest/services/dmr5g/ImageServer", "https://ags.cuzk.gov.cz/arcgis/rest/services/3D/dmr5g_wm/ImageServer"];
const RUIAN = "https://ags.cuzk.gov.cz/arcgis/rest/services/RUIAN/Prohlizeci_sluzba_nad_daty_RUIAN/MapServer";
const SVC = {
  geo: "https://mapy.geology.cz/arcgis/rest/services/Geologie/geologicka_mapa50/MapServer",
  soil: "https://mapy.geology.cz/arcgis/rest/services/Pudy/pudni_typy50/MapServer",
  lpis: "https://mze.gov.cz/public/app/wms/plpis_wfs.fcgi",
  meteo: "https://archive-api.open-meteo.com/v1/archive",
};
export const siteKey = t => `${t.lat},${t.lon}`;

function offs(lat, lon, dn, de) { return [lon + de / (111320 * Math.cos(lat * Math.PI / 180)), lat + dn / 111320]; }
function fetchJSON(url) { const c = new AbortController(); const tm = setTimeout(() => c.abort(), 15000); return fetch(url, { signal: c.signal }).then(r => { clearTimeout(tm); if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }); }
function fetchText(url) { const c = new AbortController(); const tm = setTimeout(() => c.abort(), 20000); return fetch(url, { signal: c.signal }).then(r => { clearTimeout(tm); if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); }); }
let jpN = 0;
function jsonp(url) {
  return new Promise((res, rej) => {
    const cb = "__jp" + (jpN++), sc = document.createElement("script"); const tm = setTimeout(() => { clean(); rej(new Error("timeout")); }, 15000);
    function clean() { clearTimeout(tm); delete window[cb]; sc.remove(); }
    window[cb] = d => { clean(); res(d); }; sc.onerror = () => { clean(); rej(new Error("JSONP")); }; sc.src = url + "&callback=" + cb; document.head.appendChild(sc);
  });
}
const hostMode = {};
async function getJSON(url) {
  const host = new URL(url).host, modes = hostMode[host] ? [hostMode[host]] : ["fetch", "jsonp"]; let err;
  for (const m of modes) { try { const j = m === "fetch" ? await fetchJSON(url) : await jsonp(url); hostMode[host] = m; return j; } catch (e) { err = e; } }
  throw err;
}
// katastrální území v bodě (RÚIAN) → název, nebo výjimka (bez signálu, služba nedostupná)
export async function kuAt(lat, lon) {
  const j = await getJSON(`${RUIAN}/7/query?geometry=${(+lon).toFixed(7)},${(+lat).toFixed(7)}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=nazev&returnGeometry=false&f=json`);
  const n = j.features && j.features[0] && j.features[0].attributes.nazev; if (!n) throw new Error("mimo katastrální území");
  return n;
}
async function retry(fn, n = 2) { let e; for (let i = 0; i < n; i++) { try { return await fn(); } catch (x) { e = x; await new Promise(r => setTimeout(r, 400 * (i + 1))); } } throw e; }
async function runPool(tasks, n) { let i = 0; async function w() { while (i < tasks.length) { const t = tasks[i++]; try { await t(); } catch (e) {} } } await Promise.all(Array.from({ length: n }, w)); }
let dmrEp = null;
async function elev(lon, lat) {
  const g = JSON.stringify({ x: +lon.toFixed(7), y: +lat.toFixed(7), spatialReference: { wkid: 4326 } }), q = `/identify?geometry=${encodeURIComponent(g)}&geometryType=esriGeometryPoint&returnGeometry=false&returnCatalogItems=false&f=json`;
  if (!dmrEp) { let last; for (const ep of DMR_EP) { try { const j = await getJSON(ep + q); if (!isNaN(parseFloat(j.value))) { dmrEp = ep; return parseFloat(j.value); } } catch (e) { last = e; } } throw last || new Error("DMR 5G nedostupný"); }
  const j = await retry(() => getJSON(dmrEp + q)); if (j.error) throw new Error(j.error.message); return parseFloat(j.value);
}
function computeTerrain(z, lat) {
  if (z.slice(0, 9).some(v => isNaN(v))) return null;
  const [a, b, c, d, e, f, g, h, i] = z;
  const dzdx = ((c + 2 * f + i) - (a + 2 * d + g)) / (8 * STEP), dzdy = ((a + 2 * b + c) - (g + 2 * h + i)) / (8 * STEP);
  const slope = Math.atan(Math.hypot(dzdx, dzdy)) * 180 / Math.PI, aspect = (Math.atan2(-dzdx, -dzdy) * 180 / Math.PI + 360) % 360;
  const ring = z.slice(9).filter(v => !isNaN(v)), tpi = ring.length ? e - ring.reduce((s, v) => s + v, 0) / ring.length : null;
  const hs = (90 - lat) * Math.PI / 180, sr = slope * Math.PI / 180, ar = aspect * Math.PI / 180;
  const sun = Math.max(0, Math.cos(sr) * Math.sin(hs) + Math.sin(sr) * Math.cos(hs) * Math.cos(ar - Math.PI)) / Math.sin(hs) * 100;
  return { elev: e, slope, aspect, tpi, sun, pos: reliefPos(tpi, slope) };
}
function reliefPos(tpi, slope) { if (tpi == null) return "—"; if (tpi > 8) return "hřbet / vrchol"; if (tpi > 3) return "horní část svahu"; if (tpi < -8) return "údolí / úpatí"; if (tpi < -3) return "dolní část svahu"; return slope < 3 ? "rovina / plošina" : "střední část svahu"; }
const DRUH = { 2: "orná půda", 3: "chmelnice", 4: "vinice", 5: "zahrada", 6: "ovocný sad", 7: "trvalý travní porost", 10: "lesní pozemek", 11: "vodní plocha", 13: "zastavěná plocha a nádvoří", 14: "ostatní plocha" };
const nz = v => (v == null || v === "Null" || v === "" || v === " ") ? null : String(v).trim();
function agsIdentifyURL(svc, layers, lon, lat) { const d = .002; return `${svc}/identify?geometry=${lon.toFixed(7)},${lat.toFixed(7)}&geometryType=esriGeometryPoint&sr=4326&layers=${layers}&tolerance=0&mapExtent=${(lon - d).toFixed(6)},${(lat - d).toFixed(6)},${(lon + d).toFixed(6)},${(lat + d).toFixed(6)}&imageDisplay=400,400,96&returnGeometry=false&f=json`; }
const KR = { 0: "velmi teplý, suchý", 1: "teplý, suchý", 2: "teplý, mírně suchý", 3: "teplý, mírně vlhký", 4: "mírně teplý, suchý", 5: "mírně teplý, mírně vlhký", 6: "mírně teplý, vlhký", 7: "mírně chladný, vlhký", 8: "chladný, vlhký", 9: "velmi chladný, vlhký" };
const SE = { 0: "rovina 0–1°, všesměrná", 1: "mírný sklon 1–3°, všesměrná", 2: "mírný svah 3–7°, všesměrná", 3: "střední svah 7–12°, jižní", 4: "střední svah 7–12°, severní", 5: "výrazný svah 12–17°, jižní", 6: "výrazný svah 12–17°, severní", 7: "příkrý svah 17–25°, jižní", 8: "příkrý svah 17–25°, severní", 9: "sráz nad 25°, všesměrná" };
function decodeBPEJ(c) { const d = c.replace(/\D/g, ""); if (d.length !== 5) return null; return { kod: `${d[0]}.${d.slice(1, 3)}.${d.slice(3, 5)}`, kr: +d[0], krTxt: KR[+d[0]], hpj: d.slice(1, 3), se: +d[3], seTxt: SE[+d[3]], sh: +d[4] }; }
function doy(dstr) { const d = new Date(dstr + "T12:00:00Z"); return Math.round((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5) + 1; }

async function siteTerrain(t) {
  const pts = []; for (const dn of [STEP, 0, -STEP]) for (const de of [-STEP, 0, STEP]) pts.push(offs(t.lat, t.lon, dn, de));
  [[RING, 0], [0, RING], [-RING, 0], [0, -RING]].forEach(([dn, de]) => pts.push(offs(t.lat, t.lon, dn, de)));
  const z = new Array(pts.length).fill(NaN);
  await runPool(pts.map((p, k) => async () => { z[k] = await elev(p[0], p[1]); }), 6);
  const r = computeTerrain(z, t.lat); if (!r) throw new Error(dmrEp ? "bez dat" : "služba DMR 5G neodpovídá"); return r;
}
// Horizont z jedné rastrové dlaždice DMR 5G (exportImage, surová F32 data „bip“): čtverec 4,2 km kolem stromu
// s pixelem cca 40 m, výška se čte po paprscích každých 40 m až do 2 km. Jeden dotaz místo 40 – proto ho jde
// zjišťovat i hromadně. Když dlaždice nejde stáhnout, použije se původní dotazování po bodech.
const HOR_R = 2100, HOR_PX = 105;
async function horTile(t) {
  const [w, s] = offs(t.lat, t.lon, -HOR_R, -HOR_R), [e, n] = offs(t.lat, t.lon, HOR_R, HOR_R);
  const eps = dmrEp ? [dmrEp, ...DMR_EP.filter(x => x !== dmrEp)] : DMR_EP; let last;
  for (const ep of eps) {
    // pixely musí být ve stupních čtvercové, jinak server rozsah upraví a poloha pixelů nesedí
    const H = Math.round(HOR_PX * (n - s) / (e - w));
    const url = `${ep}/exportImage?bbox=${w.toFixed(6)},${s.toFixed(6)},${e.toFixed(6)},${n.toFixed(6)}&bboxSR=4326&imageSR=4326&size=${HOR_PX},${H}&format=bip&pixelType=F32&noData=-9999&interpolation=RSP_BilinearInterpolation&f=image`;
    try {
      const c = new AbortController(), tm = setTimeout(() => c.abort(), 30000);
      const r = await fetch(url, { signal: c.signal }); clearTimeout(tm);
      if (!r.ok) throw new Error("HTTP " + r.status);
      const buf = await r.arrayBuffer(); if (buf.byteLength < HOR_PX * H * 4) throw new Error("neúplná dlaždice");
      return { z: new Float32Array(buf.slice(0, HOR_PX * H * 4)), w, s, e, n, W: HOR_PX, H };
    } catch (x) { last = x; }
  }
  throw last || new Error("dlaždice DMR nedostupná");
}
function tileAt(T, lon, lat) {
  const fx = (lon - T.w) / (T.e - T.w) * T.W - .5, fy = (T.n - lat) / (T.n - T.s) * T.H - .5;
  const x0 = Math.floor(fx), y0 = Math.floor(fy); if (x0 < 0 || y0 < 0 || x0 + 1 >= T.W || y0 + 1 >= T.H) return NaN;
  const v = (x, y) => { const q = T.z[y * T.W + x]; return q > -1000 ? q : NaN; }, ax = fx - x0, ay = fy - y0;
  return v(x0, y0) * (1 - ax) * (1 - ay) + v(x0 + 1, y0) * ax * (1 - ay) + v(x0, y0 + 1) * (1 - ax) * ay + v(x0 + 1, y0 + 1) * ax * ay;
}
async function siteHorizon(t, terrP) {
  const r = await terrP; const z0 = r.elev;
  let T = null; try { T = await horTile(t); } catch (e) {}
  if (T) {
    const ang = {};
    HOR_AZ.forEach(az => { let m = -90; const a = az * Math.PI / 180;
      for (let d = 100; d <= 2000; d += 40) { const p = offs(t.lat, t.lon, d * Math.cos(a), d * Math.sin(a)), z = tileAt(T, p[0], p[1]); if (!isNaN(z)) m = Math.max(m, Math.atan((z - z0) / d) * 180 / Math.PI); }
      ang[az] = m === -90 ? null : m; });
    const vals = HOR_AZ.map(a => ang[a]).filter(v => v != null);
    if (vals.length) return { ang, svf: vals.reduce((s, h) => s + Math.cos(Math.max(0, h) * Math.PI / 180) ** 2, 0) / vals.length, south: Math.max(...[135, 180, 225].map(a => ang[a] ?? -90)), src: "dlaždice" };
  }
  return siteHorizonPoints(t, z0);
}
async function siteHorizonPoints(t, z0) {
  const hz = {};
  const tasks = []; HOR_AZ.forEach(az => HOR_D.forEach(d => { const a = az * Math.PI / 180, p = offs(t.lat, t.lon, d * Math.cos(a), d * Math.sin(a)); tasks.push(async () => { (hz[az] = hz[az] || {})[d] = await elev(p[0], p[1]); }); }));
  await runPool(tasks, 8);
  const ang = {}; HOR_AZ.forEach(az => { let m = -90; HOR_D.forEach(d => { const z = hz[az] && hz[az][d]; if (z != null && !isNaN(z)) m = Math.max(m, Math.atan((z - z0) / d) * 180 / Math.PI); }); ang[az] = m === -90 ? null : m; });
  const vals = HOR_AZ.map(a => ang[a]).filter(v => v != null); if (!vals.length) throw new Error("bez dat");
  const svf = vals.reduce((s, h) => s + Math.cos(Math.max(0, h) * Math.PI / 180) ** 2, 0) / vals.length;
  const south = Math.max(...[135, 180, 225].map(a => ang[a] ?? -90));
  return { ang, svf, south };
}
async function siteGeo(t) {
  const j = await retry(() => getJSON(agsIdentifyURL(SVC.geo, "all:2", t.lon, t.lat)));
  const r = (j.results || []).find(x => x.attributes && x.attributes["Hornina"]); if (!r) throw new Error("bez záznamu");
  const a = r.attributes; return { hornina: nz(a["Hornina"]), typ: nz(a["Horninový typ"]), geneze: nz(a["Geneze"]), utvar: nz(a["Útvar"]), oddeleni: nz(a["Oddělení"]), oblast: nz(a["Oblast"]), region: nz(a["Region"]) };
}
async function siteSoil(t) {
  const j = await retry(() => getJSON(agsIdentifyURL(SVC.soil, "all:1", t.lon, t.lat)));
  const r = (j.results || []).find(x => x.attributes && (x.attributes["dominantní jednotka"] || x.attributes["WRB22 dominant soil name"])); if (!r) throw new Error("bez záznamu");
  const a = r.attributes; return { typ: nz(a["dominantní jednotka"]), dopr: nz(a["doprovodná jednotka"]), substrat: nz(a["půdní substrát"]) || nz(a["půdní substrát TKSP"]), wrb: nz(a["WRB22 dominant soil name"]) };
}
async function siteBPEJ(t) {
  const d = .00002, url = `${SVC.lpis}?service=WFS&version=1.1.0&request=GetFeature&typename=BPEJ_WFS&propertyname=kodBPEJ,VERZE_PLATNOST_DO&bbox=${(t.lat - d).toFixed(6)},${(t.lon - d).toFixed(6)},${(t.lat + d).toFixed(6)},${(t.lon + d).toFixed(6)},EPSG:4326`;
  let txt; try { txt = await retry(() => fetchText(url), 2); } catch (e) { throw new Error("služba LPIS (MZe) nepovoluje přímý dotaz z prohlížeče"); }
  const doc = new DOMParser().parseFromString(txt, "text/xml");
  const feats = [...doc.getElementsByTagNameNS("*", "BPEJ_WFS")].map(f => ({ kod: (f.getElementsByTagNameNS("*", "kodBPEJ")[0] || {}).textContent || "", to: ((f.getElementsByTagNameNS("*", "VERZE_PLATNOST_DO")[0] || {}).textContent || "").trim() })).filter(f => f.kod);
  if (!feats.length) return { none: true };
  const cur = feats.filter(f => !f.to), pool = cur.length ? cur : feats, cnt = {}; pool.forEach(f => cnt[f.kod] = (cnt[f.kod] || 0) + 1);
  const best = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0], b = decodeBPEJ(best); if (!b) return { none: true };
  if (Object.keys(cnt).length > 1) b.alt = Object.keys(cnt).filter(k => k !== best).map(k => (decodeBPEJ(k) || { kod: k }).kod);
  return b;
}
// Open-Meteo (archiv) má přísný limit požadavků (HTTP 429) a data z modelu s mřížkou cca 8 × 11 km – pro každé
// místo vrací řadu nejbližšího bodu mřížky. Proto: 1) lehkým dotazem (1 den, 1 veličina) se zjistí bod mřížky
// pro přesnou polohu stromu, 2) celá 15letá řada se stáhne jednou pro každý bod mřížky s pevnou referenční výškou
// a teplota se pro strom přepočte gradientem 0,65 °C / 100 m (stejně jako to dělá Open-Meteo s parametrem elevation).
// Výsledek je tedy stejný jako při dotazu pro každý strom zvlášť. Požadavky jdou po jednom, při 429 se čeká
// a opakuje; body mřížky i řady se pamatují v IndexedDB.
const MET_REF = 300, LAPSE = 0.0065, metCells = new Map();
let metChain = Promise.resolve(), metLast = 0;
const metGrids = new Map();
const sleep = ms => new Promise(r => setTimeout(r, ms));
function metQueue(fn) { const p = metChain.then(fn); metChain = p.catch(() => {}); return p; }
async function metFetch(url, minGap = 1200) {
  let wait = 8000;
  for (let i = 0; i < 6; i++) {
    const gap = minGap - (Date.now() - metLast); if (gap > 0) await sleep(gap);
    metLast = Date.now();
    const c = new AbortController(), tm = setTimeout(() => c.abort(), 30000);
    let r; try { r = await fetch(url, { signal: c.signal }); } catch (e) { clearTimeout(tm); if (i >= 2) throw e; await sleep(2000); continue; }
    clearTimeout(tm);
    if (r.status === 429 || r.status >= 500) {
      const ra = +r.headers.get("retry-after"); await sleep(ra > 0 ? ra * 1000 : wait); wait = Math.min(wait * 2, 90000); continue;
    }
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }
  throw new Error("HTTP 429 – limit požadavků, zkuste to později");
}
async function idbKv() { try { return (await import("./idb.js")).kv; } catch (e) { return null; } }
// bod mřížky modelu pro přesnou polohu (lehký dotaz)
async function metGrid(lat, lon) {
  const la = lat.toFixed(4), lo = lon.toFixed(4), key = `metgrid|${la},${lo}`;
  if (!metGrids.has(key)) {
    const p = (async () => {
      const kv = await idbKv(); try { const c = kv && await kv.get(key); if (c && c.lat != null) return c; } catch (e) {}
      const j = await metQueue(() => metFetch(`${SVC.meteo}?latitude=${la}&longitude=${lo}&start_date=${CLIM_Y[1]}-01-01&end_date=${CLIM_Y[1]}-01-01&daily=temperature_2m_min`, 250));
      if (!j || j.latitude == null) throw new Error("bod mřížky nezjištěn");
      const g = { lat: j.latitude, lon: j.longitude };
      try { kv && await kv.set(key, g); } catch (e) {}
      return g;
    })();
    p.catch(() => metGrids.delete(key)); metGrids.set(key, p);
  }
  return metGrids.get(key);
}
// 15letá řada pro bod mřížky (dotaz přímo na souřadnice bodu vrátí tentýž bod)
async function metCell(g) {
  const la = g.lat.toFixed(5), lo = g.lon.toFixed(5), key = `met|${CLIM_Y[0]}-${CLIM_Y[1]}|${la},${lo}`;
  if (!metCells.has(key)) {
    const p = (async () => {
      const kv = await idbKv(); try { const c = kv && await kv.get(key); if (c && c.time) return c; } catch (e) {}
      const url = `${SVC.meteo}?latitude=${la}&longitude=${lo}&elevation=${MET_REF}&start_date=${CLIM_Y[0]}-01-01&end_date=${CLIM_Y[1]}-12-31&daily=temperature_2m_min,precipitation_sum&timezone=Europe%2FPrague`;
      const j = await metQueue(() => metFetch(url));
      if (!j || !j.daily || !j.daily.time) throw new Error("žádná data");
      const c = { time: j.daily.time, tmin: j.daily.temperature_2m_min, pr: j.daily.precipitation_sum };
      try { kv && await kv.set(key, c); } catch (e) {}
      return c;
    })();
    p.catch(() => metCells.delete(key)); metCells.set(key, p);
  }
  return metCells.get(key);
}
async function siteClimate(t, terrP) {
  let el = t.alt ?? 300; try { const r = await terrP; el = Math.round(r.elev); } catch (e) {}
  let c, g; try { g = await metGrid(t.lat, t.lon); c = await metCell(g); } catch (e) { throw new Error("Open-Meteo neodpovídá (" + e.message + ")"); }
  const dT = (MET_REF - el) * LAPSE;
  const j = { daily: { time: c.time, precipitation_sum: c.pr, temperature_2m_min: c.tmin && c.tmin.map(v => v == null ? null : Math.round((v + dT) * 10) / 10) } };
  if (!j || !j.daily) throw new Error("žádná data");
  const T = j.daily.time, tmin = j.daily.temperature_2m_min, pr = j.daily.precipitation_sum, years = {};
  T.forEach((d, k) => {
    const y = +d.slice(0, 4); const Y = years[y] = years[y] || { p: 0, pn: 0, tn: 0, late: false, lateN: 0, last: null };
    if (pr && pr[k] != null) { Y.p += pr[k]; Y.pn++; }
    const tm = tmin ? tmin[k] : null; if (tm == null) return; Y.tn++;
    const n = doy(d); if (n < 182 && tm <= 0) Y.last = n;
    if (n >= 110 && n <= 151 && tm <= -1) { Y.late = true; Y.lateN++; }
  });
  const yp = Object.values(years).filter(y => y.pn >= 330), yt = Object.values(years).filter(y => y.tn >= 330);
  if (!yp.length && !yt.length) throw new Error("neúplná data");
  const n = Math.max(1, yt.length), lasts = yt.map(y => y.last).filter(v => v != null);
  return { precip: yp.length ? yp.reduce((s, y) => s + y.p, 0) / yp.length : null, prob: yt.length ? yt.filter(y => y.late).length / n : null, lateN: yt.length ? yt.reduce((s, y) => s + y.lateN, 0) / n : null,
    last: lasts.length ? lasts.reduce((a, b) => a + b, 0) / lasts.length : null, years: yt.length, elev: el, grid: [g.lat, g.lon] };
}
export function computeRisk(c, r) {
  if (!c || c.prob == null) return null;
  let sc = c.prob; const why = [`mráz po 20. 4. v ${Math.round(c.prob * 100)} % let`];
  if (r && !r.err) {
    if (/údolí|dolní/.test(r.pos)) { sc += .15; why.push("poloha v údolí / na úpatí – hromadění studeného vzduchu"); }
    else if (/hřbet|horní/.test(r.pos)) { sc -= .1; why.push("vyvýšená poloha – studený vzduch odtéká"); }
    else if (r.pos.startsWith("rovina") && r.tpi < 0) { sc += .05; why.push("plošina v mírné sníženině"); }
    if (r.slope >= 5 && r.slope < 25 && r.tpi >= -3) sc -= .03;
  }
  const k = sc < .2 ? "n" : sc < .45 ? "s" : "v"; return { k, label: { n: "nízké", s: "střední", v: "vysoké" }[k], score: sc, why };
}
async function siteKatastr(t) {
  const j = await retry(() => getJSON(`${RUIAN}/5/query?geometry=${t.lon.toFixed(7)},${t.lat.toFixed(7)}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=id,cisloparcely,druhcislovanikod,druhpozemkukod,vymeraparcely,katastralniuzemi&returnGeometry=false&f=json`));
  if (j.error) throw new Error(j.error.message);
  const a = j.features && j.features[0] && j.features[0].attributes; if (!a) throw new Error("parcela nenalezena");
  let ku = null; try { const k = await getJSON(`${RUIAN}/7/query?where=kod%3D${a.katastralniuzemi}&outFields=nazev&returnGeometry=false&f=json`); ku = k.features && k.features[0] ? k.features[0].attributes.nazev : null; } catch (e) {}
  return { id: a.id, cislo: (a.druhcislovanikod === 1 ? "st. " : "") + a.cisloparcely, druh: DRUH[a.druhpozemkukod] || ("kód " + a.druhpozemkukod), vymera: a.vymeraparcely, ku, kuKod: a.katastralniuzemi };
}

// Zjistí chybějící části. existing = dosavadní data (jen pokud sedí poloha). onPart(part, value) se volá průběžně.
// parts = které části zjišťovat (výchozí všechny; hromadné doplnění vynechává náročné klima a horizont).
export async function fetchSite(t, existing, onPart, parts = SITE_PARTS) {
  const S = { ...(existing || {}) };
  const run = (p, fn) => S[p] && !S[p].err ? Promise.resolve(S[p]) : p !== "terr" && !parts.includes(p) ? Promise.resolve(S[p]) : fn().then(v => { S[p] = v; onPart && onPart(p, v, S); return v; }, e => { S[p] = { err: e.message || String(e) }; onPart && onPart(p, S[p], S); throw e; });
  const terrP = run("terr", () => siteTerrain(t)); terrP.catch(() => {});
  await Promise.allSettled([terrP, run("hor", () => siteHorizon(t, terrP)), run("geo", () => siteGeo(t)), run("soil", () => siteSoil(t)), run("bpej", () => siteBPEJ(t)), run("clim", () => siteClimate(t, terrP)), run("kat", () => siteKatastr(t))]);
  S.risk = computeRisk(S.clim && !S.clim.err ? S.clim : null, S.terr && !S.terr.err ? S.terr : null);
  return S;
}

// hrubé pořadí kvality půdy (hloubka, živiny, vláha) 5 = nejlepší; první shoda platí
const SOIL_RANK = [
  [/^kambizem rankerová/, 2], // mělká – i když bohatá na živiny
  [/^(černozem|černice|hnědozem(?! oglejená)|fluvizem(?! glejová))/, 5],
  [/^(pararendzina|luvizem)|^kambizem .*eutrofní/, 4],
  [/^kambizem (modální|luvická|pelická)|mesobazická|^hnědozem oglejená|^regozem karbonátová|^rendzina/, 3],
  [/^kambizem|^regozem|^ranker kambický|^fluvizem glejová/, 2],
  [/^(ranker|litozem|glej|pseudoglej|stagnoglej|podzol|kryptopodzol|organozem|antropozem)/, 1],
];
export const soilRank = typ => { if (!typ) return null; const r = SOIL_RANK.find(([re]) => re.test(typ)); return r ? r[1] : null; };
