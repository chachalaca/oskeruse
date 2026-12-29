// Počítač (záložka Z terénu): výměna dat s telefony přes Telegram (core/tg.js) a zpracování záznamů z terénu.
// Balíček stromů se po změně katalogu pošle do skupiny; záznamy z telefonů (teren-*.zip) se z fronty ve skupině
// uloží do prichozi/ v katalogu. Zpracovat může kdokoli – id všech vzniklých položek jsou odvozená z id záznamu,
// takže opakované nebo souběžné zpracování nic nezdvojí. Zpracovaný soubor se přesune do prichozi/zpracovano/.
import { measureBlob, fmNote, dimsOf, dimsText, outlineSvg, axesOf, axisOf, axisNote, leftNote, sha1Of, HINT } from "./measure.js";
import { autoOf, VERSION } from "../core/fruit-measure.js";
import { SURE } from "../core/stalk-model.js";
import { TRAIN_DIR, trainFile } from "../core/fruit-training.js";
import { app, $, esc, toast, confirmBox, plural, modal, ramp, R_OBV, OBV_MAX, NODATA, txtOn, obvStr } from "./util.js";
import L from "leaflet";
import { visitDone, emptyTree, live, parseCirc, fruitObsFrom, treeObsFrom, PHOTO_KINDS, hav, longName, nextFreeName } from "../core/model.js";
import { ripeLabel } from "../core/fruit.js";
import { unzip } from "../core/zip.js";
import { threatObsFrom, threatOf, LEVELS, staleText } from "../core/threat.js";
import { threatFields, readThreat } from "./threatform.js";
import { tripPoints } from "../core/visits.js";
import { buildPack, derivedId, recordSummary, OBS, obsKind, obsValue, sizesFrom, sizesText, parseSizes, INBOX_DIR, DONE_DIR, orphanInfo } from "../core/field.js";
import { processImage } from "./photos.js";
import { Tg, TG_FILE, inviteCode, findGroups, newKey, digest, packDelay, PACK_WAIT } from "../core/tg.js";
import { packCaption, packChanges, packVerdict } from "../core/changes.js";
import { logSend } from "./history.js";
import qrcode from "qrcode-generator";

/* ---------- balíček pro telefony ---------- */
const packCmp = p => JSON.stringify({ ...p, created: undefined, upto: undefined });
// po změně katalogu (s odstupem, ať se úpravy nasbírají) – do skupiny jen tehdy, když se balíček opravdu liší; remote = změny přišly ze složky
export function schedulePack(remote = false) { if (app.repo && !app.readOnly) scheduleTgPack(remote); }
export function resetInbox() { clearTimeout(tgPackTimer); tgPackTimer = null; tgPackSince = 0; tgPackMine = false; loaded.clear(); tgState = { at: null, err: null, warn: [] }; tgPullT = 0; tgPackFirst = true; }

