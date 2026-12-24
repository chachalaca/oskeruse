// Service worker: aplikace (kód, styly, ikony) se uloží pro běh bez internetu.
// Data katalogu sem nepatří – ta jsou ve složce na disku. Prohlížené mapové dlaždice (Esri) se ukládají zvlášť,
// aby mapa v terénu fungovala i bez signálu (nejvýš TILE_MAX dlaždic, nejstarší se vyřazují).
const VERSION = "__VERSION__";
const CACHE = "oskeruse-" + VERSION;
const FILES = __FILES__;
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("oskeruse-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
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
  e.respondWith(caches.open(CACHE).then(async c => {
    const nav = e.request.mode === "navigate" ? (/\/teren(\/|$)/.test(u.pathname) ? "teren/index.html" : "index.html") : null;
    const hit = await c.match(e.request, { ignoreSearch: true }) || (nav ? await c.match(nav) : null);
    return hit || fetch(e.request);
  }));
});
