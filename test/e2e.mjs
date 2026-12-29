// End-to-end test ve skutečném Chrome (headless): data katalogu se zkopírují do OPFS
// (stejné rozhraní FileSystemDirectoryHandle jako u složky vybrané uživatelem) a aplikace nad nimi běží.
//   node test/e2e.mjs [složka s daty] [složka pro snímky]      (E2E_ONLY=detail,teren – jen vybrané sekce, viz níže)
import { createHash } from "node:crypto";
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import puppeteer, { KnownDevices } from "puppeteer-core";
import { zipFiles } from "../src/core/zip.js";
import { fakeTelegram } from "./fake-telegram.mjs";

const DATA = path.resolve(process.argv[2] || "data"), SHOTS = path.resolve(process.argv[3] || "test/shots"), DIST = path.resolve("dist");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
await fs.mkdir(SHOTS, { recursive: true });
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".webmanifest": "application/manifest+json" };
async function walk(d, pre = "") { const o = []; for (const e of await fs.readdir(d, { withFileTypes: true })) { if (e.name.startsWith(".")) continue; e.isDirectory() ? o.push(...await walk(path.join(d, e.name), pre + e.name + "/")) : o.push(pre + e.name); } return o; }
// test hromadného doplnění: 3 stromům se při servírování odebere klima, Poznatky ho mají doplnit
const NOCLIM = new Map();
for (const f of (await fs.readdir(path.join(DATA, "stromy"))).filter(f => f.endsWith(".json")).sort()) {
  if (NOCLIM.size >= 3) break;
  const r = JSON.parse(await fs.readFile(path.join(DATA, "stromy", f), "utf8"));
  if (!r.archived && r.lat != null && r.site && r.site.key === `${r.lat},${r.lon}` && r.site.clim && !r.site.clim.err && r.site.terr) { delete r.site.clim; delete r.site.risk; NOCLIM.set("stromy/" + f, JSON.stringify(r, null, 1) + "\n"); }
}
// sekce ohrozeni začíná s neposouzenými stromy: skutečná hodnocení se z testovací kopie vynechají (data na disku se nemění)
if (!process.env.E2E_ONLY || process.env.E2E_ONLY.split(",").map(x => x.trim()).includes("ohrozeni")) for (const f of (await fs.readdir(path.join(DATA, "stromy"))).filter(f => f.endsWith(".json"))) {
  const k = "stromy/" + f, r = JSON.parse(NOCLIM.get(k) || await fs.readFile(path.join(DATA, k), "utf8"));
  if ((r.obs || []).some(o => o.kind === "threat")) { r.obs = r.obs.filter(o => o.kind !== "threat"); NOCLIM.set(k, JSON.stringify(r, null, 1) + "\n"); }
}
let DOWN = false; // true = server neodpovídá (zkouška běhu bez internetu)
const srv = http.createServer(async (req, res) => {
  if (DOWN) return req.destroy();
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p === "/__seed") { res.writeHead(200, { "content-type": "text/html" }); res.end("<!doctype html><title>seed</title>"); return; }
  if (p === "/__list") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify((await walk(DATA)).filter(f => /^(oskeruse\.json$|analyza-okoli\.json$|ke-kontrole\.json$|stromy\/|sady\/|foto\/)/.test(f)))); return; }
  if (p.startsWith("/__data/") && NOCLIM.has(p.slice(8))) { res.writeHead(200, { "content-type": "application/json" }); res.end(NOCLIM.get(p.slice(8))); return; }
  if (p === "/teren") { res.writeHead(301, { location: "/teren/" }).end(); return; }
  const f = p.startsWith("/__data/") ? path.join(DATA, p.slice(8)) : path.join(DIST, p.endsWith("/") ? p + "index.html" : p);
  try { const b = await fs.readFile(f); res.writeHead(200, { "content-type": types[path.extname(f)] || "application/octet-stream" }); res.end(b); } catch { res.writeHead(404).end(); }
}).listen(+(process.env.PORT || 0));
const BASE = `http://localhost:${srv.address().port}`;
// Intel verze Node na Apple Silicon by i Chrome spustila v emulaci (několikrát pomalejší) → přes test/chrome-arm.sh nativně
const { execFileSync } = await import("node:child_process"), emul = process.platform === "darwin" && process.arch === "x64" && (() => { try { return execFileSync("sysctl", ["-n", "hw.optional.arm64"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() === "1"; } catch (e) { return false; } })();
const browser = await puppeteer.launch({ executablePath: emul ? new URL("./chrome-arm.sh", import.meta.url).pathname : CHROME, env: { ...process.env, CHROME_BIN: CHROME }, headless: true, userDataDir: process.env.CHROME_PROFILE || undefined, args: ["--window-size=1440,960", "--no-first-run", "--no-default-browser-check"], defaultViewport: { width: 1440, height: 960 } });
// falešný Telegram: stránky ho volají přes window.__tgFetch → Node
const TGF = fakeTelegram();
async function tgBridge(pg) {
  await pg.exposeFunction("__tgNode", async (url, fields) => {
    let body; if (fields) { body = new FormData(); for (const [k, v] of fields) typeof v === "string" ? body.append(k, v) : body.append(k, new File([Buffer.from(v.b64, "base64")], v.name)); }
    if (TGF.down) throw new Error("bez signálu");
    const r = await TGF.fetch(url, { method: body ? "POST" : "GET", body });
    return { status: r.status, ct: r.headers.get("content-type") || "", b64: Buffer.from(await r.arrayBuffer()).toString("base64") };
  });
  await pg.evaluateOnNewDocument(() => {
    const b64 = u8 => { let s = ""; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return btoa(s); };
    window.__tgFetch = async (url, init = {}) => {
      let fields = null;
      if (init.body instanceof FormData) { fields = []; for (const [k, v] of init.body) fields.push([k, v instanceof Blob ? { name: v.name, b64: b64(new Uint8Array(await v.arrayBuffer())) } : v]); }
      const r = await window.__tgNode(String(url), fields), bin = atob(r.b64), u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      return new Response(u8, { status: r.status, headers: { "content-type": r.ct } });
    };
  });
}
const page = await browser.newPage();
await tgBridge(page);
const errors = [];
page.on("pageerror", e => errors.push("pageerror: " + e.message));
page.on("console", m => { if (m.text().startsWith("[sw]")) console.log("    " + m.text()); if (m.text().startsWith("[čas]")) console.log("    " + m.text()); if (m.type() === "error" && !/Failed to load resource|ERR_|net::|CORS|status of 4|status of 5/.test(m.text())) errors.push("console: " + m.text()); });
let ok = 0, fail = 0;
const check = (name, cond, info = "") => { if (cond) { ok++; console.log("  ✓", name, info); } else { fail++; console.log("  ✗", name, info); } };
const shot = n => page.screenshot({ path: path.join(SHOTS, n + ".png") });

// 1) data do OPFS
await page.goto(BASE + "/__seed");
const seedMs = await page.evaluate(async () => {
  const t0 = performance.now();
  const root = await navigator.storage.getDirectory();
  try { await root.removeEntry("katalog", { recursive: true }); } catch (e) {}
  const kat = await root.getDirectoryHandle("katalog", { create: true });
  const files = await (await fetch("/__list")).json();
  let i = 0;
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (i < files.length) {
      const f = files[i++]; const parts = f.split("/"); let d = kat;
      for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
      const w = await (await d.getFileHandle(parts.at(-1), { create: true })).createWritable();
      let b = await (await fetch("/__data/" + f.split("/").map(encodeURIComponent).join("/"))).blob();
      if (/^stromy\/[^/]+\.json$/.test(f)) { const t = await b.text(); if (/"visit":/.test(t)) b = new Blob([JSON.stringify({ ...JSON.parse(t), visit: null }, null, 2)]); } // testy začínají s prázdným seznamem k návštěvě
      await w.write(b); await w.close();
    }
  }));
  return Math.round(performance.now() - t0);
});
console.log(`data zkopírována do OPFS za ${seedMs} ms`);
await page.evaluateOnNewDocument(() => {
  window.__oskeruseFolder = navigator.storage.getDirectory().then(r => r.getDirectoryHandle("katalog"));
  window.__fruitCatOnly = JSON.parse(sessionStorage.getItem("fruitCatOnly") || "[]"); // kategorie plodů se jinak počítají ze všech fotek na pozadí a brzdily by ostatní sekce
});
// jméno uživatele do IndexedDB
await page.goto(BASE + "/__seed");
await page.evaluate(() => new Promise(r => { const q = indexedDB.open("oskeruse", 1); q.onupgradeneeded = () => { q.result.createObjectStore("files"); q.result.createObjectStore("kv"); }; q.onsuccess = () => { const t = q.result.transaction("kv", "readwrite"); t.objectStore("kv").put("Testér", "user"); t.oncomplete = () => { q.result.close(); r(); }; }; }));

// 2) první načtení (bez mezipaměti)
let t0 = Date.now();
await page.goto(BASE + "/index.html");
await page.waitForFunction(() => document.querySelectorAll("#list li[data-id]").length > 100 && document.getElementById("welcome").hidden, { timeout: 60000 });
const cold = Date.now() - t0;
const nTrees = await page.$eval("#sAll", e => +e.textContent);
// počítadlo nahoře ukazuje stromy v evidenci (bez vyřazených)
let nFiles = 0; for (const f of (await fs.readdir(path.join(DATA, "stromy"))).filter(f => f.endsWith(".json"))) if (!JSON.parse(await fs.readFile(path.join(DATA, "stromy", f), "utf8")).archived) nFiles++;
check("první načtení katalogu", nTrees === nFiles, `${nTrees} stromů (souborů ${nFiles}) za ${cold} ms`);
await new Promise(r => setTimeout(r, 1500)); await shot("01-mapa");
{ // kontrola složky (klik na stav) nesmí posunout obsah hlavičky
  const pos = () => page.evaluate(() => [...document.querySelectorAll("header > *, header .stats, header .syncst")].map(e => Math.round(e.getBoundingClientRect().left)).join(","));
  const before = await pos(), seen = new Set([before]);
  await page.click("#syncSt");
  for (let i = 0; i < 25; i++) { seen.add(await pos()); await new Promise(r => setTimeout(r, 40)); }
  check("hlavička se při kontrole složky neposouvá", seen.size === 1, [...seen].join(" | "));
}
{ // mapa: husté oblasti stromů
  await page.click("#showDens"); await new Promise(r => setTimeout(r, 600));
  const d = await page.evaluate(() => ({ n: document.querySelectorAll(".leaflet-tooltip.dens-lbl").length, leg: document.getElementById("legend")?.textContent || document.querySelector(".legend")?.textContent || "" }));
  await page.evaluate(() => window.oskeruse.hooks.fitPoints(window.oskeruse.trees.filter(t => t.has && ["Skalky", "Encovany", "Holý vrch", "Křešice"].includes(t.area)).map(t => [t.lat, t.lon])));
  await new Promise(r => setTimeout(r, 1500)); await shot("01b-huste-oblasti");
  check("mapa: husté oblasti stromů", d.n >= 5 && /Husté oblasti/.test(d.leg), `${d.n} oblastí`);
  await page.$eval("#densEps", e => { e.value = "600"; e.dispatchEvent(new Event("input")); }); await page.$eval("#densN", e => { e.value = "20"; e.dispatchEvent(new Event("input")); }); await page.$eval("#densGap", e => { e.value = "300"; e.dispatchEvent(new Event("input")); });
  await new Promise(r => setTimeout(r, 1000));
  const d2 = await page.evaluate(() => { const L = [...document.querySelectorAll(".leaflet-tooltip.dens-lbl")].filter(e => +getComputedStyle(e).opacity > .5); return { n: L.length, nums: L.map(e => +e.textContent), leg: document.getElementById("legend").textContent }; });
  check("mapa: husté oblasti – nastavitelný počet stromů a okruh", d2.n > 0 && d2.n !== d.n && d2.nums.every(v => v >= 20) && /20 stromů v okruhu 600 m/.test(d2.leg), `${d.n} → ${d2.n} oblastí (${d2.nums.join(", ")})`);
  { const area = () => page.evaluate(() => [...document.querySelectorAll(".leaflet-tooltip.dens-lbl")].length);
    await page.$eval("#densSmooth", e => { e.value = "60"; e.dispatchEvent(new Event("input")); }); await new Promise(r => setTimeout(r, 800)); await shot("01c-huste-vyhlazene");
    const lbl = await page.$eval("#densSmoothV", e => e.textContent);
    await page.$eval("#densSmooth", e => { e.value = "0"; e.dispatchEvent(new Event("input")); }); await new Promise(r => setTimeout(r, 400));
    check("mapa: husté oblasti – posuvník vyhlazení obrysu", /vyhlazení \d+ m/.test(lbl) && (await area()) > 0, lbl); }
  await page.$eval("#densEps", e => { e.value = "400"; e.dispatchEvent(new Event("input")); }); await page.$eval("#densN", e => { e.value = "4"; e.dispatchEvent(new Event("input")); }); await page.$eval("#densGap", e => { e.value = "600"; e.dispatchEvent(new Event("input")); });
  await page.click("#showDens"); await new Promise(r => setTimeout(r, 300));
}

// E2E_ONLY=detail,teren… – spustí jen vybrané sekce (načtení katalogu běží vždy); bez proměnné vše:
//   cache (3) · detail (4–7) · sady (8–9) · strom (10–10b) · filtry (10c) · poznatky (11: tabulka, přehled, poznatky) · kontrola (pozorování plodů, Kontrola dat) · plody (plody změřené z fotky) · teren (12)
const ONLY = (process.env.E2E_ONLY || "").split(",").map(s => s.trim()).filter(Boolean);
const SECS = ["cache", "detail", "sady", "strom", "filtry", "poznatky", "plan", "ohrozeni", "kontrola", "plody", "kategorie", "teren"];
for (const s of ONLY) if (!SECS.includes(s)) { console.error(`Neznámá sekce ${s}, možnosti: ${SECS.join(", ")}`); process.exit(2); }
const on = s => !ONLY.length || ONLY.includes(s);
// nakreslená fotka plodů s pravítkem, ze které jdou odečíst rozměry
async function rulerPhoto(file, coinKc = 0) { const { photo, coin } = await import("./plody-foto.mjs"), { COINS } = await import("../src/core/coin-model.js"), i = photo({ ruler: !coinKc }); if (coinKc) coin(i, COINS[coinKc], 1200, 700); (await import("node:child_process")).execFileSync("magick", ["-size", `${i.W}x${i.H}`, "-depth", "8", "rgb:-", "-quality", "95", file], { input: Buffer.from(i.d) }); }
// přidání pozorování v detailu stromu: záložka Měření → tlačítko druhu → formulář → uložit (detail se překreslí)
async function addObs(kind, fields = {}) {
  await page.click('#detail [data-dtab="m"]'); await page.click(`#detail [data-oadd="${kind}"]`); await page.waitForSelector(`#oForm[data-k="${kind}"]`);
  for (const [n, v] of Object.entries(fields)) await page.$eval(`#oForm [name=${n}]`, (e, v) => { e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); }, v);
  const live = await page.$eval("#oLive", e => e.textContent);
  await page.click("#oForm button.primary"); await page.waitForFunction(() => !document.querySelector("#oForm"), { timeout: 10000 }).catch(() => {});
  return live;
}
// každá sekce začíná čerstvě načtenou aplikací (bez hledání, filtrů, otevřeného detailu a uložených předvoleb), aby šla
// spustit sama i s ostatními; úpravy stromů z předchozích sekcí v testovací kopii zůstávají
let started = false;
async function fresh(name) {
  if (started) {
    await page.evaluate(() => localStorage.clear()); await page.goto(BASE + "/__seed"); await page.goto(BASE + "/index.html");
    await page.waitForFunction(() => document.querySelectorAll("#list li[data-id]").length > 100 && document.getElementById("welcome").hidden && /\d\d:\d\d/.test(document.getElementById("syncSt").textContent), { timeout: 30000 });
  }
  started = true; console.log("  – " + name);
}
const tlText = () => page.$eval("#detail .tl", e => e.textContent).catch(() => "");
if (on("cache")) {
await fresh("cache");
// 3) opětovné načtení z mezipaměti
t0 = Date.now();
await page.reload();
await page.waitForFunction(() => document.querySelectorAll("#list li[data-id]").length > 100 && document.getElementById("welcome").hidden, { timeout: 30000 });
const warm = Date.now() - t0;
await page.waitForFunction(() => /\d\d:\d\d/.test(document.getElementById("syncSt").textContent), { timeout: 30000 });
const warmFull = Date.now() - t0;
check("bez falešné nabídky aktualizace", await page.$eval("#upd", e => getComputedStyle(e).display === "none"));
check("načtení z mezipaměti", warm < cold || warm < 1500, `zobrazeno za ${warm} ms, kontrola složky hotova za ${warmFull} ms`);
{ // mezipaměť pro běh bez internetu: telefon s terénní aplikací nestahuje katalog, ten se uloží až po otevření
  const ctx = await browser.createBrowserContext(), pg = await ctx.newPage(), files = () => pg.evaluate(async () => { const o = {}; for (const k of await caches.keys()) if (k.startsWith("oskeruse-")) for (const r of await (await caches.open(k)).keys()) o[new URL(r.url).pathname] = 1; return Object.keys(o); });
  const until = async f => { for (let i = 0; i < 60; i++) { if (await f().catch(() => false)) return true; await new Promise(r => setTimeout(r, 150)); } return false; };
  const boot = sel => pg.evaluate(s => !!document.querySelector(s) && typeof __VERSION__ === "string", sel);
  const offline = async (url, sel) => { DOWN = true; srv.closeAllConnections?.(); try { await pg.goto(BASE + url, { waitUntil: "load", timeout: 10000 }); return await until(() => boot(sel)); } catch (e) { return String(e.message); } finally { DOWN = false; } };
  await pg.goto(BASE + "/teren/"); await pg.evaluate(() => navigator.serviceWorker.ready.then(() => 1)); await until(() => pg.evaluate(() => !!navigator.serviceWorker.controller));
  const f1 = await files(), off1 = await offline("/teren/", "#upd");
  await pg.goto(BASE + "/"); const got = await until(async () => { const f = await files(); return f.includes("/app.js") && f.includes("/app.css"); }), off2 = await offline("/", "#list"), off3 = await offline("/teren/", "#upd");
  check("bez internetu: terénní aplikace neukládá katalog, katalog se uloží po otevření", f1.includes("/teren/app.js") && !f1.includes("/app.js") && !f1.includes("/index.html") && off1 === true && got && off2 === true && off3 === true, JSON.stringify({ f1: f1.length, off1, got, off2, off3 }));
  await ctx.close(); }

}