/* ---------- Telegram: telefony posílají záznamy a stahují balíček přes soukromou skupinu ---------- */
// Nastavení (token bota, skupina, šifrovací klíč) je v katalogu – telegram.json, sdílí ho všechny počítače.
let tgState = { at: null, err: null, warn: [] }, tgPullT = 0, tgBusy = false, tgPackTimer = null;
async function tgConf() { if (!app.repo) return null; const c = await app.repo.readAux(TG_FILE); return c && c.token && c.chat && c.key ? c : null; }
const tgClient = c => new Tg(c, { onMigrate: async cfg => { if (!app.readOnly) await app.repo.writeAux(TG_FILE, cfg); } });
// Úpravy se nasbírají (packDelay v tg.js); změny odjinud posílá počítač, kde vznikly, tady se jen později ověří. Kdo okno zavře dřív,
// tomu změny pošle jiný otevřený počítač, nebo se pošlou při dalším otevření. Bez připojení se to zkouší znovu po minutě.
let tgPackFirst = true, tgPackSince = 0, tgPackMine = false, tgPackP = null, tgPackAgain = false; // mine = čeká vlastní úprava
const packWait = o => packDelay({ ...o, since: tgPackSince, now: Date.now() }, { ...PACK_WAIT, ...window.__packWait }); // __packWait: kratší odklady v testech
function setPackTimer(ms) { clearTimeout(tgPackTimer); tgPackTimer = setTimeout(publishTgPack, ms); }
function scheduleTgPack(remote = false) {
  const first = tgPackFirst; tgPackFirst = false; if (first) return setPackTimer(packWait({ first })); // první načtení katalogu
  if (remote) { if (!tgPackTimer) setPackTimer(packWait({ remote }) * (1 + Math.random() * .3)); return; } // počítače neověřují všechny naráz
  if (!tgPackMine) { tgPackMine = true; tgPackSince = Date.now(); }
  setPackTimer(packWait({ hidden: document.visibilityState === "hidden" }));
}
document.addEventListener("visibilitychange", () => { if (tgPackTimer && tgPackMine) setPackTimer(packWait({ hidden: document.visibilityState === "hidden" })); });
// najednou běží jen jedno odeslání; změna během něj spustí další
async function publishTgPack() {
  clearTimeout(tgPackTimer); tgPackTimer = null; tgPackSince = 0; tgPackMine = false;
  if (tgPackP) { tgPackAgain = true; return tgPackP; }
  tgPackP = publishOnce(); try { await tgPackP; } finally { tgPackP = null; }
  if (tgPackAgain) { tgPackAgain = false; return publishTgPack(); }
}
async function publishOnce() {
  try {
    const cfg = await tgConf(); if (!cfg || app.readOnly) return;
    // nejdřív vybrat frontu, ať balíček zná i právě odeslané nové stromy (telefony je pak neschovají)
    await pullTelegram(true);
    const created = new Date().toISOString(), p = { ...buildPack(app.trees, tripPoints(app.trees)), pending: null }, { wait, known } = await pendingNewTrees(); p.pending = [...wait.keys()].sort();
    const out = async () => ({ json: JSON.stringify({ ...p, created }), hash: await digest(packCmp(p)) }), one = await out(); let sent = null, stale = false;
    const ok = await tgClient(cfg).publishPack(one.json, one.hash, async (old, had) => {
      // čekající nový strom, o kterém tenhle počítač ještě neví (soubor z terénu sem nedorazil), se nesmí z balíčku ztratit
      p.pending = [...new Set([...wait.keys(), ...(old?.pending || []).filter(id => !known.has(id))])].sort();
      const ch = old ? packChanges(app.trees, p, old) : null, fresh = p.pending.filter(id => !old?.pending?.includes(id)), v = packVerdict(p, old, ch);
      stale = v === "stale"; if (v !== "send") return null;
      const text = packCaption(p.trees.length, ch, { first: !had, waiting: fresh.map(id => wait.get(id)) });
      sent = { at: created, by: app.user || null, text, changes: ch ? ch.list.flatMap(c => c.at.map(at => [c.id, at])) : [] };
      return { text, ...await out() };
    });
    if (stale) schedulePack(true); // ověří se, až dorazí změny ze složky
    if (ok && sent) await logSend({ ...sent, at: new Date().toISOString() }).catch(e => console.warn("deník balíčků", e));
    if (tgState.err?.startsWith("balíček")) tgState.err = null;
  } catch (e) { console.warn("Telegram – balíček", e); if (!e.offline) tgState.err = "balíček: " + e.message; else if (!tgPackTimer) tgPackTimer = setTimeout(publishTgPack, 60000); }
}
// nové stromy z terénu, které čekají na kontrolu (v balíčku pro telefony – ať je tam pořád vidí)
async function pendingNewTrees() {
  const { items, state } = await loadAll();
  const known = new Set([...Object.keys(app.byId), ...[...items.values()].filter(it => it.r.tree.new).map(it => treeIdOf(it.r)), ...Object.keys(state).map(id => derivedId(id, "tree", 10))]);
  const wait = new Map([...items.values()].filter(it => it.r.tree.new && isOpen(it, state) && !app.byId[treeIdOf(it.r)]).map(it => [treeIdOf(it.r), it.r.author || ""])); // id → kdo ho založil
  return { wait, known };
}
// vybere frontu záznamů z Telegramu do prichozi/ (samo nejvýš jednou za 2 minuty, tlačítkem hned)
// Souběžné vybírání (tlačítko během samočinného): tlačítko počká na probíhající a pak vybere znovu.
let tgPullP = null;
export async function pullTelegram(force = false) {
  if (!app.repo || app.readOnly) return 0;
  if (tgBusy) { if (!force) return 0; const n = await tgPullP.catch(() => 0); return n + await pullTelegram(true); }
  if (!force && Date.now() - tgPullT < 2 * 60000) return 0;
  return (tgPullP = pullOnce());
}
async function pullOnce() {
  const cfg = await tgConf(); if (!cfg) return 0;
  tgBusy = true; tgPullT = Date.now();
  try {
    const have = new Set([...await app.repo.listDir(INBOX_DIR), ...await app.repo.listDir(`${INBOX_DIR}/${DONE_DIR}`)]);
    const r = await tgClient(cfg).pullQueue(async (name, bytes) => { if (!have.has(name)) { await app.repo.writeFile(INBOX_DIR, name, new Blob([bytes])); have.add(name); } }, bytes => parse(bytes.buffer));
    tgState = { at: new Date(), err: null, warn: [...r.bad, ...(r.foreign ? ["Ve skupině týmu v Telegramu je připnutá jiná zpráva – odepněte ji, jinak se další záznamy nenačtou."] : [])] };
    if (r.bad.length) toast("Záznamy z telefonů: " + esc(r.bad.join("; ")), "err");
    if (r.got) { if (app.tab === "vField") renderInbox($("inboxWrap")); app.hooks.inboxChanged?.(); }
    return r.got;
  } catch (e) { tgState = { ...tgState, err: e.message }; return 0; }
  finally { tgBusy = false; }
}
// horní řádek záložky: připojení telefonů (bez technických podrobností – ty jsou jen v nastavení)
async function renderTg(box) {
  const cfg = await tgConf(), ro = app.readOnly; if (!box.isConnected) return;
  if (!cfg) {
    box.innerHTML = ro ? "" : `<div class="tg-box">Propojení s telefony zatím není nastavené. <button class="btn sm" id="tgSetup">Nastavit…</button></div>`;
    box.querySelector("#tgSetup")?.addEventListener("click", () => tgSetup(box));
    return;
  }
  if (!cfg.proxy) {
    box.innerHTML = `<div class="tg-box"><div class="err">⚠ Chybí adresa pro stahování souborů – bez ní telefony nestáhnou balíček a záznamy z telefonů se nenačtou.</div>
      ${ro ? "" : `<div class="in-acts"><input id="tgProxy" placeholder="https://….workers.dev" style="flex:1;min-width:260px;font-family:monospace;padding:4px 8px"><button class="btn sm primary" id="tgProxySave">Uložit</button></div>
      <p class="muted" style="font-size:12px;margin:4px 0 0">Cloudflare Worker s kódem z <code>tools/telegram-proxy.js</code> (zdarma). Po uložení připojte telefony znovu novým QR kódem.</p>`}</div>`;
    box.querySelector("#tgProxySave")?.addEventListener("click", async () => {
      const p = box.querySelector("#tgProxy").value.trim().replace(/\/+$/, "");
      if (!/^https:\/\/\S+$/.test(p)) return toast("Adresa musí začínat https://", "err");
      await app.repo.writeAux(TG_FILE, { ...cfg, proxy: p }); toast("Uloženo. Teď připojte telefony novým QR kódem."); renderInbox($("inboxWrap")); publishTgPack();
    });
    return;
  }
  box.innerHTML = `<div class="in-acts"><button class="btn primary" id="tgInvite">📱 Nastavit aplikaci v telefonu…</button>
    <span class="muted" style="font-size:12.5px">návod krok za krokem: stažení, instalace a připojení (Android i iPhone)</span></div>`;
  box.querySelector("#tgInvite").addEventListener("click", () => tgInvite(cfg));
}
// tlačítko Aktualizovat a stav u seznamu záznamů
async function renderPull(row) {
  const cfg = await tgConf(); if (!row.isConnected) return;
  if (!cfg || app.readOnly) { row.innerHTML = ""; return; }
  const t = d => d.toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" });
  row.innerHTML = `<div class="in-acts"><button class="btn sm" id="tgPull">Aktualizovat</button><span class="muted">${tgState.at ? "zkontrolováno v " + t(tgState.at) : "zatím nezkontrolováno"}</span></div>
    ${tgState.err ? `<div class="err">⚠ ${esc(tgState.err)}</div>` : ""}${tgState.warn.map(w => `<div class="err">⚠ ${esc(w)}</div>`).join("")}`;
  row.querySelector("#tgPull").addEventListener("click", async e => {
    e.target.disabled = true; const n = await pullTelegram(true); publishTgPack();
    toast(tgState.err ? esc(tgState.err) : n ? `Nové záznamy z telefonů: ${plural(n, "soubor", "soubory", "souborů")}.` : "Nic nového.", tgState.err ? "err" : "");
    renderInbox($("inboxWrap"));
  });
}
// průvodce pro telefon: otevřít aplikaci → nainstalovat → připojit (QR kód s pozvánkou) → hotovo
function tgInvite(cfg) {
  const http = /^https?:/.test(location.protocol), appUrl = http ? new URL("teren/", location.href.split(/[?#]/)[0]).href : null;
  // kód je osobní: nese i jméno, které se v telefonu zapisuje ke každému záznamu
  let who = app.user || "";
  const code = () => inviteCode({ ...cfg, user: who }), link = () => appUrl ? appUrl + "#pripojit=" + code() : code();
  const local = http && /^(localhost|127\.|\[::1\])/.test(location.hostname);
  const qrOf = (text, alt, ec = "M") => { const q = qrcode(0, ec); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 5, margin: 10, scalable: true, alt }); };
  // krok 1: jen adresa aplikace (bez klíče – lze ukázat komukoli); krok 3: pozvánka s klíčem k datům
  const qrApp = appUrl ? qrOf(appUrl, "QR kód s adresou aplikace") : "", qrInvite = () => qrOf(link(), "QR kód pro připojení k týmu", "L");
  const cols = (a, i) => `<div class="tg-cols"><div><h4>Android</h4>${a}</div><div><h4>iPhone</h4>${i}</div></div>`;
  const STEPS = [
    ["Otevřít", `<div class="tg-split">${qrApp ? `<div class="tg-qr">${qrApp}</div>` : ""}<div>
        <p><b>Namiřte fotoaparát telefonu na kód</b> a klepněte na odkaz, který se ukáže. Otevře se terénní aplikace Oskeruše.</p>
        ${appUrl ? `<p>Nebo do prohlížeče v telefonu napište adresu:<br><a class="tg-url" href="${esc(appUrl)}" target="_blank" rel="noopener">${esc(appUrl)}</a> <button class="btn sm" id="tgCopyUrl">Zkopírovat</button></p>` : ""}
        ${local ? `<p class="err">⚠ Katalog je otevřený z adresy ${esc(location.host)}, kterou telefon neotevře. Použijte zveřejněnou adresu aplikace.</p>` : ""}
        ${cols(`<p>Otevírejte v <b>Chrome</b>.</p>`, `<p>Otevírejte v <b>Safari</b> – jen z něj jde aplikace přidat na plochu.</p>`)}</div></div>`],
    ["Nainstalovat", `<p>Aplikace se při prvním otevření sama ozve s výzvou <b>„Nejdřív si aplikaci nainstalujte“</b>.</p>
      ${cols(`<ol><li>Klepněte na <b>Nainstalovat aplikaci</b>. Když tlačítko chybí: menu <b>⋮</b> (vpravo nahoře) → <b>Nainstalovat aplikaci</b> nebo <b>Přidat na plochu</b>.</li>
          <li>Potvrďte <b>Instalovat</b>.</li><li>Na ploše se objeví <b>Oskeruše terén</b> – otevřete ji odtud.</li></ol>`,
        `<ol><li>Klepněte na <b>Sdílet</b> (čtverec se šipkou nahoru – dole uprostřed nebo vedle adresy).</li>
          <li>Posuňte nabídku a vyberte <b>Přidat na plochu</b>, pak <b>Přidat</b>.</li><li>Otevřete <b>Oskeruše terén</b> z plochy (ne v Safari).</li></ol>`)}`],
    ["Připojit", () => `<div class="tg-split"><div class="tg-qr tg-qr-key"><span id="tgQrKey">${qrInvite()}</span><span>🔑 kód s klíčem k datům – jen pro tým</span></div><div>
        <label class="tg-who">Jméno toho, kdo bude s telefonem zapisovat<input id="tgWho" value="${esc(who)}" placeholder="např. Jana Nováková" autocomplete="off"></label>
        <p>V nainstalované aplikaci klepněte na <b>📷 Vyfotit QR kód</b> a vyfoťte tento kód. Telefon se přihlásí pod tímto jménem (zapisuje se ke každému záznamu) a začne stahovat seznam stromů.</p>
        ${cols(`<p>Kód lze načíst i fotoaparátem telefonu – otevře aplikaci rovnou připojenou.</p>`,
          `<p>Kód fotografujte až v aplikaci z plochy – ta nevidí data ze Safari.</p>`)}
        <details><summary class="muted">Kód nejde vyfotit? Pošlete ho zprávou</summary>
          <p class="muted" style="font-size:12.5px">V aplikaci: Vložit kód pozvánky ze zprávy.</p><textarea readonly rows="3" class="tg-code">${esc(code())}</textarea>
          <button class="btn sm" id="tgCopy">Zkopírovat kód</button></details></div></div>`],
    ["Hotovo", `<p>✓ Telefon si sám stahuje <b>balíček stromů</b> (seznam, mapa, nejbližší stromy podle GPS) a funguje i bez signálu.</p>
      <p>Záznamy (fotky, plody, zrání, obvod, nové stromy) se odešlou automaticky a objeví se tady v seznamu <b>Záznamy z telefonů</b>.</p>
      <p class="muted" style="font-size:12.5px">QR kód obsahuje klíč k datům (i k polohám stromů) – ukazujte ho jen lidem z týmu.</p>`],
  ];
  let step = 0;
  const m = modal(`<div class="mhead"><h3>Aplikace v telefonu</h3><button class="btn icon" data-close title="Zavřít">✕</button></div>
    <div class="tg-nav" id="tgNav"></div><div class="mbody" id="tgStep"></div>
    <div class="mfoot"><button class="btn left" id="tgBack">‹ Zpět</button><button class="btn primary" id="tgNext">Další ›</button><button class="btn primary" id="tgDone" data-close>Hotovo</button></div>`, { wide: true });
  const $m = q => m.el.querySelector(q);
  const show = i => {
    step = i;
    $m("#tgNav").innerHTML = STEPS.map(([t], k) => `<button class="${k === i ? "on" : k < i ? "done" : ""}" data-k="${k}"><b>${k + 1}</b> ${t}</button>`).join("");
    $m("#tgStep").innerHTML = typeof STEPS[i][1] === "function" ? STEPS[i][1]() : STEPS[i][1];
    $m("#tgWho")?.addEventListener("input", e => { who = e.target.value.trim(); $m("#tgQrKey").innerHTML = qrInvite(); const c = $m(".tg-code"); if (c) c.value = code(); });
    $m("#tgBack").style.visibility = i ? "visible" : "hidden"; $m("#tgNext").hidden = i === STEPS.length - 1; $m("#tgDone").hidden = i !== STEPS.length - 1;
    $m("#tgNav").querySelectorAll("[data-k]").forEach(b => b.addEventListener("click", () => show(+b.dataset.k)));
    const copy = (sel, txt, msg) => $m(sel)?.addEventListener("click", async () => { try { await navigator.clipboard.writeText(txt); toast(msg); } catch (e) { toast("Kopírování se nepodařilo – označte text a zkopírujte ho ručně.", "err"); } });
    copy("#tgCopyUrl", appUrl || "", "Adresa zkopírována."); $m("#tgCopy")?.addEventListener("click", async () => { try { await navigator.clipboard.writeText(code()); toast("Kód zkopírován."); } catch (e) { toast("Kopírování se nepodařilo – označte text a zkopírujte ho ručně.", "err"); } });
  };
  $m("#tgBack").addEventListener("click", () => show(Math.max(0, step - 1)));
  $m("#tgNext").addEventListener("click", () => show(Math.min(STEPS.length - 1, step + 1)));
  show(0);
}
function tgSetup(box) {
  const m = modal(`<div class="mhead"><h3>Nastavit Telegram</h3><button class="btn icon" data-close title="Zavřít">✕</button></div>
    <div class="mbody"><ol class="tg-steps">
      <li>V Telegramu napište <b>@BotFather</b>, pošlete <code>/newbot</code>, zvolte jméno (např. „Oskeruše terén“) a uživatelské jméno končící na „bot“. BotFather pošle <b>token</b>.</li>
      <li>Založte novou skupinu (např. „Oskeruše – terén“), přidejte do ní bota a nastavte ho jako <b>správce</b> – stačí práva <i>připínat zprávy</i>, <i>měnit informace o skupině</i> a <i>mazat zprávy</i>.</li>
      <li>Napište do skupiny libovolnou zprávu.</li>
      <li>Prohlížeč neumí stahovat soubory přímo z Telegramu – vytvořte zdarma na <b>dash.cloudflare.com</b> → Workers &amp; Pages Worker s kódem z <code>tools/telegram-proxy.js</code> (BOT_ID = číslo před dvojtečkou v tokenu) a vložte jeho adresu.</li></ol>
      <label>Token bota<input id="tgTok" placeholder="123456789:AA…" autocomplete="off" spellcheck="false" style="width:100%;font-family:monospace"></label>
      <label>Adresa pro stahování (Cloudflare Worker)<input id="tgProxy" placeholder="https://….workers.dev" autocomplete="off" spellcheck="false" style="width:100%;font-family:monospace"></label>
      <div id="tgFound" style="margin-top:8px"></div></div>
    <div class="mfoot"><button class="btn" data-close>Zrušit</button><button class="btn" id="tgFind">Najít skupinu</button><button class="btn primary" id="tgSave" disabled>Uložit</button></div>`, { wide: true });
  const $m = s => m.el.querySelector(s); let found = null;
  $m("#tgFind").addEventListener("click", async () => {
    const token = $m("#tgTok").value.trim(); $m("#tgFound").innerHTML = `<p class="muted">Hledám…</p>`;
    try {
      found = await findGroups(token); found.token = token;
      $m("#tgFound").innerHTML = found.chats.length ? `<p>Bot <b>@${esc(found.bot.username)}</b> je ve skupině:</p>${found.chats.map((c, i) => `<label class="fd-inline"><input type="radio" name="tgChat" value="${i}"${i ? "" : " checked"}> ${esc(c.title)}</label>`).join("<br>")}`
        : `<p class="err">Bot <b>@${esc(found.bot.username)}</b> zatím o žádné skupině neví. Přidejte ho do skupiny, napište tam zprávu a zkuste to znovu.</p>`;
      $m("#tgSave").disabled = !found.chats.length;
    } catch (e) { $m("#tgFound").innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  });
  $m("#tgSave").addEventListener("click", async () => {
    const c = found.chats[+(m.el.querySelector("[name=tgChat]:checked")?.value || 0)];
    const proxy = $m("#tgProxy").value.trim().replace(/\/+$/, "");
    if (!/^https:\/\/\S+$/.test(proxy)) { toast("Vyplňte adresu pro stahování (https://….workers.dev).", "err"); return; }
    const cfg = { token: found.token, chat: c.id, title: c.title, key: newKey(), proxy, created: new Date().toISOString(), by: app.user || null };
    try {
      const miss = await tgClient(cfg).missingRights();
      if (miss.length && !await confirmBox(`Bot ve skupině nemá tato práva: <b>${esc(miss.join(", "))}</b>. Bez nich telefony nemohou odesílat. Uložit přesto (práva doplníte v Telegramu)?`, "Uložit")) return;
      await app.repo.writeAux(TG_FILE, cfg); m.close(); toast("Telegram nastaven. Teď připojte telefony QR kódem.");
      publishTgPack(); renderInbox($("inboxWrap")); tgInvite(cfg);
    } catch (e) { toast(esc(e.message), "err"); }
  });
}

/* ---------- záznamy z terénu ---------- */
const loaded = new Map(); // název → { buf, src: "složka" }
const parse = buf => { const files = unzip(buf); const j = JSON.parse(new TextDecoder().decode(files.get("zaznamy.json") || new Uint8Array())); if (j.app !== "oskeruse-teren") throw new Error("není to soubor záznamů z terénu"); return { doc: j, files }; };
const treeIdOf = r => r.tree.id || derivedId(r.id, "tree", 10);
export function isApplied(r) {
  const t = app.byId[treeIdOf(r)]; if (!t) return false;
  const rec = t.rec, ids = new Set([...live(rec.photos).map(p => p.id), ...live(rec.fruitObs).map(o => o.id), ...live(rec.measurements).map(m => m.id), ...live(rec.obs).map(o => o.id)]);
  const mine = [...r.photos.map((p, i) => derivedId(r.id, "ph" + i)), r.fruit ? derivedId(r.id, "obs") : null, r.circ ? derivedId(r.id, "m") : null, obsKind(r) === "nofruit" ? derivedId(r.id, "nof") : null, r.threat ? derivedId(r.id, "thr") : null].filter(Boolean);
  if (mine.length) return mine.every(id => ids.has(id));
  if (obsKind(r) === "visited") return !(rec.visit && visitDone(rec.visit.at, r.at));
  if (obsKind(r) === "pos") return !!(r.pos && rec.lat === r.pos.lat && rec.lon === r.pos.lon);
  return r.tree.new ? true : !!(r.note && (rec.note || "").includes(r.note)) || !!(r.ripe && rec.ripe && rec.ripe.src === "terén:" + r.id);
}
/* ---------- rozměry plodů z fotek z telefonu ----------
   Fotka se změří hned, jak se záznam zobrazí, a výsledek je vidět v řádku. Ruční rozhodnutí čeká se záznamem (zpracovani.json) u fotky:
   photos[i].fm = { st: "done", auto, train (trénovací data jako text) } po opravě krok za krokem, { st: "no" } = k měření nepoužít. */
const fileBlob = (p, data) => processImage(new File([data], p.file, { type: /\.webp$/.test(p.file) ? "image/webp" : "image/jpeg" }), { keepWebp: true }); // stejná podoba, v jaké se fotka uloží do katalogu
const isFruit = p => (p.kind || "fruit") === "fruit", fmCache = new Map();
// → { ok, why, W, H, auto, lines } | { none: true } (fotka bez pravítka, která kvůli rozměrům nevznikla)
function measured(r, p, files) {
  const key = r.id + "|" + p.file, must = obsKind(r) === "size";
  if (!fmCache.has(key)) fmCache.set(key, (async () => { try { const m = await measureBlob((await fileBlob(p, files.get(p.file))).display.blob); return { ok: m.ok, why: m.why, ruler: m.ruler, W: m.W, H: m.H, ...(m.ok ? { auto: autoOf(m), lines: m.fruits.map(f => f.line), axes: axesOf(m.fruits), left: m.left } : {}) }; } catch (e) { console.error(e); return { ok: false, why: "fotku nejde přečíst", ruler: false }; } })());
  return fmCache.get(key).then(m => m.ok || must || m.ruler ? m : { none: true });
}
// opravené měření → totéž pro zobrazení
const corrected = p => { let d = null; try { d = JSON.parse(p.fm.train); } catch (e) {} const F = d ? d.fruits.filter(f => f.use && f.line) : []; return { ok: true, man: true, auto: p.fm.auto, W: d?.photo.w, H: d?.photo.h, lines: F.map(f => f.line), axes: F.filter(f => f.axis != null).map(f => axisOf(f.line, f.axis, f.axisBy !== "user" && !f.axisSeen && f.axisConf < SURE)) }; };

// seen(p) = byl změřený výsledek fotky vidět? Jen takové rozměry se uloží rovnou, ostatní počkají na potvrzení v Kontrole dat.
async function applyRecord(r, files, seen = () => false) {
  const tid = treeIdOf(r), date = r.at.slice(0, 10), who = r.author || app.user || null;
  if (r.tree.new && !app.byId[tid]) {
    const n = r.tree.new;
    await app.repo.create("tree", { ...emptyTree(tid), inv: n.inv ?? null, name: longName(n.name), short: n.name, area: n.area || "", lat: n.lat, lon: n.lon, acc: n.acc, note: `Založeno v terénu ${date}${who ? " (" + who + ")" : ""}.` }, app.user, r.author);
    await app.repo.scan(); app.hooks.dataChanged?.(new Set([tid]));
  }
  if (!app.byId[tid] && !app.repo.get("tree", tid)) throw new Error("strom v katalogu není (byl smazán?)");
  // fotky: WebP z telefonu se uloží, jak je, JPEG (iPhone) se převede na WebP; náhled se vytvoří vždy
  const newPhotos = [], dims = new Map(), train = []; // dims: id fotky → změřené plody
  for (const [i, p] of r.photos.entries()) {
    const pid = derivedId(r.id, "ph" + i), data = files.get(p.file); if (!data) continue;
    const pr = await fileBlob(p, data);
    await app.repo.writePhoto(tid, pid + ".webp", pr.display.blob); await app.repo.writePhoto(tid, pid + ".t.webp", pr.thumb.blob);
    let fm = null; // rozměry plodů z fotky s pravítkem
    if (isFruit(p) && p.fm?.st === "no") fm = { v: VERSION, st: "no" };
    else if (isFruit(p)) {
      const m = p.fm?.st === "done" ? { ok: true, auto: p.fm.auto } : await measured(r, p, files);
      if (!m.none) fm = !m.ok ? { v: VERSION, st: "bad", why: m.why } : { v: VERSION, st: p.fm?.st === "done" || seen(p) ? "done" : "ok" };
      if (fm?.st === "done") dims.set(pid, m.auto);
      if (p.fm?.train) try { const d = JSON.parse(p.fm.train); if (d.photo.w === pr.display.w && d.photo.h === pr.display.h) train.push([pid, { ...d, photo: { ...d.photo, id: pid, file: `foto/${tid}/${pid}.webp`, sha1: await sha1Of(pr.display.blob) }, tree: tid }]); } catch (e) { console.error(e); }
    }
    newPhotos.push({ ...(fm ? { fm } : {}), id: pid, kind: p.kind || "fruit", file: `foto/${tid}/${pid}.webp`, thumb: `foto/${tid}/${pid}.t.webp`, caption: r.note || null, date: p.date || date,
      w: pr.display.w, h: pr.display.h, author: who, gps: p.gps || (r.gps ? { lat: r.gps.lat, lon: r.gps.lon } : null), original: p.file });
  }
  await app.repo.update("tree", tid, rec => {
    const patch = {}, has = (arr, id) => live(arr).some(x => x.id === id);
    if (rec.visit && visitDone(rec.visit.at, r.at)) patch.visit = null; // každý záznam z návštěvy strom odebere ze seznamu
    const ph = newPhotos.filter(p => !has(rec.photos, p.id)); if (ph.length) patch.photos = [...live(rec.photos), ...ph];
    if (r.fruit) { const id = derivedId(r.id, "obs"); if (!has(rec.fruitObs, id)) { const firstFruit = newPhotos.find(p => p.kind === "fruit");
      const typed = r.fruit.width != null || r.fruit.length != null || r.fruit.sizes, a = typed && firstFruit && dims.get(firstFruit.id); if (a) dims.delete(firstFruit.id); // starší verze v telefonu: změřené rozměry nahradí zapsané ručně
      const o = fruitObsFrom({ ...r.fruit, ...(r.fruit.sizes ? sizesFrom(r.fruit.sizes) : {}), ...(a ? dimsOf(a) : {}), date, author: who, note: r.note, photo: firstFruit ? firstFruit.id : null }, id); if (o) patch.fruitObs = [...live(rec.fruitObs), o]; } }
    for (const p of newPhotos) if (dims.has(p.id) && !live(patch.fruitObs || rec.fruitObs).some(o => o.photo === p.id && o.auto)) { const o = fruitObsFrom({ date: String(p.date).slice(0, 10), author: who, photo: p.id, ...dimsOf(dims.get(p.id)) }, derivedId(p.id, "fm")); patch.fruitObs = [...live(patch.fruitObs || rec.fruitObs).filter(x => x.id !== o.id), o]; }
    if (r.circ) { const id = derivedId(r.id, "m"), pc = parseCirc(r.circ); if (pc && pc.eq && !has(rec.measurements, id)) patch.measurements = [...live(rec.measurements), { id, year: +date.slice(0, 4), text: r.circ, ...pc, author: who, source: "terén", date, ...(newPhotos[0] ? { photo: newPhotos[0].id } : {}) }]; }
    if (r.ripe) patch.ripe = { from: r.ripe.from, to: r.ripe.to, src: "terén:" + r.id };
    if (obsKind(r) === "pos" && r.pos && r.pos.lat != null) { patch.lat = r.pos.lat; patch.lon = r.pos.lon; patch.acc = r.pos.acc ?? null; }
    if (obsKind(r) === "nofruit") { const id = derivedId(r.id, "nof"); if (!has(rec.obs, id)) patch.obs = [...live(rec.obs), treeObsFrom({ kind: "nofruit", date, author: who, note: r.note, photo: newPhotos[0]?.id }, id)]; }
    else if (obsKind(r) === "threat") { const id = derivedId(r.id, "thr"), o = threatObsFrom({ ...r.threat, date, author: who, note: r.note, photo: newPhotos[0]?.id }, id); if (o && !has(rec.obs, id)) patch.obs = [...live(rec.obs), o]; }
    else if (obsKind(r) === "gone") { // strom zanikl: stav + poznámka s datem a autorem
      if (!(rec.status || []).includes("zaniklá")) patch.status = [...(rec.status || []), "zaniklá"];
      const line = `${date}${who ? " " + who : ""}: zaniklý${r.note ? " – " + r.note : ""}`; if (!(rec.note || "").includes(line)) patch.note = [rec.note, line].filter(Boolean).join(" | ");
    } else if (r.note && !r.fruit && !r.photos.length && !(rec.note || "").includes(r.note)) patch.note = [rec.note, `${date}${who ? " " + who : ""}: ${r.note}`].filter(Boolean).join(" | ");
    return patch;
  }, app.user, r.author);
  for (const [pid, d] of train) try { await app.repo.writeFile(TRAIN_DIR, trainFile(pid), new Blob([JSON.stringify(d) + "\n"])); } catch (e) { console.error(e); toast("Rozměry jsou uložené, ale podrobnosti opravy (obrysy) se uložit nepodařilo.", "err"); }
  return newPhotos.filter(p => p.fm?.st === "done").length; // u kolika fotek se uložily i rozměry
}

// Stav zpracování jednotlivých záznamů (sdílí všechny počítače přes Syncthing):
// id → { st: "uloženo" | "zahozeno" | "upraveno", by, at, rec? } – u „upraveno“ je rec upravená verze, která čeká na přidání.
// Uložené se poznají i podle katalogu (isApplied), ale upravený nebo zahozený záznam jen odsud.
const STATE_FILE = "zpracovani.json";
async function readState() { try { return JSON.parse(await (await app.repo.readFile(INBOX_DIR, STATE_FILE)).text()) || {}; } catch (e) { return {}; } }
// entries: id → stav, nebo null = vrátit (záznam zase čeká v původní podobě)
async function setStates(entries) {
  const cur = await readState();
  for (const [id, v] of Object.entries(entries)) if (v) cur[id] = v; else delete cur[id];
  await app.repo.writeFile(INBOX_DIR, STATE_FILE, new Blob([JSON.stringify(cur, null, 1)]));
}
async function markState(ids, st, rec) {
  const cur = await readState(), at = new Date().toISOString();
  for (const id of ids) cur[id] = { st, by: app.user || null, at, ...(rec ? { rec } : {}) };
  await app.repo.writeFile(INBOX_DIR, STATE_FILE, new Blob([JSON.stringify(cur, null, 1)]));
}
// všechny záznamy ze souborů v prichozi/ (stejný záznam poslaný dvakrát jen jednou)
async function loadAll() {
  const names = app.repo ? (await app.repo.listDir(INBOX_DIR)).filter(n => /\.zip$/i.test(n)) : [];
  for (const n of names) if (!loaded.has(n)) { try { loaded.set(n, { buf: await (await app.repo.readFile(INBOX_DIR, n)).arrayBuffer(), src: "složka" }); } catch (e) {} }
  for (const n of [...loaded.keys()]) if (!names.includes(n)) loaded.delete(n); // mezitím zpracoval někdo jiný
  const items = new Map(), bad = [];
  for (const [file, x] of loaded) {
    let P; try { P = parse(x.buf); x.P = P; } catch (e) { bad.push([file, e.message]); continue; }
    for (const r of P.doc.records) if (!items.has(r.id)) items.set(r.id, { r, file, P });
  }
  return { items, bad, state: app.repo ? await readState() : {} };
}
const isOpen = (it, state) => (!state[it.r.id] || state[it.r.id].st === "upraveno") && !isApplied(it.r);
// pozorování ve verzi, která se přidá do katalogu (upravená, u nového stromu s navrženým inv. č. a lokalitou)
const curRec = (it, state) => state[it.r.id]?.st === "upraveno" && state[it.r.id].rec ? state[it.r.id].rec : it.r;
function nextInv(taken) { let n = Math.max(0, ...app.trees.map(t => t.invNum || 0)); do n++; while (taken.has(String(n))); return String(n); }
function nearestArea(n) {
  if (n.lat == null) return "";
  let best = null; for (const t of app.trees) if (t.has && t.rec.area) { const d = hav(n, t); if (d < 3 && (!best || d < best.d)) best = { d, a: t.rec.area }; }
  return best ? best.a : "";
}
// soubory, ve kterých už nic nečeká, se přesunou do prichozi/zpracovano/
const recentlyMoved = new Map(); // název → { buf, ids } – pro „Zpět“ (vrátí soubor zpět do prichozi/)
async function tidyFiles(items, state) {
  if (app.readOnly) return;
  for (const [file, x] of loaded) {
    if (!x.P) continue;
    if (x.P.doc.records.every(r => { const it = items.get(r.id); return !it || !isOpen(it, state); })) {
      await app.repo.writeFile(`${INBOX_DIR}/${DONE_DIR}`, file, new Blob([x.buf])); await app.repo.removeFile(INBOX_DIR, file); loaded.delete(file);
      recentlyMoved.set(file, { buf: x.buf, ids: x.P.doc.records.map(r => r.id) });
    }
  }
}
async function unmoveFiles(ids) {
  for (const [file, x] of recentlyMoved) if (x.ids.some(id => ids.includes(id))) {
    await app.repo.writeFile(INBOX_DIR, file, new Blob([x.buf])); await app.repo.removeFile(`${INBOX_DIR}/${DONE_DIR}`, file); recentlyMoved.delete(file);
  }
}
const timeCs = s => new Date(s).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
// pole pro úpravu podle druhu pozorování
function editFields(r) {
  const k = obsKind(r), f = r.fruit || {}, inp = (n, l, v, w = 90) => `<label>${l}<input name="${n}" value="${esc(v ?? "")}" style="width:${w}px"></label>`;
  const out = [];
  if (k === "newtree") out.push(inp("inv", "Inv. č.", r.tree.new.inv, 70), inp("name", "Název", r.tree.new.name, 260));
  if (k === "weight" || k === "mixed") out.push(inp("weightTotal", "Hmotnost (g)", f.weightTotal), inp("weightN", "Počet plodů", f.weightN, 70));
  if (k === "size" && f.sizes) out.push(inp("sizes", "Rozměry plodů – šířka×délka (cm), oddělte ;", sizesText(f.sizes), 320));
  else if ((k === "size" && r.fruit) || k === "mixed") out.push(inp("width", "Šířka (cm)", f.width, 70), inp("length", "Délka (cm)", f.length, 70), inp("sizeN", "Měřeno plodů", f.sizeN, 70));
  if (k === "sugar" || k === "mixed") out.push(inp("sugar", "Cukernatost (°Bx)", f.sugar, 70));
  if (k === "circ" || k === "mixed") out.push(inp("circ", "Obvod (cm)", r.circ, 140));
  if (k === "threat") out.push(`<div class="in-wide">${threatFields(r.threat)}</div>`);
  if (k === "note" || k === "mixed" || k === "gone" || k === "nofruit" || k === "threat") out.push(`<label class="in-wide">Poznámka<textarea name="note" rows="2">${esc(r.note || "")}</textarea></label>`);
  return out.join("");
}
function editedRecord(r, form) {
  const fd = new FormData(form), g = n => fd.has(n) ? String(fd.get(n)).trim() : undefined, nm = n => { const v = g(n); return v === undefined ? undefined : v === "" ? null : +v.replace(",", "."); };
  const e = structuredClone(r);
  if (e.tree.new && g("name") !== undefined) e.tree.new = { ...e.tree.new, inv: g("inv") || null, name: g("name") || e.tree.new.name };
  const fr = { weightTotal: nm("weightTotal"), weightN: nm("weightN"), width: nm("width"), length: nm("length"), sizeN: nm("sizeN"), sugar: nm("sugar") };
  if (Object.values(fr).some(v => v !== undefined)) { e.fruit = { ...(e.fruit || {}) }; for (const [k, v] of Object.entries(fr)) if (v !== undefined) e.fruit[k] = v; if (Object.values(e.fruit).every(v => v == null)) e.fruit = null; }
  if (g("sizes") !== undefined) { const sz = sizesFrom(parseSizes(g("sizes"))); e.fruit = sz ? { ...(e.fruit || {}), ...sz } : null; }
  if (obsKind(r) === "threat") { const o = threatObsFrom(readThreat(form)); if (o) e.threat = { health: o.health, ext: o.ext, causes: o.causes }; } // bez hodnocení zůstane původní
  if (g("circ") !== undefined) e.circ = g("circ") || null;
  if (g("note") !== undefined) e.note = g("note") || null;
  return e;
}

// force = po akci uživatele; samočinné obnovení (nové záznamy, odznak) rozepsanou úpravu nepřepíše
let renderSeq = 0, inMaps = [];
const VIEW_KEY = "osk.zterenu";
const viewPref = () => { try { return { sort: "new", onlyNew: false, ...JSON.parse(localStorage.getItem(VIEW_KEY) || "{}") }; } catch (e) { return { sort: "new", onlyNew: false }; } };
const setViewPref = v => { try { localStorage.setItem(VIEW_KEY, JSON.stringify({ ...viewPref(), ...v })); } catch (e) {} };
// čas pozorování: dnes jen hodiny, jinak den a hodiny
const shortTime = s => { const d = new Date(s), today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }); };
const n1 = v => String(Math.round(v * 10) / 10).replace(".", ",");
// srovnání s tím, co už katalog o stromu ví, a upozornění na nepravděpodobné hodnoty (překlep)
function compare(r, t) {
  const k = obsKind(r), f = r.fruit || {}, out = { txt: "", warn: "" };
  if (k === "circ") {
    const pc = parseCirc(r.circ), eq = pc?.eq;
    if (t?.obv) { out.txt = `naposledy ${obvStr(t)}${t.obvYear ? ` (${t.obvYear})` : ""}`; if (eq && (eq < t.obv * 0.85 || eq > t.obv * 1.6)) out.warn = "velký rozdíl proti minulému měření"; }
    if (!eq) out.warn = "obvod nejde přečíst"; else if (eq > 800) out.warn = "neobvykle velký obvod";
  }
  if (k === "weight" && f.weightTotal) {
    const per = f.weightTotal / (f.weightN || 1);
    if (t?.fruitW) { out.txt = `průměr stromu ${n1(t.fruitW)} g/plod`; if (per > t.fruitW * 2 || per < t.fruitW / 2) out.warn = "velký rozdíl proti průměru"; }
    if (per > 60 || per < 1) out.warn = "neobvyklá hmotnost plodu";
  }
  if (k === "size") {
    if (t?.fruitWidth || t?.fruitLen) out.txt = `průměr stromu ${t.fruitWidth ? n1(t.fruitWidth) : "?"} × ${t.fruitLen ? n1(t.fruitLen) : "?"} cm`;
    if ((f.width || 0) > 6 || (f.length || 0) > 7 || (f.width != null && f.width < 0.5)) out.warn = "neobvyklý rozměr";
  }
  if (k === "nofruit" && t) {
    const y = r.at.slice(0, 4), same = t.fobs.filter(o => String(o.date || "").startsWith(y)).length;
    out.txt = `rok ${y} se u stromu započítá jako bez plodů`; if (same) out.warn = `v roce ${y} už jsou u stromu pozorování plodů (${same})`;
  }
  if (k === "threat" && t) { const T = threatOf(t); out.txt = T.level == null ? "strom zatím není posouzený" : `dosud ${LEVELS[T.level][0]}${T.stale ? ` (${staleText(T)})` : ""}`; }
  if (k === "pos" && r.pos && t) {
    const d = t.has ? hav(r.pos, t) * 1000 : null;
    out.txt = d != null ? `posun ${distTxt(d)} · dosud ${t.acc != null ? "± " + t.acc + " m" : "přesnost neuvedena"}` : "strom zatím nemá polohu";
    if (d != null && d > 200) out.warn = "velký posun – opravdu stejný strom?"; else if (r.pos.acc > 10) out.warn = "nízká přesnost upřesnění";
  }
  if (k === "sugar" && f.sugar != null) {
    if (t?.fruitSugar) { out.txt = `průměr stromu ${n1(t.fruitSugar)} °Bx`; if (Math.abs(f.sugar - t.fruitSugar) > 8) out.warn = "velký rozdíl proti průměru"; }
    if (f.sugar < 5 || f.sugar > 35) out.warn = "neobvyklá cukernatost";
  }
  return out;
}
function nearestTrees(n, max = 5) {
  if (n.lat == null) return [];
  return app.trees.filter(t => t.has).map(t => ({ t, d: hav(n, t) * 1000 })).sort((a, b) => a.d - b.d).slice(0, max);
}
const distTxt = d => d < 1000 ? Math.round(d) + " m" : n1(d / 1000) + " km";
function showPhoto(it, p, svg = "") {
  const f = it.P.files.get(p.file); if (!f) return;
  const url = URL.createObjectURL(new Blob([f]));
  const m = modal(`<div class="mhead"><h3>${esc(PHOTO_KINDS[p.kind || "fruit"] || "Fotka")}</h3><button class="btn icon" data-close title="Zavřít">✕</button></div>
    <div class="mbody" style="text-align:center"><span class="fm-img" style="position:relative;display:inline-block"><img src="${url}" style="display:block;max-width:100%;max-height:75vh;border-radius:6px">${svg}</span></div>`, { wide: true, onClose: () => URL.revokeObjectURL(url) });
}

