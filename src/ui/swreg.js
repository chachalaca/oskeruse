// Service worker (offline běh a aktualizace) – společné pro katalog i terénní aplikaci (teren/).
import { $ } from "./util.js";
export function registerSW(url = "sw.js") {
  if (!("serviceWorker" in navigator) || !/^https?:$/.test(location.protocol)) return;
  navigator.serviceWorker.register(url).then(reg => {
    const ask = w => { $("upd").hidden = false; $("updBtn").onclick = () => w.postMessage("skipWaiting"); };
    if (reg.waiting && navigator.serviceWorker.controller) ask(reg.waiting);
    reg.addEventListener("updatefound", () => { const w = reg.installing; w && w.addEventListener("statechange", () => { if (w.state === "installed" && navigator.serviceWorker.controller) ask(w); }); });
    setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
  }).catch(e => console.warn("SW", e));
  // znovu načíst jen při aktualizaci (ne při prvním nainstalování service workeru)
  const hadController = !!navigator.serviceWorker.controller; let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
}