if (on("detail")) {
await fresh("detail");
// 4) detail stromu s fotkami
await page.type("#q", "ohnivka"); await new Promise(r => setTimeout(r, 300)); await page.keyboard.press("Escape");
await page.click("#list li[data-id]"); await page.waitForSelector("#detail .gal img[src^='blob:']", { timeout: 10000 });
const nImgs = await page.$$eval("#detail .gal img", a => a.length);
const ohnivka = (await Promise.all((await fs.readdir(path.join(DATA, "stromy"))).filter(f => f.endsWith(".json")).map(async f => JSON.parse(await fs.readFile(path.join(DATA, "stromy", f), "utf8"))))).find(r => r.inv == 22);
const nExp = ohnivka.photos.filter(p => !p.deleted).length;
check("fotky v detailu", nImgs === nExp, `${nImgs} z ${nExp} náhledů`);
await new Promise(r => setTimeout(r, 1200)); await shot("02-detail");
{ // hlavička se souhrnem a záložky detailu (Přehled · Měření · Fotky · Místo), vždy jedna viditelná
  await page.click('#detail [data-dtab="p"]');
  const d = await page.evaluate(() => ({ tabs: [...document.querySelectorAll("#detail [data-dtab]")].map(b => b.textContent.trim()), vis: [...document.querySelectorAll("#detail [data-pane]")].filter(p => !p.hidden).map(p => p.dataset.pane), facts: [...document.querySelectorAll("#detail .dfacts")].map(e => e.textContent).join(" | "), strip: document.querySelectorAll("#detail .dstrip button[data-ph]").length }));
  await page.click('#detail [data-dtab="f"]'); const f = await page.evaluate(() => [...document.querySelectorAll("#detail [data-pane]")].filter(p => !p.hidden).map(p => p.dataset.pane).join());
  await page.click('#detail .dstrip .more').catch(() => {}); await page.click('#detail [data-dtab="s"]'); await new Promise(r => setTimeout(r, 300)); await shot("02c-detail-misto");
  await page.click('#detail [data-dtab="p"]');
  check("detail: souhrn v hlavičce a záložky", d.tabs.length === 4 && /^Přehled/.test(d.tabs[0]) && d.tabs[2].replace(/\s+/g, " ") === `Fotky ${nExp}` && d.vis.join() === "p" && f === "f" && /m n\. m\./.test(d.facts) && /obvod/.test(d.facts) && d.strip >= 3, JSON.stringify({ ...d, f })); }
{ // úplnost údajů: kroužek v hlavičce a sekce „Co doplnit“ se stejným číslem
  const sc = await page.evaluate(() => ({ ring: document.querySelector("#detail .sc-ring text")?.textContent, sec: document.querySelector("#dScore .sc-head b")?.textContent, rows: document.querySelectorAll("#dScore .sc-tbl tr").length, ok: !!document.querySelector("#dScore")?.textContent.includes("Splněno"), old: !!document.querySelector('#dScore [data-fix="edit:fp_shape"]') || /Vlastnosti plodů/.test(document.querySelector("#dScore")?.textContent) }));
  await page.click("#detail .sc-ring"); await new Promise(r => setTimeout(r, 700)); await shot("02b-detail-uplnost");
  check("detail: úplnost údajů (kroužek a co doplnit)", sc.ring && sc.ring === sc.sec && +sc.ring >= 0 && +sc.ring <= 100 && (sc.rows > 1 || +sc.ring === 100) && !sc.old, JSON.stringify(sc)); }
{ // řádek fotek v oddílu Plody má každý strom s fotkou plodů, i když jsou fotky vidět už v pruhu nahoře
  const r = await page.evaluate(() => { const o = window.oskeruse, id = o.sel, T = o.trees.filter(t => !t.archived && t.photos.some(p => p.kind === "fruit")), few = T.filter(t => t.photos.length <= 5).slice(0, 12), X = [...few, ...T.filter(t => t.photos.length > 5).slice(0, 5)];
    const bad = X.filter(t => { o.hooks.select(t.id); const n = t.photos.filter(p => p.kind === "fruit").length; return document.querySelectorAll("#detail .fcard .fstrip [data-ph]").length !== (n > 6 ? 5 : n); }).map(t => t.inv); o.hooks.select(id); return { few: few.length, all: X.length, bad }; });
  check("detail: fotky plodů v oddílu Plody vždy", r.few > 0 && !r.bad.length, JSON.stringify(r)); }
{ // historie změn: odkaz dole v detailu seznam opravdu ukáže; záložka Historie pro celý katalog
  await page.click('#detail [data-dtab="p"]'); await page.$eval("#histBtn", e => e.scrollIntoView({ block: "end" })); await page.click("#histBtn"); await new Promise(r => setTimeout(r, 900)); await shot("02f-historie-stromu");
  const seen = await page.evaluate(() => { const l = document.querySelector("#hist li"), r = l?.getBoundingClientRect(), d = document.getElementById("detail").getBoundingClientRect(); return !!r && r.top >= d.top && r.bottom <= Math.min(d.bottom, innerHeight); });
  const noTab = !await page.$('.tab[data-v="vHist"]'); await page.click("#settingsBtn"); await page.waitForSelector("#sHist"); await page.click("#sHist"); await page.waitForSelector("#vHist.on .hi-row"); await shot("02g-historie-katalogu");
  const st = () => page.evaluate(() => ({ days: document.querySelectorAll("#hiList h3").length, who: [...new Set([...document.querySelectorAll("#hiList .hi-who b")].map(e => e.textContent))], ids: [...new Set([...document.querySelectorAll("#hiList a[data-id]")].map(e => e.dataset.id))] }));
  const all = await st(), more = await page.evaluate(() => { const b = document.querySelector("#hiList [data-more]"), ul = b.previousElementSibling, want = Math.min(200 + ul.children.length, ul.children.length + +b.textContent.match(/\d+/)[0]); b.click(); return ul.children.length === want; });
  // bloky netrvají celý den, u změn je vidět hodnota; nová úprava ukáže původní i novou
  const gran = await page.evaluate(() => ({ long: [...document.querySelectorAll("#hiList .hi-who span")].filter(e => { const m = e.textContent.match(/^(\d+):\d+–(\d+):/); return m && m[2] - m[1] > 6; }).length, vals: [...document.querySelectorAll("#hiList .hi-c")].filter(e => /\d/.test(e.textContent)).length }));
  const edit = await page.evaluate(async () => { const o = window.oskeruse, id = o.sel, old = o.byId[id].rec.note || null; await o.hooks.saveTree(id, () => ({ note: "první" })); await o.hooks.saveTree(id, () => ({ note: "druhá" })); const x = document.querySelector("#hiList li").textContent; await o.hooks.saveTree(id, () => ({ note: old })); return /poznámka první → druhá/.test(x); });
  const t = await page.evaluate(() => { const o = window.oskeruse, t = o.byId[o.sel], n = t.rec.history.at(-1); return { id: t.id, inv: String(t.inv), who: n.from || n.by }; });
  await page.type("#hiQ", t.inv); await page.select("#hiWho", t.who); const one = await st();
  await page.$eval("#hiQ", e => { e.value = "tohle není strom"; e.dispatchEvent(new Event("input")); }); const none = await st(); await page.$eval("#hiQ", e => { e.value = ""; e.dispatchEvent(new Event("input")); }); await page.select("#hiWho", "");
  check("historie stromu je po kliknutí vidět", seen); await page.click("#hiClose"); const closed = await page.$eval("#vMap", e => e.classList.contains("on")); check("historie katalogu: z Nastavení, dny, výběr stromu a autora, rozbalení", noTab && closed && all.days === 7 && all.who.length >= 3 && all.who.includes("automatické úpravy") && !all.who.some(w => /^import|měření plodů/.test(w)) && more && gran.long <= 1 && gran.vals > 20 && edit && one.ids.join() === t.id && one.who.join() === t.who && none.days === 0, JSON.stringify({ gran, edit, d: all.days, w: all.who.length, more, one, none }));
  await page.click('.tab[data-v="vMap"]'); }
{ // fotka stromu vyfocená daleko od jeho polohy: upozornění u náhledu i ve velkém zobrazení
  const id = await page.evaluate(() => { const o = window.oskeruse, t = o.byId[o.sel], p = t.rec.photos.find(p => !p.deleted && p.kind !== "fruit" && p.kind !== "seed"); return o.hooks.saveTree(t.id, r => ({ photos: r.photos.map(x => x.id === p.id ? { ...x, gps: { lat: r.lat + .0278, lon: r.lon } } : x) })).then(() => p.id); });
  await page.click('#detail [data-dtab="f"]'); const g = await page.$eval(`#detail [data-ph="${id}"] .ph-far`, e => e.textContent).catch(() => null); await new Promise(r => setTimeout(r, 500)); await shot("02d-fotka-daleko");
  await page.evaluate(id => document.querySelector(`#detail [data-ph="${id}"]`).click(), id); await page.waitForSelector("#lb.on"); const l = await page.$eval("#lbCap .ph-far", e => e.textContent).catch(() => null); await new Promise(r => setTimeout(r, 500)); await shot("02e-fotka-daleko-velka");
  await page.keyboard.press("Escape"); check("fotka vyfocená daleko od stromu: upozornění u fotky", g === "3,1 km od polohy" && l === "vyfoceno 3,1 km od polohy stromu – vyřešit…", JSON.stringify({ g, l })); }
await page.evaluate(() => document.querySelector("#detail .gal button").click()); await page.waitForSelector("#lb.on #lbImg[src^='blob:']");
await new Promise(r => setTimeout(r, 300)); await shot("03-lightbox");
{ // potvrzení smazání je nad fotkou; Zpět fotku nesmaže a prohlížeč zůstane otevřený
  const n = await page.evaluate(() => document.querySelectorAll("#detail .gal button").length); await page.click("#lbDel"); await page.waitForSelector("#cfOk"); await shot("03b-smazat-fotku");
  const top = await page.evaluate(() => { const r = document.querySelector("#cfOk").getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.id; });
  await page.evaluate(() => document.querySelector(".modal-bg [data-close]").click());
  check("detail: potvrzení smazání fotky je nad prohlížečem", top === "cfOk" && await page.evaluate(n => !!document.querySelector("#lb.on") && !document.querySelector(".modal-bg") && document.querySelectorAll("#detail .gal button").length === n, n), String(top)); }
await page.keyboard.press("Escape");
{ // hlavní fotka: jiná fotka stromu se nastaví jako velká v Přehledu, v galerii má hvězdičku (strom s více fotkami stromu)
  const back = await page.evaluate(() => { const o = window.oskeruse, cur = o.sel, t = o.trees.find(t => t.has && !t.archived && t.photos.filter(p => p.kind === "tree").length > 1); o.hooks.select(t.id); return cur; });
  await page.waitForSelector("#detail .gal button.main", { timeout: 10000 });
  const st = () => page.evaluate(() => ({ hero: document.querySelector("#detail .dstrip .hero")?.dataset.ph, star: [...document.querySelectorAll("#detail .gal button.main")].map(b => b.dataset.ph).join() }));
  const a = await st(), pick = await page.evaluate(h => [...document.querySelector("#detail .gal").querySelectorAll("button")].map(b => b.dataset.ph).find(id => id !== h), a.hero);
  await page.evaluate(id => document.querySelector(`#detail .gal button[data-ph="${id}"]`).click(), pick);
  await page.waitForSelector("#lbMain"); await page.evaluate(() => document.querySelector("#lbMain").click()); await page.waitForSelector("#lb.on .lb-main"); const b = await st(), btn = !!(await page.$("#lbMain"));
  await new Promise(r => setTimeout(r, 400)); await shot("03a-hlavni-fotka");
  check("detail: nastavení hlavní fotky", a.star === a.hero && pick && b.hero === pick && b.star === pick && !btn, JSON.stringify({ a, pick, b, btn }));
  await page.keyboard.press("Escape"); await page.click('#detail [data-dtab="p"]').catch(() => {}); await new Promise(r => setTimeout(r, 400)); await shot("03c-prehled-hlavni");
  await page.evaluate(id => window.oskeruse.hooks.select(id), back); }

{ // „Co doplnit“ → formulář: „přidat měření“ přepne na Měření a otevře formulář obvodu; nabídka ⋯ u řádku
  const fx = await page.$('#dScore [data-fix="add:circ"], #dScore [data-fix="add:weight"], #dScore [data-fix="add:size"]'), fk = fx && await fx.evaluate(e => e.dataset.fix);
  if (fx) { await fx.click(); await new Promise(r => setTimeout(r, 500)); }
  const st = await page.evaluate(() => ({ pane: [...document.querySelectorAll("#detail [data-pane]")].filter(p => !p.hidden).map(p => p.dataset.pane).join(), open: document.querySelector("#oForm")?.dataset.k || "" }));
  await page.click("#detail [data-pane='m'] .rm-btn"); const menu = await page.$eval("#detail .rmenu.open .rm-list", e => getComputedStyle(e).display + " " + e.textContent.trim()).catch(() => "");
  await page.click("#detail [data-pane='m'] h4");
  const closed = !(await page.$("#detail .rmenu.open"));
  await page.click("#oForm .of-x").catch(() => {}); await page.click('#detail [data-dtab="p"]');
  check("Co doplnit vede do formuláře, nabídka ⋯ (Upravit / Smazat)", !!fx && st.pane === "m" && st.open === fk.slice(4) && /^flex/.test(menu) && /Upravit/.test(menu) && /Smazat/.test(menu) && closed, JSON.stringify({ fk, ...st, menu, closed }));
}

{ // „Co doplnit“ → úprava stromu s označeným příslušným polem (ne inv. č.)
  const lk = await page.$('#dScore [data-fix^="edit:"]'), want = lk && (await lk.evaluate(e => e.dataset.fix)).slice(5);
  if (lk) { await lk.click(); await page.waitForSelector("#tf"); await new Promise(r => setTimeout(r, 300)); }
  const got = lk ? await page.evaluate(() => document.activeElement?.name || "") : "";
  if (lk) { await page.keyboard.press("Escape"); await new Promise(r => setTimeout(r, 200)); }
  check("Co doplnit: úprava otevře formulář s označeným polem", !!lk && got === want, JSON.stringify({ want, got })); }
// 5) přidání měření → zápis do souboru
const selId = await page.evaluate(() => decodeURIComponent((location.hash.match(/strom=([^&]+)/) || [])[1] || ""));
await page.click('#detail [data-dtab="m"]');
const circLive = await addObs("circ", { text: "119; 40+30, výmladky 12" });
await page.waitForFunction(() => document.querySelector("#detail .tl")?.textContent.includes("119; 40+30"), { timeout: 10000 }).catch(() => {});
check("měření: živá kontrola proti předchozímu měření", /než \d{4}|ekvivalentní obvod/.test(circLive), circLive);
const disk = await page.evaluate(async id => JSON.parse(await (await (await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy")).getFileHandle(id + ".json")).getFile()).text()), selId);
check("měření uloženo do souboru", disk.measurements.some(m => m.author === "Testér" && JSON.stringify(m.members) === "[[119],[40,30]]" && JSON.stringify(m.stems) === "[119]" && m.eq === 119 && JSON.stringify(m.sprouts) === "[12]") && disk.updatedBy === "Testér");

// 5b) další pozorování: výška stromu a rok bez plodů → kolekce obs v souboru, výška v kartě Strom s rokem
{
  const Y = new Date().getFullYear();
  await addObs("height", { value: "14,5" });
  await page.waitForFunction(() => /Výška stromu\s*14,5 m/.test([...document.querySelectorAll("#detail .kv")].map(e => e.textContent).join(" ")), { timeout: 10000 }).catch(() => {});
  await addObs("nofruit");
  await page.waitForFunction(() => /Bez plodů/.test(document.querySelector("#detail .tl")?.textContent || ""), { timeout: 10000 }).catch(() => {});
  const d = await page.evaluate(async id => JSON.parse(await (await (await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy")).getFileHandle(id + ".json")).getFile()).text()), selId);
  const kv = await page.$$eval("#detail .kv", a => a.map(e => e.textContent).join(" "));
  check("další pozorování: výška a rok bez plodů uloženy, výška s rokem v kartě", d.obs?.some(o => o.kind === "height" && o.value === 14.5 && o.date === String(Y)) && d.obs?.some(o => o.kind === "nofruit" && o.date === String(Y) && o.value === null) && kv.includes(`14,5 m (${Y})`), JSON.stringify(d.obs));
  // úprava pozorování: ✎ otevře vyplněný formulář, uložení nahradí položku (stejné id)
  const hid = d.obs.find(o => o.kind === "height" && o.value === 14.5).id, nH = d.obs.filter(o => o.kind === "height").length;
  await page.click('#detail [data-dtab="m"]');
  await page.evaluate(id => document.querySelector(`#detail [data-oed^="o:${id}:"]`).click(), hid); await page.waitForSelector("#oForm[data-edit]");
  const pre = await page.$eval("#oForm [name=value]", e => e.value);
  const preA = await page.$eval("#oForm [name=author]", e => e.value), origA = d.obs.find(o => o.id === hid).author || "";
  const noA = d.obs.find(o => o.kind === "height" && !o.author); let noAval = null;
  if (noA) { await page.click("#oForm .of-x"); await page.evaluate(id => document.querySelector(`#detail [data-oed^="o:${id}:"]`).click(), noA.id); await page.waitForSelector("#oForm[data-edit]");
    noAval = await page.$eval("#oForm [name=author]", e => e.value); await page.click("#oForm .of-x");
    await page.evaluate(id => document.querySelector(`#detail [data-oed^="o:${id}:"]`).click(), hid); await page.waitForSelector("#oForm[data-edit]"); }
  check("úprava pozorování bez autora: pole autora zůstane prázdné (ne přihlášený uživatel)", !noA || noAval === "", JSON.stringify({ noA: !!noA, noAval }));
  await page.$eval("#oForm [name=value]", e => e.value = "15"); await page.click("#oForm button.primary");
  await page.waitForFunction(() => /Výška stromu\s*15 m/.test([...document.querySelectorAll("#detail .kv")].map(e => e.textContent).join(" ")), { timeout: 10000 }).catch(() => {});
  const d2 = await page.evaluate(async id => JSON.parse(await (await (await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy")).getFileHandle(id + ".json")).getFile()).text()), selId);
  check("úprava pozorování: formulář vyplněný, položka nahrazena, autor původní", pre === "14,5" && preA === origA && (d2.obs.find(o => o.id === hid)?.author || "") === origA && d2.obs.filter(o => o.kind === "height").length === nH && d2.obs.find(o => o.id === hid)?.value === 15, JSON.stringify({ pre, obs: d2.obs }));
}

// 6) změna zvenku (jako ze Syncthingu) → aplikace ji načte
await page.evaluate(async id => {
  const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy");
  const f = await d.getFileHandle(id + ".json"); const r = JSON.parse(await (await f.getFile()).text());
  r.note = "ZMĚNA ZVENKU"; r._ts.note = "2099-01-01T00:00:00.000Z";
  const w = await f.createWritable(); await w.write(JSON.stringify(r)); await w.close();
}, selId);
for (let i = 0; i < 10 && !(await page.evaluate(() => !!document.querySelector("#detail .note")?.textContent.includes("ZMĚNA ZVENKU"))); i++) {
  await page.evaluate(() => window.dispatchEvent(new Event("focus"))); await new Promise(r => setTimeout(r, 1000));
}
check("změna souboru zvenku se projeví", await page.evaluate(() => !!document.querySelector("#detail .note")?.textContent.includes("ZMĚNA ZVENKU")));

// 7) konfliktní kopie od Syncthingu → sloučení
await page.evaluate(async id => {
  const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy");
  const r = JSON.parse(await (await (await d.getFileHandle(id + ".json")).getFile()).text());
  r.ripening = "KONFLIKT IX."; r._ts.ripening = "2099-02-01T00:00:00.000Z"; r.note = "starší poznámka"; r._ts.note = "2000-01-01T00:00:00.000Z";
  const w = await (await d.getFileHandle(id + ".sync-conflict-20261121-101500-ABCDEFG.json", { create: true })).createWritable(); await w.write(JSON.stringify(r)); await w.close();
}, selId);
// probíhající načítání další „focus“ ignoruje – opakovat, dokud se konflikt nesloučí
for (let i = 0; i < 10 && !(await page.evaluate(() => !!document.querySelector("#detail")?.textContent.includes("KONFLIKT IX."))); i++) {
  await page.evaluate(() => window.dispatchEvent(new Event("focus"))); await new Promise(r => setTimeout(r, 1000));
}
const after = await page.evaluate(async id => {
  const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy");
  const names = []; for await (const e of d.values()) if (e.name.startsWith(id)) names.push(e.name);
  const r = JSON.parse(await (await (await d.getFileHandle(id + ".json")).getFile()).text());
  return { names, ripening: r.ripening, note: r.note };
}, selId);
check("konflikt sloučen", after.names.length === 1 && after.ripening === "KONFLIKT IX." && after.note === "ZMĚNA ZVENKU", JSON.stringify(after));

}

if (on("sady")) {
await fresh("sady");
// 8) sady
await page.click('.tab[data-v="vOrch"]'); await page.waitForSelector("#plan .pos");
const nPos = await page.$$eval("#plan .pos", a => a.length);
check("plán sadu", nPos === 39, `${nPos} pozic`);
await new Promise(r => setTimeout(r, 500)); await shot("04-sad");
check("plán sadu jen k prohlížení", !(await page.$("#oEditPlan")) && !(await page.$("#plan .addpos")));
{ // nepravidelný plán (pozice se souřadnicemi)
  const irr = await page.$$eval("#orchList [data-o]", a => a.map(d => d.dataset.o)).then(ids => page.evaluate(ids => ids.find(id => window.oskeruse.byOrch?.[id]?.rows.some(r => r.positions.some(p => p.lat != null))), ids));
  if (irr) {
    await page.click(`#orchList [data-o="${irr}"]`); await page.waitForSelector("#plan .pos");
    const r = await page.evaluate(id => ({ drawn: document.querySelectorAll("#plan .pos").length, empty: document.querySelectorAll("#plan .pos.empty").length, n: window.oskeruse.byOrch[id].rows.reduce((s, r) => s + r.positions.filter(p => p.tree).length, 0) }), irr);
    await shot("04b-sad-nepravidelny");
    const pl = await page.$eval("#plan", e => e.textContent);
    check("plán sadu: nepravidelná výsadba podle souřadnic (sever, měřítko)", r.drawn === r.n && !r.empty && /sever nahoře/.test(pl) && / m$|\d m/.test(pl), JSON.stringify(r));
    await page.click("#orchList [data-o]");
  }
}
{ // genotypy: řazení, plody; srovnání stanoviště sadu s matečnými stromy
  await page.waitForSelector("#oTbl tbody tr");
  const nG = await page.$$eval("#oTbl tbody tr", a => a.length);
  await page.click('#oTbl th[data-sort="w"]'); await new Promise(r => setTimeout(r, 200));
  const ws = await page.$$eval("#oTbl tbody tr td:nth-child(5)", a => a.map(td => parseFloat(td.textContent.replace(",", "."))).filter(v => !isNaN(v)));
  check("sad: genotypy řazené podle hmotnosti plodu", ws.length >= 2 && ws.every((v, i) => !i || ws[i - 1] >= v), ws.join(" "));
  await page.waitForSelector("#oCmp tbody tr", { timeout: 60000 }).catch(() => {});
  const cmp = await page.evaluate(() => ({ n: document.querySelectorAll("#oCmp tbody tr").length, site: document.querySelector("#oSite .o-site")?.textContent.replace(/\s+/g, " ").trim().slice(0, 90), star: !!document.querySelector("#oClim polygon") }));
  check("sad: stanoviště sadu vs. matečné stromy (tabulka a graf)", cmp.n === nG && cmp.star && /mráz po 20\. 4\./.test(cmp.site || ""), JSON.stringify(cmp));
  await page.setViewport({ width: 1440, height: 3200 }); await shot("04c-sad-genotypy"); await page.setViewport({ width: 1440, height: 960 });
}

// 9) mapa se sadem
await page.click("#oMap"); await new Promise(r => setTimeout(r, 1500)); await shot("06-mapa-sad");

}

if (on("strom")) {
await fresh("strom");
// 10) nový strom
await page.click("#newTree"); await page.waitForSelector("#tf");
await page.type("#tf [name=short]", "Testovací strom");
await page.type("#tf [name=area]", "Testov");
await page.type("#tf [name=gps]", "50.5272,14.0109");
await page.type("#tf [name=habitat]", "LVP");
await page.select("#tf [name=ripeFrom]", "29"); await page.select("#tf [name=ripeTo]", "30");
await page.type("#tf [name=ripening]", "padá dlouho");
check("formulář: tvar a zbarvení plodů se nezadávají", !(await page.$("#tf [name=fp_shape], #tf [name=fp_colour]")) && !!(await page.$("#tf [name=fp_seeds]")));
await page.select("#tf [name=fp_taste]", "dobrá"); await page.click("#tf [name=fp_nice]");
await new Promise(r => setTimeout(r, 200));
const dupWarn = await page.$eval("#tfMsgs", e => e.textContent);
check("upozornění na blízký strom", dupWarn.includes("Do 30 m"), dupWarn.slice(0, 80));
await shot("07-novy-strom");
const sAll0 = await page.$eval("#sAll", e => +e.textContent);
await page.click("#tfSave");
await page.waitForFunction(() => document.querySelector("#detail h2")?.textContent === "Testovací strom", { timeout: 10000 }).catch(() => {});
check("nový strom založen", await page.$eval("#sAll", e => +e.textContent) === sAll0 + 1);
// dřív zapsaný tvar a zbarvení uložení formuláře nesmaže
await page.evaluate(() => { const o = window.oskeruse; return o.hooks.saveTree(o.sel, r => ({ fruit: { ...r.fruit, shape: "hruškovitý", colour: ["žlutý", "s líčkem / dvoubarevný"] } })); });
await page.evaluate(() => { const o = window.oskeruse; o.hooks.editTree(o.byId[o.sel]); }); await page.waitForSelector("#tf [name=fp_taste]"); await page.select("#tf [name=fp_taste]", "výborná"); await page.click("#tfSave");
await page.waitForFunction(() => { const o = window.oskeruse; return !document.querySelector("#tf") && o.byId[o.sel]?.rec.fruit?.taste === "výborná"; }, { timeout: 10000 }).catch(() => {});
const newDisk = await page.evaluate(async () => { const id = decodeURIComponent((location.hash.match(/strom=([^&]+)/) || [])[1] || ""); return JSON.parse(await (await (await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy")).getFileHandle(decodeURIComponent(id) + ".json")).getFile()).text()); });
check("formulář: typ, polykormon a zrání uloženy", newDisk.habitat === "LV" && newDisk.poly === true && newDisk.ripening === "padá dlouho" && newDisk.ripe && newDisk.ripe.from === 29 && newDisk.ripe.to === 30, JSON.stringify({ h: newDisk.habitat, p: newDisk.poly, r: newDisk.ripening, z: newDisk.ripe }));
check("detail: doba zrání", (await page.$eval("#detail", d => d.textContent)).includes("kon. IX. – zač. X."));
{ const dt = await page.$eval("#detail .fcard", d => d.textContent).catch(() => "");
  const fc = await page.evaluate(() => { const h = window.oskeruse.hooks, rb = document.getElementById("fReset"); if (!rb.disabled) rb.click(); h.setFilter("fshape", { in: ["hruškovitý"] }); const a = h.filteredTrees().some(t => t.short === "Testovací strom"); h.setFilter("ftaste", { in: ["výborná"] }); const b = h.filteredTrees().some(t => t.short === "Testovací strom"); document.getElementById("fReset").click(); return a && b; });
  check("formulář: vlastnosti plodů (chuť, pěkné) uloženy, dřívější tvar a zbarvení zůstaly, v detailu i ve filtru", JSON.stringify(newDisk.fruit) === JSON.stringify({ shape: "hruškovitý", colour: ["žlutý", "s líčkem / dvoubarevný"], nice: true, seeds: null, taste: "výborná" }) && /Tvarhruškovitý/.test(dt) && /Chuťvýborná/.test(dt) && fc, JSON.stringify({ f: newDisk.fruit, dt: dt.slice(0, 160), fc })); }

// 10b) názvy: Název je jedinečný (s návrhem dalšího čísla), dlouhý název se nezobrazuje, hledá se i v doplňujícím a dřívějším názvu
{
  const ex = await page.evaluate(() => { const t = window.oskeruse.trees.find(t => /\s[IVX]+$/.test(t.short || "")); return { short: t.short, sub: window.oskeruse.trees.find(x => x.sub)?.sub, subId: window.oskeruse.trees.find(x => x.sub)?.id }; });
  await page.click("#newTree"); await page.waitForSelector("#tf [name=short]");
  check("formulář: jen Název a Doplňující název", !!(await page.$("#tf [name=subname]")) && !(await page.$("#tf [name=name]")) && !(await page.$("#tf [name=cultivars]")));
  await page.type("#tf [name=short]", ex.short); await new Promise(r => setTimeout(r, 300));
  const err = await page.$eval("#tfMsgs", e => e.textContent), sug = await page.$eval("#tfMsgs [data-sugg]", a => a.dataset.sugg).catch(() => null);
  if (sug) { await page.click("#tfMsgs [data-sugg]"); await new Promise(r => setTimeout(r, 200)); }
  const val = await page.$eval("#tf [name=short]", e => e.value);
  await page.keyboard.press("Escape"); await new Promise(r => setTimeout(r, 300));
  check("formulář: obsazený Název nejde uložit, nabídne další číslo", /už má strom/.test(err) && !!sug && val === sug && sug !== ex.short, `${ex.short} → ${sug}`);
  if (ex.sub) {
    await page.$eval("#q", (e, v) => { e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); }, ex.sub.slice(0, 12)); await new Promise(r => setTimeout(r, 400));
    const found = await page.$$eval("#list li[data-id]", (a, id) => a.some(li => li.dataset.id === id), ex.subId);
    await page.evaluate(id => window.oskeruse.hooks.select(id), ex.subId); await new Promise(r => setTimeout(r, 300));
    const hd = await page.$eval("#detail .hd", e => e.innerText);
    await page.$eval("#q", e => { e.value = ""; e.dispatchEvent(new Event("input", { bubbles: true })); }); await new Promise(r => setTimeout(r, 300));
    check("katalog: hledání podle doplňujícího názvu, v detailu Název + doplňující, bez dlouhého názvu", found && hd.includes(ex.sub) && !/Oskeruše /.test(hd), hd.replace(/\s+/g, " ").slice(0, 80));
  }
}

}

if (on("filtry")) {
await fresh("filtry");
// 10c) filtry: dialog s živými počty, „není“, vrácení, štítky, adresa, uložené filtry (osobní)
{
  const cnt = () => page.evaluate(() => window.oskeruse.hooks.filteredCount());
  const total = await cnt();
  await page.click("#fOpen"); await page.waitForSelector(".fdlg [data-crit=zone]");
  const groups = await page.$$eval(".fdlg .fgrp", a => a.length), crits = await page.$$eval(".fdlg [data-crit]", a => a.length);
  check("filtry: úplnost údajů jako posuvník", await page.$eval(".fdlg [data-crit=score]", r => !!r.querySelector(".dr") && r.querySelectorAll(".dr-h rect").length > 0).catch(() => false));
  const clr0 = await page.evaluate(() => ({ dis: document.getElementById("fdClear").disabled, ok: document.querySelector(".modal .mfoot .btn.primary").textContent }));
  await page.click('.fdlg [data-crit=zone] .fopt input'); await new Promise(r => setTimeout(r, 300));
  const c1 = await cnt();
  const clr1 = await page.$eval("#fdClear", e => e.disabled);
  { // hledání ve volbách (hustá oblast, místo) – bez ohledu na diakritiku
    const res = {};
    for (const k of ["zone", "place"]) {
      const first = await page.$eval(`.fdlg [data-crit=${k}] .fopt`, e => e.textContent.replace(/\d+$/, "").trim());
      const q = first.normalize("NFD").replace(/[\u0300-\u036f]/g, "").slice(0, 4).toLowerCase();
      await page.type(`.fdlg [data-crit=${k}] .fsearch`, q); await new Promise(r => setTimeout(r, 200));
      res[k] = await page.$eval(`.fdlg [data-crit=${k}]`, (r) => ({ all: r.querySelectorAll(".fopt").length, vis: [...r.querySelectorAll(".fopt")].filter(o => o.offsetParent).length }));
      res[k].q = q; await page.$eval(`.fdlg [data-crit=${k}] .fsearch`, e => { e.value = ""; e.dispatchEvent(new Event("input", { bubbles: true })); });
    }
    check("filtry: hledání ve volbách hustá oblast a místo", ["zone", "place"].every(k => res[k].vis > 0 && res[k].vis < res[k].all), JSON.stringify(res)); }
  { // Blízko stromu: našeptávač podle názvu i inv. č., neexistující číslo se nepoužije
    const ex = await page.evaluate(() => { const t = window.oskeruse.trees.find(t => t.has && t.invNum > 20 && t.short.length > 6); return { inv: String(t.inv), q: t.short.slice(0, 5) }; });
    await page.$eval(".fdlg [data-crit=near]", e => e.scrollIntoView({ block: "center" }));
    await page.type(".fdlg [data-crit=near] .ninv", "99999"); await page.type(".fdlg [data-crit=near] .nkm", "2"); await new Promise(r => setTimeout(r, 300));
    const bad = await page.evaluate(() => ({ cls: document.querySelector(".fdlg [data-crit=near] .ninv").classList.contains("bad"), on: document.querySelector(".fdlg [data-crit=near]").classList.contains("on"), msg: document.querySelector(".fdlg [data-crit=near] .nsel").textContent }));
    await page.$eval(".fdlg [data-crit=near] .ninv", e => { e.value = ""; }); await page.type(".fdlg [data-crit=near] .ninv", ex.q); await new Promise(r => setTimeout(r, 300));
    const sug = await page.$$eval(".fdlg [data-crit=near] .nsug [data-inv]", a => a.length);
    await page.screenshot({ path: path.join(SHOTS, "10c-filtry-blizko.png") });
    await page.keyboard.press("Enter"); await new Promise(r => setTimeout(r, 300));
    const ok = await page.evaluate(() => ({ on: document.querySelector(".fdlg [data-crit=near]").classList.contains("on"), val: document.querySelector(".fdlg [data-crit=near] .ninv").value, sel: document.querySelector(".fdlg [data-crit=near] .nsel").textContent, n: window.oskeruse.hooks.filteredTrees().length }));
    await page.click(".fdlg [data-crit=near] .fc-x"); await new Promise(r => setTimeout(r, 300));
    check("filtry: Blízko stromu – našeptávač, neexistující inv. č. se nepoužije", bad.cls && !bad.on && /neexistuje/.test(bad.msg) && sug > 0 && ok.on && /^\d+$/.test(ok.val) && ok.sel.length > 3 && ok.n > 0, JSON.stringify({ bad, sug, ok, ex })); }
  { await page.click('.fdlg [data-crit=gps] input[value="1"]'); await new Promise(r => setTimeout(r, 300));
    const on = await page.$eval(".fdlg [data-crit=gps]", e => e.classList.contains("on"));
    await page.click(".fdlg [data-crit=gps] .fc-x"); await new Promise(r => setTimeout(r, 300));
    const b = await page.evaluate(() => { const r = document.querySelector(".fdlg [data-crit=gps]"); return { opts: r.querySelectorAll("input[type=radio]").length, checked: r.querySelectorAll("input:checked").length, on: r.classList.contains("on") }; });
    check("filtry: ano / ne bez „jedno“, zrušení křížkem", on && b.opts === 2 && !b.checked && !b.on, JSON.stringify({ on, ...b })); }
  const yb = await page.evaluate(() => Object.fromEntries(["lastAny", "last", "lastF", "lastPT", "lastPF"].map(k => { const d = document.querySelector(`.fdlg [data-crit=${k}] .dr`); return [k, d ? `${d.dataset.lo}–${d.dataset.hi}` : "bez dat"]; })));
  check("filtry: posuvníky s rokem bez nesmyslné nuly", Object.values(yb).every(v => v === "bez dat" || +v.split("–")[0] > 1900), JSON.stringify(yb));
  check("filtry: tlačítko Použít, „Zrušit všechny“ jen při nastaveném filtru", clr0.dis && clr0.ok === "Použít" && !clr1, JSON.stringify({ ...clr0, clr1 }));
  // dvojitý posuvník: nastavení hodnoty jako tažením (událost input)
  const slide = (k, i, v) => page.evaluate((k, i, v) => { const r = document.querySelectorAll(`.fdlg [data-crit=${k}] input[type=range]`)[i]; r.focus(); r.value = v; r.dispatchEvent(new Event("input", { bubbles: true })); }, k, i, v);
  await slide("obv", 0, 150); await new Promise(r => setTimeout(r, 400));
  const c2 = await cnt(), allBig = await page.evaluate(() => window.oskeruse.hooks.filteredTrees().every(t => t.obv >= 150));
  await page.click('.fdlg [data-crit=zone] .fnot'); await new Promise(r => setTimeout(r, 300));
  const c3 = await cnt(), chips = await page.$$eval("#fChips .achip", a => a.length), dlgCount = await page.$eval("#fdCount", e => e.textContent);
  await page.click("#fdCancel"); await new Promise(r => setTimeout(r, 300));
  const c4 = await cnt(), chips4 = await page.$$eval("#fChips .achip", a => a.length);
  check("filtry: dialog – skupiny, živé počty, není, vrácení původního", groups >= 6 && crits > 30 && c1 < total && c2 < c1 && allBig && c3 > c2 && chips === 2 && /vybráno/.test(dlgCount) && c4 === total && chips4 === 0, JSON.stringify({ groups, crits, total, c1, c2, c3, c4, chips }));
  await page.screenshot({ path: path.join(SHOTS, "10c-filtry.png") });
  // nastavit, zavřít Použít → štítek a adresa
  await page.click("#fOpen"); await page.waitForSelector(".fdlg [data-crit=fw]");
  await slide("fw", 0, 12); await new Promise(r => setTimeout(r, 400));
  { // posuvník: popisky, rozložení hodnot, krajní poloha = bez omezení, klávesy
    const s0 = await page.evaluate(() => { const row = document.querySelector(".fdlg [data-crit=fw]"); return { lab: row.querySelector(".dr-v").textContent.replace(/\s+/g, " ").trim(), bars: row.querySelectorAll(".dr-h rect").length, inBars: row.querySelectorAll(".dr-h rect.in").length, sel: row.querySelector(".dr-s").style.width, ranges: document.querySelectorAll(".fdlg .dr").length, texts: document.querySelectorAll(".fdlg [data-crit=fw] input[type=text], .fdlg [data-crit=obv] input[type=text]").length }; });
    await page.focus(".fdlg [data-crit=sugar] input[type=range]"); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight"); await new Promise(r => setTimeout(r, 400));
    const kb = await page.evaluate(() => window.oskeruse.hooks.filterActive() && document.querySelector(".fdlg [data-crit=sugar]").classList.contains("on"));
    // „není“: obrácený výběr je vidět na posuvníku (vnější části dráhy, popisky pod / nad)
    await page.click(".fdlg [data-crit=fw] .fnot"); await new Promise(r => setTimeout(r, 300));
    const nt = await page.evaluate(() => { const row = document.querySelector(".fdlg [data-crit=fw]"), d = row.querySelector(".dr"); return { not: d.classList.contains("not"), grad: /gradient/.test(d.querySelector(".dr-t").style.background), lab: row.querySelector(".dr-v").textContent.replace(/\s+/g, " ").trim(), inBars: row.querySelectorAll(".dr-h rect.in").length }; });
    await page.$eval(".fdlg [data-crit=fw]", e => e.scrollIntoView({ block: "center" })); await page.screenshot({ path: path.join(SHOTS, "10c-filtry-neni.png") });
    await page.click(".fdlg [data-crit=fw] .fnot"); await new Promise(r => setTimeout(r, 300));
    const nt2 = await page.evaluate(() => !document.querySelector(".fdlg [data-crit=fw] .dr").classList.contains("not"));
    check("filtry: „není“ obrátí zvýraznění posuvníku", nt.not && nt.grad && /pod 12/.test(nt.lab) && nt2, JSON.stringify({ ...nt, nt2 }));
    await page.click(".fdlg [data-crit=sugar] .fc-x"); await new Promise(r => setTimeout(r, 300));
    await slide("ripe", 0, 3); await new Promise(r => setTimeout(r, 400));
    const rp = await page.evaluate(() => ({ lab: document.querySelector(".fdlg [data-crit=ripe] .dr-v").textContent.replace(/\s+/g, " ").trim(), on: document.querySelector(".fdlg [data-crit=ripe]").classList.contains("on"), bars: document.querySelectorAll(".fdlg [data-crit=ripe] .dr-h rect").length }));
    await page.click(".fdlg [data-crit=ripe] .fc-x"); await new Promise(r => setTimeout(r, 300));
    check("filtry: doba zrání jako posuvník po třetinách měsíce", rp.on && /^od \S/.test(rp.lab) && rp.bars > 0, JSON.stringify(rp));
    const cleared = await page.evaluate(() => { const row = document.querySelector(".fdlg [data-crit=sugar]"); const [a, b] = row.querySelectorAll("input[type=range]"); return !row.classList.contains("on") && a.value === a.min && b.value === b.max; });
    await page.screenshot({ path: path.join(SHOTS, "10c-filtry-posuvnik.png") });
    check("filtry: dvojitý posuvník (popisky, rozložení, klávesy, zrušení)", /od 12/.test(s0.lab) && /do \d/.test(s0.lab) && s0.bars > 5 && s0.inBars > 0 && s0.inBars < s0.bars && parseFloat(s0.sel) > 0 && s0.ranges > 20 && !s0.texts && kb && cleared, JSON.stringify({ ...s0, kb, cleared }));
  }
  await page.screenshot({ path: path.join(SHOTS, "10c-filtry-dialog.png") });
  await page.click(".modal .mfoot .btn.primary"); await new Promise(r => setTimeout(r, 300));
  const c5 = await cnt(), hash = await page.evaluate(() => location.hash), chipTxt = await page.$eval("#fChips .achip", e => e.textContent);
  check("filtry: štítek aktivního filtru a filtr v adrese", c5 > 0 && c5 < total && /Hmotnost plodu/.test(chipTxt) && /f=/.test(hash), `${c5} · ${chipTxt.trim()} · ${hash.slice(0, 40)}`);
  // karty řízené filtrem: odznak s počtem; na Výsadbách je filtr potlačený s vysvětlením
  const scope = async () => page.evaluate(() => ({ badges: [...document.querySelectorAll(".tab[data-f] .tbadge")].filter(b => b.offsetParent).map(b => +b.textContent),
    other: [...document.querySelectorAll(".tab:not([data-f]) .tbadge")].length, off: document.querySelector(".filters").classList.contains("foff"), note: document.querySelector("#fScope").hidden ? "" : document.querySelector("#fScope").textContent }));
  const s1 = await scope(); await page.click('.tab[data-v="vOrch"]'); await new Promise(r => setTimeout(r, 300));
  const s2 = await scope(); await page.screenshot({ path: path.join(SHOTS, "10c-filtry-karty.png") });
  await page.click('.tab[data-v="vMap"]'); await new Promise(r => setTimeout(r, 300));
  const s3 = await scope();
  check("filtry: odznak na kartách řízených filtrem, jinde filtr potlačený s poznámkou", s1.badges.length === 4 && s1.badges.every(n => n === c5) && !s1.off && !s1.other && s2.off && /Výsadby.*celým katalogem/.test(s2.note) && !s3.off && !s3.note, JSON.stringify({ s1, s2, s3 }));
  // uložit, zrušit, znovu použít
  await page.select("#fSaved", "save"); await page.waitForSelector("#sf [name=name]"); await page.type("#sf [name=name]", "Test velké plody"); await page.click("#sfOk"); await new Promise(r => setTimeout(r, 300));
  await page.click("#fReset"); await new Promise(r => setTimeout(r, 300));
  const c6 = await cnt(), idx = await page.$eval("#fSaved", e => [...e.options].find(o => /Test velké plody/.test(o.textContent))?.value);
  await page.select("#fSaved", idx); await new Promise(r => setTimeout(r, 300));
  const c7 = await cnt(), stored = await page.evaluate(() => JSON.parse(localStorage.getItem("osk-saved-filters") || "[]").some(s => s.name === "Test velké plody"));
  await page.click("#fChips .achip"); await new Promise(r => setTimeout(r, 300));
  check("filtry: uložení (osobní, v prohlížeči), zrušení a znovupoužití, odebrání štítkem", stored && c6 === total && c7 === c5 && (await cnt()) === total, JSON.stringify({ c6, c7, stored }));
  // počty fotek: celkem / stromu / plodů; „aspoň 1 fotka plodů“ = „má fotky plodů“
  const fc = async (k, v) => { await page.evaluate((k, v) => { const h = window.oskeruse.hooks; document.getElementById("fReset").disabled || document.getElementById("fReset").click(); h.setFilter(k, v); }, k, v); await new Promise(r => setTimeout(r, 250)); return cnt(); };
  const pF = await page.evaluate(() => window.oskeruse.trees.filter(t => !t.archived && t.photos.some(p => p.kind === "fruit")).length), pK = await fc("photo", { in: ["fruit"] }), pT = await fc("nph", { min: 10 }), p0 = await fc("nph", { max: 0 });
  await page.click("#fOpen"); await page.waitForSelector(".fdlg [data-crit=nph]"); const pDlg = await page.$$eval(".fdlg [data-crit^=nph]", a => a.length); await page.keyboard.press("Escape"); await new Promise(r => setTimeout(r, 200));
  await page.click("#fReset"); await new Promise(r => setTimeout(r, 300));
  // pozorování podle druhu: počty a rok posledního záznamu
  const oF = await fc("nfobs", { min: 1 }), lF = await fc("lastF", { min: 1900 }), lM = await fc("last", { min: 2020 }), lA = await fc("lastAny", { min: 2020 }), lP = await fc("lastPF", { min: 1900 });
  await page.click("#fOpen"); await page.waitForSelector(".fdlg [data-crit=lastF]"); const oDlg = await page.evaluate(() => [...document.querySelectorAll(".fdlg [data-crit]")].filter(e => /^(lastAny|nmeas|last|nfobs|lastF|lastPT|lastPF|nfobsW|nfobsS|nfobsB|lastPS)$/.test(e.dataset.crit)).length); await page.keyboard.press("Escape"); await new Promise(r => setTimeout(r, 200));
  await page.click("#fReset"); await new Promise(r => setTimeout(r, 300));
  check("filtry: pozorování podle druhu (počty, poslední rok měření / plodů / fotek / čehokoli)", oF > 0 && lF > 0 && lF <= oF && lA >= lM && lP > 0 && lP <= pF && oDlg === 7, JSON.stringify({ oF, lF, lM, lA, lP, oDlg }));
  { // dopočítané filtry, ověřené nezávislým výpočtem
    const nw = await page.evaluate(() => { const o = window.oskeruse, h = o.hooks, L = o.trees.filter(t => !t.archived), run = (k, v) => { document.getElementById("fReset").disabled || document.getElementById("fReset").click(); h.setFilter(k, v); return h.filteredTrees().map(t => t.id).sort().join(); }, ids = a => a.map(t => t.id).sort().join();
      const km = (a, b) => { const r = Math.PI / 180, c = Math.sin(a.lat * r) * Math.sin(b.lat * r) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.cos((a.lon - b.lon) * r); return 6371 * Math.acos(Math.min(1, c)); };
      const G = L.filter(t => t.has && !t.st.includes("zaniklá")), D = new Map(G.map(t => [t, G.filter(x => x !== t).map(x => km(t, x))])), out = {};
      const far = G.filter(t => Math.min(...D.get(t)) > 1), alone = G.filter(t => !D.get(t).some(d => d <= 1)); out.far = far.length; out.farOk = run("nbd", { in: ["d", "e"] }) === ids(far); out.aloneOk = run("nbn", { max: 0 }) === ids(alone);
      const W = L.filter(t => t.fruitW != null).sort((a, b) => b.fruitW - a.fruitW), lim = W[Math.floor(W.length / 10) - 1]?.fruitW; out.w = [W.length, W.filter(t => t.fruitW >= lim).length]; out.topOk = W.length < 10 || run("ftop", { in: ["w"] }) === ids(W.filter(t => t.fruitW >= lim));
      const seed = run("miss", { in: ["seeds"] }).split(","), pt = run("miss", { in: ["ptree"] }).split(","); out.seeds = seed.length; out.pt = pt.length; out.missOk = seed.length > 0 && seed.every(id => { const t = o.byId[id]; return !t.photos.some(p => p.kind === "seed") && !t.fp.seeds; }) && pt.length === L.filter(t => !t.st.includes("zaniklá") && !t.photos.some(p => p.kind !== "fruit" && p.kind !== "seed")).length;
      document.getElementById("fReset").click(); return out; });
    await page.click("#fOpen"); await page.waitForSelector(".fdlg [data-crit=miss]"); const fl = await page.evaluate(() => ({ n: ["nbd", "nbn", "ftop", "miss"].map(k => document.querySelectorAll(`.fdlg [data-crit=${k}] .fopt, .fdlg [data-crit=${k}] .dr`).length).join(), old: document.querySelectorAll(["fmeas", "nfobsW", "nfobsS", "nfobsB", "nphT", "nphF", "nphS", "lastPS"].map(k => `.fdlg [data-crit=${k}]`).join()).length })); await page.keyboard.press("Escape"); await new Promise(r => setTimeout(r, 200));
    check("filtry: nejbližší oskeruše, počet do 1 km, vyniká v, co chybí", nw.farOk && nw.aloneOk && nw.topOk && nw.missOk && fl.n === "5,1,6,8" && !fl.old, JSON.stringify({ ...nw, ...fl })); }
  // zaniklé ≠ nenalezené, nenalezené nejsou věková třída; typ V jen jako LV; kvalita půdy 1–5; bez „naposledy změnil“
  const sZ = await fc("status", { in: ["zaniklá"] }), sN = await fc("status", { in: ["nenalezena"] }), sZN = await fc("status", { in: ["zaniklá", "nenalezena"] }), aG = await fc("age", { in: ["gone"] });
  check("filtry: jistota a ručně zadané zbarvení už nejsou, starý uložený filtr nevadí", await fc("fcatsure", { in: ["sure"] }) === await fc("fcolour", { in: ["žlutý"] }) && await fc("fcatsure", { in: ["sure"] }) > 0);
  const tLV = await fc("typ", { in: ["LV"] }), tL = await fc("typ", { in: ["L"] }), q4 = await fc("soilq", { min: 4 }), q1 = await fc("soilq", { max: 2 });
  await page.click("#fOpen"); await page.waitForSelector(".fdlg [data-crit=soilq]");
  const dl = await page.evaluate(() => ({ by: !!document.querySelector(".fdlg [data-crit=by]"), typ: document.querySelector(".fdlg [data-crit=typ]").textContent, age: document.querySelector(".fdlg [data-crit=age]").textContent, st: document.querySelector(".fdlg [data-crit=status]").textContent }));
  await page.keyboard.press("Escape"); await new Promise(r => setTimeout(r, 200)); await page.click("#fReset"); await new Promise(r => setTimeout(r, 300));
  check("filtry: zaniklé / nenalezené zvlášť, typ LV místo V, kvalita půdy, bez „naposledy změnil“", sZ > 0 && sN > 0 && sZN === sZ + sN && aG === sZ && tLV <= tL && q4 > 0 && q1 > 0 && !dl.by && /LV – lesní výstavek/.test(dl.typ) && !/V – výstavek v lese/.test(dl.typ) && !/nenalezen/.test(dl.age) && /nenalezené/.test(dl.st), JSON.stringify({ sZ, sN, sZN, aG, tLV, tL, q4, q1, ...dl, typ: dl.typ.slice(0, 120), st: undefined, age: undefined }));
  check("filtry: má fotky podle druhu a počet fotek celkem", pF > 0 && pF === pK && pT > 0 && p0 > 0 && p0 < total && pDlg === 1, JSON.stringify({ pF, pK, pT, p0, pDlg }));
  // hledání: bez diakritiky, našeptávač, klávesy; řazení: směr, hodnota v řádku, nadpisy oblastí
  await page.click("#q"); await page.type("#q", "bilinka"); await new Promise(r => setTimeout(r, 300));
  const sg = await page.evaluate(() => ({ n: document.querySelectorAll("#qSug .qs").length, tree: document.querySelectorAll("#qSug .qs .dot").length, place: /Místo|Oblast/.test(document.getElementById("qSug").textContent), list: window.oskeruse.hooks.filteredTrees().length, allB: window.oskeruse.hooks.filteredTrees().every(t => /bílink/i.test(t.search)) }));
  await page.keyboard.press("ArrowDown"); await page.screenshot({ path: path.join(SHOTS, "10d-hledani.png") }); await page.keyboard.press("Enter"); await new Promise(r => setTimeout(r, 400));
  const picked = await page.evaluate(() => window.oskeruse.sel && /Bílink/.test(window.oskeruse.byId[window.oskeruse.sel].search + window.oskeruse.byId[window.oskeruse.sel].short));
  await page.click("#qClear"); await page.keyboard.press("Escape"); await new Promise(r => setTimeout(r, 300));
  check("hledání: bez diakritiky, našeptávač (stromy, místa/oblasti), Enter otevře strom, ✕ vymaže", sg.list > 5 && sg.allB && sg.tree > 0 && sg.place && picked && (await cnt()) === total && await page.$eval("#qClear", e => e.hidden), JSON.stringify(sg));
  await page.select("#sort", "fw"); await new Promise(r => setTimeout(r, 200));
  const first = async () => page.$eval("#list li[data-id] .meta", e => e.textContent);
  const f1 = await first(); await page.click("#sortDir"); await new Promise(r => setTimeout(r, 200)); const f2 = await first();
  { // rozměry plodů: řazení podle délky a posuvníky jednotlivých rozměrů
    await page.select("#sort", "flen"); await new Promise(r => setTimeout(r, 200));
    const L = await page.$$eval("#list li[data-id] .sv", a => a.map(e => e.textContent)), v = L.map(x => parseFloat(x.replace(/[^\d,]/g, "").replace(",", ".")));
    const ms = await page.evaluate(() => { const e = document.getElementById("sort"), t0 = performance.now(); e.value = "fvol"; e.dispatchEvent(new Event("change")); return Math.round(performance.now() - t0); });
    const O = await page.$$eval("#list li[data-id] .sv", a => a.map(e => e.textContent)), ov = O.map(x => parseFloat(x.replace(/[^\d,]/g, "").replace(",", ".")));
    check("plody: řazení podle odhadu objemu", ov.length > 20 && ov.every((x, i) => !i || x <= ov[i - 1]) && /^objem plodu ≈ \d+,\d cm³$/.test(O[0]), JSON.stringify({ o: O.slice(0, 3), n: O.length, ms }));
    await page.select("#colorBy", "fvol"); await new Promise(r => setTimeout(r, 300)); await page.screenshot({ path: path.join(SHOTS, "10c-mapa-objem-plodu.png") });
    const mc = await page.evaluate(() => { const o = window.oskeruse, C = o.trees.filter(t => t.has).map(t => [t.fruitWidth && t.fruitLen ? 1 : 0, o.hooks.colorOf(t)]), G = C.filter(c => !c[0]).map(c => c[1]); return { lg: document.getElementById("legend").textContent, grey: new Set(G).size, clash: C.filter(c => c[0] && c[1] === G[0]).length, cols: new Set(C.filter(c => c[0]).map(c => c[1])).size }; });
    await page.select("#colorBy", "obv"); check("mapa: barva bodů podle objemu plodu, bez údaje šedě", /Objem plodu \(odhad\).*údaj má \d+ z \d+/.test(mc.lg) && mc.grey === 1 && !mc.clash && mc.cols > 10, JSON.stringify(mc));
    await page.click("#fOpen"); await page.waitForSelector(".fdlg [data-crit=ftaper] .dr"); await page.$eval(".fdlg [data-crit=felong]", e => e.scrollIntoView({ block: "center" })); await page.screenshot({ path: path.join(SHOTS, "10c-filtry-rozmery-plodu.png") });
    const lab = await page.evaluate(() => ["fwid", "flen", "fws", "fwc", "felong", "ftaper", "fvol"].map(k => document.querySelector(`.fdlg [data-crit=${k}] .dr-v`)?.textContent.replace(/\s+/g, " ").trim())); await page.click("#fdCancel"); await new Promise(r => setTimeout(r, 300));
    const n = await page.evaluate(() => { const o = window.oskeruse, f = {}; for (const [k, g, val] of [["fws", "fruitWs", { min: 2 }], ["fwc", "fruitWc", { max: 2.2 }], ["felong", "fruitElong", { min: 1.1 }], ["ftaper", "fruitTaper", { max: .88 }]]) { o.hooks.setFilter(k, val); const T = o.hooks.filteredTrees(); f[k] = T.length > 0 && T.length < 200 && T.every(t => t[g] != null && t[g] >= (val.min ?? -9) - .005 && t[g] <= (val.max ?? 99) + .005); o.hooks.setFilter(k, null); } o.hooks.setFilter("fvol", { min: 10 }); const T = o.hooks.filteredTrees(); f.fvol = T.length > 0 && T.length < 200 && T.every(t => t.fruitWidth && t.fruitLen); o.hooks.setFilter("fvol", null); return f; });
    check("plody: řazení podle délky a filtry šířek u konců, protažení, zúžení a objemu", v.length > 20 && v.every((x, i) => !i || x <= v[i - 1]) && /délka plodu \d,\d cm/.test(L[0]) && lab.every(x => /^od \d.*do \d/.test(x || "")) && Object.values(n).every(Boolean), JSON.stringify({ l: L.slice(0, 3), lab, n })); }
  await page.select("#sort", "zone"); await new Promise(r => setTimeout(r, 200));
  const grp = await page.$$eval("#list li.grp", a => a.length);
  await page.select("#sort", "inv"); await new Promise(r => setTimeout(r, 200));
  check("řazení: hodnota v řádku, obrácení směru, nadpisy oblastí", /plod \d/.test(f1) && /plod \d/.test(f2) && f1 !== f2 && grp > 5, `${f1.slice(0, 30)} | ${f2.slice(0, 30)} | ${grp} skupin`);
  // Oblasti: všechny oblasti i při filtru, počet vybraných / všech, bez shody šedě; detail srovná s výběrem filtrem
  await page.evaluate(() => window.oskeruse.hooks.setFilter("obv", { min: 200 })); await page.click('.tab[data-v="vLoc"]'); await new Promise(r => setTimeout(r, 400));
  const lc = await page.evaluate(() => ({ cards: document.querySelectorAll("#locGrid .loc").length, zones: +document.getElementById("sLoc").textContent, none: document.querySelectorAll("#locGrid .loc.none").length, frac: [...document.querySelectorAll("#locGrid .loc h5 span")].every(s => /^\d+\/\d+$/.test(s.textContent)) }));
  await shot("08d-oblasti-filtr");
  await page.click("#locGrid .loc"); await page.waitForSelector("#zoneView:not([hidden]) #zTrees tr[data-id]"); await new Promise(r => setTimeout(r, 800)); await shot("08e-oblast-filtr");
  const zd = await page.evaluate(() => ({ cmp: document.getElementById("zCmp").value, hdr: document.querySelector(".z-tbl th:nth-child(3)").textContent, kpi: [...document.querySelectorAll("#zoneView .kpi span")].some(s => s.textContent === "odpovídá filtru"), dim: document.querySelectorAll("#zTrees tr.ins-dim[title]").length }));
  await page.click("#zBack"); await page.click("#fReset"); await new Promise(r => setTimeout(r, 300));
  const lc2 = await page.evaluate(() => ({ none: document.querySelectorAll("#locGrid .loc.none").length, frac: [...document.querySelectorAll("#locGrid .loc h5 span")].some(s => s.textContent.includes("/")) }));
  check("oblasti: při filtru všechny oblasti, vybrané/všechny, bez shody šedě; detail srovná s výběrem filtrem", lc.cards === lc.zones + 1 && lc.none > 0 && lc.frac && zd.cmp === "__filtr" && /výběr filtrem/.test(zd.hdr) && zd.kpi && zd.dim > 0 && !lc2.none && !lc2.frac, JSON.stringify({ lc, zd, lc2 }));
  await page.click('.tab[data-v="vMap"]');
  // Přehled: srovnání s katalogem a s uloženým filtrem
  await page.click('.tab[data-v="vOver"]'); await new Promise(r => setTimeout(r, 400));
  const ov0 = !(await page.$("#overProfile .over-cmp"));
  await page.evaluate(() => window.oskeruse.hooks.setFilter("obv", { min: 200 })); await new Promise(r => setTimeout(r, 500));
  const ov = await page.evaluate(() => ({ shown: !!document.querySelector("#overProfile .over-cmp"), kc: document.querySelectorAll("#overProfile .p-kpis .kcmp").length, dash: document.querySelectorAll('#overProfile svg[data-c=obv] path[stroke-dasharray]').length, pctAxis: /%/.test(document.querySelector("#overProfile svg[data-c=obv]").textContent), faint: document.querySelectorAll("#overProfile svg[data-c=scat] circle[fill='#cfc8b8']").length, opts: document.querySelectorAll("#overCmpSel option").length, zopts: document.querySelectorAll("#overCmpSel option[value^='z:']").length, find: document.querySelectorAll("#overProfile .p-find li").length, ind: document.querySelectorAll("#overProfile .z-tbl tr").length }));
  const savedKey = await page.$eval("#overCmpSel", e => [...e.options].find(o => o.value.startsWith("s:"))?.value), savedName = savedKey.slice(2); await page.select("#overCmpSel", savedKey); await new Promise(r => setTimeout(r, 500));
  const kc2 = await page.$eval("#overProfile .p-kpis .kcmp", e => e.textContent);
  await page.setViewport({ width: 1440, height: 1800 }); await shot("09c-prehled-srovnani"); await page.setViewport({ width: 1440, height: 960 });
  await page.click("#fReset"); await new Promise(r => setTimeout(r, 300));
  check("přehled: srovnání s katalogem / uloženým filtrem / oblastí (čísla, zjištění, ukazatele, histogramy %, šedé body)", ov0 && ov.shown && ov.kc === 8 && ov.dash > 5 && ov.pctAxis && ov.faint > 100 && ov.opts > 2 && ov.zopts > 10 && ov.find > 0 && ov.ind > 20 && kc2.startsWith(savedName) && !(await page.$("#overProfile .over-cmp")), JSON.stringify({ ...ov, kc2 }));
  await page.click('.tab[data-v="vMap"]');
}
}

if (on("poznatky")) {
await fresh("poznatky");
// 11) tabulka, přehled, kontrola dat
await page.click('.tab[data-v="vTbl"]'); await new Promise(r => setTimeout(r, 400)); await shot("08-tabulka");
check("tabulka (jen viditelné řádky)", (await page.$$eval("#tbl tbody tr[data-id]", a => a.length)) < 200);
{ // úplnost údajů: sloupec v tabulce (řazení sestupně), barvení mapy s legendou
  await page.evaluate(() => { const b = document.getElementById("fReset"); if (!b.disabled) b.click(); }); await new Promise(r => setTimeout(r, 300));
  // najít a kliknout najednou: tabulka se může mezitím překreslit
  await page.$eval('#tbl th[data-k="score"]', e => e.click()); await new Promise(r => setTimeout(r, 200));
  const v = await page.$$eval("#tbl tbody tr[data-id] .sc-n[title^='Úplnost']", a => a.slice(0, 30).map(e => +e.textContent));
  await page.select("#colorBy", "score"); await new Promise(r => setTimeout(r, 300));
  const lg = await page.$eval("#legend", e => e.textContent);
  await page.select("#colorBy", "obv");
  check("úplnost údajů: sloupec tabulky a barvení mapy", v.length > 5 && v.every((x, i) => !i || x <= v[i - 1]) && lg.includes("Úplnost údajů") && /průměr \d+/.test(lg), JSON.stringify({ v: v.slice(0, 5), lg: lg.slice(0, 80) })); }
await page.evaluate(() => { const b = document.getElementById("fReset"); if (!b.disabled) b.click(); });
await page.click('.tab[data-v="vLoc"]'); await new Promise(r => setTimeout(r, 400)); await shot("08b-oblasti");
{ const o = await page.evaluate(() => ({ cards: document.querySelectorAll("#locGrid .loc").length, out: !!document.querySelector("#locGrid .loc.out"), stat: +document.getElementById("sLoc").textContent, opts: 0 }));
  check("oblasti: karty hustých oblastí + mimo oblasti, filtr a počet v hlavičce", o.out && o.cards === o.stat + 1 && o.stat > 10, JSON.stringify(o)); }
{ // detail oblasti: mapa s obrysem a stromy, ukazatele, srovnání s jinou oblastí
  await page.click("#locGrid .loc"); await page.waitForSelector("#zoneView:not([hidden]) #zTrees tr[data-id]", { timeout: 10000 });
  await new Promise(r => setTimeout(r, 1200)); await page.setViewport({ width: 1440, height: 2600 }); await new Promise(r => setTimeout(r, 500)); await shot("08c-oblast-detail");
  const z = await page.evaluate(() => ({ trees: document.querySelectorAll("#zTrees tr[data-id]").length, cols: document.querySelectorAll("#zTrees th").length, rows: document.querySelectorAll("#zoneView .z-tbl tr").length, poly: document.querySelectorAll(".z-outline path").length, dots: document.querySelectorAll(".z-outline circle").length, find: document.querySelectorAll("#zoneView .p-find li").length, charts: [...document.querySelectorAll("#zProfile .charts svg")].every(s => s.children.length), n: document.querySelectorAll("#zProfile .charts svg").length, fruit: ["fwid", "flen", "fw", "fsug", "fripe", "fvol", "fsize", "felong", "ftaper", "fshape", "fcol", "flent", "scat", "grow", "top"].every(k => document.querySelector(`#zProfile svg[data-c=${k}]`)?.children.length), leaflet: !!document.querySelector("#zoneView .leaflet-container"), bar: !!document.getElementById("locBar").offsetParent }));
  check("detail oblasti: ukazatel úplnosti údajů", await page.$eval("#zoneView .z-tbl", e => /Úplnost údajů \(průměr, 0–100\)\s*\d+/.test(e.textContent)));
  const opt = await page.$eval("#zCmp", e => [...e.options].find(o => o.value.startsWith("z:")).value); await page.select("#zCmp", opt); await new Promise(r => setTimeout(r, 800));
  const hdr = await page.$eval("#zoneView .z-tbl tr th:nth-child(3)", e => e.textContent);
  // „Na mapě“: zvýraznění oblasti na hlavní mapě, lišta s odkazem zpět na detail
  const zName = await page.$eval("#zoneView h2", e => e.textContent);
  await page.click("#zMapBtn"); await new Promise(r => setTimeout(r, 900)); await shot("08f-oblast-na-mape");
  const hlb = await page.evaluate(() => ({ tab: window.oskeruse.tab, bar: !document.getElementById("zoneHlBar").hidden, txt: document.getElementById("zoneHlBar").textContent }));
  await page.click("#zoneHlOpen"); await new Promise(r => setTimeout(r, 600));
  const back = await page.evaluate(() => ({ tab: window.oskeruse.tab, open: !document.getElementById("zoneView").hidden }));
  await page.click('.tab[data-v="vMap"]'); await page.click("#zoneHlOff"); await new Promise(r => setTimeout(r, 300));
  const hlOff = await page.$eval("#zoneHlBar", e => e.hidden);
  check("oblasti: „Na mapě“ zvýrazní oblast na hlavní mapě, lišta vede zpět na detail", hlb.tab === "vMap" && hlb.bar && hlb.txt.includes(zName) && back.tab === "vLoc" && back.open && hlOff, JSON.stringify({ hlb, back, hlOff }));
  await page.click('.tab[data-v="vLoc"]'); await new Promise(r => setTimeout(r, 300));
  await page.setViewport({ width: 1440, height: 960 });
  await page.click("#zBack"); await new Promise(r => setTimeout(r, 300));
  check("oblasti: detail – náhled obrysu, ukazatele, grafy jako v Přehledu, tabulka jako Tabulka, srovnání s jinou oblastí", z.trees > 20 && z.cols === 21 && z.rows > 20 && z.poly > 0 && z.dots > 20 && z.find > 0 && z.charts && z.n >= 12 && z.fruit && !z.leaflet && !z.bar && hdr === opt.slice(2) && await page.$eval("#zoneView", e => e.hidden) && await page.$eval("#locBar", e => !!e.offsetParent), JSON.stringify({ ...z, hdr })); }
await page.click('.tab[data-v="vOver"]'); await new Promise(r => setTimeout(r, 400)); await shot("09-prehled");
{ const o = await page.evaluate(() => ({ fruit: ["fwid", "flen", "fw", "fvol", "felong", "ftaper", "fsize", "fshape", "fsug", "fripe"].map(k => document.querySelectorAll(`#overProfile svg[data-c=${k}] path`).length), age: document.querySelectorAll("#overProfile svg[data-c=age] path").length, hab: document.querySelectorAll("#overProfile svg[data-c=hab] path").length, k: document.querySelectorAll("#overProfile .p-fruit .kpi").length }));
  await page.setViewport({ width: 1440, height: 2800 }); await page.click("#ovTabs [data-pane=fruit]"); await new Promise(r => setTimeout(r, 300)); await shot("09-prehled-plody"); await page.setViewport({ width: 1440, height: 960 });
  check("přehled: plody (šířka, délka, hmotnost, cukr, zrání), věková skladba, typ stanoviště", o.fruit.every(n => n > 2) && o.age >= 4 && o.hab >= 3 && o.k === 8, JSON.stringify(o));
  const ind = await page.$eval("#overProfile .z-tbl", e => e.textContent), sc = await page.evaluate(() => ["fcol", "flent"].map(k => document.querySelector(`#overProfile svg[data-c=${k}]`)?.children.length)); // vybarvení a lenticely se v testu počítají jen u několika stromů (sekce kategorie)
  check("přehled: ukazatele objemu, protažení a zúžení, grafy vybarvení a lenticel", /Objem plodu \(medián, odhad\)\d+,\d cm³/.test(ind.replace(/\s+(?=\d)/g, "")) && /Protažení plodu/.test(ind) && /Zúžení plodu/.test(ind) && sc.every(n => n > 0), JSON.stringify({ sc })); }
{ // graf největších oblastí v Přehledu otevře detail oblasti
  const zn = await page.$eval("#overProfile svg[data-c=zones] g[data-area]", e => e.dataset.area);
  await page.click("#ovTabs [data-pane=trees]"); await shot("09-prehled-stromy"); await page.$eval("#overProfile svg[data-c=zones] g[data-area]", e => e.scrollIntoView()); await page.click("#overProfile svg[data-c=zones] g[data-area]"); await new Promise(r => setTimeout(r, 600));
  const r = await page.evaluate(() => ({ tab: window.oskeruse.tab, open: !document.getElementById("zoneView").hidden, h: document.querySelector("#zoneView h2")?.textContent }));
  await page.click("#zBack");
  check("přehled: klik na oblast v grafu otevře její detail", r.tab === "vLoc" && r.open && r.h === zn, JSON.stringify({ zn, ...r })); }
await page.evaluate(() => { const b = document.getElementById("fReset"); if (!b.disabled) b.click(); });
{ // souvislost dvou údajů: každá dvojice druhů má svůj graf, žádný údaj nespadne
  await page.click('.tab[data-v="vOver"]'); await page.click("#ovTabs [data-pane=rel]"); await new Promise(r => setTimeout(r, 300));
  const pair = async (x, y) => { await page.select("#relX", x); await page.select("#relY", y); await new Promise(r => setTimeout(r, 100)); return page.evaluate(() => { const e = document.querySelector("#insRel"); return { x: relX.value, y: relY.value, d: e.querySelectorAll("svg [data-sel]").length, line: !!e.querySelector(".rel-line"), med: e.querySelectorAll(".rel-med").length, cells: e.querySelectorAll(".rel-c").length, top: e.querySelectorAll("#relTop [data-rel]").length, say: e.querySelector(".rel-say")?.textContent || "", warn: !!e.querySelector(".rel-warn"), bad: /NaN|undefined|Infinity/.test(e.innerHTML) }; }); };
  const a = await pair("alt", "fvol"); await page.select("#relCol", "typ"); await new Promise(r => setTimeout(r, 100)); const lg = await page.$$eval("#insRel .rel-lg span", q => q.length); await shot("09c-souvislost");
  check("přehled: souvislost dvou čísel", a.d >= 20 && a.line && a.top >= 1 && /Korelace/.test(a.say) && !a.warn && !a.bad && lg >= 2, JSON.stringify({ ...a, lg }));
  const b = await pair("typ", "obv"); await shot("09d-souvislost-skupiny"); const c = await pair("pos", "typ"); await shot("09e-souvislost-tabulka");
  check("přehled: souvislost se skupinami", b.d > 100 && b.med >= 3 && !b.bad && c.cells >= 12 && !c.d && !c.bad, JSON.stringify({ b, c }));
  const w = await pair("fw", "fvol"); await page.click("#relSwap"); const sw = await page.evaluate(() => [relX.value, relY.value].join()); await page.select("#relX", "fw"); const same = await page.evaluate(() => [relX.value, relY.value].join());
  await page.click("#relTop [data-rel]"); const go = await page.evaluate(() => relX.value !== "fw" && !!document.querySelector("#relTop tr.on"));
  check("přehled: souvislost – upozornění, prohození os a nabídka", w.warn && sw === "fvol,fw" && same === "fw,fvol" && go, JSON.stringify({ sw, same, go }));
  const bad = await page.evaluate(() => { const out = [], all = [...relX.options].map(o => o.value); for (const y of ["obv", "typ"]) for (const x of all) { if (x === y) continue; try { relX.value = x; relX.dispatchEvent(new Event("change")); relY.value = y; relY.dispatchEvent(new Event("change")); const e = document.querySelector("#insRel"); if (relX.value !== x || relY.value !== y || /NaN|undefined|Infinity/.test(e.innerHTML) || !e.querySelector(".rel-main").children.length) out.push(x + "×" + y); } catch (e) { out.push(x + "×" + y + ": " + e.message); } } return { n: all.length, out, gr: [...relX.querySelectorAll("optgroup")].map(g => g.label) }; });
  check("přehled: souvislost – všechny údaje jdou vykreslit, bez pozorování a výsadeb", bad.n >= 40 && bad.gr.length >= 4 && !bad.gr.some(g => /Pozorování|Výsadby/.test(g)) && !bad.out.length, JSON.stringify(bad)); await pair("alt", "fvol");
  // síť souvislostí: jen spojnice nad hranicí, klik na čáru a na údaj změní graf
  await pair("slope", "obv"); const net = await page.evaluate(() => { const t0 = performance.now(); window.oskeruse.hooks.renderRelate(); const ms = Math.round(performance.now() - t0), E = [...document.querySelectorAll("#relNet .net-e")], N = [...document.querySelectorAll("#relNet .net-n text")].map(t => t.getBoundingClientRect()), box = document.querySelector("#relNet").getBoundingClientRect();
    return { ms, e: E.length, real: E.filter(e => e.dataset.fam === "0").length, weak: E.filter(e => Math.abs(parseFloat(/korelace (−?[\d,]+)/.exec(e.dataset.tip)[1].replace("−", "-").replace(",", "."))) < .295).length, n: N.length, cut: N.filter(r => r.left < box.left - 1 || r.right > box.right + 1).length, over: N.filter((r, i) => N.some((q, j) => j > i && r.left < q.right && q.left < r.right && r.top + 3 < q.bottom && q.top + 3 < r.bottom)).length, cur: document.querySelectorAll("#relNet .net-n.cur").length, above: box.bottom <= relX.getBoundingClientRect().top && box.bottom <= document.querySelector("#insRel .rel-svg").getBoundingClientRect().top }; });
  await page.evaluate(() => document.querySelector("#relNet").scrollIntoView({ block: "center" })); await shot("09g-sit");
  const clk = await page.evaluate(() => { const e = [...document.querySelectorAll('#relNet .net-e[data-fam="0"]')].at(-1), w = [e.dataset.a, e.dataset.b].sort().join(); e.dispatchEvent(new MouseEvent("click", { bubbles: true })); const a = [relX.value, relY.value].sort().join() === w && !!document.querySelector("#relNet .net-e.cur"); document.querySelector('#relNet .net-n[data-k="sun"]').dispatchEvent(new MouseEvent("click", { bubbles: true })); return { a, b: relY.value === "sun" }; });
  { // údaj vybraný kliknutím: čáry zůstanou zvýrazněné s hodnotami i po překreslení, další klik je skryje; tabulka je vpravo od grafu
    const click = k => page.evaluate(k => document.querySelector(k ? `#relNet .net-n[data-k="${k}"]` : "#relNet").dispatchEvent(new MouseEvent("click", { bubbles: true })), k);
    const look = () => page.evaluate(() => { const V = [...document.querySelectorAll("#relNet .net-v")], B = V.map(v => v.getBoundingClientRect()); return { v: V.length, e: document.querySelectorAll("#relNet .net-e.pin").length, fix: relNet.classList.contains("fix"), y: relY.value, txt: V.every(v => /^−?[01],\d\d$/.test(v.textContent)), over: B.filter((r, i) => B.some((q, j) => j > i && r.left + 2 < q.right && q.left + 2 < r.right && r.top + 4 < q.bottom && q.top + 4 < r.bottom)).length }; });
    await click("alt"); await page.evaluate(() => window.oskeruse.hooks.renderRelate()); const a = await look(); await page.evaluate(() => document.querySelector("#relNet").scrollIntoView()); await shot("09i-sit-vyber"); await page.evaluate(() => document.querySelector("#insRel .rel-out").scrollIntoView()); await shot("09j-tabulka-vpravo");
    const right = await page.evaluate(() => { const c = document.querySelector("#insRel .rel-svg").getBoundingClientRect(), t = document.querySelector("#relTop").getBoundingClientRect(); return t.left >= c.right && t.top < c.bottom; });
    await click("alt"); const off = await look(); await click("fvol"); const b = await look(); await click(null); const none = await look();
    check("přehled: vybraný údaj v síti drží zvýraznění a hodnoty u čar, tabulka vpravo od grafu", a.fix && a.v >= 5 && a.v === a.e && a.txt && !a.over && a.y === "alt" && right && !off.fix && !off.v && b.fix && b.v >= 3 && b.y === "fvol" && !none.fix && !none.v, JSON.stringify({ a, right, off, b, none })); }
  check("přehled: síť souvislostí", net.real >= 3 && !net.weak && net.n >= 18 && !net.cut && !net.over && net.cur === 2 && net.above && clk.a && clk.b, JSON.stringify({ ...net, ...clk }));
  await page.setViewport({ width: 2000, height: 1200 }); await pair("alt", "fvol"); await page.evaluate(() => document.querySelector("#relBox").scrollIntoView()); await shot("09h-sit-siroka"); await page.setViewport({ width: 1440, height: 960 }); await new Promise(r => setTimeout(r, 300));
  // filtr zmenší výběr; uložení stromu i změna souboru ve složce se v grafu projeví hned, i s rozbalenou tabulkou
  const st = () => page.evaluate(() => ({ n: document.querySelectorAll("#insRel svg [data-sel]").length, say: document.querySelector("#insRel .rel-say").textContent }));
  await pair("alt", "obv"); const all = await st(); await page.evaluate(() => window.oskeruse.hooks.setFilter("alt", { min: 300 })); await new Promise(r => setTimeout(r, 300)); const fl = await st();
  const nF = await page.evaluate(() => window.oskeruse.hooks.filteredTrees().filter(t => t.obv != null && t.alt != null).length);
  check("přehled: souvislost jen u stromů podle filtru", fl.n === nF && fl.n < all.n && /vybraných filtrem/.test(fl.say) && !/vybraných filtrem/.test(all.say), JSON.stringify({ all: all.n, fl: fl.n, nF }));
  { const seen = await page.evaluate(() => { const v = e => !!e?.getClientRects().length, out = {}; for (const b of document.querySelectorAll("#ovTabs button")) { b.click(); out[b.dataset.pane] = [v(document.querySelector("#overProfile .p-kpis")), v(document.querySelector("#overProfile svg[data-c=obv]")), v(document.querySelector("#overProfile svg[data-c=fwid]")), v(document.querySelector("#relNet")), document.querySelectorAll("#ovTabs .on").length].join(); } return { ...out, mem: localStorage.getItem("oskeruse.over") }; });
    check("přehled: podzáložky Souhrn, Stromy, Plody, Souvislosti ukazují vždy jen svou část", seen.sum === "true,false,false,false,1" && seen.trees === "false,true,false,false,1" && seen.fruit === "false,false,true,false,1" && seen.rel === "false,false,false,true,1" && seen.mem === "rel", JSON.stringify(seen)); }
  const id = await page.evaluate(() => { document.querySelector("#insRel .rel-tbl summary").click(); return window.oskeruse.hooks.filteredTrees().find(t => t.obv != null && t.alt < 380).id; });
  const see = () => page.evaluate(id => ({ tip: document.querySelector(`#insRel svg [data-sel="${id}"]`)?.dataset.tip || "", row: document.querySelector(`#insRel .rel-tbl[open] tr[data-sel="${id}"]`)?.cells[1].textContent, tab: window.oskeruse.tab }), id);
  await page.evaluate(id => window.oskeruse.hooks.saveTree(id, () => ({ alt: 391 })), id); await new Promise(r => setTimeout(r, 400)); const s1 = await see();
  await page.evaluate(async id => { const f = await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy")).getFileHandle(id + ".json"); const r = JSON.parse(await (await f.getFile()).text()); r.alt = 392.5; r.updated = new Date().toISOString(); const w = await f.createWritable(); await w.write(JSON.stringify(r)); await w.close(); document.getElementById("syncSt").click(); }, id);
  await new Promise(r => setTimeout(r, 2000)); const s2 = await see();
  check("přehled: souvislost se počítá z aktuálních dat", s1.tip.includes("391 m") && s1.row === "391" && s2.tip.includes("392,5 m") && s2.row === "392,5" && s2.tab === "vOver", JSON.stringify({ s1, s2 }));
  await shot("09f-souvislost-filtr"); await page.evaluate(() => document.getElementById("fReset").click()); await page.click("#ovTabs [data-pane=sum]"); await new Promise(r => setTimeout(r, 200));
}
await page.click('.tab[data-v="vIns"]'); await new Promise(r => setTimeout(r, 400));
check("poznatky: oddíly sbalené a prázdné", await page.evaluate(() => [...document.querySelectorAll("#vIns details.ins-sec")].every(d => !d.open) && !document.querySelector("#insGrowth").children.length));
await shot("09a-poznatky-sbalene");
await page.click('#vIns details[data-k="growth"] > summary'); await new Promise(r => setTimeout(r, 300));
check("poznatky: rozbalení oddílu vykreslí obsah", await page.evaluate(() => !!document.querySelector("#insGrowthC path") && !document.querySelector("#insLoc").children.length));
await page.click("#insToggleAll"); await new Promise(r => setTimeout(r, 600));
await page.setViewport({ width: 1440, height: 6400 }); await shot("09b-poznatky"); await page.setViewport({ width: 1440, height: 960 });
check("poznatky: přírůstek, lokality, výška", await page.evaluate(() => !!document.querySelector("#insGrowthC path") && document.querySelectorAll("#insLoc tr[data-area]").length > 5 && document.querySelectorAll("#insElev tr[data-alt]").length > 3),
  await page.evaluate(() => document.querySelector("#insGrowth .kpi b")?.textContent));
await page.select("#insBand", "100"); await new Promise(r => setTimeout(r, 200));
if (NOCLIM.size) {
  const before = await page.$eval("#insSite .ins-fill", e => e.textContent);
  await page.click("#insFill");
  await page.waitForFunction(() => !/Zjišťuji/.test(document.querySelector("#insSite .ins-fill")?.textContent || "Zjišťuji"), { timeout: 180000 }).catch(() => {});
  const ids = [...NOCLIM.keys()].map(k => k.slice(7, -5));
  const got = await page.evaluate(async ids => { const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy"); const out = [];
    for (const id of ids) { const r = JSON.parse(await (await (await d.getFileHandle(id + ".json")).getFile()).text()); out.push(r.site && r.site.clim && !r.site.clim.err && r.site.clim.prob != null && Array.isArray(r.site.clim.grid)); } return out; }, ids);
  check("hromadné doplnění: klima zjištěno a uloženo", got.every(Boolean), `${before.trim().replace(/\s+/g, " ").slice(0, 60)} → ${got.join(",")}`);
}
{ const v = await page.evaluate(() => { const e = document.querySelector("#insVol"), R = [...e.querySelectorAll("#insVolR tr")].slice(1).map(r => r.cells[0].textContent); return { dots: e.querySelectorAll("#insVolA circle[data-sel]").length, line: !!e.querySelector("#insVolA path"), rel: R.length, leak: R.filter(x => /šířka|délka|hmotnost/.test(x)).length, top: e.querySelectorAll("#insVolT tr[data-sel]").length, girth: e.querySelectorAll("#insVolG circle[data-sel]").length, gm: e.querySelectorAll("#insVolG .vg-m").length, gt: e.querySelectorAll("#insVolGT tr").length, old: [...e.querySelectorAll("#insVolO tr")].slice(1).map(r => { const n = [...`${r.cells[1].textContent} ${r.cells[2].textContent}`.matchAll(/(\d+) z (\d+)/g)].map(m => +m[2]); return n[0] + n[1]; }).join(), txt: e.textContent.replace(/\s+/g, " ").slice(0, 200), bad: /NaN|undefined|Infinity/.test(e.textContent) }; });
  check("poznatky: na čem závisí objem plodu", v.dots >= 20 && v.line && v.rel >= 15 && !v.leak && v.top === 10 && v.girth >= 20 && v.girth <= v.dots && v.gm >= 3 && v.gt >= 4 && v.old === `${v.girth},${v.girth},${v.girth}` && !v.bad, JSON.stringify(v)); }
check("poznatky: stanoviště a plody", await page.evaluate(() => !!document.querySelector("#insSite .ins-fill") && document.querySelectorAll("#insFruit tr[data-sel]").length > 20 && !!document.querySelector("#insRipeC circle")),
  await page.evaluate(() => document.querySelector("#insSite .ins-fill")?.textContent.trim().replace(/\s+/g, " ").slice(0, 90)));
await page.click('#insFruit [data-trait="velké"]'); await new Promise(r => setTimeout(r, 200));
check("poznatky: klima × zrání", await page.$$eval("#insClimC circle", a => a.length) > 30 && (await page.$eval("#insClim", e => e.textContent)).includes("Plodnost"), await page.$$eval("#insClimC circle", a => a.length) + " teček");
check("poznatky: kandidáti podle měření", await page.$$eval("#insFruit h4", hs => { const h = hs.find(x => /Kandidáti k množení podle měření/.test(x.textContent)); const t = h && h.parentElement.querySelector(".ins-scroll table"); return t ? t.querySelectorAll("tr[data-sel]").length : 0; }) > 20);
await page.$eval("#insCW", e => { e.value = "12"; e.dispatchEvent(new Event("change")); }); await new Promise(r => setTimeout(r, 200));
const candW = await page.$$eval("#insFruit .ins-scroll", s => [...s[0].querySelectorAll("tr[data-sel] td:nth-child(3)")].map(td => parseFloat(td.textContent.replace(",", "."))));
check("poznatky: filtr hmotnosti kandidátů", candW.length > 0 && candW.every(v => v >= 12), candW.join(" "));
await page.$eval("#insCW", e => { e.value = ""; e.dispatchEvent(new Event("change")); }); await new Promise(r => setTimeout(r, 200));
check("poznatky: filtr vlastnosti plodů", (await page.$$eval("#insFruit .ins-scroll", s => s[s.length - 1].querySelectorAll("tr[data-sel]").length)) < 12);
check("poznatky: změna pásma přepočítá", (await page.$$eval("#insElev tr[data-alt]", a => a.length)) <= 5);
await page.evaluate(() => window.oskeruse.hooks.setArea(window.oskeruse.trees.find(t => t.zone && t.zone !== "mimo husté oblasti").zone)); await new Promise(r => setTimeout(r, 300));
{ const note = await page.$eval("#insNote", e => e.textContent); check("poznatky: nezávislé na filtru vlevo", /ze všech \d+ evidovaných/.test(note) && !note.includes("vybraných filtrem"), note.slice(0, 60)); }
await page.click("#fReset");
}

if (on("plan")) {
await fresh("plan");
// plán návštěv: jediný posuvník délky, celý katalog bez ohledu na filtr, bez přechodu řek, vynechání stromu, GPX; do katalogu se nezapisuje
const wait = () => page.waitForFunction(() => !document.getElementById("vPlan").dataset.busy && document.querySelector("#plOut .pl-card, #plOut b"), { timeout: 30000 });
const recalc = async f => { await f(); await new Promise(r => setTimeout(r, 400)); await wait(); };
const cards = () => page.$$eval(".pl-card", a => a.map(c => { const x = c.querySelector(".pl-bar").title + c.textContent; return { gain: +x.match(/\+(\d+)/)[1], n: +x.match(/(\d+) strom/)[1] }; }));
const ids = () => page.$$eval(".pl-stops [data-stop]", a => a.map(e => e.dataset.stop));
await page.evaluate(() => { const b = document.querySelector("#vMap [data-reset]"); if (!b.disabled) b.click(); });
const before = await page.evaluate(() => JSON.stringify(window.oskeruse.trees.map(t => t.rec)).length);
t0 = Date.now(); await recalc(() => page.click('.tab[data-v="vPlan"]'));
let c = await cards(); check("plán: 2 × 3 návrhy", c.length === 6 && c.every(x => x.gain > 0), JSON.stringify(c[0]) + ` za ${Date.now() - t0} ms`);
check("plán: druhá sada jen z odlehlých stromů", await page.evaluate(async () => { const b = [...document.querySelectorAll(".pl-set")].map(e => e.querySelectorAll(".pl-card").length); document.querySelector('[data-plan="3"]').click();
  const st = [...document.querySelectorAll(".pl-stops [data-stop]")].map(e => window.oskeruse.trees.find(t => t.id === e.dataset.stop)), T = window.oskeruse.trees.filter(t => t.has && !t.archived && !t.st.includes("zaniklá"));
  const n = a => T.filter(t => t !== a && Math.hypot((t.lat - a.lat) * 110.54, (t.lon - a.lon) * 70.8) < 1).length, few = st.filter(a => n(a) < 12).length; return b.join() === "3,3" && st.length > 2 && few === st.length; }));
await shot("12c-plan-odlehle"); await page.click('[data-plan="0"]');
check("plán: jediné nastavení je posuvník bez jednotek", await page.$$eval("#plBar input, #plBar select, #plBar button", a => a.map(e => e.id).join()) === "plLen" && !/\d|\bh\b|km/.test(await page.$eval("#plBar", e => e.innerText)));
check("plán: ukazuje se jen plocha a stromy, ne trasa, pořadí, časy ani vzdálenosti", await page.evaluate(() => { const o = document.getElementById("plOut"), m = [...document.querySelectorAll("#plMap .leaflet-overlay-pane path:not(.pl-other)")];
  return ![...o.querySelectorAll(".pl-card, .pl-sum, .pl-stops")].some(e => /\d (min|h|km)\b|chůze|↑/.test(e.textContent)) && !document.querySelector(".pl-n") && m.filter(e => !e.classList.contains("pl-tree")).every(e => e.getAttribute("fill") !== "none") && m.filter(e => !e.classList.contains("pl-tree")).length === 6; }));
check("plán: návrhy mají různé barvy, stejné na kartě, v pruzích i na mapě", await page.evaluate(() => { const C = [...document.querySelectorAll(".pl-card")].map(e => e.style.getPropertyValue("--pc").trim()), M = new Set([...document.querySelectorAll("#vPlan .leaflet-overlay-pane path")].map(e => e.getAttribute("stroke")));
  const bg = (e, q) => getComputedStyle(e.querySelector(q)), hex = h => `rgb(${[1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(", ")})`, bar = (e, c) => bg(e, ".pl-bar .f").backgroundColor === hex(c) && bg(e, ".pl-bar .p").backgroundImage.includes(hex(c));
  return C.length === 6 && new Set(C).size === 6 && C.every(x => M.has(x)) && [...document.querySelectorAll(".pl-card")].every((e, i) => bar(e, C[i])) && bar(document.querySelector(".pl-stops li"), document.querySelector(".pl-card.on").style.getPropertyValue("--pc").trim()); }));
{ // texty úkolu posoudit ohrožení ve všech návrzích; se sekcí ohrozeni nejsou v kopii žádná hodnocení
  const L = []; for (let k = 0; k < c.length; k++) { await page.click(`[data-plan="${k}"]`); L.push(...await page.$$eval(".pl-stops [data-stop]", a => a.map(e => ({ d: [...e.querySelectorAll(".pl-do span")].map(x => x.textContent).find(x => /^(Posoudit|Ověřit stav)/.test(x)) || "", w: e.querySelector(".pl-why")?.textContent || "" })))); }
  await page.click('[data-plan="0"]'); const rated = await page.evaluate(() => window.oskeruse.trees.some(t => t.tobs.some(o => o.kind === "threat"))), ver = L.filter(x => /^Ověřit/.test(x.d));
  check("plán: důvod posoudit ohrožení jen při známce potíží", L.some(x => x.d === "Posoudit ohrožení") && L.every(x => !x.d || /^(Posoudit ohrožení( – (stav|poznámka): .+)?|Ověřit stav – (v roce \d{4} ohrožení (vysoké|kritické)|ohrožení (vysoké|kritické), bez data))$/.test(x.d) && !/prošl|neposouzený|obvod neznámý\.$/.test(x.w))
    && ver.every(x => /ohrožení (vysoké|kritické) \((\d{4}, dlouho neaktualizováno|bez data)\)/.test(x.w)) && (!rated || ver.length > 0), `${ver.length} ověřit; ` + JSON.stringify(L.filter(x => x.d).slice(0, 4))); }
check("plán: u stromů s předností jsou důvody, bez písmen priority", await page.evaluate(() => { const T = window.oskeruse.trees, L = [...document.querySelectorAll(".pl-stops [data-stop]")].map(e => { const t = T.find(t => t.id === e.dataset.stop);
    return { old: t.obv >= 200, obv: t.obv, rated: t.tobs.some(o => o.kind === "threat"), p: /ohrožení \+[1-9]/.test(e.querySelector(".pl-bar").title), w: e.querySelector(".pl-why")?.textContent || "" }; });
  return L.some(x => x.old) && L.every(x => (!x.old || /^Starý strom \(/.test(x.w)) && (!x.p || !x.obv || x.w) && (!x.w || /^Přednost/.test(x.w) || x.rated === /ohrožení (žádné|nízké|střední|vysoké|kritické)/.test(x.w))) && !/priorit/i.test(document.getElementById("vPlan").innerHTML); }));
{ // body na kartě = součet bodů stromů v seznamu, zvlášť úplnost i stáří a ohrožení
  const bad = []; for (let k = 0; k < c.length; k++) { await page.click(`[data-plan="${k}"]`); const x = await page.evaluate(() => { const P = e => e.title.match(/\+(\d+) bodů: úplnost \+(\d+), stáří a ohrožení \+(\d+)/).slice(1).map(Number), card = P(document.querySelector(".pl-card.on .pl-bar"));
      const w = e => [...e.querySelectorAll("i")].reduce((s, i) => s + parseFloat(i.style.width), 0), B = q => [...document.querySelectorAll(q)].map(b => ({ w: w(b), n: P(b)[0] })), T = [...document.querySelectorAll(".pl-stops .pl-bar")], rows = T.map(P), trees = B(".pl-stops .pl-bar"), sets = [...document.querySelectorAll(".pl-set")].map(e => [...e.querySelectorAll(".pl-bar")].map(b => P(b)[0]));
      const scale = L => { const m = Math.max(...L.map(b => b.n)); return L.every(b => Math.abs(b.w - b.n / m * 100) < .01); }, desc = a => a.every((v, i) => !i || v <= a[i - 1]);
      return { card, sum: [0, 1, 2].map(i => rows.reduce((s, r) => s + r[i], 0)), tree: scale(trees) && desc(trees.map(b => b.n)), scale: scale(B(".pl-card .pl-bar")) && sets.every(desc), clean: !/\d bodů/.test(document.getElementById("plOut").textContent) }; });
    if (x.card.join() !== x.sum.join() || !x.tree || !x.scale || !x.clean) bad.push(x); }
  await page.click('[data-plan="0"]'); check("plán: pruhy odpovídají bodům i pořadí, návrh = součet stromů", !bad.length, JSON.stringify(bad.slice(0, 2))); }
check("plán: karta K návštěvě hned vlevo od Z terénu, s popisem", await page.evaluate(() => { const t = document.querySelector('.tab[data-v="vPlan"]'), d = document.querySelector(".pl-about"); return t.textContent.trim() === "K návštěvě" && t.nextElementSibling.dataset.v === "vField" && d.offsetHeight > 0 && !d.querySelector("details").open; }));
await page.click(".pl-about summary"); await shot("12f-plan-popis"); await page.click(".pl-about summary");
check("plán: karta mimo skupinu řízenou filtrem", await page.evaluate(() => { const t = document.querySelector('.tab[data-v="vPlan"]'); return !t.hasAttribute("data-f") && ![...document.querySelectorAll(".tab[data-f]")].some(x => t.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING); }));
check("plán: stromy v seznamu i na mapě", (await ids()).length === c[0].n && await page.$$eval("#plMap .pl-tree", a => a.length) === c[0].n);
{ // ostatní stromy šedě: všechny mimo návrh, s důvodem v popisku; kliknutí otevře detail; v seznamu k návštěvě nejsou
  const o = await page.evaluate(() => { const T = window.oskeruse.trees.filter(t => t.has && !t.archived && !t.st.includes("zaniklá")), E = [...document.querySelectorAll("#plMap .pl-other")], paths = [...document.querySelectorAll("#plMap .leaflet-overlay-pane path")]; return { n: E.length, want: T.length - document.querySelectorAll("#plMap .pl-tree").length, under: paths.indexOf(E.at(-1)) < paths.indexOf(document.querySelector("#plMap .pl-tree")) }; });
  const pts = await page.evaluate(() => { const m = document.getElementById("plMap").getBoundingClientRect(); return [...document.querySelectorAll("#plMap .pl-other")].map(e => e.getBoundingClientRect()).map(b => [b.x + b.width / 2, b.y + b.height / 2]).filter(([x, y]) => x > m.x + 60 && x < m.right - 20 && y > m.y + 20 && y < m.bottom - 30 && document.elementFromPoint(x, y)?.classList.contains("pl-other")); });
  const tips = []; for (const q of pts.slice(0, 6)) { await page.mouse.move(...q); await new Promise(r => setTimeout(r, 120)); tips.push(await page.$eval("#plMap .leaflet-tooltip", e => e.innerText).catch(() => "")); }
  await new Promise(r => setTimeout(r, 1200)); await shot("12g-plan-ostatni"); let sel = false; if (pts[0]) { await page.mouse.click(...pts[0]); sel = await page.waitForFunction(() => !!window.oskeruse.sel && !!document.querySelector("#detail #dVisit"), { timeout: 5000 }).then(() => true, () => false); await page.evaluate(() => window.oskeruse.hooks.select(null)); }
  check("plán: ostatní stromy na mapě šedě, s důvodem a detailem po kliknutí", o.n === o.want && o.under && tips.length > 0 && tips.every(t => /vynechaný|nic nedoplní|mimo návrhy|v návrhu/.test(t)) && sel, JSON.stringify({ ...o, tips, sel })); }
await new Promise(r => setTimeout(r, 1500)); await shot("12-plan"); await page.evaluate(() => document.querySelector(".pl-stops").scrollIntoView()); await shot("12e-plan-stromy");
const s0 = await ids(); await page.click(".pl-stops li:nth-child(2) [data-drop]"); const s1 = await ids();
check("plán: vynechaný strom zmizí, ostatní zůstanou", !s1.includes(s0[1]) && s0.filter((_, i) => i !== 1).every(i => s1.includes(i)));
await recalc(() => page.click("#plUnskip")); check("plán: vrácení vynechaných", (await ids()).join() === s0.join());
await page.click(".pl-stops li:nth-child(1) b"); check("plán: klik na strom otevře detail", await page.evaluate(() => window.oskeruse.sel) === s0[0]);
const setLen = v => recalc(() => page.$eval("#plLen", (e, v) => { e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); }, v));
{ // další návrhy: přidají se 3 do své sady, hotové zůstanou, nic se neopakuje
  const all = async () => { const out = []; for (let k = 0; k < await page.$$eval(".pl-card", a => a.length); k++) { await page.click(`[data-plan="${k}"]`); out.push({ name: await page.$eval(".pl-card.on b", e => e.textContent), ids: await ids() }); } return out; };
  const a0 = await all(); for (const m of ["1", "0"]) { await page.click(`[data-plmore="${m}"]`); await page.waitForFunction(() => !document.getElementById("vPlan").dataset.more, { timeout: 30000 }); }
  const a1 = await all(), f = a1.flatMap(p => p.ids), nm = a1.map(p => p.name); await page.click('[data-plan="0"]'); await page.evaluate(() => { document.getElementById("plOut").scrollTop = 0; }); await shot("12d-plan-dalsi");
  check("plán: další návrhy v obou sadách", a1.length === 12 && a0.every((p, k) => a1[k].ids.join() === p.ids.join()) && new Set(f).size === f.length && new Set(nm).size === 12 && a0.every((p, k) => p.name === nm[k]) && await page.$$eval(".pl-set", a => a.every(e => { const v = [...e.querySelectorAll(".pl-bar")].map(b => +b.title.match(/\d+/)[0]); return v.length === 6 && v.every((x, i) => !i || x <= v[i - 1]); })), nm.join(", "));
  const own = await page.evaluate(() => { const T = window.oskeruse.trees, ku = [...document.querySelectorAll(".pl-stops [data-stop]")].map(e => T.find(t => t.id === e.dataset.stop).rec.site?.kat?.ku || ""); return ku.some(k => k.startsWith(document.querySelector(".pl-card.on b").textContent.split(" – ")[0])); });
  const cl = await page.evaluate(() => [...document.querySelectorAll(".pl-card")].map(e => e.style.getPropertyValue("--pc").trim()));
  check("plán: další návrhy mají nové barvy", cl.length === 12 && new Set(cl).size === 12, cl.join(" "));
  check("plán: názvy podle katastrálních území", own && nm.every(n => !/^(Návrh|Mimo lokality) \d/.test(n))); }
{ // ukazatel průběhu: během výpočtu vidět (i když se karta mezitím překreslí), po něm zmizí
  const g = await page.evaluate(() => new Promise(res => { const v = document.getElementById("vPlan"), e = document.getElementById("plLen"), t0 = Date.now(); e.value = "8"; e.dispatchEvent(new Event("input", { bubbles: true }));
    const h = setInterval(() => { if (!v.dataset.busy && Date.now() - t0 < 8000) return; clearInterval(h); window.oskeruse.hooks.renderPlan(); res({ spin: !!document.querySelector("#plOut .pl-spin"), bar: getComputedStyle(document.querySelector(".pl-prog"), "::before").visibility }); }, 5); }));
  await shot("12b-plan-vypocet"); await wait();
  check("plán: ukazatel průběhu výpočtu", g.spin && g.bar === "visible" && await page.evaluate(() => !document.querySelector(".pl-spin") && getComputedStyle(document.querySelector(".pl-prog"), "::before").visibility === "hidden"), JSON.stringify(g)); }
await setLen("1"); const w = await cards(); check("plán: posuvník zkrátí návštěvu", w.length === 6 && w[0].n < c[0].n); await setLen("4");
await page.evaluate(() => window.oskeruse.hooks.setFilter("old", true)); await new Promise(r => setTimeout(r, 500)); await wait();
check("plán: filtr plán neovlivní", (await ids()).join() === s0.join() && await page.$eval("#fScope", e => !e.hidden)); await page.evaluate(() => window.oskeruse.hooks.setFilter("old", null));
check("plán: posouzení ohrožení mezi úkoly, body zvlášť", await page.evaluate(() => /Posoudit ohrožení/.test(document.querySelector("#plOut").textContent) && /úplnost \+\d+, stáří a ohrožení \+\d+/.test(document.querySelector(".pl-card .pl-bar").title)));
const gpx = await page.evaluate(async () => { let b; const o = URL.createObjectURL, k = HTMLAnchorElement.prototype.click; URL.createObjectURL = x => (b = x, o.call(URL, x)); HTMLAnchorElement.prototype.click = function () {};
  document.getElementById("plGpx").click(); URL.createObjectURL = o; HTMLAnchorElement.prototype.click = k; const d = new DOMParser().parseFromString(await b.text(), "application/xml");
  return { err: !!d.querySelector("parsererror"), n: d.querySelectorAll("wpt").length }; });
check("plán: GPX", !gpx.err && gpx.n === (await ids()).length, `${gpx.n} bodů`);
check("plán: bez přidání na seznam se katalog nezměnil", before === await page.evaluate(() => JSON.stringify(window.oskeruse.trees.map(t => t.rec)).length));
{ // společný seznam k návštěvě: z návrhu, poznámka, z detailu, filtr, odebrání, vyprázdnění
  const dsk = id => page.evaluate(async id => { const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy"); return JSON.parse(await (await (await d.getFileHandle(id + ".json")).getFile()).text()).visit; }, id);
  const L = () => page.$$eval("#plList [data-vis]", a => a.map(e => e.dataset.vis)), sl = ms => new Promise(r => setTimeout(r, ms));
  const pane = p => page.click(`#plTabs [data-pane="${p}"]`), names = () => page.$$eval(".pl-card b", a => a.map(e => e.textContent).join()), busy = () => page.$eval("#vPlan", e => !!(e.dataset.busy));
  await page.click('[data-plan="0"]'); const trip = await ids(), empty = await page.$eval("#plList", e => /Zatím prázdný/.test(e.textContent)), nm = await names();
  await page.click("#plAdd"); await page.waitForFunction(n => document.querySelectorAll("#plList [data-vis]").length === n, { timeout: 15000 }, trip.length).catch(() => {}); await sl(500);
  const l1 = await L(), st = await page.evaluate(() => ({ add: document.getElementById("plAdd").textContent, dis: document.getElementById("plAdd").disabled, n: document.getElementById("plCount").textContent }));
  check("seznam: návrh se přidá celý, návrhy zůstanou beze změny", empty && l1.length === trip.length && trip.every(i => l1.includes(i)) && (await names()) === nm && (await ids()).join() === trip.join() && st.dis && /Na seznamu/.test(st.add) && st.n === `(${trip.length})`, JSON.stringify(st));
  await shot("12g0-plan-pridano");
  await recalc(() => page.click("#plRecalc")); const all = []; for (let k = 0; k < (await cards()).length; k++) { await page.click(`[data-plan="${k}"]`); all.push(...await ids()); }
  check("seznam: po přepočtu se jeho stromy nenavrhují", all.length > 0 && !all.some(i => trip.includes(i)) && !(await page.$("#plRecalc")));
  await pane("list"); const first = l1[0], nm2 = await names();
  check("seznam: vlastní podzáložka bez posuvníku, poznámka se píše až po kliknutí", await page.evaluate(() => !document.getElementById("plBar").offsetHeight && !document.getElementById("plOut").offsetHeight && !!document.getElementById("plList").offsetHeight) && !(await page.$("#plList input")));
  await page.click(`button[data-visedit="${first}"]`); await page.type(`[data-visnote="${first}"]`, "ověřit suchou větev"); await page.click(`button[data-visedit="${l1[2]}"]`); await page.type(`[data-visnote="${l1[2]}"]`, "druhá"); await page.keyboard.press("Enter"); await sl(700);
  await page.click(`button[data-visedit="${l1[3]}"]`); await page.type(`[data-visnote="${l1[3]}"]`, "zrušeno"); await page.keyboard.press("Escape"); await sl(300);
  check("seznam: poznámky uložené, Esc zruší, návrhy se nepřepočítávají", (await dsk(first))?.note === "ověřit suchou větev" && (await dsk(l1[2]))?.note === "druhá" && !(await dsk(l1[3]))?.note && (await names()) === nm2 && !(await busy()) && (await page.$$("#plList .pl-vn")).length === 2);
  await sl(800); await shot("12g-plan-seznam");
  await page.click(`[data-visdel="${l1[1]}"]`); await sl(700); check("seznam: odebrání stromu bez přepočtu", !(await L()).includes(l1[1]) && (await dsk(l1[1])) === null && (await names()) === nm2 && !(await busy()));
  await page.evaluate(id => window.oskeruse.hooks.select(id), l1[1]); await page.click("#dVisit"); await page.waitForSelector(".dv-add"); const noInp = !(await page.$("#dVis input"));
  await page.click(".dv-add"); await page.type("#dVNote", "z detailu"); await page.keyboard.press("Enter"); await sl(700); await page.click("#dVis .dv-n"); await page.type("#dVNote", "zrušeno"); await page.keyboard.press("Escape"); await sl(200);
  check("seznam: přidání s poznámkou z detailu, pole jen při úpravě", noInp && !(await page.$("#dVis input")) && (await page.$eval("#dVis .dv-n", e => e.textContent)) === "z detailu" && (await dsk(l1[1]))?.note === "z detailu" && (await L()).includes(l1[1])); await shot("12g2-detail-seznam");
  const nf = await page.evaluate(async () => { window.oskeruse.hooks.setFilter("visit", true); await new Promise(r => setTimeout(r, 300)); const n = document.querySelectorAll("#list li[data-id]").length; window.oskeruse.hooks.setFilter("visit", null); return n; });
  check("seznam: filtr v katalogu", nf === trip.length, String(nf));
  await pane("list"); await page.click("#plClear"); await page.waitForSelector("#cfOk"); await page.click("#cfOk"); await page.waitForFunction(() => !document.querySelector("#plList [data-vis]"), { timeout: 15000 }).catch(() => {}); await sl(400);
  check("seznam: vyprázdnění", !(await L()).length && (await dsk(first)) === null); }
}

if (on("ohrozeni")) {
await fresh("ohrozeni");
// ohrožení: výchozí stav, zápis v detailu, úprava, mapa, filtr, tabulka
const wait = ms => new Promise(r => setTimeout(r, ms));
await page.evaluate(() => { const b = document.querySelector("#vMap [data-reset]"); if (!b.disabled) b.click(); }); await page.click('.tab[data-v="vMap"]');
const nOld = await page.evaluate(() => window.oskeruse.trees.filter(t => !t.archived && t.obv >= 200).length);
check("ohrožení: priorita není v barvách mapy, řazení ani sloupcích", await page.evaluate(() => !document.querySelector('#colorBy [value="prio"], #sort [value="prio"], #tbl th[data-k="prio"]')));
await page.select("#sort", "threat"); await wait(300);
const top = await page.$$eval("#list li[data-id]", a => a.slice(0, 5).map(e => [e.dataset.id, e.innerText])); check("ohrožení: řazení začíná podezřelými od největšího obvodu", top.every(x => /podezření na ohrožení/.test(x[1])) && await page.evaluate(a => { const o = a.map(i => window.oskeruse.trees.find(t => t.id === i).obv || 0); return o.every((v, i) => !i || v <= o[i - 1]); }, top.map(x => x[0])));
const id = top[0][0];
await page.click("#list li[data-id]"); await page.waitForSelector("#detail"); await page.click('#detail [data-dtab="p"]');
const chips = () => page.$$eval("#detail .th-chip", a => a.map(e => e.textContent.trim()).join(" | "));
check("ohrožení: štítky starý strom a podezření", (await chips()) === "starý strom | podezření na ohrožení", await chips());
await page.click('#dThreat [data-fix="add:threat"]'); await page.waitForSelector('#oForm[data-k="threat"]');
check("ohrožení: nový formulář má rizika předvyplněná, zdraví ne", await page.$eval("#oForm", f => f.health.value === "" && f.ext.value === "0" && /nic nezpozorováno/.test(f.textContent)));
await page.click("#oForm button.primary"); await wait(300); check("ohrožení: prázdný formulář nejde uložit", !!(await page.$("#oForm")) && /Vyplňte/.test(await page.$eval("#toast", e => e.textContent)));
await page.click('#oForm [name=health][value="2"]'); await page.click('#oForm [value="dry"]'); await page.click('#oForm [name=ext][value="2"]'); await page.click('#oForm [value="owner"]');
check("ohrožení: průběžný výsledek (2 + 2 = vysoké)", /celkové ohrožení: vysoké/.test(await page.$eval("#oLive", e => e.textContent)));
await page.evaluate(() => document.querySelector("#oForm").scrollIntoView()); await shot("13b-ohrozeni-formular");
await page.click("#oForm button.primary"); await page.waitForFunction(() => !document.querySelector("#oForm"), { timeout: 10000 }).catch(() => {});
const disk = () => page.evaluate(async id => { const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy"); const r = JSON.parse(await (await (await d.getFileHandle(id + ".json")).getFile()).text()); return (r.obs || []).filter(o => o.kind === "threat" && !o.deleted); }, id);
let o = await disk(); check("ohrožení: uloženo na disk jako datované pozorování", o.length === 1 && o[0].health === 2 && o[0].ext === 2 && o[0].causes.join() === "dry,owner" && /^\d{4}-\d\d-\d\d$/.test(o[0].date), JSON.stringify(o));
check("ohrožení: na časové ose", /zdraví 2 – střední \(prosychání\)/.test(await tlText()));
await page.click('#detail [data-dtab="p"]'); await page.evaluate(() => document.querySelector("#dThreat").scrollIntoView()); await shot("13c-ohrozeni-detail");
const sec = await page.$eval("#dThreat", e => e.innerText); check("ohrožení: v detailu stupeň s platností, bez podezření a priority", /vysoké/.test(sec) && !/priorita/.test(sec) && (await chips()) === "starý strom | ohrožení vysoké" && /platí do/.test(sec) && !/podezření/.test(sec), sec.replace(/\s+/g, " ").slice(0, 200));
await page.select("#colorBy", "threat"); await wait(200); check("ohrožení: legenda stupňů", /vysoké \(1\)/.test(await page.$eval("#legend", e => e.textContent)));
await page.click('#detail [data-dtab="m"]'); await page.evaluate(() => document.querySelector('#detail [data-oed$=":threat"]').click()); await page.waitForSelector("#oForm");
const pre = await page.$eval("#oForm", f => [f.health.value, f.ext.value, [...f.querySelectorAll("[name=causes]:checked")].map(c => c.value).join()].join("|"));
await page.click('#oForm [name=ext][value="3"]'); await page.click("#oForm button.primary"); await page.waitForFunction(() => !document.querySelector("#oForm"), { timeout: 10000 }).catch(() => {});
o = await disk(); check("ohrožení: úprava předvyplní a přepíše stejné pozorování", pre === "2|2|dry,owner" && o.length === 1 && o[0].ext === 3 && /kritické/.test(await page.$eval("#dThreat", e => e.textContent)), pre);
await page.evaluate(() => window.oskeruse.hooks.setFilter("old", true)); await wait(300); const fOld = await page.$$eval("#list li[data-id]", a => a.length); await page.evaluate(() => window.oskeruse.hooks.setFilter("threat", { in: ["4"] })); await wait(300);
check("ohrožení: filtr starý strom + stupeň", fOld === nOld && await page.$$eval("#list li[data-id]", a => a.map(e => e.dataset.id).join()) === id, `${fOld} / ${nOld}`);
await page.evaluate(() => window.oskeruse.hooks.setFilter("old", null)); await page.evaluate(() => window.oskeruse.hooks.setFilter("threat", null)); await page.click('.tab[data-v="vTbl"]'); await wait(300); await page.$eval('#tbl th[data-k="threat"]', e => e.click()); await wait(300);
const tr = await page.$eval("#tbl tbody tr[data-id]", e => [e.dataset.id, e.innerText]); check("ohrožení: tabulka řazená podle ohrožení", tr[0] === id && /kritické/.test(tr[1])); await shot("13d-ohrozeni-tabulka");
await page.click('.tab[data-v="vMap"]'); await page.select("#colorBy", "obv"); await page.select("#sort", "inv");
}

if (on("kontrola")) {
await fresh("kontrola");
{ // fotka vyfocená daleko od stromu: štítek otevře volby – opravit polohu (a vrátit ji), přesunout, smazat
  const until = fn => page.waitForFunction(fn, { timeout: 10000 }), pause = () => new Promise(r => setTimeout(r, 300));
  const [A, B, ids] = await page.evaluate(async () => { const o = window.oskeruse, T = o.trees.filter(t => t.has && !t.archived), a = T.find(t => t.photos.length >= 4 && t.photos.every(p => p.kind === "tree")), b = T.find(t => t.id !== a.id && Math.abs(t.lat - a.lat) > .02), ids = a.photos.slice(0, 3).map(p => p.id);
    await o.hooks.saveTree(a.id, r => ({ photos: r.photos.filter(p => !p.deleted).map(p => ids.includes(p.id) ? { ...p, checked: false, caption: null, original: null, gps: { lat: b.lat + .0003, lon: b.lon } } : p) })); return [a.id, b.id, ids]; });
  const ph = pid => page.evaluate(([a, p]) => { const o = window.oskeruse, t = o.byId[a], x = t.rec.photos.find(x => x.id === p && !x.deleted); return x ? { gps: x.gps, orig: x.gpsOrig || null, at: x.gps.lat === t.rec.lat && x.gps.lon === t.rec.lon } : null; }, [A, pid]);
  const label = pid => page.$(`#detail .gal [data-far="${pid}"]`);
  await page.evaluate(id => window.oskeruse.hooks.select(id), A); await page.waitForSelector(`#detail .gal [data-far="${ids[0]}"]`); await pause();
  await page.$eval(`#detail .gal [data-far="${ids[0]}"]`, e => e.click()); await page.waitForSelector('[data-act="fix"]'); await pause(); await shot("50c-fotka-daleko");
  const lbOff = !await page.$("#lb.on"); await page.click('[data-act="fix"]'); await until(`!document.querySelector('#detail .gal [data-far="${ids[0]}"]')`); const f = await ph(ids[0]);
  await page.$eval(`#detail .gal [data-ph="${ids[0]}"]`, e => e.click()); await page.waitForSelector("#lbGpsBack"); await page.click("#lbGpsBack"); await page.waitForSelector("#lbFar"); const back = await ph(ids[0]); await pause(); await shot("50d-fotka-daleko-prohlizec");
  check("fotka daleko od stromu: oprava polohy odstraní štítek a jde vrátit", lbOff && f.at && f.orig && back.gps.lat === f.orig.lat && !back.orig && !!await label(ids[0]), JSON.stringify({ lbOff, f, back }));
  await page.click("#lbFar"); await page.waitForSelector('[data-act="move"]'); await page.click('[data-act="move"]'); await page.waitForSelector("#mvIn"); const hint = await page.$$eval("[data-mv]", a => a.map(e => e.dataset.mv)); await page.click(`[data-mv="${B}"]`); await page.click("#mvOk");
  await until(`window.oskeruse.byId["${B}"].photos.some(p => p.id === "${ids[0]}") && !window.oskeruse.byId["${A}"].photos.some(p => p.id === "${ids[0]}")`); await pause();
  await page.evaluate(() => document.getElementById("lbX").click()); await page.waitForSelector(`#detail .gal [data-far="${ids[1]}"]`); await page.$eval(`#detail .gal [data-far="${ids[1]}"]`, e => e.click()); await page.waitForSelector('[data-act="del"]'); await page.click('[data-act="del"]'); await page.waitForSelector("#cfOk"); await page.click("#cfOk");
  await until(`!window.oskeruse.byId["${A}"].photos.some(p => p.id === "${ids[1]}")`);
  check("fotka daleko od stromu: přesun nabídne strom u místa pořízení, smazání ji odebere", hint.includes(B) && !await ph(ids[0]) && !await ph(ids[1]), JSON.stringify({ hint, B }));
  await page.click('.tab[data-v="vCheck"]'); await page.waitForSelector(`#phTree [data-pcfix="${A}|${ids[2]}"]`); const n0 = await page.$$eval("#phTree [data-pcfix]", a => a.length); await page.evaluate(() => document.getElementById("pcFar")?.scrollIntoView()); await pause(); await shot("50e-kontrola-daleko");
  await page.$eval(`#phTree [data-pcfix="${A}|${ids[2]}"]`, e => e.click()); await until(`!document.querySelector('#phTree [data-pcfix="${A}|${ids[2]}"]')`); await pause();
  const n1 = await page.$$eval("#phTree [data-pcfix]", a => a.length); check("Kontrola dat: oprava polohy fotky ze seznamu", (await ph(ids[2])).at && n1 === n0 - 1, `${n0} → ${n1}`);
}
await fresh("kontrola");
{ // přesun fotky k jinému stromu: soubory i záznam, prohlížeč zůstane u sousední fotky; po smazání také
  const st = () => page.evaluate(async ([a, b]) => { const o = window.oskeruse, ex = async f => !!(await o.repo.photoFile(f).catch(() => null)), ph = id => o.byId[id].photos; return { a: ph(a).map(p => p.id), b: ph(b).map(p => p.id), bf: (await Promise.all(ph(b).flatMap(p => [p.file, p.thumb].filter(Boolean)).map(ex))).every(Boolean), first: ph(b)[0]?.file, cap: document.querySelector("#lbCap .n")?.textContent, on: !!document.querySelector("#lb.on") }; }, window_ab);
  const window_ab = await page.evaluate(() => { const o = window.oskeruse, T = o.trees.filter(t => t.has && !t.archived), a = T.find(t => t.photos.length >= 5 && t.photos.every(p => p.kind === "tree")) || T.find(t => t.photos.length >= 5), b = T.find(t => t.photos.length && t.id !== a.id && t.photos.length < 3); return [a.id, b.id]; });
  const [A, B] = window_ab, s0 = await st(), order = await page.evaluate(id => { const p = window.oskeruse.byId[id].photos; return [...p.filter(x => x.kind === "tree"), ...p.filter(x => x.kind === "fruit"), ...p.filter(x => x.kind === "seed")].map(x => x.id); }, A);
  const pid = order[2], old = await page.evaluate(([id, p]) => window.oskeruse.byId[id].photos.find(x => x.id === p).file, [A, pid]);
  await page.evaluate(id => window.oskeruse.hooks.select(id), A); await page.waitForSelector(`#detail .gal [data-ph="${pid}"]`, { timeout: 10000 }); await page.evaluate(p => document.querySelector(`#detail .gal [data-ph="${p}"]`).click(), pid);
  await page.waitForSelector("#lbMove"); await page.click("#lbMove"); await page.waitForSelector("#mvIn"); await shot("50a-presun-fotky");
  await page.type("#mvIn", "tohle není strom"); const dis = await page.$eval("#mvOk", e => e.disabled);
  await page.$eval("#mvIn", (e, id) => { const t = window.oskeruse.byId[id]; e.value = `${t.invLbl} · ${t.short}`; e.dispatchEvent(new Event("input")); }, B); await page.click("#mvOk");
  await page.waitForFunction(([id, p]) => !window.oskeruse.byId[id].photos.some(x => x.id === p), { timeout: 10000 }, [A, pid]); await new Promise(r => setTimeout(r, 300));
  const s1 = await st(), gone = await page.evaluate(f => window.oskeruse.repo.photoFile(f).then(() => false, () => true), old);
  check("přesun fotky k jinému stromu", dis && s1.a.length === s0.a.length - 1 && s1.b.length === s0.b.length + 1 && s1.b[0] === pid && s1.first === `foto/${B}/${pid}.webp` && s1.bf && gone, JSON.stringify({ dis, s0, s1, gone }).slice(0, 400));
  await page.click("#lbDel"); await page.waitForSelector("#cfOk"); await page.click("#cfOk"); await page.waitForFunction(([id, n]) => window.oskeruse.byId[id].photos.length === n, { timeout: 10000 }, [A, s0.a.length - 2]); await new Promise(r => setTimeout(r, 300)); const s2 = await st();
  check("po přesunu i smazání zůstane prohlížeč u sousední fotky", s1.on && s2.on && s1.cap === `3 / ${order.length - 1}` && s2.cap === `3 / ${order.length - 2}`, `${s1.cap} → ${s2.cap}`);
  await page.keyboard.press("Escape"); }
{ // Kontrola dat: fotka s popiskem jiného stromu, „v pořádku“ ji přestane hlásit; stejné snímky
  const [A, B, pid] = await page.evaluate(async () => { const o = window.oskeruse, a = o.trees.find(t => /^Berberk/.test(t.short) && t.photos.some(p => p.kind === "tree")), b = o.trees.find(t => t.short === "Pod Ostrým V"), p = a.photos.find(p => p.kind === "tree");
    await o.hooks.saveTree(a.id, r => ({ photos: r.photos.map(x => x.id === p.id ? { ...x, caption: "pod Ostrým V", original: null, checked: false } : x) })); return [a.id, b.id, p.id]; });
  await page.evaluate(() => window.oskeruse.hooks.showTab("vCheck")); await page.waitForSelector(`[data-pcok="${A}|${pid}"]`, { timeout: 10000 }); const hint = !!(await page.$(`[data-pcmove="${A}|${pid}|${B}"]`));
  await page.click("#pcDup"); await page.waitForFunction(() => !document.querySelector("#pcDup"), { timeout: 60000 }); await page.evaluate(() => document.querySelector("#phTreeH").scrollIntoView()); await new Promise(r => setTimeout(r, 500)); await shot("50b-kontrola-fotek");
  await page.evaluate(k => document.querySelector(`[data-pcok="${k}"]`).click(), `${A}|${pid}`); const off = await page.waitForFunction(k => !document.querySelector(`[data-pcok="${k}"]`), { timeout: 10000 }, `${A}|${pid}`).then(() => true, () => false);
  const g0 = await page.$$eval("[data-pcokg]", a => a.length); if (g0) await page.evaluate(() => document.querySelector("[data-pcokg]").click()); const g1 = await page.waitForFunction(n => document.querySelectorAll("[data-pcokg]").length === n - 1, { timeout: 10000 }, g0).then(() => g0 - 1, () => null);
  check("Kontrola dat: fotky u nesprávného stromu a stejné snímky", hint && off && (g0 === 0 || g1 === g0 - 1), JSON.stringify({ hint, off, g0, g1 })); }
await fresh("kontrola");
const formStuck = async what => console.log(what, await page.evaluate(() => { const f = document.querySelector("#oForm"); return [f?.dataset.edit, f?.checkValidity(), [...(f?.elements || [])].filter(e => !e.checkValidity()).map(e => e.name + ":" + e.validationMessage).join(), document.querySelector("#oLive")?.textContent, document.querySelector("#toast")?.textContent].join(" | "); }), pageErrs.slice(-4).join(" || "));
const pageErrs = []; page.on("console", m => { if (m.type() === "error") pageErrs.push(m.text().slice(0, 300)); }); page.on("pageerror", e => pageErrs.push(String(e).slice(0, 300)));
// pozorování plodů: přidání přes formulář v detailu stromu
await page.type("#q", "V dolíku"); await new Promise(r => setTimeout(r, 400)); await page.keyboard.press("Escape");
await page.click("#list li[data-id]"); await page.waitForSelector('#detail [data-dtab="m"]', { timeout: 10000 }); await page.click('#detail [data-dtab="m"]');
check("Měření: tlačítka pro jednotlivé druhy, formulář zavřený", await page.$$eval("#detail [data-oadd]", a => a.map(b => b.dataset.oadd).join()) === "circ,height,crown,threat,weight,size,sugar,nofruit" && !(await page.$("#oForm")));
const fobs0 = await page.$$eval("#detail .tl tr[data-k]:not([data-k=colour])", a => a.length);
const wLive = await addObs("weight", { weightTotal: "123", weightN: "10" });
await addObs("sugar", { sugar: "19,5" });
{ // nové rozměry: jen fotka; změří se hned a potvrdí v Kontrole dat, fotka bez pravítka se tam ohlásí s důvodem
  const tid = await page.evaluate(() => window.oskeruse.sel), had = await page.evaluate(id => window.oskeruse.byId[id].rec.fruitObs.map(o => o.id), tid), dir = await fs.mkdtemp(path.join((await import("node:os")).tmpdir(), "osk-roz-")), good = path.join(dir, "pravitko.jpg"), bad = path.join(dir, "bez.jpg");
  await rulerPhoto(good); (await import("node:child_process")).execFileSync("magick", ["-size", "640x480", "gradient:orange-red", bad]);
  await page.click('#detail [data-oadd="size"]'); await page.waitForSelector('#oForm[data-k="size"]'); const inp = await page.$$eval("#oForm [inputmode=decimal],#oForm [name=paste]", a => a.length);
  await page.$eval("#oForm button.primary", e => e.click()); const blocked = !!(await page.$("#oForm")); await shot("10a1-rozmery-nove");
  await (await page.$("#oForm [name=photo]")).uploadFile(good, bad); await page.$eval("#oForm button.primary", e => e.click()); await page.waitForFunction(() => !document.querySelector("#oForm"), { timeout: 60000 }).catch(() => formStuck("nové rozměry – formulář zůstal otevřený:"));
  { // po nahrání se měření samo otevře: změřená fotka na výsledku, fotka bez pravítka na měřítku; zavření bez uložení ji nechá v Kontrole dat
    const see = () => page.evaluate(() => ({ h: document.querySelector(".mt h3").textContent, step: document.querySelector(".mt-steps .on").textContent, t: document.querySelector("#mtSide").innerText.replace(/\s+/g, " "), rows: document.querySelectorAll(".mt-t [data-go]").length, arr: document.querySelectorAll("#mtG path.fm-a").length }));
    await page.waitForSelector(".mt-sum", { timeout: 20000 }); const a1 = await see(); await shot("10a1b-rozmery-po-nahrani"); await page.click('[data-mt="close"]');
    await page.waitForSelector("#mtMm", { timeout: 20000 }); const a2 = await see(); await page.click('[data-mt="close"]'); await page.waitForFunction(() => !document.querySelector(".mt"), { timeout: 5000 }); const tst = await page.$eval("#toast", e => e.textContent);
    check("nové rozměry: po nahrání se samo otevře měření, změřená fotka na výsledku, nezměřená na měřítku", /Výsledek/.test(a1.step) && a1.rows === 5 && a1.arr === 5 && /2,5 × 2,7 cm/.test(a1.t) && /fotka 1 z 2/.test(a1.h) && /Měřítko/.test(a2.step) && /fotka 2 z 2/.test(a2.h) && /2 fotky čekají v Kontrole dat/.test(tst), JSON.stringify({ a1, a2, tst })); }
  const st = await page.evaluate(id => window.oskeruse.byId[id].rec.photos.filter(p => p.fm).map(p => p.fm.st).join(), tid);
  await page.evaluate(() => window.oskeruse.hooks.showTab("vCheck")); await page.waitForFunction(() => document.querySelector("#fmWrap [data-fmok]:not([disabled])"), { timeout: 20000 }); await page.evaluate(() => document.querySelector("#fmH").scrollIntoView()); await shot("10b1-rozmery-kontrola");
  const li = await page.$$eval("#fmWrap .fm-row", a => a.map(e => ({ t: e.innerText.replace(/\s+/g, " "), n: e.querySelectorAll("polygon").length })));
  await page.$eval("#fmWrap [data-fmok]", e => e.click()); await page.waitForFunction(() => document.querySelectorAll("#fmWrap .fm-row").length === 1, { timeout: 10000 }).catch(() => formStuck("Kontrola dat – po uložení se nic nestalo:")); await page.$eval("#fmWrap [data-fmno]", e => e.click()); await page.waitForFunction(() => !document.querySelector("#fmWrap .fm-row"), { timeout: 10000 });
  const o = await page.evaluate((id, had) => window.oskeruse.byId[id].rec.fruitObs.filter(o => o.auto && !o.deleted && !had.includes(o.id)).map(o => ({ w: o.width, l: o.length, n: o.sizeN, ph: !!o.photo })), tid, had);
  check("nové rozměry: jen fotka, změří se sama, potvrzení a neúspěch v Kontrole dat", inp === 0 && blocked && st === "ok,bad" && li.length === 2 && li.some(x => x.n === 5) && li.some(x => /bez čitelného pravítka/.test(x.t)) && o.length === 1 && o[0].n === 5 && o[0].ph && Math.abs(o[0].w - 2.5) < .1 && Math.abs(o[0].l - 2.7) < .15, JSON.stringify({ inp, blocked, st, li, o }));
  { // ruční oprava krok za krokem: každý krok se opraví myší přímo ve fotce
    const phid = await page.evaluate((id, had) => window.oskeruse.byId[id].rec.fruitObs.find(o => o.auto && !had.includes(o.id)).photo, tid, had), W8 = ms => new Promise(r => setTimeout(r, ms));
    await page.evaluate(id => window.oskeruse.hooks.select(id), tid); await page.waitForSelector('#detail [data-dtab="m"]'); await page.$eval('#detail [data-dtab="m"]', e => e.click());
    const menu = !!(await page.$(`#detail [data-omeas="${phid}"]`)); await page.$eval(`#detail [data-omeas="${phid}"]`, e => e.click()); await page.waitForSelector("#mtMm", { timeout: 20000 });
    const drag = async (sel, dx, dy) => { const p = await page.$eval(sel, e => { const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }); await page.mouse.move(...p); await page.mouse.down(); await page.mouse.move(p[0] + dx / 2, p[1] + dy / 2); await page.mouse.move(p[0] + dx, p[1] + dy); await page.mouse.up(); };
    const nx = () => page.click('[data-mt="next"]'), n = () => page.$$eval(".mt-c:not(.off)", a => a.length), at = (s, k) => page.$eval(s, (e, k) => +e.getAttribute(k), k);
    const x0 = await at('[data-h="a1"]', "cx"); await drag('[data-h="a1"]', 60, 0); const x1 = await at('[data-h="a1"]', "cx"); await page.click('[data-mt="undo"]'); const x2 = await at('[data-h="a1"]', "cx"); await shot("10c1-mereni-meritko");
    await nx(); await page.waitForSelector(".mt-c"); const n0 = await n(); await page.click(".mt-x"); await page.waitForSelector(".mt-menu"); const m0 = await n(), why = await page.$$eval(".mt-menu [data-w]", a => a.map(b => b.dataset.w).join()); await shot("10c2a-mereni-duvod"); await page.keyboard.press("Escape"); const m1 = !(await page.$(".mt-menu")) && !!(await page.$(".mt")); await page.click(".mt-x"); await page.click('.mt-menu [data-w="condition"]'); const n1 = await n();
    const b = await page.$eval(".mt-c:not(.off)", e => { const b = e.getBoundingClientRect(); return [b.x + 10, b.y - 60]; }); await page.mouse.click(...b); const n2 = await n(); await page.click('[data-mt="undo"]'); const n3 = await n(); await page.select("#mtSide [data-why]", "other"); await page.type("#mtSide [data-whynote]", "napadený"); await page.keyboard.press("Enter"); await page.click("#mtAll"); await shot("10c2-mereni-plody");
    await nx(); await page.waitForSelector(".mt-l.on"); const box = () => page.$eval(".mt-l.on", e => Math.max(...e.getAttribute("points").split(" ").map(p => +p.split(",")[0]))), o0 = await box(), r = await page.$eval(".mt-l.on", e => { const b = e.getBoundingClientRect(); return [b.right - 1, b.y + b.height / 2]; });
    await page.mouse.move(r[0] - 1, r[1]); await page.mouse.down(); await page.mouse.move(r[0] + 30, r[1]); await page.mouse.move(r[0] + 60, r[1]); await page.mouse.up(); const o1 = await box(); await shot("10c3-mereni-obrys"); await page.click('[data-mt="undo"]'); const o2 = await box(); await page.mouse.move(r[0] - 1, r[1]); await page.mouse.down(); await page.mouse.move(r[0] + 3, r[1]); await page.mouse.move(r[0] + 6, r[1]); await page.mouse.up(); // malá oprava, která se uloží
    const top = () => page.$eval(".mt-l.on", e => Math.max(...e.getAttribute("points").split(" ").map(p => +p.split(",")[1]))), b0 = await top(), c = await page.$eval(".mt-l.on", e => { const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.bottom, b.height]; });
    await page.mouse.click(c[0], c[1] + c[2] * .05); const b1 = await top(), pin = (await page.$$(".mt-p")).length; await page.mouse.click(c[0], c[1] - c[2] / 2); const b2 = await top(), pin2 = (await page.$$(".mt-p")).length; await shot("10c3b-mereni-klik");
    check("měření plodů: kliknutí na správné místo přitáhne obrys, klik doprostřed plodu nic nemění", b1 > b0 + 2 && pin === 1 && b2 === b1 && pin2 === 1, JSON.stringify({ b0, b1, b2, pin, pin2 }));
    const lst = () => page.evaluate(() => ({ n: document.querySelectorAll(".mt-list button").length, on: [...document.querySelectorAll(".mt-list button")].findIndex(b => b.classList.contains("on")), who: document.querySelector(".mt-who b").textContent, st: [...document.querySelectorAll(".mt-list button")].map(b => b.querySelector("i")?.textContent || "").join("|"), big: document.querySelector(".mt-l.on").getAttribute("points") === document.querySelector(".mt-list .on polygon").getAttribute("points") }));
    const l3 = await lst(); await page.click('[data-pick="2"]'); const l3b = await lst(); await shot("10c3c-mereni-seznam"); await page.click('[data-pick="0"]'); const l3c = await lst();
    check("měření plodů: v obrysech je seznam plodů s náhledy a jde mezi nimi volně přecházet", l3.n === 4 && l3.on === 0 && l3.st === "✎|||" && l3b.on === 2 && l3b.who === "Plod 3 z 4" && l3b.st === "✎||✓|" && l3b.big && l3c.on === 0 && l3c.big, JSON.stringify({ l3, l3b, l3c }));
    await page.click('[data-mt="rest"]'); await page.waitForSelector(".mt-axis"); const l0 = await page.$eval("#mtLive", e => e.innerText); await drag('[data-h="ax0"]', 120, 60); const l1 = await page.$eval("#mtLive", e => e.innerText); await shot("10c4-mereni-osa"); await page.click('[data-mt="undo"]'); const l2 = await page.$eval("#mtLive", e => e.innerText);
    { const ax = () => page.evaluate(() => ["ax0", "ax1"].map(h => { const e = document.querySelector(`[data-h="${h}"]`); return [+e.getAttribute("cx"), +e.getAttribute("cy")]; })), a = await ax(); await page.click('[data-do="flip"]'); const b = await ax(); await page.click('[data-mt="undo"]'); const c = await ax(), eq = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1;
      check("měření plodů: konce osy jdou prohodit a zůstanou tak, i když je nahoře širší konec", eq(a[0], b[1]) && eq(a[1], b[0]) && eq(a[0], c[0]), JSON.stringify({ a, b, c })); }
    await page.click('[data-mt="rest"]'); await page.waitForSelector(".mt-t"); const sum = await page.$eval("#mtSide", e => e.innerText.replace(/\s+/g, " ")); await shot("10c5-mereni-vysledek"); await nx(); await page.waitForFunction(() => !document.querySelector(".mt"), { timeout: 10000 }); await W8(300);
    const tr = await page.evaluate(async n => JSON.parse(await (await window.oskeruse.repo.readFile("mereni", n)).text()), phid + ".json").catch(e => ({ err: String(e) })), F = tr.fruits || [];
    await page.evaluate((id, ph) => window.oskeruse.hooks.measureFruits(id, ph), tid, phid); await page.waitForFunction(() => /Načtena předchozí ruční oprava/.test(document.querySelector("#mtSide")?.textContent || ""), { timeout: 20000 }); const polys = () => page.$$eval("#mtG polygon", a => a.map(e => e.getAttribute("points"))), pg = await polys(), want = F.filter(f => f.use).map(f => f.line.map(q => q[0].toFixed(1) + "," + q[1].toFixed(1)).join(" "));
    await page.click('[data-step="1"]'); await page.waitForSelector(".mt-c"); await page.click(".mt-c:not(.off) + .mt-x, .mt-x:not(.add)"); await page.click('.mt-menu [data-w="covered"]'); await page.click('[data-step="4"]'); const pg2 = await polys(); await page.click('[data-mt="undo"]'); await page.click('[data-step="1"]'); await page.waitForSelector(".mt-c");
    const re = { same: pg.join("|") === want.join("|"), rest: pg2.length === 3 && pg2.every(p => pg.includes(p)), n: await n(), off: await page.$$eval(".mt-c.off", a => a.length), why: await page.$eval("#mtSide [data-why]", e => e.value) }; await page.click('[data-step="2"]'); re.x = await box(); re.ed = /upraveno/.test(await page.$eval("#mtSide", e => e.textContent)); await page.click('[data-mt="close"]'); await page.waitForFunction(() => !document.querySelector(".mt") || document.querySelector(".modal-bg:not(.mt-bg) .mfoot button"), { timeout: 5000 }); await page.evaluate(() => [...document.querySelectorAll(".modal-bg:not(.mt-bg) button")].find(b => b.textContent.trim() === "Zavřít")?.click()); await page.waitForFunction(() => !document.querySelector(".mt"), { timeout: 5000 });
    check("měření plodů: oprava se uloží jako trénovací data a příště se z ní pokračuje", F.length === 5 && tr.complete === true && tr.photo.id === phid && /^[0-9a-f]{40}$/.test(tr.photo.sha1) && F.filter(f => !f.use).map(f => f.why + f.whyNote).join() === "othernapadený" && F.every(f => f.line.length === 180) && F.filter(f => f.lineBy === "user" && f.lineAuto && f.linePins?.length === 1).length === 1 && F.filter(f => f.use).every(f => f.lineSeen && f.axisSeen && f.axis != null) && re.same && re.rest && re.n === 4 && re.off === 1 && re.why === "other" && re.ed && re.x > o0 + .5, JSON.stringify({ keys: Object.keys(tr), f: F.map(f => [f.use, f.why, f.lineBy, f.lineSeen, f.axisSeen, f.line?.length]), re, o0 }));
    const o = await page.evaluate((id, ph) => window.oskeruse.byId[id].rec.fruitObs.filter(o => o.photo === ph).map(o => ({ w: o.width, l: o.length, n: o.sizeN, man: o.auto?.man, k: Object.keys(o.auto?.fruits[0] || {}).join() })), tid, phid);
    check("měření plodů krok za krokem: měřítko, plody, obrys a osa jdou opravit ve fotce, zpět a uložení", menu && m0 === 5 && m1 && why === "notfruit,covered,position,condition,other" && x1 > x0 + 20 && Math.abs(x2 - x0) < .01 && [n0, n1, n2, n3].join() === "5,4,5,4" && o1 > o0 + 10 && Math.abs(o2 - o0) < .2 && l1 !== l0 && l2 === l0 && /Nahradí dosavadní rozměry z této fotky: 2,5 × 2,7 cm \(5 pl\.\)/.test(sum) && o.length === 1 && o[0].n === 4 && o[0].man === true && Math.abs(o[0].w - 2.5) < .15 && Math.abs(o[0].l - 2.7) < .15 && o[0].k === "len,w,ws,wc,min,max,x,y,up", JSON.stringify({ menu, x: [x0, x1, x2], n: [n0, n1, n2, n3], ob: [o0, o1, o2], l0, l1, l2, sum: sum.slice(-160), o })); }
  { // mince místo pravítka: najde se sama, hodnotu vybere člověk, teprve pak jde pokračovat
    const f = path.join(dir, "mince.jpg"); await rulerPhoto(f, 20); const b64 = (await fs.readFile(f)).toString("base64");
    await page.evaluate(async (id, b64) => { const blob = await (await fetch("data:image/jpeg;base64," + b64)).blob(); window.oskeruse.hooks.measureFruits(id, null, () => {}, { id: "mince1", file: "mince.jpg", blob, title: "mince", train: null, save: async (auto, doc) => { window._mince = { auto, doc }; return true; } }); }, tid, b64);
    await page.waitForSelector("[data-coin]", { timeout: 30000 }); const c0 = await page.evaluate(() => ({ next: document.querySelector('[data-mt="next"]').disabled, v: [...document.querySelectorAll("[data-coin]")].map(b => b.dataset.coin).join(), on: document.querySelectorAll('[data-coin][aria-pressed="true"]').length, line: document.querySelectorAll("#mtG polygon").length })); await shot("10c6-mereni-mince");
    await page.click('[data-coin="20"]'); const c1 = await page.evaluate(() => ({ next: document.querySelector('[data-mt="next"]').disabled, t: document.querySelector("#mtSide").innerText, mm: document.querySelector("#mtMm").value })); await shot("10c7-mereni-mince-hodnota");
    await page.click('[data-mt="next"]'); await page.waitForSelector(".mt-c"); const n = await page.$$eval(".mt-c:not(.off)", a => a.length); await page.click('[data-mt="next"]'); await page.waitForSelector('[data-mt="rest"]:not([hidden])'); await page.click('[data-mt="rest"]'); await page.waitForSelector(".mt-axis"); await page.click('[data-mt="rest"]'); await page.waitForSelector(".mt-sum"); const sum = await page.$eval(".mt-sum b", e => e.textContent); await page.click('[data-mt="next"]'); await page.waitForFunction(() => window._mince && !document.querySelector(".mt"), { timeout: 10000 });
    const d = await page.evaluate(() => window._mince.doc.scale); check("měření plodů: měřítko z české mince, hodnotu vybere člověk", c0.next && c0.v === "1,2,5,10,20,50" && c0.on === 0 && c0.line === 1 && !c1.next && c1.mm === "26" && /podle mince 20 Kč/.test(c1.t) && n === 5 && /^2,[456] × 2,[678] cm$/.test(sum) && d.src === "coin" && d.coin.kc === 20 && Math.abs(d.px - 8) < .25, JSON.stringify({ c0, c1, n, sum, px: d.px, src: d.src })); }
  await page.evaluate((id, had) => window.oskeruse.hooks.saveTree(id, r => ({ fruitObs: [...r.fruitObs.filter(o => !o.auto || had.includes(o.id)), { id: "testroz1", date: "2024-09-01", author: "T", weight: null, weightTotal: null, weightN: null, width: 2.5, length: 2.9, sizeN: 2, widthSd: .14, lengthSd: .14, sugar: null, note: null, photo: null }] })), tid, had); // starší ručně zapsané rozměry
  await page.evaluate(id => window.oskeruse.hooks.select(id), tid); await page.waitForSelector('#detail [data-dtab="m"]'); await page.click('#detail [data-dtab="m"]'); }
await page.waitForFunction(n => document.querySelectorAll("#detail .tl tr[data-k]:not([data-k=colour])").length === n + 3, { timeout: 10000 }, fobs0).catch(() => {});
const fobsTxt = await tlText(), fobs1 = await page.$$eval("#detail .tl tr[data-k]:not([data-k=colour])", a => a.length);
check("pozorování plodů přidána samostatně (hmotnost, cukernatost, rozměry), živý výpočet", fobs1 === fobs0 + 3 && fobsTxt.includes("12,3 g") && fobsTxt.includes("2,5 × 2,9 cm") && /SD 0,14 × 0,14 · 2 pl\./.test(fobsTxt) && /orientační/.test(fobsTxt) && fobsTxt.includes("19,5 °Bx") && /12,3 g\/plod/.test(wLive), JSON.stringify({ fobs0, fobs1, wLive }));
// (klik přes e.click(): k otevřenému formuláři se plynule posouvá a klik myší by mohl minout tlačítko)
{ // úprava rozměrů: hodnoty nejde měnit; změna poznámky a odhadu měřítka nechá počet i SD
  const sel = '#detail .tl tr[data-k="size"]', ed = async f => { await page.evaluate(q => [...document.querySelectorAll(q)].find(r => /2 pl\./.test(r.textContent)).querySelector("[data-oed]").click(), sel); await page.waitForSelector('#oForm[data-k="size"]'); await page.evaluate(f); await page.$eval("#oForm button.primary", e => e.click()); await page.waitForFunction(() => !document.querySelector("#oForm"), { timeout: 10000 }).catch(() => formStuck("úprava rozměrů – formulář zůstal otevřený:")); await new Promise(r => setTimeout(r, 300));
    return page.$$eval(sel, a => a.map(r => r.textContent.replace(/\s+/g, " ")).find(x => /2 pl\./.test(x)) || ""); };
  const a = await ed(() => { document.querySelector("#oForm [name=approx]").checked = true; }), ap = await page.evaluate(() => window.oskeruse.byId[window.oskeruse.sel]?.fobs.some(o => o.approx && o.sizeN === 2 && o.widthSd === 0.14));
  await page.evaluate(q => [...document.querySelectorAll(q)].find(r => /2 pl\./.test(r.textContent)).querySelector("[data-oed]").click(), sel); await page.waitForSelector('#oForm[data-k="size"]'); await new Promise(r => setTimeout(r, 600)); await shot("10a2-rozmery-formular"); const ro = await page.$eval("#oForm", f => ({ inp: f.querySelectorAll("[name=w],[name=l],[name=paste],[name=width],[name=length]").length, txt: f.textContent })); await page.click("#oForm .of-x");
  await page.evaluate(q => document.querySelector(q).scrollIntoView({ block: "center" }), sel); await shot("10a3-rozmery-sd");
  check("úprava rozměrů: hodnoty jen ke čtení, počet a SD zůstanou", /SD 0,14 × 0,14/.test(a) && ap && ro.inp === 0 && /2,5 × 2,9 cm/.test(ro.txt), JSON.stringify({ a, ap, ro })); }
{ // pozorování s fotkou a poznámkou (jako v telefonu): obvod + fotka stromu → fotka u stromu, v časové ose poznámka a odkaz
  const { execFileSync } = await import("node:child_process"), img = path.join(await fs.mkdtemp(path.join((await import("node:os")).tmpdir(), "osk-obs-")), "strom.jpg");
  execFileSync("magick", ["-size", "320x240", "gradient:green-yellow", img]);
  const ph0 = await page.$$eval("#detail [data-dtab=f] span", a => +(a[0]?.textContent || 0));
  await page.click('#detail [data-dtab="m"]'); await page.click('#detail [data-oadd="circ"]'); await page.waitForSelector('#oForm[data-k="circ"]');
  await page.$eval("#oForm [name=text]", e => e.value = "230"); await page.$eval("#oForm [name=note]", e => e.value = "měřeno nad kořenovým náběhem");
  await (await page.$("#oForm [name=photo]")).uploadFile(img);
  await page.click("#oForm button.primary"); await page.waitForFunction(() => !document.querySelector("#oForm"), { timeout: 15000 }).catch(() => {});
  const ph1 = await page.$$eval("#detail [data-dtab=f] span", a => +(a[0]?.textContent || 0));
  const row = await page.$$eval("#detail .tl tr[data-k=circ]", rs => rs.map(r => r.textContent).find(x => x.includes("230")) || "");
  check("pozorování s fotkou a poznámkou: fotka u stromu, v ose poznámka a odkaz", ph1 === ph0 + 1 && /kořenovým náběhem/.test(row) && /foto/.test(row), JSON.stringify({ ph0, ph1, row: row.replace(/\s+/g, " ").slice(0, 120) })); }
{ // filtr časové osy podle druhu
  await page.click('#detail [data-ofilt="fruit"]'); const kinds = await page.$$eval("#detail .tl tr[data-k]", a => [...new Set(a.map(r => r.dataset.k))]);
  await page.click('#detail [data-ofilt="all"]');
  check("časová osa: filtr Plody ukáže jen plody", kinds.length > 0 && kinds.every(k => ["weight", "size", "sugar", "fruit", "colour"].includes(k)), kinds.join()); }
await shot("10a-plody-pozorovani");
check("detail: porovnání let", await page.$$eval("#detail .yrs svg circle", a => a.length) >= 2 && /mediánem|mediánu/.test(await page.$eval("#detail", d => d.querySelector(".yrs")?.textContent || "")));
check("plody v kostce v detailu", await page.$eval("#detail", d => !!d.querySelector(".fcard") && /Hmotnost.*Cukernatost/s.test(d.querySelector(".fcard").textContent) && d.querySelectorAll(".fcard .fstrip button").length > 0));
await page.$eval("#q", e => { e.value = ""; e.dispatchEvent(new Event("input")); });
await page.click('.tab[data-v="vCheck"]'); await page.waitForSelector("#reviewWrap .rv-item", { timeout: 10000 }).catch(() => {}); await new Promise(r => setTimeout(r, 800)); await shot("10-kontrola");
{ // odkaz na strom v Kontrole dat otevře jen detail vpravo, záložka a mapa zůstanou
  const ids = await page.$$eval("#checkWrap a[data-id]", a => a.slice(0, 3).map(x => x.dataset.id));
  const res = [];
  for (const id of ids) { await page.evaluate(id => document.querySelector(`#checkWrap a[data-id="${id}"]`).click(), id); await new Promise(r => setTimeout(r, 300));
    res.push(await page.evaluate(id => ({ tab: document.querySelector(".tab.on")?.dataset.v, sel: window.oskeruse.sel === id || location.hash.includes(id) }), id)); }
  check("Kontrola dat: odkaz na strom otevře jen detail (mapa se neotevře)", ids.length > 0 && res.every(r => r.tab === "vCheck" && r.sel), JSON.stringify(res)); }
const rv0 = await page.$$eval("#reviewWrap .rv-item:not(.resolved)", a => a.length);
check("ke kontrole: položky z importů", rv0 > 50, rv0 + " položek");
const pc0 = await page.$$eval("#polyWrap [data-poly][data-v='1']", a => a.length);
check("polykormon: seznam kandidátů", pc0 > 20, pc0 + " stromů");
await page.click("#polyWrap [data-poly][data-v='1']"); await page.waitForFunction(n => document.querySelectorAll("#polyWrap [data-poly][data-v='1']").length === n - 1, { timeout: 10000 }, pc0).catch(() => {});
check("polykormon: uložení znaku", (await page.$$eval("#polyWrap [data-poly][data-v='1']", a => a.length)) === pc0 - 1);
if (rv0) {
  const first = await page.$eval("#reviewWrap .rv-item [data-rvc]", c => ({ item: c.dataset.rvc, tree: c.value, name: c.parentElement.textContent.split(" · ").slice(1).join(" · ").trim() }));
  const photosOf = async () => { await page.$eval("#q", (e, v) => { e.value = v; e.dispatchEvent(new Event("input")); }, first.name); await new Promise(r => setTimeout(r, 400));
    await page.click(`#list li[data-id="${first.tree}"]`); await new Promise(r => setTimeout(r, 500));
    const n = await page.$$eval("#detail [data-ph]", a => new Set(a.map(b => b.dataset.ph)).size);
    await page.$eval("#q", e => { e.value = ""; e.dispatchEvent(new Event("input")); }); await page.click('.tab[data-v="vCheck"]'); await new Promise(r => setTimeout(r, 600)); return n; };
  const ph0 = await photosOf();
  await page.click(`#reviewWrap [data-rvc="${first.item}"][value="${first.tree}"]`); await new Promise(r => setTimeout(r, 300));
  await page.click(`#reviewWrap [data-rvassign="${first.item}"]`);
  await page.waitForFunction(n => document.querySelectorAll("#reviewWrap .rv-item:not(.resolved)").length === n - 1, { timeout: 15000 }, rv0).catch(() => {});
  const rv1 = await page.$$eval("#reviewWrap .rv-item:not(.resolved)", a => a.length);
  const ph1 = await photosOf();
  check("ke kontrole: přiřazení fotky ke stromu", rv1 === rv0 - 1 && ph1 === ph0 + 1, `${rv0} → ${rv1}, fotek ${ph0} → ${ph1}`);
}
}

if (on("plody")) { // malá sekce: plody změřené z fotky
await fresh("plody");
{ // plody změřené programem z fotky: graf obrysů, rozměry, tvar; úprava poznámky je zachová
  const [id, oid] = await page.evaluate(async () => { const o = window.oskeruse, ok = x => x.photo && x.width != null; let t = o.trees.find(t => !t.archived && t.fobs.some(x => x.auto?.fruits.length > 3)) || o.trees.find(t => !t.archived && t.fobs.some(ok)); const ob = t.fobs.find(x => x.auto) || t.fobs.find(ok);
    if (!ob.auto) await o.hooks.saveTree(t.id, r => ({ fruitObs: r.fruitObs.map(x => x.id === ob.id ? { ...x, auto: { v: 4, px: 8, fruits: [1, 2, 3].map(() => ({ len: 28, w: 25, ws: 20, wc: 23, min: 25, max: 28, x: 1, y: 1 })) } } : x) }));
    o.hooks.select(t.id); return [t.id, ob.id]; });
  await page.waitForSelector('#detail [data-dtab="m"]', { timeout: 10000 }); await page.click('#detail [data-dtab="m"]');
  const row = () => page.evaluate(k => { const r = document.querySelector(`#detail [data-oed^="f:${k}"]`)?.closest("tr"); return r && { n: r.querySelectorAll(".fo-h").length, txt: r.textContent.replace(/\s+/g, " ") }; }, oid);
  await page.waitForFunction(k => document.querySelector(`#detail [data-oed^="f:${k}"]`), { timeout: 10000 }, oid);
  const a = await row(), n = await page.evaluate(([i, k]) => window.oskeruse.byId[i].fobs.find(x => x.id === k).auto.fruits.length, [id, oid]);
  await page.evaluate(k => document.querySelector(`#detail [data-oed^="f:${k}"]`).closest("tr").scrollIntoView({ block: "center" }), oid); await new Promise(r => setTimeout(r, 500)); await shot("10a4-plody-z-fotky");
  await page.evaluate(k => document.querySelector(`#detail [data-oed^="f:${k}"]`).click(), oid); await page.waitForSelector("#oForm"); await new Promise(r => setTimeout(r, 500)); await shot("10a6-plody-uprava"); await page.$eval("#oForm [name=note]", e => e.value = "zkouška úpravy"); await page.$eval("#oForm button.primary", e => e.click()); await page.waitForFunction(() => !document.querySelector("#oForm"), { timeout: 10000 }); await new Promise(r => setTimeout(r, 400));
  const b = await row(); check("plody změřené z fotky: graf obrysů, rozměry a tvar, úprava je nezahodí", a.n === n && /· tvar \S+/.test(a.txt) && /protažení/.test(a.txt) && /objem ≈\s*\d/.test(a.txt) && /odečteno automaticky z fotky/.test(a.txt) && !/ručně|nejasný/.test(a.txt) && b.n === n && /zkouška úpravy/.test(b.txt), JSON.stringify({ n, a, b })); }
{ // Přehled: souhrn všech pozorování plodů (obrysy z fotek + pozorování jen s průměrem)
  const r = await page.evaluate(() => { const o = window.oskeruse, size = x => x.length != null, t = o.trees.find(t => !t.archived && t.fobs.some(x => x.auto) && t.fobs.some(x => size(x) && !x.auto && x.weight != null)) || o.trees.find(t => !t.archived && t.fobs.some(x => x.auto) && t.fobs.some(x => size(x) && !x.auto)) || o.trees.find(t => t.fobs.some(x => x.auto)); o.hooks.select(t.id);
    return { n: t.fobs.reduce((a, x) => a + (x.auto?.fruits.length || 0), 0), avg: t.fobs.filter(x => size(x) && !x.auto).length }; });
  await page.click('#detail [data-dtab="p"]'); await page.waitForSelector("#detail .fcard .fsum"); await page.$eval("#detail .fcard", e => e.scrollIntoView({ block: "start" })); await new Promise(r => setTimeout(r, 600)); await shot("10a5-plody-prehled");
  const q = await page.$eval("#detail .fcard", e => ({ n: e.querySelectorAll(".fo-h").length, shape: e.querySelector("#fshape")?.textContent, under: e.querySelector(".fo-fig svg + .fo-name")?.textContent, avg: e.querySelectorAll(".fl-a").length, txt: e.querySelector(".fsum").textContent.replace(/\s+/g, " ") }));
  check("Přehled: souhrn všech pozorování plodů", q.n === r.n && q.avg === r.avg && /^(kulatý|oválný|hruškovitý)$/.test(q.shape) && q.under === q.shape && !/Tvar podle měření/.test(q.txt) && /^\s*Rozměry a tvar \d+ plod(y|ů)?( (z|ze) \d+ pozorování)?(orientační| orientační)? (?!\(|za )/.test(q.txt), JSON.stringify({ r, q })); }
}

if (on("kategorie")) { // kategorie plodů z fotek: spočítá se sama, pamatuje se a po změně fotek se přepočítá
await fresh("kategorie");
{ const [A, B] = await page.evaluate(() => { const o = window.oskeruse, ph = t => t.photos.filter(p => p.kind === "fruit"), L = o.trees.filter(t => !t.archived && ph(t).length === 2).slice(0, 2).map(t => t.id); sessionStorage.setItem("fruitCatOnly", JSON.stringify(L)); return L; });
  const open = async () => { await page.goto(BASE + "/__seed"); await page.goto(BASE + "/index.html"); await page.waitForFunction(() => window.oskeruse?.trees.length > 100 && document.getElementById("welcome").hidden, { timeout: 30000 }); await page.evaluate(id => window.oskeruse.hooks.select(id), A); await page.waitForSelector("#detail .fcard #fcat", { timeout: 10000 }); };
  const RX = /^(Zelenožlutá|Meruňková|Červené líčko)( s (výraznými )?lenticelami)?($|\|)|nejde určit/, wait = () => page.waitForFunction(r => new RegExp(r).test(document.getElementById("fcat")?.textContent || ""), { timeout: 60000 }, RX.source).then(() => page.$eval("#fcat", e => e.textContent + "|" + (e.querySelector("[title]")?.title || "")));
  // co je v mezipaměti prohlížeče: soubor → čas změny a příznaky
  const stored = () => page.evaluate(async () => { await new Promise(r => setTimeout(r, 900)); return new Promise(ok => { const q = indexedDB.open("oskeruse", 1); q.onsuccess = () => { const o = {}, c = q.result.transaction("files").objectStore("files").openCursor(IDBKeyRange.bound("plody:", "plody:~")); c.onsuccess = () => { const k = c.result; if (!k) { q.result.close(); return ok(o); } o[k.key.split("|")[1]] = { m: k.value.m, F: JSON.stringify(k.value.F) }; k.continue(); }; }; }); });
  await open(); const first = await wait(); await page.waitForFunction(id => window.oskeruse.hooks.fruitCat(id)?.wait === 0, { timeout: 60000 }, B); const s1 = await stored();
  await page.$eval("#fcat", e => e.scrollIntoView({ block: "center" })); await shot("10b-kategorie-plodu");
  check("kategorie plodů: spočítá se sama z fotek", RX.test(first) && Object.keys(s1).length === 4, `${first} (${Object.keys(s1).length} fotek)`);
  await open(); const t1 = Date.now(), second = await wait(); check("kategorie plodů: po novém otevření z mezipaměti, beze změny", second === first && JSON.stringify(await stored()) === JSON.stringify(s1), `${Date.now() - t1} ms`);
  // fotka přesunutá mezi fotky stromu: počítá se jen ze zbylé
  await page.evaluate(id => { const o = window.oskeruse, x = o.byId[id].photos.find(p => p.kind === "fruit").id; return o.hooks.saveTree(id, r => ({ photos: r.photos.map(p => p.id === x ? { ...p, kind: "tree" } : p) })); }, A); const third = await wait(), s2 = await stored();
  check("kategorie plodů: po změně druhu fotky platí jen zbylé", Object.keys(s2).length === 3 && /z 1 fotky|nejde určit/.test(third), third);
  // nová fotka plodů (stejný obsah jako u druhého stromu) se dopočítá sama
  await page.evaluate(async ([a, b]) => { const o = window.oskeruse, p = o.byId[b].photos.find(p => p.kind === "fruit"), f = `foto/${a}/zkouska1.webp`; await o.repo.writePhoto(a, "zkouska1.webp", await o.repo.photoFile(p.file)); await o.hooks.saveTree(a, r => ({ photos: [...r.photos, { ...p, id: "zkouska1", file: f, thumb: f }] })); }, [A, B]);
  await page.waitForFunction(id => window.oskeruse.hooks.fruitCat(id)?.wait === 0, { timeout: 60000 }, A); const s3 = await stored(), kN = Object.keys(s3).find(k => k.includes("zkouska1")), src = await page.evaluate(b => window.oskeruse.byId[b].photos.filter(p => p.kind === "fruit").map(p => p.file), B);
  check("kategorie plodů: přidaná fotka se dopočítá", !!kN && s3[kN].F === s3[src[0]].F, `${Object.keys(s3).length} fotek`);
  // soubor přepsaný jiným obsahem (např. ze synchronizace) → příznaky se spočítají znovu
  await page.evaluate(async ([a, f]) => { const o = window.oskeruse; await o.repo.writePhoto(a, "zkouska1.webp", await o.repo.photoFile(f)); }, [A, src[1]]); await open(); await wait(); await page.waitForFunction(id => window.oskeruse.hooks.fruitCat(id)?.wait === 0, { timeout: 60000 }, A);
  let s4; for (let i = 0; i < 20; i++) { s4 = await stored(); if (s4[kN]?.F === s4[src[1]].F) break; } check("kategorie plodů: přepsaný soubor se přepočítá", s4[kN]?.F === s4[src[1]].F && s4[kN].m !== s3[kN].m);
  // filtr a tabulka
  const f = await page.evaluate(([a, b]) => { const o = window.oskeruse, C = [a, b].map(i => o.hooks.fruitCat(i)), c = C.find(x => x.category)?.category; o.hooks.setFilter("fcat", { in: [c] }); return { c, want: C.filter(x => x.category === c).length, n: document.querySelectorAll("#list li[data-id]").length }; }, [A, B]); await page.evaluate(() => window.oskeruse.hooks.showTab("vTbl")); await new Promise(r => setTimeout(r, 500)); await shot("10b2-kategorie-tabulka");
  const cells = await page.$$eval("#tbl tbody tr[data-id]", (a, c) => a.filter(r => r.textContent.includes(c)).length, f.c); check("kategorie plodů: filtr a sloupec v tabulce", f.want > 0 && f.n === f.want && cells >= f.want, JSON.stringify({ ...f, cells }));
  // výraznost lenticel 0–100 je samostatný údaj vedle barvy: rozložení v detailu, číslo v tabulce, filtr rozsahem
  const l = await page.evaluate(id => { const o = window.oskeruse; o.hooks.setFilter("fcat", null); const c = o.hooks.fruitCat(id), m = Math.round(c.len.m / 10); o.hooks.setFilter("flent", { min: m, max: m }); const e = document.querySelector('#fcol [data-s="len"]');
    return { m, big: e.querySelector(".sc-big b")?.textContent, n: c.len.n, dots: e.querySelectorAll(".fr-t").length, colour: e.querySelectorAll(".col-sw, svg > rect").length, own: e.querySelectorAll(".fd-own").length, circles: e.querySelectorAll("circle").length, txt: e.textContent.replace(/\s+/g, " ").trim(), row: document.querySelector(`#tbl tbody tr[data-id="${id}"]`)?.cells[12].textContent, inList: !!document.querySelector(`#list li[data-id="${id}"]`), cat: document.getElementById("fcat").textContent, name: c.category, tcat: document.querySelector(`#tbl tbody tr[data-id="${id}"]`)?.cells[11].textContent }; }, A);
  check("výraznost lenticel: každý plod zvlášť, průměr v tabulce a filtru", l.dots === l.n && l.circles === 0 && l.colour === 0 && l.own === (l.n >= 10 ? 1 : 0) && l.txt.startsWith("Lenticely") && l.big === String(l.m) && l.m <= 10 && new RegExp(`${l.m}/10( |$)`).test(l.txt) && /nezřetelné\s*výrazné/.test(l.txt) && l.row === String(l.m) && l.inList && !/jistota/.test(l.cat) && l.cat.endsWith(l.m >= 5 ? " s výraznými lenticelami" : l.m >= 3 ? " s lenticelami" : l.name) && l.tcat.includes(l.cat.slice(l.name.length)), JSON.stringify(l));
  // hmotnost v katalogu: křivka hustoty (ne tečky), průměr a tento strom na správném místě; percentil souhlasí s daty
  const wc = await page.evaluate(() => { const o = window.oskeruse, id = o.sel, W = o.trees.filter(t => !t.archived && t.fruitW != null), t = W.find(t => String(t.inv) === "12"), v = W.map(x => x.fruitW), lo = Math.min(...v), hi = Math.max(...v); o.hooks.select(t.id); const s = document.querySelector("#detail .ctx"), r = { n: W.length, circles: s?.querySelectorAll(".fw-g").length, single: s?.querySelectorAll(".fr-t").length, wB: t.fobs.filter(f => f.weight != null && f.weightN > 1).length, wS: t.fobs.filter(f => f.weight != null && !(f.weightN > 1)).length, inside: s && [...s.querySelectorAll(".fr-t line, .fl-m")].every(l => l.x1.baseVal.value >= 8 && l.x1.baseVal.value <= 252), pts: s?.querySelector("polyline")?.points.length, gap: s && s.querySelector(".fl-m").x1.baseVal.value - s.querySelector(".fd-avg").x1.baseVal.value, w: t.fruitW, lo, hi, avg: v.reduce((a, b) => a + b, 0) / v.length, p: parseInt(s?.previousElementSibling.querySelector(".sc-pct b")?.textContent), wantP: (v.filter(x => x < t.fruitW).length + v.filter(x => x === t.fruitW).length / 2) / v.length * 100, len: (() => { document.querySelector('#detail tr[data-fx="len"] td').click(); const e = document.querySelector("#detail .fo-panel .fden"); return e && { pts: e.querySelector("polyline").points.length, area: ["polyline", ".fd-own"].map(q => { const P = [...e.querySelector(q).points].filter((p, i, A) => q === "polyline" || i && i < A.length - 1); return P.slice(1).reduce((a, p, i) => a + (p.x - P[i].x) * (112 - p.y - P[i].y) / 2, 0); }), own: e.querySelectorAll(".fd-own").length, ticks: e.querySelectorAll(".fr-t").length, fruits: t.fobs.reduce((a, f) => a + (f.auto?.fruits || []).filter(x => x.len).length, 0), row: document.querySelector('#detail tr[data-fx="len"]').textContent, cat: /průměr katalogu \d,\d cm/.test(e.textContent), n: +e.getAttribute("aria-label").match(/u (\d+) stromů/)[1] }; })(), vol: (() => { const h = [...document.querySelectorAll("#detail .fs-l")].map(e => e.textContent), e = document.querySelector("#detail .fs-l ~ .fden"), b = document.querySelector("#detail .fs-l + .sc-big")?.textContent; return e && { h: h.join(), b, own: e.querySelectorAll(".fd-own").length, ticks: e.querySelectorAll(".fr-t").length, before: !!(e.compareDocumentPosition(document.querySelector("#detail .ctx")) & 4) }; })(), dims: [...document.querySelectorAll("#detail .fsum .fo-p")].map(e => parseInt(e.textContent)), txt: s?.textContent.replace(/\s+/g, " ") };
    const nF = t => t.fobs.reduce((a, f) => a + (f.auto?.fruits || []).filter(x => x.len).length, 0), few = o.trees.find(t => !t.archived && nF(t) > 1 && nF(t) < 10); o.hooks.select(few.id); const e = document.querySelector("#detail .fo-panel .fden"); r.few = { n: nF(few), own: e.querySelectorAll(".fd-own").length, ticks: e.querySelectorAll(".fr-t").length }; document.querySelector('#detail tr[data-fx="len"] td').click(); o.hooks.select(id); return r; }); // z méně než 10 plodů jen čárky, bez plochy
  check("plody: hustota hmotnosti v katalogu a percentily", wc.n > 5 && wc.wB + wc.wS > 1 && wc.circles === wc.wB && wc.single === wc.wS && wc.inside && wc.pts === 81 && wc.gap / (wc.w - wc.avg) > 244 / (wc.hi - wc.lo) * .5 && wc.gap / (wc.w - wc.avg) < 244 / (wc.hi - wc.lo) && wc.txt.includes(`průměr katalogu ${wc.avg.toFixed(1).replace(".", ",")} g`) && Math.abs(wc.p - wc.wantP) <= .51 && wc.len?.pts === 81 && wc.len.own === 1 && wc.len.area[0] > 100 && Math.abs(wc.len.area[1] / wc.len.area[0] - 1) < .03 && /^délka\d,\d cm± \d,\d\d\d+\.$/.test(wc.len.row) && wc.len.fruits >= 10 && wc.vol?.h === "Objem" && wc.vol.before && wc.vol.own === 1 && wc.vol.ticks === wc.len.fruits && /^≈ \d+,\d cm³± \d,\d\d\d+\. percentil$/.test(wc.vol.b) && wc.len.ticks === wc.len.fruits && wc.few.own === 0 && wc.few.ticks === wc.few.n && wc.len.cat && wc.len.n >= 10 && wc.dims.length === 6 && wc.dims.every(p => p >= 1 && p <= 99) && !/Těžší/.test(wc.txt), JSON.stringify(wc));
  // řádek rozměru otevře svůj graf pod tabulkou; vždy jen jeden, vydrží i u dalšího stromu, druhé kliknutí ho zavře
  const dx = await page.evaluate(() => { const o = window.oskeruse, id = o.sel, t = o.trees.find(t => String(t.inv) === "12"), nF = t => t.fobs.reduce((a, f) => a + (f.auto?.fruits || []).filter(x => x.len).length, 0), t2 = o.trees.find(x => x.id !== t.id && !x.archived && nF(x) > 10), q = s => document.querySelectorAll("#detail " + s), out = []; o.hooks.select(t.id);
    const st = () => ({ n: q(".fo-panel").length, name: q(".fo-panel .fg-t")[0]?.textContent, ticks: q(".fo-panel .fr-t").length, own: q(".fo-panel .fd-own").length, on: [...q('.fo-b button[aria-expanded="true"]')].length, bad: /NaN|undefined/.test(q(".fo-panel")[0]?.innerHTML || "") }), start = st();
    for (const k of ["len", "wid", "ws", "wc", "elong", "taper"]) { q(`tr[data-fx="${k}"] td`)[0].click(); out.push(st()); } o.hooks.select(t2.id); const other = st(); o.hooks.select(t.id); q('tr[data-fx="taper"] button')[0].click(); const end = st(); o.hooks.select(id); return { nF: nF(t), n2: nF(t2), start, out, other, end }; });
  check("plody: graf rozměru se otevře z řádku tabulky", dx.start.n === 0 && dx.out.map(x => x.name).join() === "Délka,Šířka,Šířka u stopky,Šířka u kalichu,Protažení,Zúžení" && dx.out.every(x => x.n === 1 && x.on === 1 && x.own === 1 && x.ticks === dx.nF && !x.bad) && dx.other.name === "Zúžení" && dx.other.ticks === dx.n2 && dx.end.n === 0, JSON.stringify(dx));
  // změna jiného stromu obnoví percentil v otevřeném detailu (jen v paměti, nic se neukládá)
  const live = await page.evaluate(() => { const o = window.oskeruse, id = o.sel, W = o.trees.filter(t => !t.archived && t.fruitW != null).sort((a, b) => b.fruitW - a.fruitW), t = W.at(-1), x = W[0], p = () => document.querySelector("#detail .ctx")?.previousElementSibling.querySelector(".sc-pct b")?.textContent;
    o.hooks.select(t.id); const el = document.querySelector("#detail .fcard"), a = p(), R = o.repo.records.tree, k = [...R.keys()].find(k => k === x.id), old = R.get(k); if (!old) return { err: "záznam" };
    R.set(k, { ...old, fruitObs: old.fruitObs.map(f => f.weight != null ? { ...f, weight: .1 } : f) }); o.hooks.dataChanged(new Set([x.id])); const b = p(), same = el === document.querySelector("#detail .fcard"); R.set(k, old); o.hooks.dataChanged(new Set([x.id])); const c = p(); o.hooks.select(id); return { a, b, c, same }; });
  check("plody: percentil se obnoví po změně jiného stromu", live.same && parseInt(live.b) > parseInt(live.a) && live.c === live.a, JSON.stringify(live));
  // kategorie velikosti: z hmotnosti, a kde se nevážilo, z objemu; bez obojího řádek chybí
  const sz = await page.evaluate(() => { const o = window.oskeruse, id = o.sel, A = o.trees.filter(t => !t.archived), g = t => { o.hooks.select(t.id); const e = document.querySelector("#detail #fsizecat"); return e && `${e.textContent}|${e.title}`; }, vol = t => t.fobs.some(f => f.auto?.fruits?.some(x => x.len)), r = { w: g(A.find(t => String(t.inv) === "12")), v: g(A.find(t => t.fruitW == null && vol(t))), none: g(A.find(t => t.fobs.length === 0)) ?? null }; o.hooks.select(id); return r; });
  check("plody: kategorie velikosti", /^velké\|Podle hmotnosti: 14,8 g, průměr z 12 plodů\./.test(sz.w) && /^(malé|střední|velké)\|Podle objemu [^:]*: ≈ \d+,\d cm³, /.test(sz.v) && sz.none === null, JSON.stringify(sz));
  // kategorie velikosti ve filtru, v Tabulce (řazení podle velikosti) a v CSV (export se jen zachytí, nic se nestahuje)
  await page.evaluate(() => { const o = window.oskeruse; for (const k of ["fcat", "fcol", "flent"]) o.hooks.setFilter(k, null); o.hooks.setFilter("fsizecat", { in: ["velké"] }); o.hooks.showTab("vTbl"); }); await new Promise(r => setTimeout(r, 400)); await page.click('#tbl th[data-k="fsizecat"]'); await new Promise(r => setTimeout(r, 300));
  const zf = await page.evaluate(async () => { const o = window.oskeruse, i = [...document.querySelectorAll("#tbl th")].findIndex(e => e.dataset.k === "fsizecat"), rows = [...document.querySelectorAll("#tbl tbody tr[data-id]")], c = rows.map(r => r.cells[i].textContent), v = rows.map(r => o.byId[r.dataset.id].sizeCat?.m), want = o.trees.filter(t => !t.archived && t.sizeCat?.cat === "velké").length, list = document.querySelectorAll("#list li[data-id]").length;
    const U = URL.createObjectURL, K = HTMLAnchorElement.prototype.click; let blob; URL.createObjectURL = b => (blob = b, "about:blank"); HTMLAnchorElement.prototype.click = () => {}; document.getElementById("csvBtn").dispatchEvent(new MouseEvent("click", { cancelable: true })); URL.createObjectURL = U; HTMLAnchorElement.prototype.click = K;
    const L = (await blob.text()).split("\n"), h = L[0].split(";"); o.hooks.setFilter("fsizecat", null); return { want, rows: c.length, all: c.every(x => x === "velké"), sorted: v.every((x, i) => !i || x <= v[i - 1]), list, csv: L.filter(l => /;velké;(hmotnost|objem)$/.test(l)).length, head: h.slice(-2).join() }; });
  check("kategorie velikosti: filtr, tabulka a CSV", zf.want > 5 && zf.list === zf.want && zf.rows === zf.want && zf.all && zf.sorted && zf.csv === zf.want && zf.head === "kategorie_velikosti,velikost_podle", JSON.stringify(zf));
  // pořadí oddílu Plody: fotky, základní údaje, rozměry, hmotnost, vybarvení, lenticely, cukernatost
  const ord = await page.evaluate(() => { const o = window.oskeruse, id = o.sel, t = o.trees.find(t => String(t.inv) === "12"), rd = () => [...document.querySelectorAll("#detail .fcard > *, #detail .fcard .fs-h > b")].filter(e => !e.matches(".fsum, #fsize, #fcol, #fsugar, h4")).map(e => e.matches(".fstrip") ? "fotky" : e.matches("dl") ? "údaje" : e.textContent); const B = rd().join(); o.hooks.select(t.id); const T = rd().join(); o.hooks.select(id); return [T, B]; });
  check("plody: pořadí částí v Přehledu", ord[0] === "fotky,údaje,Rozměry a tvar,Hmotnost,Cukernatost" && /údaje,(Rozměry a tvar,)?(Hmotnost,)?Vzhled(,Cukernatost)?$/.test(ord[1]), JSON.stringify(ord));
  // vybarvení 0–10: rozložení po plodech v detailu, číslo v tabulce, filtr rozsahem
  const v = await page.evaluate(id => { const o = window.oskeruse; o.hooks.setFilter("flent", null); const c = o.hooks.fruitCat(id), m = Math.round(c.col.m / 10); o.hooks.setFilter("fcol", { min: m, max: m }); const e = document.querySelector('#fcol [data-s="col"]'); e.scrollIntoView({ block: "center" });
    return { m, of: e.querySelector(".sc-of")?.textContent, big: e.querySelector(".sc-big b")?.textContent, n: c.col.n, np: new Set(c.col.fruits.map(f => f.p)).size, cnt: `${c.col.n} plodů, ${new Set(c.col.fruits.map(f => f.p)).size} ${new Set(c.col.fruits.map(f => f.p)).size < 5 ? "fotografie" : "fotografií"}`, head: document.querySelector("#fcol .fs-h").textContent, subs: [...document.querySelectorAll("#fcol .fs-l")].map(e => e.firstChild.textContent.trim()).join(), dots: e.querySelectorAll(".fr-t").length, circles: e.querySelectorAll("circle").length, own: e.querySelectorAll(".fd-own").length, fill: (() => { const f = e.querySelector(".fd-own")?.style.fill.match(/#([\w-]+)/); return f && document.getElementById(f[1])?.querySelectorAll("stop").length; })(), txt: e.textContent.replace(/\s+/g, " ").trim(), row: document.querySelector(`#tbl tbody tr[data-id="${id}"]`)?.cells[13].textContent, inList: !!document.querySelector(`#list li[data-id="${id}"]`) }; }, A); await shot("10b3-vybarveni");
  check("vybarvení plodů: každý plod zvlášť, průměr v tabulce a filtru", v.dots === v.n && v.circles === 0 && (v.n >= 10 ? v.own === 1 && v.fill === 6 : !v.own) && /zelenožlutá\s*meruňková\s*červená/.test(v.txt) && await page.$eval("#fcol .col-sw", e => /^rgb\(\d/.test(e.style.background)) && !/vynecháno/.test(v.txt) && v.txt.startsWith("Vybarvení") && v.head.startsWith("Vzhled ") && v.subs === "Vybarvení,Lenticely" && (v.txt.includes(v.cnt) || v.head.includes(v.cnt)) && v.cnt === `${v.n} plodů, ${v.np} ${v.np < 5 ? "fotografie" : "fotografií"}` && v.of === "/10" && v.big === String(v.m) && v.row === String(v.m) && v.inList, JSON.stringify(v));
  // řazení seznamu a barva bodů v mapě podle vybarvení, včetně překreslení po dopočítání
  await page.evaluate(() => window.oskeruse.hooks.setFilter("fcol", null)); await page.click('.tab[data-v="vMap"]'); await page.select("#sort", "fcol"); await page.select("#colorBy", "fcol"); await page.evaluate(() => window.oskeruse.hooks.fruitCatsChanged()); await new Promise(r => setTimeout(r, 400));
  const mp = await page.evaluate(() => { const o = window.oskeruse, C = o.trees.filter(t => t.has).map(t => { const c = o.hooks.fruitCat(t.id); return [!!(c && !c.wait && c.col), o.hooks.colorOf(t)]; }), no = new Set(C.filter(c => !c[0]).map(c => c[1])); const sv = [...document.querySelectorAll("#list li[data-id] .sv")].map(e => e.textContent);
    return { lg: document.getElementById("legend").textContent, no: no.size, yes: C.filter(c => c[0]).length, clash: C.filter(c => c[0] && no.has(c[1])).length, sv }; }); await shot("10b5-vybarveni-mapa");
  const sv = mp.sv.map(x => +x.match(/^vybarvení (\d+)$/)?.[1]); check("vybarvení plodů: řazení seznamu a barva bodů v mapě", sv.length > 1 && sv.every((x, i) => !i || x <= sv[i - 1]) && mp.no === 1 && mp.yes > 1 && !mp.clash && /Vybarvení plodů.*zelenožlutá.*červená.*údaj má \d+ z \d+/.test(mp.lg), JSON.stringify(mp));
  { // Přehled a grafy: vybarvení a lenticely se po dopočítání doplní samy
    await page.click('.tab[data-v="vOver"]'); await page.evaluate(() => { document.querySelectorAll("#overProfile svg[data-c=fcol], #overProfile svg[data-c=flent]").forEach(e => { e.innerHTML = ""; }); window.oskeruse.hooks.fruitCatsChanged(); }); await new Promise(r => setTimeout(r, 300));
    const g = await page.evaluate(() => ({ bars: ["fcol", "flent"].map(k => document.querySelectorAll(`#overProfile svg[data-c=${k}] path`).length), n: ["fcol", "flent"].map(k => [...document.querySelectorAll(`#overProfile svg[data-c=${k}] [data-tip]`)].reduce((a, e) => a + +e.dataset.tip.match(/<br>(\d+) stromů/)[1], 0)), kpi: [...document.querySelectorAll("#overProfile .p-fruit .kpi")].filter(e => /vybarvení|lenticel/.test(e.textContent)).map(e => e.querySelector("b").textContent), ind: /Vybarvení plodů \(medián, 0–10\)/.test(document.querySelector("#overProfile .z-tbl").textContent) }));
    await page.click("#ovTabs [data-pane=fruit]"); await page.$eval("#overProfile svg[data-c=fcol]", e => e.scrollIntoView({ block: "start" })); await new Promise(r => setTimeout(r, 300)); await shot("10b6-prehled-vybarveni");
    check("přehled: grafy a ukazatele vybarvení a lenticel", g.bars.every(n => n > 0) && g.n.every(n => n === mp.yes || n > 1) && g.kpi.length === 2 && g.kpi.every(v => /^\d+,\d$|^\d+$/.test(v)) && g.ind, JSON.stringify(g)); await page.click('.tab[data-v="vMap"]'); }
  await page.select("#sort", "flent"); await page.select("#colorBy", "flent"); await new Promise(r => setTimeout(r, 300));
  const ml = await page.evaluate(() => ({ lg: document.getElementById("legend").textContent, sv: [...document.querySelectorAll("#list li[data-id] .sv")].map(e => +e.textContent.match(/^lenticely (\d+)$/)?.[1]), cols: new Set(window.oskeruse.trees.map(t => window.oskeruse.hooks.colorOf(t))).size }));
  check("výraznost lenticel: řazení seznamu a barva bodů v mapě", ml.sv.length > 1 && ml.sv.every((x, i) => !i || x <= ml.sv[i - 1]) && ml.cols > 1 && /Výraznost lenticel.*nezřetelné.*výrazné/.test(ml.lg), JSON.stringify(ml));
  await page.select("#sort", "inv"); await page.select("#colorBy", "obv");
  // Měření: vybarvení u každé fotky plodů, u pozorování s fotkou uvnitř něj, jinak vlastní řádek bez úprav
  await page.evaluate(id => { const o = window.oskeruse; o.hooks.setFilter("fcol", null); const p = o.byId[id].photos.filter(p => p.kind === "fruit")[0]; return o.hooks.saveTree(id, r => ({ fruitObs: [...(r.fruitObs || []), { id: "zkvaha01", date: "2020-10-01", weight: 12, weightTotal: 120, weightN: 10, photo: p.id }] })); }, A); await page.click('#detail [data-dtab="m"]'); await new Promise(r => setTimeout(r, 300));
  const w = await page.evaluate(id => { const o = window.oskeruse, c = o.hooks.fruitCat(id).col, E = [...document.querySelectorAll('#detail .tl [data-fscale^="col:"]')], EL = [...document.querySelectorAll('#detail .tl [data-fscale^="len:"]')], own = [...document.querySelectorAll('#detail .tl tr[data-k="colour"]')]; E[0].scrollIntoView({ block: "center" });
    return { photos: o.byId[id].photos.filter(p => p.kind === "fruit").length, uniq: new Set(E.map(e => e.dataset.fscale)).size, n: E.length, dots: E.reduce((a, e) => a + e.querySelectorAll("circle").length, 0), fruits: c.n, len: EL.reduce((a, e) => a + e.querySelectorAll("circle").length, 0) - o.hooks.fruitCat(id).len.n + EL.length - E.length, own: own.length, menu: own.filter(r => r.querySelector("[data-oed],[data-odel]")).length, inObs: !!document.querySelector('#detail [data-oed^="f:zkvaha01"]')?.closest("tr").querySelector("[data-fscale]"), tab: document.querySelector('#detail [data-dtab="m"]').textContent.replace(/\D/g, ""), rows: document.querySelectorAll("#detail .tl tr[data-k]").length }; }, A); await shot("10b4-vybarveni-mereni");
  check("Měření: vybarvení u každé fotky plodů", w.n === w.uniq && w.n === w.photos && w.dots === w.fruits && w.len === 0 && w.own >= 1 && w.own < w.n && w.menu === 0 && w.inObs && +w.tab === w.rows, JSON.stringify(w));
  await page.evaluate(() => sessionStorage.removeItem("fruitCatOnly")); }
}

// 12) záložka Terén + Telegram: nastavení → QR kód → telefon (čistý prohlížeč) stáhne balíček, zapíše záznamy
//     a odešle je do skupiny → počítač je vybere a uloží ke stromům
if (on("teren")) {
await fresh("teren");
  const OPFS = async (pg, ...names) => pg.evaluate(async ns => { let d = await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog"); for (const n of ns.slice(0, -1)) d = await d.getDirectoryHandle(n); return JSON.parse(await (await (await d.getFileHandle(ns[ns.length - 1])).getFile()).text()); }, names);
  // na počítači: strom 321 zanikl (komentář) – v telefonu se pak ukáže šedě se štítkem
  const T321 = await page.evaluate(() => window.oskeruse.trees.find(t => String(t.inv) === "321")?.id), T322 = await page.evaluate(() => window.oskeruse.trees.find(t => String(t.inv) === "322")?.id), T654 = await page.evaluate(() => window.oskeruse.trees.find(t => String(t.inv) === "654")?.id);
  await page.evaluate(id => window.oskeruse.hooks.select(id), T321); await page.waitForSelector("#dEdit", { timeout: 5000 });
  check("katalog: Zaniklý… není v hlavičce detailu", !(await page.$("#detail #dGone")));
  await page.click("#dEdit"); await page.waitForSelector("#tf #tfArch + #dGone, .mfoot #tfArch + #dGone", { timeout: 5000 });
  await page.click("#dGone"); await page.waitForSelector("#goneNote"); await page.type("#goneNote", "pokácen při stavbě");
  await page.screenshot({ path: path.join(SHOTS, "12-0-zanikly.png") });
  await page.click("#goneOk"); await new Promise(r => setTimeout(r, 1200));
  { const r = await OPFS(page, "stromy", T321 + ".json"); check("katalog: označit strom jako zaniklý (s komentářem)", (r.status || []).includes("zaniklá") && /zaniklý – pokácen při stavbě/.test(r.note || "") && !(await page.$("#dGone")), r.note);
    await page.evaluate(id => window.oskeruse.hooks.editTree(window.oskeruse.byId[id]), T321); await page.waitForSelector("#tfArch");
    check("formulář: zaniklý strom už Zaniklý… nenabízí", !(await page.$("#dGone"))); await page.keyboard.press("Escape"); await new Promise(r => setTimeout(r, 300)); }
  await page.evaluate(async ([a, b]) => { await window.oskeruse.hooks.setVisit([a], true, "zkontrolovat dutinu"); await window.oskeruse.hooks.setVisit([b], true); }, [T654, T322]);
  await page.bringToFront(); await page.click('.tab[data-v="vField"]'); await page.waitForSelector("#tgSetup", { timeout: 10000 });
  check("terén: vlastní záložka, Kontrola dat bez terénu", !(await page.$("#checkWrap #inboxWrap")) && !!(await page.$("#vField.on #inboxWrap")));
  await page.click("#tgSetup"); await page.waitForSelector("#tgTok");
  await page.type("#tgTok", TGF.token); await page.type("#tgProxy", "https://osk-proxy.example.workers.dev"); await page.click("#tgFind");
  await page.waitForSelector("[name=tgChat]", { timeout: 5000 }); await page.click("#tgSave");
  await page.waitForSelector(".tg-qr svg", { timeout: 10000 });
  const step1 = await page.$eval("#tgStep", e => e.innerText);
  check("terén: průvodce – QR kód a odkaz na aplikaci", /\/teren\/$/.test(await page.$eval(".tg-url", e => e.getAttribute("href"))) && /Android/.test(step1) && /iPhone/.test(step1), await page.$eval(".tg-url", e => e.href));
  await page.screenshot({ path: path.join(SHOTS, "12a-pruvodce-1.png") });
  const qrAppPng = path.join(SHOTS, "12-qr-aplikace.png"); await (await page.$(".tg-qr")).screenshot({ path: qrAppPng });
  await page.click("#tgNext"); const step2 = await page.$eval("#tgStep", e => e.innerText);
  check("terén: průvodce – instalace pro Android i iPhone", /Nainstalovat aplikaci/.test(step2) && /Přidat na plochu/.test(step2));
  await page.screenshot({ path: path.join(SHOTS, "12a-pruvodce-2.png") });
  await page.click("#tgNext"); await page.waitForSelector(".tg-code");
  check("terén: průvodce – jméno předvyplněné z katalogu", await page.$eval("#tgWho", e => e.value) === "Testér");
  await page.$eval("#tgWho", e => { e.value = "Terénní tester"; e.dispatchEvent(new Event("input")); });
  const qrPng = path.join(SHOTS, "12-qr.png"); await (await page.$(".tg-qr-key")).screenshot({ path: qrPng });
  { const jsQR = (await import("jsqr")).default, { execFileSync } = await import("node:child_process");
    const read = f => { const raw = execFileSync("magick", [f, "-depth", "8", "rgba:-"], { maxBuffer: 1 << 26 }), [w, h] = execFileSync("magick", ["identify", "-format", "%w %h", f]).toString().split(" ").map(Number); return jsQR(new Uint8ClampedArray(raw), w, h)?.data || ""; };
    const a = read(qrAppPng), b = read(qrPng);
    check("terén: QR kód aplikace bez klíče, QR kód připojení s klíčem", /\/teren\/$/.test(a) && !a.includes("OSK1.") && b.includes("#pripojit=OSK1."), `${a} | ${b.slice(0, 40)}…`); }
  await page.screenshot({ path: path.join(SHOTS, "12a-pruvodce-3.png") });
  const code = await page.$eval(".tg-code", e => e.value), cfgDisk = await OPFS(page, "telegram.json");
  check("telegram: nastavení uloženo v katalogu", cfgDisk.proxy === "https://osk-proxy.example.workers.dev" && cfgDisk.chat === TGF.chatId && cfgDisk.key && cfgDisk.token === TGF.token && code.startsWith("OSK1."));
  await page.click("#tgNext"); await page.waitForSelector("#tgDone:not([hidden])"); await page.click("#tgDone");
  check("terén: průvodce se zavře a zůstane tlačítko", !(await page.$(".modal")) && /Nastavit aplikaci v telefonu/.test(await page.$eval("#tgInvite", e => e.textContent)));
  await page.waitForSelector("#tgPull", { timeout: 5000 }).catch(() => {});
  check("terén: bez odpojení a bez posílání souborů", !(await page.$("#tgOff")) && !(await page.$("#inPick")) && !(await page.$("#inPack")));
  { const txt = await page.$eval("#vField", e => e.innerText); const tab = await page.$eval('.tab[data-v="vField"]', e => e.textContent);
    check("terén: záložka „Z terénu“ bez technických podrobností", tab.startsWith("Z terénu") && !/Telegram|Oskeruše terén/.test(txt) && /Aktualizovat/.test(await page.$eval("#tgPullRow", e => e.textContent)), (txt.match(/.{0,40}(Telegram|Oskeruše terén).{0,40}/) || [tab])[0] + " | řádek: " + await page.$eval("#tgPullRow", e => e.textContent)); }
  for (let i = 0; i < 50 && !TGF.S.desc.includes("[osk1:"); i++) await new Promise(r => setTimeout(r, 200));
  check("telegram: balíček zveřejněn ve skupině", TGF.S.desc.includes("[osk1:") && TGF.S.msgs.size === 1, TGF.S.desc);
  const noPackFile = await OPFS(page, "teren-balicek.json").then(() => false, () => true);
  check("terén: balíček se do složky už nezapisuje", noPackFile);
  // cílový strom z dat katalogu
  const tgt = await (async () => { for (const f of await fs.readdir(path.join(DATA, "stromy"))) { if (!f.endsWith(".json")) continue; const r = JSON.parse(await fs.readFile(path.join(DATA, "stromy", f), "utf8")); if (r.inv === "320" && !r.archived) return r; } })();
  const tmp = await fs.mkdtemp(path.join((await import("node:os")).tmpdir(), "osk-field-"));
  const { execFileSync } = await import("node:child_process");
  execFileSync("magick", ["-size", "640x480", "gradient:orange-red", path.join(tmp, "plody.jpg")]);
  // telefon
  { // na počítači upozornění místo terénní aplikace
    const dp = await browser.newPage(); await dp.goto(BASE + "/teren", { waitUntil: "networkidle0" });
    const t = await dp.$eval("#field", e => e.innerText).catch(() => "");
    check("terén: na počítači upozornění, že aplikace je pro telefon", /určená pro telefon/.test(t) && !!(await dp.$('a[href="../"]')) && !(await dp.$("#fdQR")), t.slice(0, 50).replace(/\s+/g, " "));
    await dp.screenshot({ path: path.join(SHOTS, "12a1-teren-na-pocitaci.png") }); await dp.close();
  }
  const ctx2 = await browser.createBrowserContext(); await ctx2.overridePermissions(BASE, ["geolocation", "accelerometer", "gyroscope", "magnetometer"]);
  const ph = await ctx2.newPage(); ph.on("pageerror", e => errors.push("pageerror (telefon): " + e.message));
  ph.on("console", m => { if (m.type() === "error" && !/Failed to load resource|ERR_|net::/.test(m.text())) errors.push("console (telefon): " + m.text()); });
  ph.on("dialog", d => d.accept());
  await tgBridge(ph);
  await ph.emulate(KnownDevices["iPhone 13"]);
  await ph.setGeolocation({ latitude: tgt.lat + 0.0001, longitude: tgt.lon, accuracy: 8 });
  await ph.goto(BASE + "/?teren", { waitUntil: "networkidle0" });
  await ph.waitForSelector("#gSkip", { timeout: 10000 });
  const gate = await ph.$eval("#field", e => e.innerText);
  check("terén: stará adresa ?teren vede na teren/", new URL(ph.url()).pathname === "/teren/", ph.url());
  check("terén: v telefonu nejdřív výzva k instalaci", /nainstalujte/i.test(gate) && /Přidat na plochu/.test(gate), gate.slice(0, 60).replace(/\s+/g, " "));
  await ph.screenshot({ path: path.join(SHOTS, "12b0-telefon-instalace.png") });
  await ph.click("#gSkip");
  // přihlášení: jméno + QR kód
  await ph.waitForSelector("#fdQR", { timeout: 10000 });
  check("terén: přihlášení jen QR kódem (jméno je v kódu)", !!(await ph.$("#fdQR")) && !(await ph.$("#fdName")) && !(await ph.$("#fdPack")));
  await ph.screenshot({ path: path.join(SHOTS, "12b-telefon-prihlaseni.png"), fullPage: true });
  await (await ph.$("#fdQR")).uploadFile(qrPng);
  await ph.waitForSelector("#fdList li", { timeout: 15000 }).catch(() => {});
  const nPack = await page.evaluate(() => window.oskeruse.trees.filter(t => t.has).length); // v balíčku i vyřazené (šedě)
  const topTxt = await ph.$eval(".fd-top", e => e.innerText).catch(() => "");
  check("terén: přihlášeno – jméno a Odhlásit vpravo nahoře, bez pole jména na stránkách", /Terénní tester/.test(topTxt) && !!(await ph.$("#fdLogout")) && !(await ph.$("#fdName")), topTxt.replace(/\s+/g, " "));
  check("terén: tři stránky a Nový strom nad seznamem", (await ph.$$eval(".fd-tabs [data-page]", a => a.map(b => b.textContent.trim()).join(","))).startsWith("Stromy,Mapa,Synchronizace")
    && await ph.evaluate(() => { const n = document.getElementById("fdNew"), l = document.getElementById("fdList"); return !!n && !!l && (n.compareDocumentPosition(l) & Node.DOCUMENT_POSITION_FOLLOWING) > 0; }));
  await new Promise(r => setTimeout(r, 1500));
  await ph.screenshot({ path: path.join(SHOTS, "12c-teren-stromy.png") });
  await ph.type("#fdQ", "Bílinka"); await new Promise(r => setTimeout(r, 300));
  const sc = await ph.evaluate(() => { const before = window.scrollY; window.scrollTo(0, 99999); return { can: document.documentElement.scrollHeight > innerHeight, moved: window.scrollY > before }; });
  check("terén: seznam stromů jde posouvat", sc.can && sc.moved, JSON.stringify(sc));
  { // posouvání prstem (dotyková obrazovka) při současně se měnící poloze z GPS
    await ph.evaluate(() => window.scrollTo(0, 0));
    const cdp = await ph.target().createCDPSession();
    const geo = setInterval(() => ph.setGeolocation({ latitude: tgt.lat + Math.random() * 0.001, longitude: tgt.lon, accuracy: 8 }).catch(() => {}), 150);
    await cdp.send("Input.synthesizeScrollGesture", { x: 180, y: 500, yDistance: -400, gestureSourceType: "touch", speed: 600 });
    clearInterval(geo); const y = await ph.evaluate(() => window.scrollY);
    check("terén: posouvání prstem", y > 100, `scrollY=${y}`);
  }
  await ph.setGeolocation({ latitude: tgt.lat + 0.0001, longitude: tgt.lon, accuracy: 8 });
  await ph.evaluate(() => { const q = document.getElementById("fdQ"); q.value = ""; q.dispatchEvent(new Event("input")); window.scrollTo(0, 0); }); await new Promise(r => setTimeout(r, 1800));
  const near = await ph.$eval("#fdList li", li => li.dataset.t);
  { // barvy podle bodů návštěvy: legenda a číslo; co chybí, je až v detailu – každý barevný strom tam proto musí mít důvod
    const w = await ph.evaluate(() => ({ leg: document.querySelector(".fd-leg")?.textContent, li: [...document.querySelectorAll("#fdList li")].map(e => ({ c: e.classList.contains("pri"), t: e.innerText, n: e.querySelector(".fd-np")?.textContent || "" })) }));
    await ph.screenshot({ path: path.join(SHOTS, "12e5-teren-barvy.png"), fullPage: true });
    const pack = await ph.evaluate(() => new Promise(res => { const q = indexedDB.open("oskeruse"); q.onsuccess = () => { const g = q.result.transaction("kv").objectStore("kv").get("field.pack"); g.onsuccess = () => { q.result.close(); res(g.result); }; }; }));
    const { worthOf, worthLimits, worthLevel } = await import("../src/core/worth.js"), { activeNeeds } = await import("../src/core/needs.js"), lim = worthLimits(pack.trees), col = pack.trees.filter(t => t.vp && worthLevel(worthOf(t), lim)), sign = pack.trees.filter(t => t.vw);
    const bare = col.filter(t => !activeNeeds(t.nd, t.ripe).length).map(t => t.inv), noSign = sign.filter(t => !activeNeeds(t.nd, t.ripe).some(n => n[0] === "threat")).map(t => t.inv);
    check("terén: každý barevný strom má v detailu co chybí, známky potíží jsou u Ohrožení", col.length > 0 && sign.length > 0 && !bare.length && !noSign.length, JSON.stringify({ col: col.length, sign: sign.length, bare, noSign }));
    check("terén: barvy stromů podle bodů návštěvy – legenda a číslo", /Priorita návštěvy:.*vysoká.*střední/.test(w.leg) && w.li.length > 0 && w.li.some(x => x.c) && w.li.every(x => (!x.c || x.n) && !/Chybí/.test(x.t)) && w.li.some(x => x.n), JSON.stringify(w).slice(0, 400)); }
  { const li = await ph.$eval(`#fdList li[data-t="${tgt.id}"]`, e => ({ n: e.querySelector(".dot")?.textContent, bg: e.querySelector(".dot")?.style.background, t: e.innerText })).catch(() => ({}));
    check("terén: seznam – číslo v kolečku barvy podle obvodu, poslední obvod", li.n === String(tgt.inv) && li.bg && !/214, 208, 196/.test(li.bg) && /obvod \d+ cm \(\d{4}\)/.test(li.t), JSON.stringify(li)); }
  await ph.type("#fdQ", "321"); await new Promise(r => setTimeout(r, 400));
  check("terén: zaniklý strom v telefonu označený", /zaniklý/.test(await ph.$eval(`#fdList li[data-t="${T321}"]`, e => e.innerText).catch(() => "")) && !!(await ph.$(`#fdList li[data-t="${T321}"] .dot.dead`)));
  await ph.evaluate(() => { const q = document.getElementById("fdQ"); q.value = ""; q.dispatchEvent(new Event("input")); }); await new Promise(r => setTimeout(r, 300));
  check("terén: nejbližší strom podle GPS", near === tgt.id, near);
  { // přepínač K návštěvě vedle hledání: jen stromy ze seznamu, poznámka až v detailu, stejně i na mapě
    const L = () => ph.$$eval("#fdList li", a => a.map(e => e.dataset.t).sort().join()), n0 = (await L()).split(",").length, want = [T654, T322].sort().join();
    await ph.click("#fdVis"); await ph.waitForSelector("#fdVis.on"); const l = await L(), txt = await ph.$eval(`#fdList li[data-t="${T654}"]`, e => e.innerText);
    const row = await ph.evaluate(() => { const a = document.getElementById("fdQ").getBoundingClientRect(), b = document.getElementById("fdVis").getBoundingClientRect(); const c = document.getElementById("fdVisOff").getBoundingClientRect(); return b.y >= a.bottom && b.y - a.bottom < 16 && c.y === b.y && Math.abs(b.right - a.right) < 3 && Math.abs(c.left - a.left) < 3 && document.documentElement.scrollWidth <= innerWidth; });
    await ph.screenshot({ path: path.join(SHOTS, "12e6-teren-k-navsteve.png") });
    await ph.click(`#fdList li[data-t="${T654}"]`); await ph.waitForSelector(".fd-acts"); const card = await ph.$eval(".fd-vcard", e => e.innerText).catch(() => ""); await ph.click("#fdBack");
    await ph.click('[data-page="map"]'); await ph.waitForSelector("#fdMap .leaflet-interactive", { timeout: 10000 }); const m = await ph.$$eval("#fdMap path.leaflet-interactive", e => e.length); await new Promise(r => setTimeout(r, 1200)); await ph.screenshot({ path: path.join(SHOTS, "12e7-teren-k-navsteve-mapa.png") });
    await ph.click("#fdVisOff"); await ph.waitForSelector("#fdVis:not(.on)"); await ph.click('[data-page="list"]'); await ph.waitForSelector("#fdList li");
    check("terén: přepínač K návštěvě v seznamu i na mapě, poznámka až v detailu", l === want && n0 === 10 && row && !/dutinu|📌/.test(txt) && /zkontrolovat dutinu/.test(card) && m === 2 && (await L()).split(",").length === 10, JSON.stringify({ l, want, n0, row, card, m })); }
  { // štítek K návštěvě stejný s poznámkou i bez ní; okénko na mapě není pod tlačítky mapy
    const tag = () => ph.$$eval("#fdList .fd-vn", a => a.map(e => e.textContent).sort().join("|")), off = await tag();
    await ph.click("#fdVis"); await ph.waitForSelector("#fdVis.on"); const on = await tag(), bar = () => ph.$$eval(".fd-seg .on", a => a.map(e => e.textContent).join("|")), b1 = await bar();
    await ph.click('[data-page="map"]'); await ph.waitForSelector("#fdMap path.leaflet-interactive"); await new Promise(r => setTimeout(r, 1500)); const over = [], pop = [];
    for (let i = 0; i < 2; i++) { await (await ph.$$("#fdMap path.leaflet-interactive"))[i].click(); await ph.waitForSelector(".leaflet-popup"); await new Promise(r => setTimeout(r, 1500));
      pop.push(await ph.$eval(".leaflet-popup-content", e => e.innerText)); if (!i) over.push((await bar()) !== "📌 K návštěvě 2"); over.push(await ph.evaluate(() => { const p = document.querySelector(".leaflet-popup-content-wrapper").getBoundingClientRect(); return [...document.querySelectorAll("#fdMap .leaflet-control-zoom, #fdMap .leaflet-control-layers")].some(c => { const b = c.getBoundingClientRect(); return p.left < b.right && p.right > b.left && p.top < b.bottom && p.bottom > b.top; }); }));
      await ph.click(".leaflet-popup-close-button"); await new Promise(r => setTimeout(r, 400)); }
    await ph.click("#fdVisOff"); await ph.waitForSelector("#fdVis:not(.on)"); const b2 = await bar(); await ph.click('[data-page="list"]'); await ph.waitForSelector("#fdList li");
    check("terén: zapnutý přepínač K návštěvě je zvýrazněný v seznamu i na mapě, Všechny stromy ho vypne", b1 === "📌 K návštěvě 2" && b2 === "Všechny stromy" && (await ph.$$("#fdList li")).length === 10, JSON.stringify({ b1, b2 }));
    check("terén: štítek K návštěvě v seznamu, okénko na mapě pod tlačítky", off === "📌 K návštěvě|📌 K návštěvě" && on === "" && !over.some(Boolean) && !pop.some(x => /dutinu|Chybí/.test(x)), JSON.stringify({ off, on, over, pop })); }
  { // změna v katalogu dojde do otevřeného telefonu sama; rozepsaný formulář ani hledání nezmizí
    const add = await page.evaluate(([a, b]) => window.oskeruse.trees.find(t => t.has && !t.archived && !t.visit && !t.st.includes("zaniklá") && t.id !== a && t.id !== b).id, [T654, tgt.id]), n = () => ph.$eval("#fdVis", e => +e.textContent.match(/\d+/)[0]).catch(() => 0);
    const kick = () => ph.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))), size = () => [...TGF.S.files.values()].at(-1)?.length;
    const until = async (f, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return Date.now() - t; await new Promise(r => setTimeout(r, 250)); } return null; };
    await ph.click(`#fdList li[data-t="${tgt.id}"]`); await ph.waitForSelector('[data-add="note"]'); await ph.click('[data-add="note"]'); await ph.waitForSelector("#fdForm [name=note]"); await ph.type("#fdForm [name=note]", "rozepsáno");
    await page.evaluate(() => { window.__packWait = { quiet: 4000, max: 9000, hidden: 1000, remote: 2000 }; });
    const d0 = TGF.S.desc; await page.evaluate(id => window.oskeruse.hooks.setVisit([id], true, ""), add); const sent = await until(() => TGF.S.desc !== d0, 25000), sentAt = Date.now();
    { const { packRef } = await import("../src/core/tg.js"), cap = TGF.S.msgs.get(packRef(TGF.S.desc).msg)?.caption || "", inv = await page.evaluate(id => window.oskeruse.byId[id].inv, add), body = cap.split("\n").slice(2);
      await new Promise(r => setTimeout(r, 500)); const tab = await page.evaluate(() => window.oskeruse.tab); await page.evaluate(() => window.oskeruse.hooks.showTab("vHist")); await page.waitForSelector("#hiList .hi-msg", { timeout: 5000 }).catch(() => {}); await shot("12a-historie-balicek");
      const h = await page.evaluate(id => ({ msg: document.querySelector("#hiList .hi-msg")?.textContent, mark: !![...document.querySelectorAll("#hiList li")].find(l => l.querySelector(`a[data-id="${id}"]`) && /seznam k návštěvě/.test(l.textContent))?.querySelector(".hi-sent") }), add); await page.evaluate(t => window.oskeruse.hooks.showTab(t), tab);
      check("telegram: zpráva uvádí přesně změnu, která si balíček vyžádala", body.length === 2 && body[1].trim() === `č. ${inv}: seznam k návštěvě přidáno`, cap);
      check("historie: odeslání balíčku a označení změny, která ho vyvolala", h.msg?.startsWith(cap) && h.mark, JSON.stringify(h)); }
    const got = await until(async () => { await kick(); return ph.evaluate(id => new Promise(res => { const q = indexedDB.open("oskeruse"); q.onsuccess = () => { const g = q.result.transaction("kv").objectStore("kv").get("field.pack"); g.onsuccess = () => { q.result.close(); res(g.result.trees.find(t => t.id === id).vis === ""); }; }; }), add); }, 15000);
    const txt = await ph.$eval("#fdForm [name=note]", e => e.value).catch(() => null); await ph.click("#fdBack"); await ph.waitForSelector(".fd-acts"); await ph.click("#fdBack"); await ph.waitForSelector("#fdVis"); const n1 = await n();
    // úpravy krátce po sobě odejdou najednou; vrácená úprava a stejný balíček v jiném pořadí nebo od jiného počítače se neposílá
    const posts = () => [...TGF.S.files.keys()].length, p0 = posts(), d2 = TGF.S.desc; for (const x of ["a", "b", "c"]) { await page.evaluate(([id, x]) => window.oskeruse.hooks.setVisit([id], true, x), [add, x]); await new Promise(r => setTimeout(r, 1200)); }
    const batch = await until(() => TGF.S.desc !== d2, 25000); await new Promise(r => setTimeout(r, 5000)); const nBatch = posts() - p0;
    await page.evaluate(id => window.oskeruse.hooks.setVisit([id], true, "x"), add); await page.evaluate(id => window.oskeruse.hooks.setVisit([id], true, "c"), add);
    await page.evaluate(() => { window.oskeruse.trees.reverse(); }); await new Promise(r => setTimeout(r, 6000)); const nBack = posts() - p0 - nBatch;
    // po odchodu z katalogu se změna pošle dřív; seznam v telefonu se změní pod rozepsaným hledáním
    await ph.type("#fdQ", "Opar"); const d1 = TGF.S.desc; await page.evaluate(id => window.oskeruse.hooks.setVisit([id], false), add);
    await page.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); delete document.visibilityState; }); const sent2 = await until(() => TGF.S.desc !== d1, 10000);
    const got2 = await until(async () => { await kick(); return (await n()) === 2; }, 15000), q = await ph.evaluate(() => [document.getElementById("fdQ").value, document.activeElement.id].join());
    await ph.evaluate(() => { const q = document.getElementById("fdQ"); q.value = ""; q.dispatchEvent(new Event("input")); });
    check("terén: změna v katalogu dojde do otevřeného telefonu sama, formulář i hledání zůstanou", sent != null && got != null && txt === "rozepsáno" && n1 === 3 && batch != null && nBatch === 1 && nBack === 0 && sent2 != null && sent2 < 8000 && got2 != null && size() < 100000 && q === "Opar,fdQ", JSON.stringify({ sent, batch, nBatch, nBack, got, txt, n1, sent2, got2, q, size: size() })); }
  { // Navštíveno: strom hned zmizí ze seznamu i bez signálu; smazáním neodeslaného záznamu se vrátí
    const n = () => ph.$eval("#fdVis", e => +e.textContent.match(/\d+/)[0]).catch(() => 0);
    TGF.down = true; await ph.click("#fdVis"); await ph.waitForSelector("#fdVis.on"); await ph.click(`#fdList li[data-t="${T322}"]`); await ph.waitForSelector("#fdVisited");
    await ph.screenshot({ path: path.join(SHOTS, "12e8-teren-navstiveno.png"), fullPage: true });
    await ph.click("#fdVisited"); await ph.waitForSelector("#fdList li"); const a = await n(), l = await ph.$$eval("#fdList li", e => e.map(x => x.dataset.t).join());
    await ph.click('[data-page="sync"]'); await ph.waitForSelector("[data-del]", { timeout: 15000 }); const st = await ph.$eval(".fd-obs", e => e.innerText); await ph.click("[data-del]"); await ph.waitForSelector("#cfOk"); await ph.click("#cfOk"); await ph.waitForFunction(() => !document.querySelector("[data-del]"));
    TGF.down = false; await ph.click('[data-page="list"]'); await ph.waitForSelector("#fdVis"); const b = await n(); await ph.click("#fdVisOff"); await ph.waitForSelector("#fdVis:not(.on)");
    check("terén: Navštíveno odebere strom ze seznamu hned, smazání záznamu ho vrátí", a === 1 && l === T654 && /Navštíveno/.test(st) && b === 2, JSON.stringify({ a, l, b })); }
  await ph.click('[data-page="map"]'); await ph.waitForSelector("#fdMap .leaflet-interactive", { timeout: 10000 });
  const nMark = await ph.$$eval("#fdMap path.leaflet-interactive", e => e.length);
  check("terén: mapa ukazuje stromy z balíčku", nMark === nPack, `${nMark}/${nPack}`);
  { const vp = ph.viewport(), out = []; // tlačítka pod mapou jsou vidět bez posouvání (menší i běžný telefon)
    for (const [width, height] of [[375, 559], [393, 793]]) { await ph.setViewport({ ...vp, width, height }); await new Promise(r => setTimeout(r, 700));
      out.push(await ph.evaluate(() => { const b = document.getElementById("fdAll").getBoundingClientRect(), m = document.getElementById("fdMap").getBoundingClientRect(); return { h: innerHeight, btn: Math.round(b.bottom), map: Math.round(m.height), scroll: document.documentElement.scrollHeight }; }));
      await ph.screenshot({ path: path.join(SHOTS, `12d2-mapa-${width}.png`) }); }
    await ph.setViewport(vp); await new Promise(r => setTimeout(r, 400));
    check("terén: tlačítka pod mapou jsou vidět bez posouvání", out.every(o => o.btn <= o.h && o.scroll <= o.h && o.map >= 220), JSON.stringify(out)); }
  await ph.type("#fdQ", String(tgt.inv)); await new Promise(r => setTimeout(r, 600));
  await ph.screenshot({ path: path.join(SHOTS, "12d-teren-mapa.png") });
  const one = await ph.$$("#fdMap path.leaflet-interactive"); await one[0].click();
  await ph.waitForSelector(".leaflet-popup [data-open]", { timeout: 5000 }); await ph.click(".leaflet-popup [data-open]");
  await ph.waitForSelector(".fd-acts"); const ttl = await ph.$eval(".fd-top b", e => e.textContent);
  check("terén: z mapy se otevře detail stromu", ttl.startsWith(String(tgt.inv)), ttl);
  const acts = await ph.$$eval("[data-add]", a => a.map(b => b.dataset.add).join(","));
  check("terén: detail stromu – samostatné akce", acts === "photo_tree,photo_fruit,photo_seed,circ,weight,size,sugar,nofruit,threat,note,pos,gone", acts);
  { // priority sběru: tečka v seznamu, kroužek na mapě, odznak s důvodem u akce, „Chybí v katalogu“ ve formuláři
    const nd = await ph.evaluate(() => { const b = [...document.querySelectorAll(".fd-act.need")].map(e => ({ k: e.dataset.add, p: [...e.classList].find(c => /^p\d$/.test(c)), why: e.querySelector(".fd-need")?.textContent })); return b; });
    const first = nd[0];
    if (first) { await ph.click(`[data-add="${first.k}"]`); await ph.waitForSelector("#fdForm"); }
    const miss = first ? await ph.$eval(".fd-miss", e => e.innerText).catch(() => "") : "";
    if (first) { await ph.screenshot({ path: path.join(SHOTS, "12e3-teren-chybi.png"), fullPage: true }); await ph.click("#fdBack"); await ph.waitForSelector(".fd-acts"); }
    await ph.screenshot({ path: path.join(SHOTS, "12e4-teren-priority.png"), fullPage: true });
    check("terén: priority sběru – odznak s důvodem u akce, ve formuláři co v katalogu chybí", nd.length > 0 && nd.every(b => b.p && b.why) && /Chybí v katalogu/.test(miss) && !/priorit/i.test(miss + await ph.$eval("#field", e => e.innerHTML)), JSON.stringify({ nd, miss: miss.slice(0, 120) }));
    globalThis.__circNeed = nd.some(b => b.k === "circ"); }
  { const card = await ph.$eval(".fd-card", e => e.innerText), href = await ph.$eval('a[href*="mapy.com/fnc/v1/showmap"]', a => a.href).catch(() => "");
    check("terén: detail – odkaz na Mapy.com, bez nadm. výšky a obvodu", href.includes(`center=${tgt.lon},${tgt.lat}`) && !(await ph.$('a[href*="mapy.com/fnc/v1/route"]')) && !/m n\. m\.|fotek plodů|Navigovat/.test(card) && /obvod \d+ cm/.test(card) && !!(await ph.$(".fd-card .dot.big")), card.replace(/\s+/g, " ")); }
  { // kompas: šipka = azimut ke stromu − natočení telefonu
    await ph.click("#fdCmpBtn"); await ph.waitForSelector(".fd-cmp", { timeout: 5000 }).catch(async () => console.log("    kompas:", await ph.$eval("#fdCmp", e => e.outerHTML).catch(e => "chybí #fdCmp"), errors.slice(-3)));
    await ph.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", { alpha: 90, absolute: true })));
    await new Promise(r => setTimeout(r, 300));
    const c = await ph.evaluate(() => ({ rot: document.getElementById("fdArrow").getAttribute("transform"), off: document.getElementById("fdArrow").classList.contains("off"), txt: document.querySelector(".fd-cmp").innerText }));
    const br = (() => { const r = Math.PI / 180, a = { lat: tgt.lat + 0.0001, lon: tgt.lon }, f1 = a.lat * r, f2 = tgt.lat * r, dl = (tgt.lon - a.lon) * r; return (Math.atan2(Math.sin(dl) * Math.cos(f2), Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl)) / r + 360) % 360; })();
    const rot = +(/rotate\((-?[\d.]+)\)/.exec(c.rot || "") || [])[1];
    check("terén: kompas ukazuje směr a vzdálenost ke stromu", !c.off && Math.abs(((rot - (br - 270)) % 360 + 540) % 360 - 180) < 1 && /směr J/.test(c.txt) && /(\d+ m|Jste u stromu)/.test(c.txt), `${c.rot} (azimut ${br.toFixed(0)}°, telefon 270°) · ${c.txt.replace(/\s+/g, " ")}`);
    await ph.screenshot({ path: path.join(SHOTS, "12e2-teren-kompas.png") });
    await ph.click("#fdCmpBtn"); }
  check("terén: v aplikaci nejsou lokality", !/nad Oparnem ·/.test(await ph.$eval("#field", e => e.innerText)));
  await ph.screenshot({ path: path.join(SHOTS, "12e-teren-detail.png"), fullPage: true });
  // jednotlivá pozorování: každé se uloží a hned odešle
  const add = async (kind, fields = {}, photo = false) => {
    await ph.click(`[data-add="${kind}"]`); await ph.waitForSelector("#fdForm");
    for (const [n, v] of Object.entries(fields)) await ph.$eval(`#fdForm [name=${n}]`, (e, v) => { e.value = v; }, v);
    if (photo) { await (await ph.$("#fdGal")).uploadFile(path.join(tmp, photo === true ? "plody.jpg" : photo)); await ph.waitForSelector("#fdPh img", { timeout: 10000 }); }
    if (kind === "weight") await ph.screenshot({ path: path.join(SHOTS, "12f-teren-hmotnost.png"), fullPage: true });
    await ph.click("#fdSave"); await ph.waitForSelector(".fd-acts", { timeout: 10000 });
  };
  await add("weight", { weightTotal: "123", weightN: "10" }, true);
  { // rozměry: jen fotka, žádné hodnoty; bez fotky nejde uložit
    await ph.click('[data-add="size"]'); await ph.waitForSelector("#fdForm"); const inp = await ph.$$eval("#fdForm input:not([type=file])", a => a.length); await ph.click("#fdSave"); await new Promise(r => setTimeout(r, 200));
    check("terén: rozměry jen fotkou, bez zadávání hodnot", inp === 0 && !!(await ph.$("#fdForm")) && /pravítko/.test(await ph.$eval("#fdForm", e => e.innerText)));
    await ph.screenshot({ path: path.join(SHOTS, "12f2-teren-rozmery.png"), fullPage: true }); await ph.click("#fdBack"); await ph.waitForSelector(".fd-acts");
  }
  await rulerPhoto(path.join(tmp, "pravitko.jpg")); await add("size", {}, "pravitko.jpg");
  await add("sugar", { sugar: "18.5" });
  await add("circ", { circ: "155" });
  await add("note", { note: "terénní test" });
  { // ohrožení: bez hodnocení nejde uložit; zdraví 2 (dutina), rizika zůstanou předvyplněná
    await ph.click('[data-add="threat"]'); await ph.waitForSelector("#fdForm .th-f"); await ph.click("#fdSave"); await new Promise(r => setTimeout(r, 200));
    const blocked = !!(await ph.$("#fdForm .th-f"));
    await ph.click('#fdForm [name=health][value="2"]'); await ph.click('#fdForm [value="rot"]'); await ph.$eval("#fdForm [name=note]", e => { e.value = "dutina u paty"; });
    await ph.screenshot({ path: path.join(SHOTS, "12f4-teren-ohrozeni.png"), fullPage: true });
    await ph.click("#fdSave"); await ph.waitForSelector(".fd-acts", { timeout: 10000 });
    check("terén: ohrožení – prázdné nejde uložit, vyplněné ano", blocked && /zdraví 2 – střední \(dutina \/ hniloba\) · rizika 0 – nic nezpozorováno/.test(await ph.$eval("#field", e => e.innerText))); }
  check("terén: splněná potřeba zmizí hned po uložení (obvod)", !(await ph.$('[data-add="circ"] .fd-need')), String(globalThis.__circNeed));
  { // upřesnění polohy: průměr z GPS, posun proti katalogu
    await ph.setGeolocation({ latitude: tgt.lat + 0.00005, longitude: tgt.lon, accuracy: 4 });
    await ph.click('[data-add="pos"]'); await ph.waitForSelector("#fdPos"); await new Promise(r => setTimeout(r, 1200));
    const pt = await ph.evaluate(() => ({ pos: document.getElementById("fdPos").textContent, d: document.getElementById("fdPosD").textContent }));
    await ph.screenshot({ path: path.join(SHOTS, "12f3-teren-poloha.png"), fullPage: true });
    await ph.click("#fdSave"); await ph.waitForSelector(".fd-acts", { timeout: 10000 });
    check("terén: upřesnit polohu – přesnost a posun proti katalogu", /±\d+ m/.test(pt.pos) && /posun \d+ m od polohy v katalogu/.test(pt.d), JSON.stringify(pt)); }
  // strom 322 zanikl – hlášení z telefonu (s komentářem)
  await ph.click("#fdBack"); await ph.waitForSelector('[data-page="list"]'); await ph.click('[data-page="list"]');
  await ph.waitForSelector("#fdQ"); await ph.evaluate(() => { const q = document.getElementById("fdQ"); q.value = "322"; q.dispatchEvent(new Event("input")); });
  await ph.waitForSelector(`#fdList li[data-t="${T322}"]`); await ph.click(`#fdList li[data-t="${T322}"]`); await ph.waitForSelector(".fd-acts");
  await add("gone", { note: "zbyl jen pařez" });
  check("terén: zaniklý strom z telefonu se hned označí", /zaniklý/.test(await ph.$eval(".fd-card", e => e.innerText)));
  // strom 654: fotka plodů a poznámka (na počítači se fotka smaže a celý strom zahodí)
  await ph.click("#fdBack"); await ph.waitForSelector('[data-page="list"]'); await ph.click('[data-page="list"]');
  await ph.waitForSelector("#fdQ"); await ph.evaluate(() => { const q = document.getElementById("fdQ"); q.value = "654"; q.dispatchEvent(new Event("input")); });
  await ph.click("#fdVis"); await ph.waitForSelector("#fdVis.on"); await ph.waitForSelector(`#fdList li[data-t="${T654}"]`); await ph.click(`#fdList li[data-t="${T654}"]`); await ph.waitForSelector(".fd-acts");
  const vBefore = await ph.$eval(".fd-vcard", e => e.innerText).catch(() => "");
  await add("photo_fruit", {}, true); const vMsg = await ph.$eval("#toast", e => e.textContent); await add("note", { note: "zahodit celý strom" }); const vMsg2 = await ph.$eval("#toast", e => e.textContent);
  const vAfter = !!(await ph.$(".fd-vcard"));
  await ph.click("#fdBack"); await ph.waitForSelector('[data-page="list"]'); await ph.click('[data-page="list"]');
  { const kept = await ph.evaluate(() => new Promise(res => { const q = indexedDB.open("oskeruse"); q.onsuccess = () => { const g = q.result.transaction("kv").objectStore("kv").get("field.vis"); g.onsuccess = () => { q.result.close(); res(g.result); }; }; }));
    await ph.evaluate(() => { const q = document.getElementById("fdQ"); q.value = ""; q.dispatchEvent(new Event("input")); }); const n = (await ph.$$("#fdList li")).length;
    check("terén: po posledním stromu hlášení a zpět všechny stromy (filtr se vypne)", /poslední strom ze seznamu/.test(vMsg) && !/poslední/.test(vMsg2) && kept === false && n === 10, JSON.stringify({ vMsg, vMsg2, kept, n })); }
  check("terén: záznam odebere strom ze seznamu i s poznámkou, prázdný seznam přepínač schová", /zkontrolovat dutinu/.test(vBefore) && !vAfter && !(await ph.$("#fdVis")));
  await ph.waitForSelector("#fdNew"); await ph.click("#fdNew"); await ph.waitForSelector("#fdForm [name=name]");
  check("terén: nový strom bez lokality", !(await ph.$("#fdForm [name=area]")));
  for (const [d, acc] of [[0.00002, 9], [0.00004, 6], [0, 30]]) { await ph.setGeolocation({ latitude: tgt.lat + 0.0003 + d, longitude: tgt.lon, accuracy: acc }); await new Promise(r => setTimeout(r, 400)); }
  const pos = await ph.$eval("#fdPos", e => e.textContent);
  check("terén: poloha nového stromu se průběžně zpřesňuje", /z [23] měření/.test(pos) && /±\d+ m/.test(pos), pos);
  { // návrh názvu: „{katastrální území} {římské číslo}“, volný (ne mezi názvy v balíčku)
    await ph.waitForFunction(() => document.getElementById("fdTreeName").value.trim(), { timeout: 15000 }).catch(() => {});
    const sug = await ph.evaluate(() => ({ v: document.getElementById("fdTreeName").value, hint: document.getElementById("fdTreeNameHint").textContent }));
    const names = await Promise.all((await fs.readdir(path.join(DATA, "stromy"))).filter(f => f.endsWith(".json")).map(async f => JSON.parse(await fs.readFile(path.join(DATA, "stromy", f), "utf8")).short));
    const m = sug.v.match(/^(.+) ([IVXLC]+)$/);
    check("terén: nový strom – návrh názvu podle katastrálního území s volným číslem", !!m && /katastrální území podle RÚIAN|podle nejbližšího stromu/.test(sug.hint) && !names.includes(sug.v), JSON.stringify(sug));
    await ph.$eval("#fdForm [name=name]", e => { e.value = ""; });
  }
  await ph.type("#fdForm [name=name]", "Testovací strom z terénu");
  await ph.click("#fdForm button.primary"); await ph.waitForSelector(".fd-acts", { timeout: 10000 });
  check("terén: nový strom – rovnou detail s akcemi", /Testovací strom z terénu/.test(await ph.$eval(".fd-top b", e => e.textContent)));
  await add("photo_tree", {}, true);
  await ph.click("#fdBack"); await ph.waitForSelector('[data-page="sync"]'); await ph.click('[data-page="sync"]');
  await ph.waitForFunction(() => /Vše je odesláno/.test(document.querySelector(".fd-syncst")?.textContent || ""), { timeout: 20000 }).catch(() => {});
  const syncTxt = await ph.$eval("#field", e => e.innerText);
  const nOk = await ph.$$eval(".fd-st.ok", a => a.length);
  check("telegram: pozorování se odeslala sama, stránka Synchronizace ukazuje stav", /Vše je odesláno/.test(syncTxt) && nOk === 12 && /Seznam stromů aktualizován/.test(syncTxt) && !(await ph.$("#fdSend")), `${nOk} odesláno, připnutých ${TGF.S.pins.length}`);
  await ph.screenshot({ path: path.join(SHOTS, "12g-telefon-synchronizace.png"), fullPage: true });
  const plain = [...TGF.S.files.values()].some(b => { const t = Buffer.from(b).toString("latin1"); return t.includes("terénní test") || t.includes("oskeruse-balicek") || t.includes("zaznamy.json") || t.includes(String(tgt.lat).slice(0, 7)); });
  check("telegram: ve skupině jsou jen šifrovaná data", !plain);
  { const { decrypt } = await import("../src/core/tg.js"), { unzip } = await import("../src/core/zip.js"), refs = [];
    for (const f of TGF.S.files.values()) { try { for (const [n, d] of unzip((await decrypt(cfgDisk.key, f)).buffer)) if (n === "zaznamy.json") for (const r of JSON.parse(new TextDecoder().decode(d)).records) if (r.tree.of) refs.push([r.kind, r.tree.of.name, r.tree.of.lat != null]); } catch {} }
    check("terén: pozorování u nového stromu nese i jeho název a polohu", refs.length === 1 && refs[0].join() === "photo_tree,Testovací strom z terénu,true", JSON.stringify(refs)); }
  // odhlášení smaže připojení, jméno i seznam stromů
  await ph.click("#fdLogout"); await ph.waitForSelector("#cfOk"); await ph.click("#cfOk");
  await ph.waitForSelector("#fdQR", { timeout: 5000 }).catch(() => {});
  const wiped = await ph.evaluate(() => new Promise(res => { const r = indexedDB.open("oskeruse"); r.onsuccess = () => { const tx = r.result.transaction("kv"); const st = tx.objectStore("kv"); const out = {}; let n = 0; for (const k of ["field.tg", "user", "field.pack", "field.records"]) st.get(k).onsuccess = e => { out[k] = e.target.result; if (++n === 4) res(Object.values(out).every(v => v == null)); }; }; r.onerror = () => res(null); }));
  check("terén: odhlášení vše smaže a vrátí na přihlášení", !!(await ph.$("#fdQR")) && wiped === true, String(wiped));
  await ctx2.close();
  // počítač: karty stromů (pozorování podle stromu), úpravy v řádku, přiřazení, zahození, přidání do katalogu
  await page.bringToFront(); await page.waitForSelector("#tgPull", { timeout: 10000 }); await page.click("#tgPull");
  await page.waitForSelector(`#inboxWrap .in-tree[data-tid="${tgt.id}"]`, { timeout: 15000 }).catch(() => {});
  const grp = await page.$eval(`#inboxWrap .in-tree[data-tid="${tgt.id}"]`, e => ({ n: e.querySelectorAll("tr[data-rid]").length, a: e.querySelector(".in-meta")?.textContent, dot: e.querySelector(".in-th .dot")?.textContent })).catch(() => ({}));
  check("telegram: počítač vybral pozorování, karta stromu (číslo v kolečku, autor v hlavičce)", TGF.S.pins.length === 0 && grp.n === 7 && /Terénní tester/.test(grp.a || "") && grp.dot === String(tgt.inv) && (await page.$$("#inboxWrap .in-tree")).length === 4, JSON.stringify(grp));
  await page.waitForFunction(() => document.getElementById("fieldBadge").textContent === "12", { timeout: 5000 }).catch(() => {});
  { // nový strom čekající na kontrolu si balíček sám nevyžádá (telefon ho vidí i tak), ale další balíček ho uvádí – telefony ho pak neschovají
    const { packRef, decrypt, unpack } = await import("../src/core/tg.js"), d0 = TGF.S.desc; await new Promise(r => setTimeout(r, 3000)); const quiet = TGF.S.desc === d0;
    const other = await page.evaluate(() => { const t = window.oskeruse.trees.find(t => t.has && !t.archived && !t.visit && !t.st.includes("zaniklá")); window.oskeruse.hooks.setVisit([t.id], true, ""); return t.id; });
    for (let i = 0; i < 60 && TGF.S.desc === d0; i++) await new Promise(r => setTimeout(r, 250));
    const ref = packRef(TGF.S.desc), pk = JSON.parse(await unpack(await decrypt(cfgDisk.key, TGF.S.files.get(ref.file)))), cap = TGF.S.msgs.get(ref.msg)?.caption || "";
    await page.evaluate(id => window.oskeruse.hooks.setVisit([id], false), other);
    check("telegram: nový strom z terénu sám balíček neposílá, další zpráva ho uvádí i s autorem", quiet && /čekají na kontrolu: 1 \(Terénní tester\)/.test(cap), JSON.stringify({ quiet, cap }));
    check("terén: balíček uvádí nové stromy čekající na kontrolu", pk.pending?.length === 1 && !pk.trees.some(t => t.id === pk.pending[0]), JSON.stringify(pk.pending)); }
  check("terén: žádný „Neznámý strom“", !/Neznámý strom/.test(await page.$eval("#inboxWrap", e => e.innerText)));
  check("terén: počet pozorování na záložce", await page.$eval("#fieldBadge", e => e.textContent) === "12", await page.$eval("#fieldBadge", e => e.textContent));
  await new Promise(r => setTimeout(r, 1500)); // po vybrání fronty se seznam ještě jednou obnoví
  await page.$eval("#inboxWrap", e => e.scrollIntoView()); await page.screenshot({ path: path.join(SHOTS, "12h-teren-pocitac.png") });
  const rowOf = (tid, txt) => page.evaluateHandle((tid, txt) => [...document.querySelectorAll(`#inboxWrap .in-tree[data-tid="${tid}"] tr[data-rid]`)].find(tr => tr.querySelector(".in-k").textContent.includes(txt)), tid, txt).then(h => h.asElement());
  const NT = '#inboxWrap .in-tree.in-new';
  const invNext = await page.evaluate(() => String(Math.max(...window.oskeruse.trees.map(t => t.invNum || 0)) + 1));
  { const head = await page.$eval(NT, e => e.querySelector(".in-th").innerText + " | " + [...e.querySelectorAll("tr .in-k")].map(b => b.textContent).join(",")).catch(() => "");
    check("terén: nový strom – hlavička s názvem, navrženým č. a souhrnem; v řádcích jen pozorování", /🌱/.test(head) && /Testovací strom z terénu/.test(head) && /nový strom/.test(head) && head.includes("č. " + invNext) && /GPS \d/.test(head) && head.includes(`Založí strom č. ${invNext} a přidá 1 pozorování`) && !/Lokalita/.test(head) && /Fotka stromu/.test(head.split(" | ")[1] || ""), head.replace(/\s+/g, " "));
    check("terén: Přidat do katalogu a Zahodit jen u stromu", !(await page.$("#inboxWrap [data-save]")) && (await page.$$eval("#inboxWrap [data-savegroup]", a => a.length === 4 && a.every(b => b.textContent === "Přidat do katalogu"))) && (await page.$$("#inboxWrap [data-discardgroup]")).length === 4);
    check("terén: nový strom – mapka a nejbližší stromy", !!(await page.$(`${NT} .in-map.leaflet-container`)) && (await page.$eval(`${NT} .in-near`, e => e.textContent)).includes(String(tgt.inv)));
    const circ = await rowOf(tgt.id, "Obvod"), ct = circ ? await circ.evaluate(e => e.innerText) : "";
    check("terén: srovnání s katalogem a upozornění na nepravděpodobnou hodnotu", /naposledy \d+ cm/.test(ct) && /⚠/.test(ct), ct.replace(/\s+/g, " ")); }
  { // filtr: jen nové stromy
    await page.click("#inOnlyNew"); await new Promise(r => setTimeout(r, 800));
    const n = (await page.$$("#inboxWrap .in-tree")).length; await page.click("#inOnlyNew"); await new Promise(r => setTimeout(r, 800));
    check("terén: filtr jen nové stromy", n === 1 && (await page.$$("#inboxWrap .in-tree")).length === 4, `${n}`); }
  { // přiřadit nový strom k evidovanému stromu (a vrátit tlačítkem Zpět)
    await page.click(`${NT} [data-assign="${tgt.id}"]`); await new Promise(r => setTimeout(r, 1500));
    const cntT = () => page.$$eval(`#inboxWrap .in-tree[data-tid="${tgt.id}"] tr[data-rid]`, a => a.length);
    const m1 = { nt: !!(await page.$(NT)), n: await cntT(), toast: await page.$eval("#toast", e => e.className + ": " + e.textContent) };
    await page.click("#tUndo").catch(() => {}); await page.waitForSelector(NT, { timeout: 5000 }).catch(() => {});
    const m2 = { nt: !!(await page.$(NT)), n: await cntT() };
    check("terén: přiřadit nový strom k evidovanému stromu a vrátit", !m1.nt && m1.n === 8 && m2.nt && m2.n === 7, JSON.stringify({ m1, m2, err: errors.slice(-2) })); }
  { // název a č. nového stromu přímo v hlavičce
    await page.click(`${NT} [data-ed="inv"]`); await page.waitForSelector(`${NT} .in-edit input`);
    await page.$eval(`${NT} .in-edit input`, e => { e.value = "9999"; }); await page.keyboard.press("Enter"); await new Promise(r => setTimeout(r, 1200));
    const t = await page.$eval(NT, e => e.querySelector(".in-th").innerText).catch(() => "");
    await page.click(`${NT} [data-revert]`); await new Promise(r => setTimeout(r, 1200));
    check("terén: č. nového stromu se mění kliknutím, ↺ vrátí návrh", /č\. 9999/.test(t) && /Založí strom č\. 9999/.test(t) && (await page.$eval(`${NT} .in-inv`, e => e.textContent)) === "č. " + invNext, t.replace(/\s+/g, " ")); }
  { // duplicitní inv. č. nejde zadat – v Z terénu ani ve formuláři stromu
    await page.click(`${NT} [data-ed="inv"]`); await page.waitForSelector(`${NT} .in-edit input`);
    await page.$eval(`${NT} .in-edit input`, (e, v) => { e.value = v; }, String(tgt.inv)); await page.keyboard.press("Enter"); await new Promise(r => setTimeout(r, 1200));
    const msg = await page.$eval("#toast", e => e.className + ": " + e.textContent), inv = await page.$eval(`${NT} .in-inv`, e => e.textContent);
    check("terén: duplicitní inv. č. nového stromu se nepřijme", /err/.test(msg) && msg.includes(`inv. č. ${tgt.inv} už má`) && inv === "č. " + invNext, `${msg} | ${inv}`);
    await page.click("#newTree"); await page.waitForSelector(".modal [name=inv]");
    await page.$eval(".modal [name=inv]", (e, v) => { e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); }, String(tgt.inv)); await new Promise(r => setTimeout(r, 300));
    const errs = await page.$$eval("#tfMsgs li.err", a => a.map(l => l.textContent).join(" | "));
    await page.keyboard.press("Escape"); await new Promise(r => setTimeout(r, 300));
    check("katalog: nový strom s duplicitním inv. č. nejde uložit", errs.includes(`Inventární číslo ${tgt.inv} už má`), errs); }
  { // klik na název evidovaného stromu: jen detail v panelu, záložka zůstane
    await page.click(`#inboxWrap .in-tree[data-tid="${tgt.id}"] .in-name a`); await new Promise(r => setTimeout(r, 500));
    const st = await page.evaluate(() => ({ tab: window.oskeruse.tab, sel: window.oskeruse.sel }));
    check("terén: klik na strom otevře detail, nepřepne na mapu", st.tab === "vField" && st.sel === tgt.id, JSON.stringify(st)); }
  { // fotka u pozorování: změnit druh (strom → semena) a smazat (fotka plodů u 654 → pozorování zmizí)
    await page.select(`${NT} [data-phk]`, "seed"); await new Promise(r => setTimeout(r, 1500));
    const lbl = await page.$eval(`${NT} tr .in-k`, e => e.textContent).catch(() => "");
    await page.click(`#inboxWrap .in-tree[data-tid="${T654}"] [data-phdel]`); await new Promise(r => setTimeout(r, 1500));
    const n654 = await page.$$eval(`#inboxWrap .in-tree[data-tid="${T654}"] tr[data-rid]`, a => a.map(tr => tr.querySelector(".in-k").textContent).join(",")).catch(() => "?");
    check("terén: fotky u pozorování – změna druhu a smazání", /Fotka semen/.test(lbl) && n654 === "📝 Poznámka", `${lbl} | 654: ${n654}`);
    await page.click(`#inboxWrap .in-tree[data-tid="${T654}"] [data-discardgroup]`); await page.waitForSelector("#cfOk"); await page.click("#cfOk");
    await page.waitForFunction(id => !document.querySelector(`#inboxWrap .in-tree[data-tid="${id}"]`), { timeout: 10000 }, T654).catch(() => {});
    const r654 = await OPFS(page, "stromy", T654 + ".json");
    check("terén: Zahodit celý strom", !(await page.$(`#inboxWrap .in-tree[data-tid="${T654}"]`)) && !(r654.note || "").includes("zahodit celý strom")); }
  { // úprava v řádku: kliknout na hodnotu, přepsat, Enter → upraveno (přeškrtnutá původní hodnota), do katalogu zatím ne
    await (await (await rowOf(tgt.id, "Cukernatost")).$(".in-val")).click();
    await page.waitForSelector(".in-edit [name=sugar]"); await page.$eval(".in-edit [name=sugar]", e => { e.value = "19.5"; });
    await page.screenshot({ path: path.join(SHOTS, "12i-teren-uprava.png") });
    await page.keyboard.press("Enter"); await page.waitForFunction(() => !document.querySelector(".in-edit"), { timeout: 10000 }).catch(() => {});
    await new Promise(r => setTimeout(r, 600));
    const row = await rowOf(tgt.id, "Cukernatost"), t = row ? await row.evaluate(e => e.innerText) : "", old = row ? await row.evaluate(e => e.querySelector("s")?.textContent) : "";
    const cat = await OPFS(page, "stromy", tgt.id + ".json");
    check("terén: úprava v řádku – původní hodnota přeškrtnutá, do katalogu zatím ne", /19,5 °Bx/.test(t) && /18,5/.test(old || "") && /vrátit/.test(t) && !(cat.fruitObs || []).some(o => o.sugar === 19.5), t.replace(/\s+/g, " ").slice(0, 90)); }
  { // zahodit poznámku bez potvrzení, Zpět ji vrátí, pak znovu zahodit
    await (await (await rowOf(tgt.id, "Poznámka")).$("[data-discard]")).click(); await new Promise(r => setTimeout(r, 1200));
    const gone = !(await rowOf(tgt.id, "Poznámka"));
    await page.click("#tUndo"); await new Promise(r => setTimeout(r, 1200));
    const back = !!(await rowOf(tgt.id, "Poznámka"));
    await (await (await rowOf(tgt.id, "Poznámka")).$("[data-discard]")).click(); await new Promise(r => setTimeout(r, 1200));
    check("terén: zahodit pozorování a vrátit tlačítkem Zpět", gone && back && !(await rowOf(tgt.id, "Poznámka"))); }
  { // ohrožení: úprava v řádku (klik na popisky nesmí úpravu předčasně uložit)
    await (await (await rowOf(tgt.id, "Ohrožení")).$(".in-val")).click(); await page.waitForSelector(".in-edit .th-f");
    await page.evaluate(() => document.querySelector(".in-edit").scrollIntoView({ block: "center" }));
    for (const v of ['[name=ext][value="3"]', '[value="fell"]']) { const h = await page.evaluateHandle(v => document.querySelector(".in-edit " + v).closest("label").lastElementChild || document.querySelector(".in-edit " + v).closest("label"), v); await h.asElement().click(); await new Promise(r => setTimeout(r, 100)); }
    const still = !!(await page.$(".in-edit .th-f")); await page.screenshot({ path: path.join(SHOTS, "12i2-teren-ohrozeni-uprava.png") });
    await page.focus(".in-edit [name=note]"); await page.keyboard.press("Enter"); await page.waitForFunction(() => !document.querySelector(".in-edit"), { timeout: 10000 }).catch(() => {}); await new Promise(r => setTimeout(r, 600));
    const row = await rowOf(tgt.id, "Ohrožení"), t = row ? await row.evaluate(e => e.innerText) : "";
    check("terén: ohrožení – úprava při kontrole", still && /rizika 3 – vysoké \(kácení\)/.test(t), t.replace(/\s+/g, " ").slice(0, 160)); }
  { // rozměry plodů: změří se a ukážou rovnou v řádku; Nepoužít a oprava krok za krokem ještě před přidáním do katalogu
    const B = `#inboxWrap .in-tree[data-tid="${tgt.id}"] .in-fm:not([hidden])`, st = () => page.$$eval(B, a => a.map(e => ({ t: e.innerText.replace(/\s+/g, " "), n: e.querySelectorAll("polygon").length, a: e.querySelectorAll("path.fm-a").length, up: [...e.querySelectorAll("path.fm-a")].slice(1, 2).every(p => { const [k, s] = p.getAttribute("d").match(/[\d.]+ [\d.]+/g).map(q => q.split(" ").map(Number)); return Math.abs(s[1] - k[1]) > 2 * Math.abs(s[0] - k[0]); }) }))), until = f => page.waitForFunction((B, f) => new RegExp(f).test(document.querySelector(B + " .fm-res")?.textContent || ""), { timeout: 20000 }, B, f).catch(() => {});
    await until("průměr z"); const s0 = await st(); await page.$eval(B, e => e.scrollIntoView({ block: "center" })); await page.screenshot({ path: path.join(SHOTS, "12k-teren-mereni.png") });
    await page.$eval(B + " [data-inno]", b => b.click()); await until("nepoužije"); const s1 = await st(); await page.$eval(B + " .pc-act button", b => b.click()); await until("průměr z"); const s2 = await st();
    await page.$eval(B + " [data-infix]", b => b.click()); await page.waitForSelector("#mtMm", { timeout: 20000 }); const ttl = await page.$eval(".mt h3", e => e.textContent);
    await page.click('[data-mt="next"]'); await page.waitForSelector(".mt-x"); await page.click(".mt-x"); await page.click('.mt-menu [data-w="covered"]'); await page.click('[data-mt="next"]'); await page.waitForSelector(".mt-l.on"); await page.click('[data-mt="rest"]'); await page.waitForSelector(".mt-axis"); await page.click('[data-mt="rest"]'); await page.waitForSelector(".mt-sum"); await page.click('[data-mt="next"]');
    await page.waitForFunction(() => !document.querySelector(".mt"), { timeout: 10000 }).catch(() => {}); await until("opraveno"); const s3 = await st(), cat = await OPFS(page, "stromy", tgt.id + ".json");
    check("terén: rozměry plodů se změří a dají opravit přímo v řádku, do katalogu zatím nic", s0.length === 1 && s0[0].n === 5 && s0[0].a === 5 && s0[0].up && s1[0]?.a === 0 && s3[0]?.a === 4 && /2,5 × 2,7 cm průměr z 5/.test(s0[0].t) && s1[0]?.n === 0 && /nepoužije/.test(s1[0].t) && s2[0]?.n === 5 && ttl.includes(String(tgt.inv)) && s3[0]?.n === 4 && /z 4 plodů.*opraveno ručně/.test(s3[0].t) && !(cat.fruitObs || []).some(o => o.auto?.man), JSON.stringify({ s0, s1, s2, ttl, s3 })); }
  // zbytek: Přidat vše do katalogu
  await page.click("#inAddAll"); await page.waitForSelector("#cfOk");
  const addAllMsg = await page.$eval(".modal .mbody", e => e.textContent);
  await page.click("#cfOk");
  await page.waitForFunction(() => !document.querySelector("#inboxWrap .in-tree"), { timeout: 60000 }).catch(() => {});
  check("terén: Přidat vše do katalogu (souhrn v potvrzení)", /Přidat do katalogu 8 pozorování u 3 stromů, z toho založit 1 nový strom/.test(addAllMsg) && !(await page.$("#inboxWrap .in-tree")), addAllMsg);
  const r = await OPFS(page, "stromy", tgt.id + ".json");
  const fo = r.fruitObs || [], w = fo.find(x => x.weightTotal === 123), sz = fo.filter(x => x.width != null && x.author === "Terénní tester"), fph = (r.photos || []).filter(p => p.kind === "fruit" && p.author === "Terénní tester").length, fmst = (r.photos || []).filter(p => p.fm).map(p => p.fm.st).join(), su = fo.find(x => x.sugar != null && x.author === "Terénní tester"), m = (r.measurements || []).find(x => x.source === "terén");
  check("terén: pozorování uložena ke stromu (hmotnost s fotkou, rozměry z opravené fotky plodů, upravená cukernatost, obvod)", !!w && w.weightN === 10 && !!w.photo && sz.length === 1 && sz[0].sizeN === 4 && sz[0].auto?.man && sz[0].photo !== w.photo && fph === 2 && fmst === "done" && su?.sugar === 19.5 && m?.eq === 155 && (r.photos || []).some(p => p.original), JSON.stringify({ w: !!w, ph: w?.photo, sz, fph, fmst, sugar: su?.sugar, m: m?.eq }));
  { const d = await OPFS(page, "mereni", sz[0]?.photo + ".json").catch(e => ({ err: String(e) })), ph = (r.photos || []).find(p => p.id === sz[0]?.photo); check("terén: oprava měření uložená i jako trénovací data", d.photo?.id === ph?.id && d.photo?.file === ph?.file && d.photo?.w === ph?.w && d.tree === tgt.id && d.fruits.length === 5 && d.fruits.filter(f => !f.use).map(f => f.why).join() === "covered" && !JSON.stringify(ph.fm).includes("train"), JSON.stringify({ p: d.photo, err: d.err, fm: ph?.fm })); }
  { const o = (r.obs || []).find(x => x.kind === "threat"); check("terén: ohrožení uložené jako pozorování, poznámka stromu beze změny", o?.health === 2 && o.ext === 3 && o.causes.join() === "rot,fell" && o.note === "dutina u paty" && o.author === "Terénní tester" && !(r.note || "").includes("dutina u paty"), JSON.stringify(o)); }
  check("terén: upřesněná poloha z telefonu zapsána po přidání do katalogu", Math.abs(r.lat - (tgt.lat + 0.00005)) < 1e-6 && r.acc != null && r.acc <= 5, `${r.lat} ${r.acc}`);
  { const { decrypt } = await import("../src/core/tg.js"), { unzip } = await import("../src/core/zip.js"), H = b => createHash("sha1").update(b).digest("hex"), sentPh = new Set();
    for (const f of TGF.S.files.values()) { try { const z = unzip((await decrypt(cfgDisk.key, f)).buffer); for (const [n, d] of z) if (n.endsWith(".webp")) sentPh.add(H(d)); } catch (e) {} } // seznamy stromů nejsou ZIP
    const ph1 = (r.photos || []).find(p => /\.webp$/.test(p.original || "") && p.author === "Terénní tester"), get = async f => Buffer.from(await page.evaluate(async ps => { let d = await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog"); for (const n of ps.slice(0, -1)) d = await d.getDirectoryHandle(n); return [...new Uint8Array(await (await (await d.getFileHandle(ps.at(-1))).getFile()).arrayBuffer())]; }, f.split("/")));
    const full = ph1 && await get(ph1.file), th = ph1 && await get(ph1.thumb); check("terén: fotka WebP z telefonu se uloží beze změny, náhled se vytvoří", !!ph1 && sentPh.has(H(full)) && ph1.w === 640 && ph1.h === 480 && th.length > 0 && !sentPh.has(H(th)), JSON.stringify({ sent: sentPh.size, w: ph1?.w, full: full?.length, th: th?.length })); }
  check("terén: zahozená poznámka do katalogu nepřišla", !(r.note || "").includes("terénní test") && (await OPFS(page, "prichozi", "zpracovani.json").then(s => Object.values(s).some(x => x.st === "zahozeno"), () => false)));
  const newT = await page.evaluate(async () => { const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy"); for await (const e of d.values()) { const r = JSON.parse(await (await e.getFile()).text()); if (r.short === "Testovací strom z terénu") return r; } return null; });
  check("terén: nový strom založen s polohou, fotkou, navrženým inv. č. a lokalitou", !!newT && newT.lat != null && newT.inv === invNext && newT.area === tgt.area && (newT.photos || []).some(p => p.kind === "seed"), newT ? `${newT.lat}, ${newT.lon}, inv. ${newT.inv}, ${newT.area}, fotek ${(newT.photos || []).length}` : "chybí");
  check("terén: po zpracování odznak zmizí", await page.waitForFunction(() => document.getElementById("fieldBadge").textContent === "", { timeout: 5000 }).then(() => true, () => false));
  const moved = await page.evaluate(async () => { const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("prichozi"); const top = []; for await (const e of d.values()) if (e.kind === "file" && e.name.endsWith(".zip")) top.push(e.name); const z = await d.getDirectoryHandle("zpracovano"); const dn = []; for await (const e of z.values()) dn.push(e.name); return { top, dn: dn.length }; });
  check("terén: zpracované soubory se samy přesunou", moved.top.length === 0 && moved.dn > 0, JSON.stringify(moved));
  { const r = await OPFS(page, "stromy", T322 + ".json"); check("terén: zaniklý strom z telefonu po přidání do katalogu", (r.status || []).includes("zaniklá") && /zaniklý – zbyl jen pařez/.test(r.note || ""), r.note); }
  { // seznam k návštěvě: uložený záznam strom odebere, zahozený ne; Navštíveno odebere jen strom přidaný před návštěvou
    const vis = async id => (await OPFS(page, "stromy", id + ".json")).visit, v0 = { gone: await vis(T322), disc: await vis(T654) };
    await page.evaluate(id => window.oskeruse.hooks.setVisit([id], true, "podruhé"), tgt.id); const added = (await vis(tgt.id)).at;
    const send = async (name, recs) => { const z = zipFiles([{ name: "zaznamy.json", data: JSON.stringify({ app: "oskeruse-teren", version: 2, author: "T", created: new Date().toISOString(), records: recs }) }]);
      await page.evaluate(async (n, a) => { await window.oskeruse.repo.writeFile("prichozi", n, new Blob([new Uint8Array(a)])); }, name, [...z]); await page.click("#tgPull"); };
    const rec = (id, tree, at) => ({ id, kind: "visited", at, author: "T", gps: null, tree: { id: tree }, fruit: null, ripe: null, circ: null, note: null, photos: [] });
    await send("teren-t-1.zip", [rec("visitedold01", tgt.id, new Date(Date.parse(added) - 60000).toISOString()), rec("visitednew01", T654, new Date().toISOString())]);
    await page.waitForSelector(`#inboxWrap .in-tree[data-tid="${T654}"] [data-savegroup]`, { timeout: 15000 }).catch(() => {}); await new Promise(r => setTimeout(r, 500));
    const cards = await page.$$eval("#inboxWrap .in-tree", a => a.map(e => e.dataset.tid).join()), txt = await page.$eval("#inboxWrap", e => e.innerText); await page.screenshot({ path: path.join(SHOTS, "12j-teren-navstiveno.png") });
    await page.click(`#inboxWrap .in-tree[data-tid="${T654}"] [data-savegroup]`).catch(e => console.log("klik:", e.message)); await page.waitForFunction(() => !document.querySelector("#inboxWrap .in-tree"), { timeout: 15000 }).catch(e => console.log("karta zůstala:", e.message));
    for (let i = 0; i < 40 && (await vis(T654)) !== null; i++) await new Promise(r => setTimeout(r, 250)); // zápis na disk doběhne po překreslení
    check("seznam: uložený záznam strom odebere, zahozený a starší než přidání ne", v0.gone === null && v0.disc?.note === "zkontrolovat dutinu" && cards.includes(T654) && /Navštíveno/.test(txt) && (await vis(T654)) === null && (await vis(tgt.id))?.note === "podruhé", JSON.stringify({ v0, cards, txt: txt.slice(0, 200), t654: await vis(T654), t: await vis(tgt.id) })); }
  { // pozorování dorazí dřív než založení nového stromu: karta s názvem čeká, nejde přidat, po příchodu souboru do složky se sama doplní
    const { derivedId } = await import("../src/core/field.js"), pid = "cekajici0001", tid = derivedId(pid, "tree", 10), of = { name: "Čekající strom I", lat: tgt.lat + 0.01, lon: tgt.lon };
    const base = (id, kind, tree, x = {}) => ({ id, kind, at: new Date().toISOString(), author: "T", gps: null, tree, fruit: null, ripe: null, circ: null, note: null, photos: [], ...x });
    const put = async (name, r) => { const z = zipFiles([{ name: "zaznamy.json", data: JSON.stringify({ app: "oskeruse-teren", version: 2, author: "T", created: new Date().toISOString(), records: [r] }) }]);
      await page.evaluate(async (n, a) => { await window.oskeruse.repo.writeFile("prichozi", n, new Blob([new Uint8Array(a)])); window.dispatchEvent(new Event("focus")); }, name, [...z]); };
    const sel = `#inboxWrap .in-tree[data-tid="${tid}"]`, card = () => page.$eval(sel, e => ({ txt: e.innerText, add: !!e.querySelector("[data-savegroup]"), rows: e.querySelectorAll("tr[data-rid]").length, all: !!document.getElementById("inAddAll") })).catch(() => null);
    await put("teren-t-cek-2.zip", base("cekajici0002", "circ", { id: tid, of }, { circ: "95" })); await page.waitForSelector(sel, { timeout: 15000 }).catch(() => {}); const a = await card(); await page.screenshot({ path: path.join(SHOTS, "12k-teren-ceka.png") });
    await put("teren-t-cek-1.zip", base(pid, "newtree", { new: { ...of, acc: 5 } })); await page.waitForSelector(sel + ".in-new", { timeout: 15000 }).catch(() => {}); const b = await card();
    check("terén: pozorování bez dosud nedoručeného nového stromu čeká pod jeho názvem a pak se samo doplní", !!a && /Čekající strom I/.test(a.txt) && /ještě nedorazil/.test(a.txt) && !a.add && !a.all && !!b && b.add && b.rows === 1 && !/nedorazil|Neznámý/.test(b.txt), JSON.stringify({ a, b })); }
  // smazat strom úplně (i s fotkami)
  if (newT) {
    await page.evaluate(id => window.oskeruse.hooks.editTree(window.oskeruse.byId[id]), newT.id);
    await page.waitForSelector("#tfDel", { timeout: 5000 }); await page.click("#tfDel"); await page.waitForSelector("#cfOk"); await page.click("#cfOk");
    await new Promise(r => setTimeout(r, 1500));
    const gone = await page.evaluate(async id => { const k = await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog");
      const f = await (await k.getDirectoryHandle("stromy")).getFileHandle(id + ".json").then(() => true, () => false);
      const ph = await (await k.getDirectoryHandle("foto")).getDirectoryHandle(id).then(() => true, () => false);
      return { f, ph, inApp: !!window.oskeruse.byId[id] }; }, newT.id);
    check("katalog: strom lze smazat úplně i s fotkami", !gone.f && !gone.ph && !gone.inApp, JSON.stringify(gone));
  }
}

check("nabídka aktualizace skrytá i na konci", await page.$eval("#upd", e => getComputedStyle(e).display === "none"));
console.log(errors.length ? "Chyby v konzoli:\n  " + errors.join("\n  ") : "Žádné chyby v konzoli.");
check("bez chyb JavaScriptu", errors.length === 0);
console.log(`\n${ok} v pořádku, ${fail} selhalo`);
await browser.close(); srv.close();
process.exit(fail ? 1 : 0);