// force = po akci uživatele; samočinné obnovení (nové záznamy, odznak) rozepsanou úpravu nepřepíše
export async function renderInbox(el, force = false) {
  if (!el) return;
  if (!force && el.querySelector(".in-edit, .in-edin")) { el.dataset.stale = "1"; return; }
  delete el.dataset.stale;
  if (!el.innerHTML) el.innerHTML = `<p class="muted">Načítám…</p>`;
  await inboxFolderChanged().catch(() => {}); // zapamatovat stav složky, ze kterého se kreslí
  const seq = ++renderSeq; // souběžná překreslení: starší (třeba z doby, kdy fronta byla vybraná jen napůl) se zahodí
  const { items, bad, state } = await loadAll();
  if (seq !== renderSeq || !el.isConnected) return;
  const ro = app.readOnly, open = [...items.values()].filter(it => isOpen(it, state)), pref = viewPref();
  // aktuální podoba záznamů: úpravy + u nových stromů navržené další volné inv. č. (a lokalita podle nejbližšího stromu)
  const rec = new Map(), taken = new Set(app.trees.map(t => String(t.inv ?? "")));
  for (const it of open.slice().sort((a, b) => a.r.at.localeCompare(b.r.at))) {
    let r = curRec(it, state);
    if (r.tree.new && !app.byId[treeIdOf(r)]) {
      const n = { ...r.tree.new }; if (!n.inv) n.inv = nextInv(taken); if (!n.area) n.area = nearestArea(n); taken.add(String(n.inv));
      r = { ...r, tree: { new: n } };
    }
    rec.set(it.r.id, r);
  }
  // skupiny po stromech (podle aktuálního stromu – pozorování přiřazená k jinému stromu jsou u něj)
  const groups = new Map();
  for (const it of open) { const tid = treeIdOf(rec.get(it.r.id)); (groups.get(tid) || groups.set(tid, []).get(tid)).push(it); }
  let gl = [...groups.entries()].map(([tid, its]) => {
    const t = app.byId[tid], nt = its.find(it => it.r.tree.new && !app.byId[treeIdOf(it.r)]), rows = its.filter(it => it !== nt).sort((a, b) => a.r.at.localeCompare(b.r.at));
    const n = nt && rec.get(nt.r.id).tree.new, authors = [...new Set(its.map(it => it.r.author || "neznámý autor"))];
    const orph = !t && !nt ? orphanInfo(tid, its.map(it => it.r), state) : null; // strom v katalogu není a záznam o jeho založení tu taky není
    const last = its.reduce((m, it) => it.r.at > m ? it.r.at : m, "");
    return { tid, its, rows, nt, n, t, authors, last, orph, label: t ? t.short : n ? n.name : orph.name || (orph.why === "discarded" ? "Zahozený nový strom" : "Nový strom") };
  });
  if (pref.onlyNew) gl = gl.filter(g => g.nt || g.orph?.why === "wait");
  gl.sort(pref.sort === "tree" ? (a, b) => (a.t?.invNum ?? -1) - (b.t?.invNum ?? -1) || a.label.localeCompare(b.label, "cs")
    : pref.sort === "author" ? (a, b) => a.authors[0].localeCompare(b.authors[0], "cs") || b.last.localeCompare(a.last)
    : (a, b) => b.last.localeCompare(a.last));
  const photoHTML = (it, r) => (r.photos || []).map((p, i) => `<span class="in-phi" data-pi="${i}"><img data-zip="${esc(it.file)}" data-f="${esc(p.file)}" alt="" title="Zvětšit">
      ${ro ? "" : `<span class="in-phc"><select data-phk title="Druh fotky">${Object.entries(PHOTO_KINDS).map(([v, l]) => `<option value="${v}"${(p.kind || "fruit") === v ? " selected" : ""}>${esc(l)}</option>`).join("")}</select><button class="in-ib" data-phdel title="Smazat fotku">✕</button></span>`}</span>`).join("");
  const row = (it, g) => {
    const r = rec.get(it.r.id), k = obsKind(r), photoOnly = k === "size" && !r.fruit, ed = !ro && k !== "visited" && !photoOnly, edited = state[it.r.id]?.st === "upraveno", was = edited && !photoOnly ? obsValue(it.r) : null, now = photoOnly ? plural(r.photos.length, "fotka", "fotky", "fotek") : obsValue(r), c = compare(r, g.t);
    return `<tr data-rid="${esc(r.id)}"><td class="in-k">${OBS[k].icon} ${esc(OBS[k].label)}</td>
      <td class="in-v"><span class="in-val${ed ? " in-click" : ""}" title="${ed ? "Klikněte pro úpravu" : ""}">${esc(now)}</span>${r.note && k !== "note" && k !== "gone" && k !== "nofruit" ? ` <span class="muted">„${esc(r.note)}“</span>` : ""}
        ${was && was !== now ? ` <s class="muted">${esc(was)}</s>` : ""}${edited && !ro ? ` <button class="in-link" data-revert title="Vrátit původní hodnotu z telefonu">↺ vrátit</button>` : ""}
        ${c.txt ? `<div class="in-cmp">${esc(c.txt)}</div>` : ""}${c.warn ? `<div class="in-warn">⚠ ${esc(c.warn)} – zkontrolujte</div>` : ""}
        ${(r.photos || []).map((p, i) => isFruit(p) ? `<div class="in-fm" data-fmi="${i}"${k === "size" ? "" : " hidden"}><button class="fm-img" title="Zvětšit"><img data-zip="${esc(it.file)}" data-f="${esc(p.file)}" alt="plody"></button><div><div class="fm-res muted">Měřím…</div><div class="pc-act"></div></div></div>` : "").join("")}</td>
      <td class="in-ph">${photoHTML(it, r)}</td><td class="in-t">${esc(shortTime(r.at))}</td>
      <td class="in-a">${ed ? `<button class="in-ib" data-edit title="Upravit">✎</button>` : ""}${ro ? "" : `<button class="in-ib" data-discard title="Zahodit">✕</button>`}</td></tr>`;
  };
  const blocks = gl.map(g => {
    const c = g.t?.obv ? ramp(R_OBV, g.t.obv / OBV_MAX) : NODATA, invLbl = g.t ? g.t.invLbl : g.n ? g.n.inv : "?";
    const invTaken = g.n && app.trees.find(x => String(x.inv) === String(g.n.inv)), nameTaken = g.n && app.trees.find(x => String(x.short || "").trim().toLocaleLowerCase("cs") === String(g.n.name || "").trim().toLocaleLowerCase("cs"));
    const near = g.n ? nearestTrees(g.n) : [], dup = near.find(x => x.d <= 30);
    const multi = g.authors.length > 1;
    const body = multi ? g.authors.map(a => { const its = g.rows.filter(it => (it.r.author || "neznámý autor") === a); return its.length ? `<tr class="in-arow"><td colspan="5">👤 ${esc(a)}</td></tr>${its.map(it => row(it, g)).join("")}` : ""; }).join("")
      : g.rows.map(it => row(it, g)).join("");
    const to = g.orph?.to && app.byId[g.orph.to];
    const summary = g.orph ? "" : g.nt ? `Založí strom č. ${g.n.inv}${g.rows.length ? ` a přidá ${plural(g.rows.length, "pozorování", "pozorování", "pozorování")}` : ""}` : `Přidá ${plural(g.rows.length, "pozorování", "pozorování", "pozorování")} ke stromu`;
    const meta = [g.t ? esc(g.t.area) : g.orph ? "" : g.n.lat != null ? `GPS ${g.n.lat.toFixed(5)}, ${g.n.lon.toFixed(5)} (±${g.n.acc ?? "?"} m)` : "bez polohy",
      near[0] && !dup ? `${distTxt(near[0].d)} od ${esc(near[0].t.invLbl)} · ${esc(near[0].t.short)}` : "",
      !multi ? `👤 ${esc(g.authors[0])}` : "", esc(shortTime(g.last))].filter(Boolean).join(" · ");
    return `<div class="in-tree${g.nt ? " in-new" : ""}" data-tid="${esc(g.tid)}"${g.nt ? ` data-rid="${esc(g.nt.r.id)}"` : ""}>
      <div class="in-th"><span class="dot" style="background:${c};color:${txtOn(c)}">${esc(String(invLbl).length > 4 ? String(invLbl).replace(/\s/g, "") : invLbl)}</span>
        <div class="in-tt"><div class="in-name">${g.t ? `<a data-id="${g.t.id}">${esc(g.label)}</a>` : g.orph ? `🌱 ${esc(g.label)}` : g.nt ? `🌱 <span class="in-ed${ro ? "" : " in-click"}${nameTaken ? " bad" : ""}" data-ed="name" title="${nameTaken ? `Název už má strom ${esc(nameTaken.invLbl)} – klikněte pro změnu` : "Klikněte pro změnu názvu"}">${esc(g.label)}</span>
            <span class="in-inv${invTaken ? " bad" : ""}${ro ? "" : " in-click"}" data-ed="inv" title="${invTaken ? `Inv. č. už má strom ${esc(invTaken.short)}` : "Navržené inv. č. – klikněte pro změnu"}">č. ${esc(g.n.inv)}</span>
            <span class="in-newb">nový strom</span>
            ${state[g.nt.r.id]?.st === "upraveno" && !ro ? `<button class="in-link" data-revert title="Vrátit název a číslo z telefonu">↺ vrátit</button>` : ""}` : esc(g.label)}
          ${g.t && g.t.st.includes("zaniklá") ? ` <span class="chip st-zaniklá">zaniklá</span>` : ""}</div>
          <div class="in-meta muted">${meta}</div></div>
        ${ro ? "" : `<div class="in-gacts"><span class="muted in-sum">${summary}</span>${g.orph ? "" : `<button class="btn sm primary" data-savegroup>Přidat do katalogu</button>`}<button class="btn sm in-discard" data-discardgroup>Zahodit</button></div>`}</div>
      ${g.orph ? `<div class="in-dup in-orph">${g.orph.why === "wait" ? "⏳ Záznam o založení tohoto stromu ještě nedorazil. Jakmile dorazí, karta se sama doplní a pozorování půjdou přidat. Pokud se to nestane ani po odeslání všech záznamů z telefonu, strom byl nejspíš smazán z katalogu."
          : g.orph.why === "saved" ? "⏳ Strom už někdo do katalogu přidal, ale do tohoto počítače ještě nedorazil (nebo byl mezitím smazán)."
          : to ? `Nový strom byl při kontrole přiřazen ke stromu ${esc(to.invLbl)} · ${esc(to.short)}.${ro ? "" : ` <button class="btn sm" data-assign="${esc(to.id)}">Přiřadit i tato pozorování</button>`}` : "Nový strom byl při kontrole zahozen, tato pozorování k němu dorazila později."}</div>` : ""}
      ${g.nt ? `<div class="in-ntbox"><div class="in-map" data-map="${esc(g.tid)}"></div><div class="in-ntside">
          ${dup ? `<div class="in-dup">⚠ <b>${distTxt(dup.d)}</b> od stromu <a data-id="${dup.t.id}">${esc(dup.t.invLbl)} · ${esc(dup.t.short)}</a> – není to on?
            ${ro ? "" : `<button class="btn sm" data-assign="${dup.t.id}">Přiřadit ke stromu ${esc(dup.t.invLbl)}</button>`}</div>` : ""}
          <div class="muted in-near">Nejbližší stromy: ${near.slice(0, 3).map(x => `<a data-id="${x.t.id}">${esc(x.t.invLbl)} · ${esc(x.t.short)}</a> ${distTxt(x.d)}${!ro && x !== dup && x.d <= 200 ? ` <button class="in-link" data-assign="${x.t.id}">přiřadit</button>` : ""}`).join(" · ") || "–"}</div>
          ${g.n.lat != null ? `<a class="in-link" href="https://mapy.com/fnc/v1/showmap?mapset=outdoor&center=${g.n.lon},${g.n.lat}&zoom=18&marker=true" target="_blank" rel="noopener">Mapy.com ↗</a>` : ""}</div></div>` : ""}
      ${g.rows.length ? `<table class="in-obs">${body}</table>` : ""}</div>`;
  });
  const addable = gl.filter(g => !g.orph), nNew = gl.filter(g => g.nt).length, nObs = addable.reduce((a, g) => a + g.rows.length, 0);
  el.innerHTML = `<div id="tgWrap"></div>
    <h3>Pozorování z telefonů${open.length ? ` (${open.length})` : ""}</h3><div id="tgPullRow"></div>
    <p class="muted" style="font-size:12.5px;margin:0 0 6px">Pozorování odeslaná z terénní aplikace. Hodnotu upravíte kliknutím, do katalogu se přidávají po stromech. U rozměrů plodů zkontrolujte, že modré obrysy a osy sedí; uloží se spolu s pozorováním. Zpracovat je může kdokoli – stejné pozorování se nikdy neuloží dvakrát.</p>
    ${bad.map(([f, m]) => `<p class="err">⚠ ${esc(f)}: ${esc(m)}</p>`).join("")}
    ${open.length ? `<div class="in-tools"><label>Řadit <select id="inSort">${[["new", "nejnovější"], ["tree", "podle stromu"], ["author", "podle autora"]].map(([v, l]) => `<option value="${v}"${pref.sort === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
      <label><input type="checkbox" id="inOnlyNew"${pref.onlyNew ? " checked" : ""}> jen nové stromy</label>
      ${ro || !addable.length ? "" : `<button class="btn sm primary" id="inAddAll">Přidat vše do katalogu (${plural(addable.length, "strom", "stromy", "stromů")})</button>`}</div>` : ""}
    <div>${blocks.join("") || (open.length ? `<p class="muted">Filtru neodpovídá žádný strom.</p>` : `<p class="ok">✓ Žádná nezpracovaná pozorování z terénu.</p>`)}</div>`;
  renderTg($("tgWrap")); renderPull($("tgPullRow"));
  el.querySelectorAll("img[data-zip]").forEach(img => { try { const f = loaded.get(img.dataset.zip).P.files.get(img.dataset.f); if (f) img.src = URL.createObjectURL(new Blob([f])); } catch (e) {} });
  // jen detail v postranním panelu – bez přepnutí na mapu
  el.querySelectorAll("a[data-id]").forEach(a => a.addEventListener("click", () => app.hooks.select(a.dataset.id)));
  $("inSort")?.addEventListener("change", e => { setViewPref({ sort: e.target.value }); renderInbox(el, true); });
  $("inOnlyNew")?.addEventListener("change", e => { setViewPref({ onlyNew: e.target.checked }); renderInbox(el, true); });
  // mapky u nových stromů: nový strom + okolní stromy katalogu
  for (const m of inMaps) m.remove(); inMaps = [];
  el.querySelectorAll("[data-map]").forEach(box => {
    const g = gl.find(x => x.tid === box.dataset.map); if (!g?.n || g.n.lat == null) { box.remove(); return; }
    const m = L.map(box, { zoomControl: false, attributionControl: false, scrollWheelZoom: false }).setView([g.n.lat, g.n.lon], 17); inMaps.push(m);
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19 }).addTo(m);
    for (const t of app.trees) if (t.has && hav(g.n, t) < 0.4) L.circleMarker([t.lat, t.lon], { radius: 6, color: "#2b2a25", weight: 1, fillColor: t.obv ? ramp(R_OBV, t.obv / OBV_MAX) : NODATA, fillOpacity: .9 }).bindTooltip(`${esc(t.invLbl)} · ${esc(t.short)}`).addTo(m);
    L.circleMarker([g.n.lat, g.n.lon], { radius: 8, color: "#fff", weight: 2.5, fillColor: "#2e8b57", fillOpacity: 1 }).bindTooltip("nový strom").addTo(m);
    if (g.n.acc) L.circle([g.n.lat, g.n.lon], { radius: g.n.acc, color: "#2e8b57", weight: 1, fillOpacity: .08, interactive: false }).addTo(m);
  });
  el.querySelectorAll(".in-phi img").forEach(img => img.addEventListener("click", () => { const tr = img.closest("[data-rid]"), it = items.get(tr.dataset.rid); showPhoto(it, rec.get(it.r.id).photos[+img.closest("[data-pi]").dataset.pi]); }));
  // rozměry plodů: postupně se změří a ukážou v řádku; co je vidět, uloží se s přidáním do katalogu
  const shown = new Map(), fmKey = (r, p) => r.id + "|" + p.file; // klíč → změřené plody
  const measureRows = async act => {
    for (const box of [...el.querySelectorAll("[data-fmi]")]) {
      const it = items.get(box.closest("tr[data-rid]").dataset.rid), r = rec.get(it.r.id), p = r.photos[+box.dataset.fmi], B = box.querySelector(".pc-act"), R = box.querySelector(".fm-res");
      if (p.fm?.st === "no") { box.hidden = false; R.textContent = "Fotka se k měření nepoužije, u stromu zůstane."; if (act) { B.innerHTML = `<button class="btn sm">Přesto použít</button>`; B.firstChild.onclick = e => act.set(e.target, it, p, null); } continue; }
      if (!fmCache.has(fmKey(r, p)) && p.fm?.st !== "done") await new Promise(f => setTimeout(f, 20));
      const m = p.fm?.st === "done" ? corrected(p) : await measured(r, p, it.P.files); if (seq !== renderSeq || !box.isConnected) return;
      if (m.none) { box.remove(); continue; }
      box.hidden = false; const svg = m.ok && m.W ? outlineSvg(m.W, m.H, m.lines, m.axes, m.left) : "";
      if (m.ok) { shown.set(fmKey(r, p), m.auto); box.querySelector(".fm-img").insertAdjacentHTML("beforeend", svg); R.classList.remove("muted"); R.innerHTML = dimsText(m.auto) + (m.man ? ` <span class="muted">· opraveno ručně</span>` : "") + axisNote(m.axes) + leftNote(m.left); }
      else { R.classList.remove("muted"); R.innerHTML = `<span class="in-warn">⚠ Změřit se nepodařilo: ${esc(m.why)}.</span> <span class="muted">${esc(HINT[m.why] || "")}</span>`; }
      box.querySelector(".fm-img").onclick = () => showPhoto(it, p, svg);
      if (!act) continue;
      B.innerHTML = `<button class="btn sm${m.ok ? "" : " primary"}" data-infix>${m.ok ? "Opravit…" : "Změřit ručně…"}</button><button class="btn sm" data-inno>Nepoužít</button>`;
      B.querySelector("[data-infix]").onclick = e => act.fix(e.target, it, p); B.querySelector("[data-inno]").onclick = e => act.set(e.target, it, p, { st: "no" });
    }
  };
  if (ro) { measureRows(null); return; }
  const done = async () => { const S = await readState(); await tidyFiles(items, S); await renderInbox(el, true); app.hooks.inboxChanged?.(); scheduleTgPack(); };
  // chyby zadání (e.user) jen oznámit, ostatní i do konzole
  const run = async (btn, fn) => { if (btn) btn.disabled = true; try { await fn(); } catch (e) { if (!e.user) console.error(e); toast((e.user ? "" : "Nepodařilo se: ") + esc(e.message || e), "err"); } await done(); };
  const userErr = msg => Object.assign(new Error(msg), { user: true });
  // akce s možností vrátit: uloží stav dotčených záznamů a nabídne „Zpět“
  const undoable = async (btn, ids, fn, msg) => {
    const before = await readState(), snap = Object.fromEntries(ids.map(id => [id, before[id] || null]));
    await run(btn, fn);
    toast(`${msg} <button class="btn sm" id="tUndo">Zpět</button>`, "undo");
    $("tUndo")?.addEventListener("click", async () => { $("toast").className = "toast"; await setStates(snap); await unmoveFiles(ids); await done(); });
  };
  // nový strom: inv. č. i název musí být jedinečné
  const checkInv = r => { if (!r.tree.new || app.byId[treeIdOf(r)]) return; const inv = r.tree.new.inv, nm = String(r.tree.new.name || "").trim();
    const t = inv && app.trees.find(x => String(x.inv) === String(inv)); if (t) throw userErr(`inv. č. ${inv} už má strom ${t.short} – změňte ho kliknutím na číslo`);
    const u = app.trees.find(x => String(x.short || "").trim().toLocaleLowerCase("cs") === nm.toLocaleLowerCase("cs"));
    if (u) throw userErr(`název „${nm}“ už má strom ${u.invLbl} – změňte ho kliknutím na název (volný je např. „${nextFreeName(nm, "", app.trees.map(x => x.short))}“)`); };
  let nDims = 0; const dimsNote = () => nDims ? ` Uloženy i rozměry plodů${nDims > 1 ? ` z ${nDims} fotek` : ""}.` : "";
  const save = async it => { const r = rec.get(it.r.id); checkInv(r); nDims += await applyRecord(r, it.P.files, p => shown.has(fmKey(r, p))); await markState([it.r.id], "uloženo"); };
  const saveGroup = async g => {
    if (!g.t && !g.nt && !app.byId[g.tid]) throw new Error(`strom ${g.label}: v katalogu není (byl smazán?) – pozorování můžete zahodit`);
    for (const it of [g.nt, ...g.rows].filter(Boolean)) await save(it);
  };
  const groupOf = b => gl.find(x => x.tid === b.closest("[data-tid]").dataset.tid);
  const itOf = b => items.get(b.closest("[data-rid]").dataset.rid);
  el.querySelectorAll("[data-savegroup]").forEach(b => b.addEventListener("click", () => run(b, async () => {
    const g = groupOf(b); await saveGroup(g); app.hooks.dataChanged?.(new Set([g.tid]), { keepDetail: true });
    toast(g.nt ? `Strom č. ${esc(g.n.inv)} založen${g.rows.length ? `, ${plural(g.rows.length, "pozorování přidáno", "pozorování přidána", "pozorování přidáno")}` : ""}.${dimsNote()}${fmNote(new Set([g.tid]))}` : `Přidáno do katalogu: ${plural(g.rows.length, "pozorování", "pozorování", "pozorování")}.${dimsNote()}${fmNote(new Set([g.tid]))}`);
  })));
  $("inAddAll")?.addEventListener("click", async e => {
    if (!await confirmBox(`Přidat do katalogu ${plural(nObs, "pozorování", "pozorování", "pozorování")} u ${plural(addable.length, "stromu", "stromů", "stromů")}${nNew ? `, z toho založit ${plural(nNew, "nový strom", "nové stromy", "nových stromů")}` : ""}?${shown.size ? ` Uloží se i rozměry plodů změřené z ${shown.size === 1 ? "1 fotky" : shown.size + " fotek"} – zkontrolovali jste, že obrysy sedí?` : ""}`, "Přidat vše")) return;
    run(e.target, async () => {
      const errs = [], ch = new Set();
      for (const g of addable) { try { await saveGroup(g); ch.add(g.tid); } catch (err) { errs.push(err.message); } }
      if (ch.size) app.hooks.dataChanged?.(ch, { keepDetail: true });
      toast(errs.length ? `Přidáno ${ch.size} z ${addable.length} stromů. ${esc(errs.join("; "))}` : `Přidáno do katalogu: ${plural(ch.size, "strom", "stromy", "stromů")}.${dimsNote()}${fmNote(ch)}`, errs.length ? "err" : "");
    });
  });
  el.querySelectorAll("[data-discardgroup]").forEach(b => b.addEventListener("click", async () => {
    const g = groupOf(b);
    if (!await confirmBox(g.nt ? `Zahodit nový strom „${esc(g.label)}“${g.rows.length ? ` i ${plural(g.rows.length, "jeho pozorování", "jeho pozorování", "jeho pozorování")}` : ""}?` : `Zahodit ${plural(g.its.length, "pozorování", "pozorování", "pozorování")} ke stromu ${esc(g.t ? g.t.invLbl + " · " : "")}${esc(g.label)}?`, "Zahodit", true)) return;
    undoable(b, g.its.map(it => it.r.id), () => markState(g.its.map(it => it.r.id), "zahozeno"), "Zahozeno.");
  }));
  el.querySelectorAll("[data-discard]").forEach(b => b.addEventListener("click", () => { const id = itOf(b).r.id; undoable(b, [id], () => markState([id], "zahozeno"), "Pozorování zahozeno."); }));
  el.querySelectorAll("[data-revert]").forEach(b => b.addEventListener("click", () => run(b, () => setStates({ [itOf(b).r.id]: null }))));
  // nový strom je ve skutečnosti už evidovaný strom: pozorování k němu, založení stromu se zahodí
  el.querySelectorAll("[data-assign]").forEach(b => b.addEventListener("click", () => {
    const g = groupOf(b), target = app.byId[b.dataset.assign], ids = g.its.map(it => it.r.id);
    undoable(b, ids, async () => {
      const cur = await readState(), at = new Date().toISOString();
      for (const it of g.rows) cur[it.r.id] = { st: "upraveno", by: app.user || null, at, rec: { ...rec.get(it.r.id), tree: { id: target.id } } };
      if (g.nt) cur[g.nt.r.id] = { st: "zahozeno", by: app.user || null, at, note: "přiřazeno ke stromu " + target.id };
      await app.repo.writeFile(INBOX_DIR, STATE_FILE, new Blob([JSON.stringify(cur, null, 1)]));
    }, `Přiřazeno ke stromu ${esc(target.invLbl)} · ${esc(target.short)}.`);
  }));
  // měření plodů: oprava nebo „nepoužít“ = úprava záznamu, do katalogu se dostane až s přidáním
  const setPhotoFm = async (it, p, fm) => {
    const S = await readState(), s = S[it.r.id]; if (s && s.st !== "upraveno") throw userErr("pozorování mezitím zpracoval někdo jiný");
    const r = structuredClone(s?.rec || rec.get(it.r.id)), q = r.photos.find(x => x.file === p.file); if (!q) throw userErr("fotka u pozorování už není");
    if (fm) q.fm = fm; else delete q.fm;
    if (JSON.stringify(r) === JSON.stringify(it.r)) await setStates({ [it.r.id]: null }); else await markState([it.r.id], "upraveno", r);
  };
  measureRows({
    set: (b, it, p, fm) => run(b, () => setPhotoFm(it, p, fm)),
    fix: async (b, it, p) => {
      b.disabled = true; let blob; try { blob = (await fileBlob(p, it.P.files.get(p.file))).display.blob; } catch (e) { return toast("Fotku se nepodařilo načíst.", "err"); } finally { b.disabled = false; }
      const g = gl.find(x => x.rows.includes(it)), title = g?.t ? `${g.t.invLbl} ${g.t.short}` : g?.label || "";
      app.hooks.measureFruits(g?.tid, null, done, { id: p.file, file: p.file, blob, title, train: p.fm?.train,
        save: async (auto, doc) => { try { await setPhotoFm(it, p, { st: "done", auto, train: JSON.stringify(doc) }); toast("Oprava uložena, do katalogu se dostane s přidáním pozorování."); return true; } catch (e) { if (!e.user) console.error(e); toast(esc(e.message || e), "err"); return false; } } });
    },
  });
  // fotky u pozorování: změna druhu nebo smazání = úprava (pozorování jen s fotkami bez fotky se zahodí)
  const photoEdit = async (b, fn) => {
    const it = itOf(b), r = structuredClone(rec.get(it.r.id)), i = +b.closest("[data-pi]").dataset.pi;
    fn(r, i);
    if (/^photo_/.test(obsKind(rec.get(it.r.id)))) { if (!r.photos.length) return markState([it.r.id], "zahozeno"); r.kind = "photo_" + (r.photos[0].kind || "fruit"); }
    await markState([it.r.id], "upraveno", r);
  };
  el.querySelectorAll("[data-phk]").forEach(s => s.addEventListener("change", () => run(s, () => photoEdit(s, (r, i) => { r.photos[i] = { ...r.photos[i], kind: s.value }; }))));
  el.querySelectorAll("[data-phdel]").forEach(b => b.addEventListener("click", () => { const id = itOf(b).r.id; undoable(b, [id], () => photoEdit(b, (r, i) => { r.photos.splice(i, 1); }), "Fotka smazána."); }));
  // úprava přímo v řádku: Enter nebo kliknutí jinam uloží, Esc zruší
  const editInline = (host, it, fieldsHTML, build) => {
    host.insertAdjacentHTML("beforeend", `<form class="in-edit">${fieldsHTML}</form>`);
    const form = host.querySelector(".in-edit"), first = form.querySelector("input,textarea"); first?.focus(); first?.select?.();
    let closed = false;
    const finish = async ok => { if (closed) return; closed = true; if (!ok) return renderInbox(el, true); await run(null, async () => { const e = build(form); if (JSON.stringify(e) !== JSON.stringify(rec.get(it.r.id))) await markState([it.r.id], "upraveno", e); }); };
    // klik na popisek přepínače nesmí sebrat zaměření (jinak by se úprava hned uložila)
    form.addEventListener("mousedown", e => { if (!e.target.matches("input,textarea,select")) e.preventDefault(); });
    form.addEventListener("submit", e => { e.preventDefault(); finish(true); });
    form.addEventListener("keydown", e => { if (e.key === "Escape") { e.preventDefault(); finish(false); } if (e.key === "Enter" && e.target.tagName === "TEXTAREA" && !e.shiftKey) { e.preventDefault(); finish(true); } });
    form.addEventListener("focusout", () => setTimeout(() => { if (!form.contains(document.activeElement)) finish(true); }, 0));
  };
  const startEdit = tr => { if (tr.querySelector(".in-edit")) return; const it = items.get(tr.dataset.rid); tr.querySelector(".in-val").hidden = true;
    editInline(tr.querySelector(".in-v"), it, editFields(rec.get(it.r.id)), form => editedRecord(rec.get(it.r.id), form)); };
  el.querySelectorAll("[data-edit]").forEach(b => b.addEventListener("click", () => startEdit(b.closest("tr"))));
  el.querySelectorAll(".in-val.in-click").forEach(v => v.addEventListener("click", () => startEdit(v.closest("tr"))));
  // název a inv. č. nového stromu – kliknutím přímo v hlavičce
  el.querySelectorAll("[data-ed].in-click").forEach(sp => sp.addEventListener("click", () => {
    const g = groupOf(sp), it = g.nt, key = sp.dataset.ed; if (sp.closest(".in-name").querySelector(".in-edit")) return;
    sp.hidden = true;
    editInline(sp.parentElement, it, `<input name="${key}" value="${esc(key === "inv" ? g.n.inv : g.n.name)}" class="in-edin" style="width:${key === "inv" ? 70 : 240}px">`,
      form => { const v = form.querySelector("input").value.trim(), r = structuredClone(rec.get(it.r.id));
        if (key === "inv" && v) { // duplicitní inv. č. nejde zadat (ani číslo navržené jinému novému stromu)
          const t = app.trees.find(x => String(x.inv) === v), o = [...rec.values()].find(x => x.id !== it.r.id && x.tree.new && String(x.tree.new.inv) === v);
          if (t || o) throw userErr(`inv. č. ${v} už má ${t ? "strom " + t.short : "nový strom " + o.tree.new.name}`);
        }
        if (key === "name" && v) { const u = app.trees.find(x => String(x.short || "").trim().toLocaleLowerCase("cs") === v.toLocaleLowerCase("cs"));
          if (u) throw userErr(`název „${v}“ už má strom ${u.invLbl} – volný je např. „${nextFreeName(v, "", app.trees.map(x => x.short))}“`); }
        if (v) r.tree.new[key] = v; return r; });
  }));
}
// otevřená záložka: záznamy nebo stav zpracování přibyly ve složce (vybral nebo zpracoval je jiný počítač) → obnovit
let inboxSig = null;
export async function inboxFolderChanged() {
  if (!app.repo) return false;
  const sig = [...(await app.repo.listDir(INBOX_DIR))].filter(n => /\.zip$/i.test(n)).sort().join() + JSON.stringify(await readState()), ch = inboxSig !== null && sig !== inboxSig;
  inboxSig = sig; return ch;
}
export async function inboxCount() {
  if (!app.repo) return 0;
  await pullTelegram();
  const { items, state } = await loadAll();
  return [...items.values()].filter(it => isOpen(it, state)).length;
}
