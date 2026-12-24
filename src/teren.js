// Terénní aplikace pro telefon – vlastní adresa teren/ a vlastní manifest, takže se instaluje zvlášť od katalogu.
// Před spuštěním: na počítači upozornění (aplikace je pro telefon), v telefonu v prohlížeči výzva k instalaci –
// nainstalovaná aplikace se otevírá z plochy, funguje bez signálu a na iPhonu má vlastní data (oddělená od Safari).
import "leaflet/dist/leaflet.css";
import "./app.css";
import { $ } from "./ui/util.js";
import { kv } from "./core/idb.js";
import { parseInvite } from "./core/tg.js";
import { startField } from "./ui/field.js";
import { registerSW } from "./ui/swreg.js";

let installEvt = null; // Android/Chrome: nabídka instalace, kterou lze vyvolat tlačítkem
addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; const b = $("gInstall"); if (b) b.hidden = false; });
addEventListener("appinstalled", () => { installEvt = null; const c = $("gBody"); if (c) c.innerHTML = `<p><b>Hotovo.</b> Aplikaci <b>Oskeruše terén</b> teď otevřete z plochy telefonu (tuhle stránku můžete zavřít).</p>`; });

const ua = navigator.userAgent;
const iOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const android = /Android/i.test(ua);
const mobile = !!(navigator.userAgentData?.mobile || iOS || android || /Mobi|Tablet|Silk|Kindle/i.test(ua));
const installed = () => matchMedia("(display-mode: standalone)").matches || matchMedia("(display-mode: fullscreen)").matches || navigator.standalone === true;
const SKIP = "osk.teren.pokracovat";
const skipped = () => { try { return sessionStorage.getItem(SKIP) === "1"; } catch (e) { return false; } };
const skip = () => { try { sessionStorage.setItem(SKIP, "1"); } catch (e) {} go(); };
const go = () => startField();
const top = `<div class="fd-top"><b>Oskeruše · terén</b></div>`;

function desktopWarning() {
  $("field").innerHTML = `${top}<div class="fd-card fd-gate"><p><b>Terénní aplikace je určená pro telefon.</b></p>
    <p>Otevřete tuhle adresu v telefonu (Android nebo iPhone) a nainstalujte si ji. Na počítači pracujte s katalogem – záznamy z telefonů najdete v záložce <b>Z terénu</b>.</p>
    <a class="btn primary fd-btn" href="../">Otevřít katalog</a><button class="fd-link" id="gSkip">Přesto pokračovat na počítači</button></div>`;
  $("gSkip").addEventListener("click", skip);
}
function installPrompt() {
  const how = iOS
    ? `<ol class="fd-steps"><li>V <b>Safari</b> klepněte na <b>Sdílet</b> <svg class="fd-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M7 8l5-5 5 5M6 11H5v10h14V11h-1"/></svg> (čtverec se šipkou nahoru – dole nebo vedle adresy).</li>
        <li>Vyberte <b>Přidat na plochu</b> a potvrďte <b>Přidat</b>.</li>
        <li>Otevřete <b>Oskeruše terén</b> z plochy a tam se připojte k týmu.</li></ol>
       <p class="muted" style="font-size:12.5px">Aplikace z plochy má na iPhonu vlastní data – záznamy pořízené tady v Safari v ní nebudou.</p>`
    : `<button class="btn primary fd-btn" id="gInstall"${installEvt ? "" : " hidden"}>Nainstalovat aplikaci</button>
       <p id="gManual">${installEvt ? "Nebo v" : "V"} menu prohlížeče <b>⋮</b> zvolte <b>Nainstalovat aplikaci</b> (případně <b>Přidat na plochu</b>) a pak ji otevřete z plochy.</p>`;
  $("field").innerHTML = `${top}<div class="fd-card fd-gate"><p><b>Nejdřív si aplikaci nainstalujte</b></p>
    <div id="gBody"><p>Nainstalovaná aplikace se otevírá z plochy jako každá jiná, funguje i bez signálu a záznamy v ní bezpečně zůstanou.</p>${how}</div>
    <button class="fd-link" id="gSkip">Pokračovat bez instalace</button></div>`;
  $("gSkip").addEventListener("click", skip);
  $("gInstall")?.addEventListener("click", async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice.catch(() => {}); });
}

async function main() {
  document.body.classList.add("field-mode"); document.documentElement.classList.add("field-mode");
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  registerSW("../sw.js");
  if (installed() || skipped()) return go();
  if (!mobile) return desktopWarning();
  // pozvánka z QR kódu otevřená v prohlížeči: uložit hned (Android sdílí data prohlížeče s nainstalovanou aplikací)
  const inv = /pripojit=([^&]+)/.exec(location.hash);
  if (inv) { try { await kv.set("field.tg", parseInvite(decodeURIComponent(inv[1]))); } catch (e) {} }
  installPrompt();
}
main();
