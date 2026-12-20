// End-to-end test ve skutečném Chrome (headless): data katalogu se zkopírují do OPFS
// (stejné rozhraní FileSystemDirectoryHandle jako u složky vybrané uživatelem) a aplikace nad nimi běží.
//   node test/e2e.mjs [složka s daty] [složka pro snímky]
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import puppeteer from "puppeteer-core";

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
const srv = http.createServer(async (req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p === "/__seed") { res.writeHead(200, { "content-type": "text/html" }); res.end("<!doctype html><title>seed</title>"); return; }
  if (p === "/__list") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify((await walk(DATA)).filter(f => /^(oskeruse\.json$|analyza-okoli\.json$|ke-kontrole\.json$|stromy\/|sady\/|foto\/)/.test(f)))); return; }
  if (p.startsWith("/__data/") && NOCLIM.has(p.slice(8))) { res.writeHead(200, { "content-type": "application/json" }); res.end(NOCLIM.get(p.slice(8))); return; }
  const f = p.startsWith("/__data/") ? path.join(DATA, p.slice(8)) : path.join(DIST, p === "/" ? "index.html" : p);
  try { const b = await fs.readFile(f); res.writeHead(200, { "content-type": types[path.extname(f)] || "application/octet-stream" }); res.end(b); } catch { res.writeHead(404).end(); }
}).listen(+(process.env.PORT || 0));
const BASE = `http://localhost:${srv.address().port}`;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, userDataDir: process.env.CHROME_PROFILE || undefined, args: ["--window-size=1440,960", "--no-first-run", "--no-default-browser-check"], defaultViewport: { width: 1440, height: 960 } });
const page = await browser.newPage();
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
      await w.write(await (await fetch("/__data/" + f.split("/").map(encodeURIComponent).join("/"))).blob()); await w.close();
    }
  }));
  return Math.round(performance.now() - t0);
});
console.log(`data zkopírována do OPFS za ${seedMs} ms`);
await page.evaluateOnNewDocument(() => {
  window.__oskeruseFolder = navigator.storage.getDirectory().then(r => r.getDirectoryHandle("katalog"));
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
const nFiles = (await fs.readdir(path.join(DATA, "stromy"))).filter(f => f.endsWith(".json")).length;
check("první načtení katalogu", nTrees === nFiles, `${nTrees} stromů za ${cold} ms`);
await new Promise(r => setTimeout(r, 1500)); await shot("01-mapa");

// 3) opětovné načtení z mezipaměti
t0 = Date.now();
await page.reload();
await page.waitForFunction(() => document.querySelectorAll("#list li[data-id]").length > 100 && document.getElementById("welcome").hidden, { timeout: 30000 });
const warm = Date.now() - t0;
await page.waitForFunction(() => /\d\d:\d\d/.test(document.getElementById("syncSt").textContent), { timeout: 30000 });
const warmFull = Date.now() - t0;
check("bez falešné nabídky aktualizace", await page.$eval("#upd", e => getComputedStyle(e).display === "none"));
check("načtení z mezipaměti", warm < cold || warm < 1500, `zobrazeno za ${warm} ms, kontrola složky hotova za ${warmFull} ms`);

// 4) detail stromu s fotkami
await page.type("#q", "ohnivka"); await new Promise(r => setTimeout(r, 300));
await page.click("#list li[data-id]"); await page.waitForSelector("#detail .gal img[src^='blob:']", { timeout: 10000 });
const nImgs = await page.$$eval("#detail .gal img", a => a.length);
const ohnivka = (await Promise.all((await fs.readdir(path.join(DATA, "stromy"))).filter(f => f.endsWith(".json")).map(async f => JSON.parse(await fs.readFile(path.join(DATA, "stromy", f), "utf8"))))).find(r => r.inv == 22);
const nExp = ohnivka.photos.filter(p => !p.deleted).length;
check("fotky v detailu", nImgs === nExp, `${nImgs} z ${nExp} náhledů`);
await new Promise(r => setTimeout(r, 1200)); await shot("02-detail");
await page.evaluate(() => document.querySelector("#detail .gal button").click()); await page.waitForSelector("#lb.on #lbImg[src^='blob:']");
await new Promise(r => setTimeout(r, 300)); await shot("03-lightbox");
await page.keyboard.press("Escape");

// 5) přidání měření → zápis do souboru
const selId = await page.evaluate(() => location.hash.split("=")[1]);
await page.$eval("#measForm", f => f.closest("details").open = true);
await page.$eval("#measForm [name=text]", e => e.value = "119; 40+30, výmladky 12");
await page.click("#measForm button");
await page.waitForFunction(() => [...document.querySelectorAll("#detail .meas td.num")].some(td => td.textContent.includes("119; 40+30")), { timeout: 10000 });
const disk = await page.evaluate(async id => JSON.parse(await (await (await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy")).getFileHandle(id + ".json")).getFile()).text()), selId);
check("měření uloženo do souboru", disk.measurements.some(m => m.author === "Testér" && JSON.stringify(m.members) === "[[119],[40,30]]" && JSON.stringify(m.stems) === "[119]" && m.eq === 119 && JSON.stringify(m.sprouts) === "[12]") && disk.updatedBy === "Testér");

// 6) změna zvenku (jako ze Syncthingu) → aplikace ji načte
await page.evaluate(async id => {
  const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy");
  const f = await d.getFileHandle(id + ".json"); const r = JSON.parse(await (await f.getFile()).text());
  r.note = "ZMĚNA ZVENKU"; r._ts.note = "2099-01-01T00:00:00.000Z";
  const w = await f.createWritable(); await w.write(JSON.stringify(r)); await w.close();
}, selId);
await page.evaluate(() => window.dispatchEvent(new Event("focus")));
await page.waitForFunction(() => document.querySelector("#detail .note")?.textContent.includes("ZMĚNA ZVENKU"), { timeout: 10000 }).catch(() => {});
check("změna souboru zvenku se projeví", await page.evaluate(() => !!document.querySelector("#detail .note")?.textContent.includes("ZMĚNA ZVENKU")));

// 7) konfliktní kopie od Syncthingu → sloučení
await page.evaluate(async id => {
  const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy");
  const r = JSON.parse(await (await (await d.getFileHandle(id + ".json")).getFile()).text());
  r.ripening = "KONFLIKT IX."; r._ts.ripening = "2099-02-01T00:00:00.000Z"; r.note = "starší poznámka"; r._ts.note = "2000-01-01T00:00:00.000Z";
  const w = await (await d.getFileHandle(id + ".sync-conflict-20261121-101500-ABCDEFG.json", { create: true })).createWritable(); await w.write(JSON.stringify(r)); await w.close();
}, selId);
await page.evaluate(() => window.dispatchEvent(new Event("focus")));
await page.waitForFunction(() => document.querySelector("#detail")?.textContent.includes("KONFLIKT IX."), { timeout: 10000 }).catch(() => {});
const after = await page.evaluate(async id => {
  const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy");
  const names = []; for await (const e of d.values()) if (e.name.startsWith(id)) names.push(e.name);
  const r = JSON.parse(await (await (await d.getFileHandle(id + ".json")).getFile()).text());
  return { names, ripening: r.ripening, note: r.note };
}, selId);
check("konflikt sloučen", after.names.length === 1 && after.ripening === "KONFLIKT IX." && after.note === "ZMĚNA ZVENKU", JSON.stringify(after));

// 8) sady
await page.click('.tab[data-v="vOrch"]'); await page.waitForSelector("#plan .pos");
const nPos = await page.$$eval("#plan .pos", a => a.length);
check("plán sadu", nPos === 39, `${nPos} pozic`);
await new Promise(r => setTimeout(r, 500)); await shot("04-sad");
check("plán sadu jen k prohlížení", !(await page.$("#oEditPlan")) && !(await page.$("#plan .addpos")));

// 9) mapa se sadem
await page.click("#oMap"); await new Promise(r => setTimeout(r, 1500)); await shot("06-mapa-sad");

// 10) nový strom
await page.click("#newTree"); await page.waitForSelector("#tf");
await page.type("#tf [name=short]", "Testovací strom");
await page.type("#tf [name=area]", "Testov");
await page.type("#tf [name=gps]", "50.5272,14.0109");
await page.type("#tf [name=habitat]", "LVP");
await page.select("#tf [name=ripeFrom]", "29"); await page.select("#tf [name=ripeTo]", "30");
await page.type("#tf [name=ripening]", "padá dlouho");
await new Promise(r => setTimeout(r, 200));
const dupWarn = await page.$eval("#tfMsgs", e => e.textContent);
check("upozornění na blízký strom", dupWarn.includes("Do 30 m"), dupWarn.slice(0, 80));
await shot("07-novy-strom");
const sAll0 = await page.$eval("#sAll", e => +e.textContent);
await page.click("#tfSave");
await page.waitForFunction(() => document.querySelector("#detail h2")?.textContent === "Testovací strom", { timeout: 10000 }).catch(() => {});
check("nový strom založen", await page.$eval("#sAll", e => +e.textContent) === sAll0 + 1);
const newDisk = await page.evaluate(async () => { const id = location.hash.split("=")[1]; return JSON.parse(await (await (await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy")).getFileHandle(decodeURIComponent(id) + ".json")).getFile()).text()); });
check("formulář: typ, polykormon a zrání uloženy", newDisk.habitat === "LV" && newDisk.poly === true && newDisk.ripening === "padá dlouho" && newDisk.ripe && newDisk.ripe.from === 29 && newDisk.ripe.to === 30, JSON.stringify({ h: newDisk.habitat, p: newDisk.poly, r: newDisk.ripening, z: newDisk.ripe }));
check("detail: doba zrání", (await page.$eval("#detail", d => d.textContent)).includes("kon. IX. – zač. X."));

// 11) tabulka, přehled, kontrola dat
await page.click('.tab[data-v="vTbl"]'); await new Promise(r => setTimeout(r, 400)); await shot("08-tabulka");
check("tabulka (jen viditelné řádky)", (await page.$$eval("#tbl tbody tr[data-id]", a => a.length)) < 200);
await page.click('.tab[data-v="vOver"]'); await new Promise(r => setTimeout(r, 400)); await shot("09-prehled");
await page.evaluate(() => { const b = document.getElementById("fReset"); if (!b.disabled) b.click(); });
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
await page.select("#fArea", "Skalky"); await page.$eval("#fArea", e => e.dispatchEvent(new Event("change"))); await new Promise(r => setTimeout(r, 300));
check("poznatky: reagují na filtr", (await page.$eval("#insNote", e => e.textContent)).includes("vybraných filtrem"));
await page.click("#fReset");
// pozorování plodů: přidání přes formulář v detailu stromu
await page.type("#q", "V dolíku"); await new Promise(r => setTimeout(r, 400));
await page.click("#list li[data-id]"); await page.waitForSelector("#fobsForm", { timeout: 10000 });
check("formuláře pro přidání jsou sbalené", await page.$$eval("details.addf", d => d.length >= 2 && d.every(x => !x.open)));
const fobs0 = await page.$$eval("#fobsForm", f => f[0].closest("section").querySelectorAll("tr").length);
await page.$eval("#fobsForm", f => f.closest("details").open = true);
await page.$eval("#fobsForm [name=weightTotal]", e => e.value = "123"); await page.$eval("#fobsForm [name=weightN]", e => e.value = "10");
await page.$eval("#fobsForm [name=sugar]", e => e.value = "19.5"); await page.$eval("#fobsForm [name=width]", e => e.value = "2.5"); await page.$eval("#fobsForm [name=length]", e => e.value = "2.9");
await page.click("#fobsForm button"); await page.waitForFunction(n => document.querySelector("#fobsForm")?.closest("section").querySelectorAll("tr").length === n + 1, { timeout: 10000 }, fobs0).catch(() => {});
const fobsTxt = await page.$eval("#fobsForm", f => f.closest("section").textContent);
check("pozorování plodů přidáno", fobsTxt.includes("12,3 g") && fobsTxt.includes("2,5 × 2,9 cm") && fobsTxt.includes("19,5 °Bx"), `${fobs0} → ${fobsTxt.length} znaků`);
await shot("10a-plody-pozorovani");
check("detail: porovnání let", await page.$$eval("#detail .yrs svg circle", a => a.length) >= 2 && /mediánem|mediánu/.test(await page.$eval("#detail", d => d.querySelector(".yrs")?.textContent || "")));
check("plody v kostce v detailu", await page.$eval("#detail", d => !!d.querySelector(".fcard") && /Změřeno/.test(d.querySelector(".fcard").textContent) && d.querySelectorAll(".fcard .fstrip button").length > 0));
await page.$eval("#q", e => { e.value = ""; e.dispatchEvent(new Event("input")); });
await page.click('.tab[data-v="vCheck"]'); await page.waitForSelector("#reviewWrap .rv-item", { timeout: 10000 }).catch(() => {}); await new Promise(r => setTimeout(r, 800)); await shot("10-kontrola");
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

// 12) terénní režim: balíček → telefon (záznam s fotkou, nový strom) → soubor → zpracování na počítači
{
  await new Promise(r => setTimeout(r, 3500)); // balíček se zapisuje se zpožděním
  const packTxt = await page.evaluate(async () => { try { return await (await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getFileHandle("teren-balicek.json")).getFile()).text(); } catch (e) { return null; } });
  const pack = packTxt && JSON.parse(packTxt);
  check("terén: balíček stromů ve složce", !!pack && pack.trees.length > 500, pack ? pack.trees.length + " stromů" : "chybí");
  if (pack) {
    const tmp = await fs.mkdtemp(path.join((await import("node:os")).tmpdir(), "osk-field-"));
    await fs.writeFile(path.join(tmp, "teren-balicek.json"), packTxt);
    const { execFileSync } = await import("node:child_process");
    execFileSync("magick", ["-size", "640x480", "gradient:orange-red", path.join(tmp, "plody.jpg")]);
    const tgt = pack.trees.find(t => t.inv === "320") || pack.trees[0];
    const ctx = browser.defaultBrowserContext(); await ctx.overridePermissions(BASE, ["geolocation"]);
    const ph = await browser.newPage(); ph.on("pageerror", e => errors.push("pageerror (telefon): " + e.message));
    await ph.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await ph.setGeolocation({ latitude: tgt.lat + 0.0001, longitude: tgt.lon, accuracy: 8 });
    await ph.goto(BASE + "/?teren", { waitUntil: "networkidle0" });
    await ph.waitForSelector("#fdPack", { timeout: 10000 });
    await (await ph.$("#fdPack")).uploadFile(path.join(tmp, "teren-balicek.json"));
    await ph.waitForSelector("#fdList li", { timeout: 10000 });
    await ph.$eval("#fdName", e => { e.value = "Terénní tester"; e.dispatchEvent(new Event("change")); });
    await new Promise(r => setTimeout(r, 1500));
    await ph.screenshot({ path: path.join(SHOTS, "12a-teren-uvod.png") });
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
    await ph.evaluate(() => { const q = document.getElementById("fdQ"); q.value = ""; q.dispatchEvent(new Event("input")); window.scrollTo(0, 0); }); await new Promise(r => setTimeout(r, 300));
    const near = await ph.$eval("#fdList li", li => li.dataset.t);
    check("terén: nejbližší strom podle GPS", near === tgt.id, near);
    await ph.click('[data-mode="map"]'); await ph.waitForSelector("#fdMap .leaflet-interactive", { timeout: 10000 });
    const nMark = await ph.$$eval("#fdMap path.leaflet-interactive", e => e.length);
    check("terén: mapa ukazuje stromy z balíčku", nMark === pack.trees.length, `${nMark}/${pack.trees.length}`);
    await ph.type("#fdQ", String(tgt.inv)); await new Promise(r => setTimeout(r, 600));
    await ph.screenshot({ path: path.join(SHOTS, "12a2-teren-mapa.png") });
    const one = await ph.$$("#fdMap path.leaflet-interactive"); await one[0].click();
    await ph.waitForSelector(".leaflet-popup [data-open]", { timeout: 5000 }); await ph.click(".leaflet-popup [data-open]");
    await ph.waitForSelector("#fdForm"); const ttl = await ph.$eval(".fd-top b", e => e.textContent);
    check("terén: z mapy se otevře záznam stromu", ttl.startsWith(String(tgt.inv)), ttl);
    await ph.click("#fdBack"); await ph.waitForSelector('[data-mode="list"]'); await ph.click('[data-mode="list"]'); await ph.waitForSelector("#fdList li");
    await ph.evaluate(() => { const q = document.getElementById("fdQ"); q.value = ""; q.dispatchEvent(new Event("input")); }); await new Promise(r => setTimeout(r, 300));
    await ph.click(`#fdList li[data-t="${tgt.id}"]`); await ph.waitForSelector("#fdForm");
    await (await ph.$("#fdGal")).uploadFile(path.join(tmp, "plody.jpg"));
    await ph.waitForSelector("#fdPh img", { timeout: 10000 });
    for (const [n, v] of [["weightTotal", "123"], ["width", "2.8"], ["length", "3.1"], ["sugar", "18.5"], ["circ", "155"], ["note", "terénní test"]]) await ph.$eval(`#fdForm [name=${n}]`, (e, v) => { e.value = v; }, v);
    await ph.select("#fdForm [name=ripeFrom]", "28"); await ph.select("#fdForm [name=ripeTo]", "29");
    await ph.screenshot({ path: path.join(SHOTS, "12b-teren-zaznam.png"), fullPage: true });
    await ph.click("#fdForm button.primary"); await ph.waitForSelector("#fdSend", { timeout: 10000 });
    await ph.click("#fdNew"); await ph.waitForSelector("#fdForm [name=name]");
    await ph.type("#fdForm [name=name]", "Testovací strom z terénu"); await ph.type("#fdForm [name=area]", "Testov");
    await ph.click("#fdForm button.primary"); await ph.waitForSelector("#fdSend:not([disabled])", { timeout: 10000 });
    await ph.evaluate(() => { window.__fieldOut = null; window.__fieldSend = async f => { const b = new Uint8Array(await f.arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); window.__fieldOut = { name: f.name, b64: btoa(s) }; }; });
    await ph.click("#fdSend"); await ph.waitForFunction(() => window.__fieldOut, { timeout: 15000 });
    const out = await ph.evaluate(() => window.__fieldOut); await ph.close();
    const zipPath = path.join(tmp, out.name); await fs.writeFile(zipPath, Buffer.from(out.b64, "base64"));
    check("terén: soubor záznamů vytvořen", /^teren-terenni-tester-.*\.zip$/.test(out.name), out.name);
    // počítač: načíst soubor, uložit vše
    await page.bringToFront(); await page.click('.tab[data-v="vCheck"]'); await page.waitForSelector("#inPick", { timeout: 10000 });
    await (await page.$("#inPick")).uploadFile(zipPath);
    await page.waitForSelector("#inboxWrap [data-all]", { timeout: 10000 });
    await page.$eval("#inboxWrap", e => e.scrollIntoView()); await page.screenshot({ path: path.join(SHOTS, "12c-z-terenu.png") });
    await page.click("#inboxWrap [data-all]");
    await page.waitForFunction(() => !document.querySelector("#inboxWrap [data-all]") && document.querySelectorAll("#inboxWrap .in-tag").length >= 2, { timeout: 30000 }).catch(() => {});
    const disk = await page.evaluate(async id => { const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy"); const r = JSON.parse(await (await (await d.getFileHandle(id + ".json")).getFile()).text());
      const all = []; for await (const e of d.values()) all.push(e.name); return { r, n: all.length }; }, tgt.id);
    const o = (disk.r.fruitObs || []).find(x => x.weightTotal === 123), m = (disk.r.measurements || []).find(x => x.source === "terén"), p = (disk.r.photos || []).find(x => x.original && /^foto\//.test(x.original));
    check("terén: záznam uložen ke stromu", !!o && o.sugar === 18.5 && o.width === 2.8 && !!o.photo && !!m && m.eq === 155 && !!p && disk.r.ripe && disk.r.ripe.from === 28, JSON.stringify({ obs: !!o, m: m && m.eq, photo: !!p, ripe: disk.r.ripe }));
    const newT = await page.evaluate(async () => { const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("stromy"); for await (const e of d.values()) { const r = JSON.parse(await (await e.getFile()).text()); if (r.short === "Testovací strom z terénu") return r; } return null; });
    check("terén: nový strom založen s polohou", !!newT && newT.lat != null && newT.area === "Testov", newT ? `${newT.lat}, ${newT.lon}` : "chybí");
    // druhé zpracování téhož souboru nic nezdvojí
    await (await page.$("#inPick")).uploadFile(zipPath); await new Promise(r => setTimeout(r, 1500));
    check("terén: opakované zpracování nic nezdvojí", !(await page.$("#inboxWrap [data-all]")));
    await page.click("#inboxWrap [data-done]"); await new Promise(r => setTimeout(r, 1500));
    const moved = await page.evaluate(async () => { const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("katalog")).getDirectoryHandle("prichozi"); const top = [], done = []; for await (const e of d.values()) (e.kind === "file" ? top : done).push(e.name); const z = await d.getDirectoryHandle("zpracovano"); const dn = []; for await (const e of z.values()) dn.push(e.name); return { top, dn }; });
    check("terén: zpracovaný soubor přesunut", moved.top.length === 0 && moved.dn.length === 1, JSON.stringify(moved));
  }
}

check("nabídka aktualizace skrytá i na konci", await page.$eval("#upd", e => getComputedStyle(e).display === "none"));
console.log(errors.length ? "Chyby v konzoli:\n  " + errors.join("\n  ") : "Žádné chyby v konzoli.");
check("bez chyb JavaScriptu", errors.length === 0);
console.log(`\n${ok} v pořádku, ${fail} selhalo`);
await browser.close(); srv.close();
process.exit(fail ? 1 : 0);
