// Service worker: aplikace (kód, styly, ikony) se uloží pro běh bez internetu.
// Data katalogu sem nepatří – ta jsou ve složce na disku. Prohlížené mapové dlaždice (Esri) se ukládají zvlášť,
// aby mapa v terénu fungovala i bez signálu (nejvýš TILE_MAX dlaždic, nejstarší se vyřazují).
const VERSION = "__VERSION__";
const CACHE = "oskeruse-" + VERSION;
// Terénní aplikace (teren/) se ukládá vždy, katalog jen tam, kde se používá: telefon by jinak s každou verzí zbytečně stahoval i celý katalog
// s modely pro měření plodů. Použití katalogu = je právě otevřený, nebo už tu otevřený byl (značka v mezipaměti USED, přežije aktualizaci).
const FIELD = __FIELD__, CATALOG = __CATALOG__, USED = "osk-katalog";
const ROOT = new URL("./", self.location).pathname, isCatalog = url => [ROOT, ROOT + "index.html"].includes(new URL(url).pathname);
const catalogUsed = async () => await caches.has(USED) || (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).some(w => isCatalog(w.url));
async function addCatalog() { const c = await caches.open(CACHE); await caches.open(USED); if (!await c.match("app.js")) await c.addAll(CATALOG); }
self.addEventListener("install", e => e.waitUntil((async () => { await (await caches.open(CACHE)).addAll(FIELD); if (await catalogUsed()) await addCatalog(); })()));
self.addEventListener("activate", e => e.waitUntil((async () => {
  if (await catalogUsed()) await addCatalog().catch(() => {}); // katalog otevřený až po instalaci této verze; bez signálu se doplní při příštím otevření
  for (const k of await caches.keys()) if (k.startsWith("oskeruse-") && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("message", e => { if (e.data === "skipWaiting") self.skipWaiting(); });
const TILES = "osk-dlazdice", TILE_MAX = 6000; let tilePuts = 0;
async function tile(req) {
  const c = await caches.open(TILES), hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok && r.type !== "opaque") {
    await c.put(req, r.clone());
    if (++tilePuts % 200 === 0) { const ks = await c.keys(); for (const k of ks.slice(0, Math.max(0, ks.length - TILE_MAX))) await c.delete(k); }
  }
  return r;
}
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method === "GET" && u.hostname === "server.arcgisonline.com" && u.pathname.includes("/tile/")) return e.respondWith(tile(e.request));
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  // teren bez lomítka → teren/ (jinak by stránka načetla app.js katalogu)
  if (e.request.mode === "navigate" && /\/teren$/.test(u.pathname)) return e.respondWith(Response.redirect(u.origin + u.pathname + "/" + u.search + u.hash, 301));
  if (e.request.mode === "navigate" && isCatalog(u)) e.waitUntil(addCatalog().catch(() => {}));
  e.respondWith(caches.open(CACHE).then(async c => {
    const nav = e.request.mode === "navigate" ? (/\/teren(\/|$)/.test(u.pathname) ? "teren/index.html" : "index.html") : null;
    const hit = await c.match(e.request, { ignoreSearch: true }) || (nav ? await c.match(nav) : null);
    return hit || fetch(e.request);
  }));
});
