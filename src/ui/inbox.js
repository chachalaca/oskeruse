// Počítač (záložka Z terénu): výměna dat s telefony přes Telegram (core/tg.js) a zpracování záznamů z terénu.
// Balíček stromů se po změně katalogu pošle do skupiny; záznamy z telefonů (teren-*.zip) se z fronty ve skupině
// uloží do prichozi/ v katalogu. Zpracovat může kdokoli – id všech vzniklých položek jsou odvozená z id záznamu,
// takže opakované nebo souběžné zpracování nic nezdvojí. Zpracovaný soubor se přesune do prichozi/zpracovano/.
import { app, $, esc, toast, confirmBox, plural, modal } from "./util.js";
import { emptyTree, live, parseCirc, fruitObsFrom, PHOTO_KINDS, hav } from "../core/model.js";
import { ripeLabel } from "../core/fruit.js";
import { unzip } from "../core/zip.js";
import { buildPack, derivedId, recordSummary, OBS, obsKind, obsValue, sizesFrom, sizesText, parseSizes, INBOX_DIR, DONE_DIR } from "../core/field.js";
import { processImage } from "./photos.js";
import { Tg, TG_FILE, inviteCode, findGroups, newKey, digest } from "../core/tg.js";
import qrcode from "qrcode-generator";

/* ---------- balíček pro telefony ---------- */
function packJSON() { const p = buildPack(app.trees, app.folderName); return JSON.stringify(p); }
const packCmp = p => JSON.stringify({ ...p, created: undefined, writer: undefined });
// po změně katalogu (s odstupem, ať se úpravy nasbírají) – do skupiny jen tehdy, když se balíček opravdu liší
export function schedulePack() { if (app.repo && !app.readOnly) scheduleTgPack(); }
export function resetInbox() { clearTimeout(tgPackTimer); loaded.clear(); tgState = { at: null, err: null, warn: [] }; tgPullT = 0; tgPackFirst = true; }

/* ---------- Telegram: telefony posílají záznamy a stahují balíček přes soukromou skupinu ---------- */
// Nastavení (token bota, skupina, šifrovací klíč) je v katalogu – telegram.json, sdílí ho všechny počítače.
let tgState = { at: null, err: null, warn: [] }, tgPullT = 0, tgBusy = false, tgPackTimer = null;
async function tgConf() { if (!app.repo) return null; const c = await app.repo.readAux(TG_FILE); return c && c.token && c.chat && c.key ? c : null; }
const tgClient = c => new Tg(c, { onMigrate: async cfg => { if (!app.readOnly) await app.repo.writeAux(TG_FILE, cfg); } });
// Balíček se posílá až po 10 minutách klidu (úpravy se nasbírají; každá nová verze = stažení přes proxy v každém
// telefonu), po otevření katalogu do minuty. Tlačítko Aktualizovat ho pošle hned.
let tgPackFirst = true;
function scheduleTgPack() { clearTimeout(tgPackTimer); tgPackTimer = setTimeout(publishTgPack, tgPackFirst ? 60000 : 10 * 60000); tgPackFirst = false; }
async function publishTgPack() {
  try {
    const cfg = await tgConf(); if (!cfg || app.readOnly) return;
    const p = JSON.parse(packJSON()), hash = await digest(packCmp(p));
    await tgClient(cfg).publishPack(JSON.stringify({ ...p, created: new Date().toISOString() }), hash, `🌳 Balíček stromů pro terén · ${p.trees.length} stromů`);
    if (tgState.err?.startsWith("balíček")) tgState.err = null;
  } catch (e) { console.warn("Telegram – balíček", e); if (!e.offline) tgState.err = "balíček: " + e.message; }
}
// vybere frontu záznamů z Telegramu do prichozi/ (samo nejvýš jednou za 2 minuty, tlačítkem hned)
export async function pullTelegram(force = false) {
  if (!app.repo || app.readOnly || tgBusy || (!force && Date.now() - tgPullT < 2 * 60000)) return 0;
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
  const rec = t.rec, ids = new Set([...live(rec.photos).map(p => p.id), ...live(rec.fruitObs).map(o => o.id), ...live(rec.measurements).map(m => m.id)]);
  const mine = [...r.photos.map((p, i) => derivedId(r.id, "ph" + i)), r.fruit ? derivedId(r.id, "obs") : null, r.circ ? derivedId(r.id, "m") : null].filter(Boolean);
  if (mine.length) return mine.every(id => ids.has(id));
  return r.tree.new ? true : !!(r.note && (rec.note || "").includes(r.note)) || !!(r.ripe && rec.ripe && rec.ripe.src === "terén:" + r.id);
}
async function applyRecord(r, files) {
  const tid = treeIdOf(r), date = r.at.slice(0, 10), who = r.author || app.user || null;
  if (r.tree.new && !app.byId[tid]) {
    const n = r.tree.new;
    await app.repo.create("tree", { ...emptyTree(tid), inv: n.inv ?? null, name: "Oskeruše " + n.name, short: n.name, area: n.area || "", lat: n.lat, lon: n.lon, acc: n.acc, note: `Založeno v terénu ${date}${who ? " (" + who + ")" : ""}.` }, app.user);
    await app.repo.scan(); app.hooks.dataChanged?.(new Set([tid]));
  }
  if (!app.byId[tid] && !app.repo.get("tree", tid)) throw new Error("strom v katalogu není (byl smazán?)");
  // fotky: na počítači se převedou na WebP v plné velikosti + náhled
  const newPhotos = [];
  for (const [i, p] of r.photos.entries()) {
    const pid = derivedId(r.id, "ph" + i), data = files.get(p.file); if (!data) continue;
    const pr = await processImage(new File([data], p.file, { type: /\.webp$/.test(p.file) ? "image/webp" : "image/jpeg" }));
    await app.repo.writePhoto(tid, pid + ".webp", pr.display.blob); await app.repo.writePhoto(tid, pid + ".t.webp", pr.thumb.blob);
    newPhotos.push({ id: pid, kind: p.kind || "fruit", file: `foto/${tid}/${pid}.webp`, thumb: `foto/${tid}/${pid}.t.webp`, caption: r.note || null, date: p.date || date,
      w: pr.display.w, h: pr.display.h, author: who, gps: p.gps || (r.gps ? { lat: r.gps.lat, lon: r.gps.lon } : null), original: p.file });
  }
  await app.repo.update("tree", tid, rec => {
    const patch = {}, has = (arr, id) => live(arr).some(x => x.id === id);
    const ph = newPhotos.filter(p => !has(rec.photos, p.id)); if (ph.length) patch.photos = [...live(rec.photos), ...ph];
    if (r.fruit) { const id = derivedId(r.id, "obs"); if (!has(rec.fruitObs, id)) { const firstFruit = newPhotos.find(p => p.kind === "fruit");
      const o = fruitObsFrom({ ...r.fruit, date, author: who, note: r.note, photo: firstFruit ? firstFruit.id : null }, id); if (o) patch.fruitObs = [...live(rec.fruitObs), o]; } }
    if (r.circ) { const id = derivedId(r.id, "m"), pc = parseCirc(r.circ); if (pc && pc.eq && !has(rec.measurements, id)) patch.measurements = [...live(rec.measurements), { id, year: +date.slice(0, 4), text: r.circ, ...pc, author: who, source: "terén", date }]; }
    if (r.ripe) patch.ripe = { from: r.ripe.from, to: r.ripe.to, src: "terén:" + r.id };
    if (obsKind(r) === "gone") { // strom zanikl: stav + poznámka s datem a autorem
      if (!(rec.status || []).includes("zaniklá")) patch.status = [...(rec.status || []), "zaniklá"];
      const line = `${date}${who ? " " + who : ""}: zaniklý${r.note ? " – " + r.note : ""}`; if (!(rec.note || "").includes(line)) patch.note = [rec.note, line].filter(Boolean).join(" | ");
    } else if (r.note && !r.fruit && !r.photos.length && !(rec.note || "").includes(r.note)) patch.note = [rec.note, `${date}${who ? " " + who : ""}: ${r.note}`].filter(Boolean).join(" | ");
    return patch;
  }, app.user);
  return tid;
}

// Stav zpracování jednotlivých záznamů (sdílí všechny počítače přes Syncthing):
// id → { st: "uloženo" | "zahozeno" | "upraveno", by, at, rec? } – u „upraveno“ je rec upravená verze, která čeká na přidání.
// Uložené se poznají i podle katalogu (isApplied), ale upravený nebo zahozený záznam jen odsud.
const STATE_FILE = "zpracovani.json";
async function readState() { try { return JSON.parse(await (await app.repo.readFile(INBOX_DIR, STATE_FILE)).text()) || {}; } catch (e) { return {}; } }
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
async function tidyFiles(items, state) {
  if (app.readOnly) return;
  for (const [file, x] of loaded) {
    if (!x.P) continue;
    if (x.P.doc.records.every(r => { const it = items.get(r.id); return !it || !isOpen(it, state); })) {
      await app.repo.writeFile(`${INBOX_DIR}/${DONE_DIR}`, file, new Blob([x.buf])); await app.repo.removeFile(INBOX_DIR, file); loaded.delete(file);
    }
  }
}
const timeCs = s => new Date(s).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
// pole pro úpravu podle druhu pozorování
function editFields(r) {
  const k = obsKind(r), f = r.fruit || {}, inp = (n, l, v, w = 90) => `<label>${l}<input name="${n}" value="${esc(v ?? "")}" style="width:${w}px"></label>`;
  const out = [];
  if (k === "newtree") out.push(inp("inv", "Inv. č.", r.tree.new.inv, 70), inp("name", "Název", r.tree.new.name, 240), inp("area", "Lokalita", r.tree.new.area, 180));
  if (k === "weight" || k === "mixed") out.push(inp("weightTotal", "Hmotnost (g)", f.weightTotal), inp("weightN", "Počet plodů", f.weightN, 70));
  if (k === "size" && f.sizes) out.push(inp("sizes", "Rozměry plodů – šířka×délka (cm), oddělte ;", sizesText(f.sizes), 320));
  else if (k === "size" || k === "mixed") out.push(inp("width", "Šířka (cm)", f.width, 70), inp("length", "Délka (cm)", f.length, 70), inp("sizeN", "Měřeno plodů", f.sizeN, 70));
  if (k === "sugar" || k === "mixed") out.push(inp("sugar", "Cukernatost (°Bx)", f.sugar, 70));
  if (k === "circ" || k === "mixed") out.push(inp("circ", "Obvod (cm)", r.circ, 140));
  if (k === "note" || k === "mixed" || k === "gone") out.push(`<label class="in-wide">Poznámka<textarea name="note" rows="2">${esc(r.note || "")}</textarea></label>`);
  if (r.photos?.length) out.push(`<label>Fotky jako<select name="phkind">${Object.entries(PHOTO_KINDS).map(([v, l]) => `<option value="${v}"${(r.photos[0].kind || "fruit") === v ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`);
  return out.join("");
}
function editedRecord(r, form) {
  const fd = new FormData(form), g = n => fd.has(n) ? String(fd.get(n)).trim() : undefined, nm = n => { const v = g(n); return v === undefined ? undefined : v === "" ? null : +v.replace(",", "."); };
  const e = structuredClone(r);
  if (e.tree.new && g("name") !== undefined) e.tree.new = { ...e.tree.new, inv: g("inv") || null, name: g("name") || e.tree.new.name, area: g("area") || null };
  const fr = { weightTotal: nm("weightTotal"), weightN: nm("weightN"), width: nm("width"), length: nm("length"), sizeN: nm("sizeN"), sugar: nm("sugar") };
  if (Object.values(fr).some(v => v !== undefined)) { e.fruit = { ...(e.fruit || {}) }; for (const [k, v] of Object.entries(fr)) if (v !== undefined) e.fruit[k] = v; if (Object.values(e.fruit).every(v => v == null)) e.fruit = null; }
  if (g("sizes") !== undefined) { const sz = sizesFrom(parseSizes(g("sizes"))); e.fruit = sz ? { ...(e.fruit || {}), ...sz } : null; }
  if (g("circ") !== undefined) e.circ = g("circ") || null;
  if (g("note") !== undefined) e.note = g("note") || null;
  if (g("phkind")) e.photos = e.photos.map(p => ({ ...p, kind: g("phkind") }));
  return e;
}

// force = po akci uživatele; samočinné obnovení (nové záznamy, odznak) rozepsanou úpravu nepřepíše
export async function renderInbox(el, force = false) {
  if (!el) return;
  if (!force && el.querySelector(".in-edit")) { el.dataset.stale = "1"; return; }
  delete el.dataset.stale;
  if (!el.innerHTML) el.innerHTML = `<p class="muted">Načítám…</p>`;
  const { items, bad, state } = await loadAll();
  if (!el.isConnected) return; // mezitím se záložka překreslila
  const ro = app.readOnly, open = [...items.values()].filter(it => isOpen(it, state));
  // nové stromy: navrhnout další volné inv. č. a lokalitu podle nejbližšího stromu (lze změnit v Upravit)
  const rec = new Map(), taken = new Set(app.trees.map(t => String(t.inv ?? "")));
  for (const it of open.slice().sort((a, b) => a.r.at.localeCompare(b.r.at))) {
    let r = curRec(it, state);
    if (r.tree.new && !app.byId[treeIdOf(r)]) {
      const n = { ...r.tree.new }; if (!n.inv) n.inv = nextInv(taken); if (!n.area) n.area = nearestArea(n); taken.add(String(n.inv));
      r = { ...r, tree: { new: n } };
    }
    rec.set(it.r.id, r);
  }
  // seskupit podle stromu a v něm podle autora
  const groups = new Map();
  for (const it of open) { const tid = treeIdOf(it.r); (groups.get(tid) || groups.set(tid, []).get(tid)).push(it); }
  const gl = [...groups.entries()].map(([tid, its]) => {
    const t = app.byId[tid], nt = its.find(it => it.r.tree.new) || [...items.values()].find(it => it.r.tree.new && treeIdOf(it.r) === tid);
    return { tid, its, t, label: t ? `${t.invLbl} · ${t.short}` : nt ? `nový strom: ${nt.r.tree.new.name}` : `neznámý strom ${tid}`, sort: t ? (t.invNum ?? 1e9) : -1 };
  }).sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label, "cs"));
  const row = it => { const r = rec.get(it.r.id), k = obsKind(r), edited = state[it.r.id]?.st === "upraveno";
    return `<li data-rid="${esc(r.id)}"><span class="in-ph">${(r.photos || []).map(p => `<img data-zip="${esc(it.file)}" data-f="${esc(p.file)}" alt="">`).join("")}</span>
      <span class="in-body"><b>${OBS[k].icon} ${esc(OBS[k].label)}</b>${k === "newtree" ? ` <span class="in-inv">inv. č. ${esc(r.tree.new.inv)}</span>` : ""} ${esc(obsValue(r))}${r.note && k !== "note" ? ` <span class="muted">„${esc(r.note)}“</span>` : ""}${edited ? ` <span class="in-tag">upraveno</span>` : ""}
        <span class="muted">· ${esc(timeCs(r.at))}</span>${k === "newtree" && r.tree.new.lat != null ? `<span class="muted"> · ${r.tree.new.lat.toFixed(5)}, ${r.tree.new.lon.toFixed(5)}</span>` : ""}</span>
      ${ro ? "" : `<span class="in-btns"><button class="btn sm primary" data-save>Přidat do katalogu</button><button class="btn sm" data-edit>Upravit</button><button class="btn sm" data-discard>Zahodit</button></span>`}</li>`; };
  const blocks = gl.map(g => {
    const byAuthor = new Map(); for (const it of g.its.sort((a, b) => a.r.at.localeCompare(b.r.at))) { const a = it.r.author || "neznámý autor"; (byAuthor.get(a) || byAuthor.set(a, []).get(a)).push(it); }
    return `<div class="in-tree" data-tid="${esc(g.tid)}"><div class="in-th">${g.t ? `<a data-id="${g.t.id}"><b>${esc(g.label)}</b></a>` : `<b>${esc(g.label)}</b>`}
        <span class="muted">${plural(g.its.length, "pozorování", "pozorování", "pozorování")}</span>${ro ? "" : `<button class="btn sm primary" data-savegroup>Přidat vše do katalogu (${g.its.length})</button>`}</div>
      ${[...byAuthor.entries()].map(([a, its]) => `<div class="in-auth"><div class="in-ah">👤 ${esc(a)}</div><ul>${its.map(row).join("")}</ul></div>`).join("")}</div>`;
  });
  el.innerHTML = `<div id="tgWrap"></div>
    <h3>Pozorování z telefonů${open.length ? ` (${open.length})` : ""}</h3><div id="tgPullRow"></div>
    <p class="muted" style="font-size:12.5px;margin:0 0 6px">Pozorování odeslaná z terénní aplikace, podle stromu a autora. Každé lze upravit, přidat do katalogu, nebo zahodit. Zpracovat je může kdokoli – stejné pozorování se nikdy neuloží dvakrát.</p>
    ${bad.map(([f, m]) => `<p class="err">⚠ ${esc(f)}: ${esc(m)}</p>`).join("")}
    <div>${blocks.join("") || `<p class="ok">✓ Žádná nezpracovaná pozorování z terénu.</p>`}</div>`;
  renderTg($("tgWrap")); renderPull($("tgPullRow"));
  el.querySelectorAll("img[data-zip]").forEach(img => { try { const f = loaded.get(img.dataset.zip).P.files.get(img.dataset.f); if (f) img.src = URL.createObjectURL(new Blob([f])); } catch (e) {} });
  el.querySelectorAll("a[data-id]").forEach(a => a.addEventListener("click", () => app.hooks.select(a.dataset.id, { fly: true })));
  if (ro) return;
  const done = async () => { const S = await readState(); await tidyFiles(items, S); await renderInbox(el, true); app.hooks.inboxChanged?.(); };
  const run = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (e) { console.error(e); toast("Nepodařilo se: " + esc(e.message || e), "err"); } await done(); };
  // přidat (případně upravený) záznam do katalogu; u stromu založeného v terénu nejdřív samotný strom
  const checkInv = r => { const inv = r.tree.new?.inv; if (!r.tree.new || app.byId[treeIdOf(r)] || !inv) return; const t = app.trees.find(x => String(x.inv) === String(inv));
    if (t) throw new Error(`inv. č. ${inv} už má strom ${t.short} – změňte ho v Upravit`); };
  const save = async it => {
    const r = rec.get(it.r.id), tid = treeIdOf(r);
    if (!app.byId[tid] && !r.tree.new) { const nt = [...items.values()].find(x => x.r.tree.new && treeIdOf(x.r) === tid && rec.has(x.r.id)); if (nt) { checkInv(rec.get(nt.r.id)); await applyRecord(rec.get(nt.r.id), nt.P.files); await markState([nt.r.id], "uloženo"); } }
    checkInv(r); await applyRecord(r, it.P.files); await markState([it.r.id], "uloženo");
    app.hooks.dataChanged?.(new Set([tid]), { keepDetail: true });
  };
  const itOf = b => items.get(b.closest("[data-rid]").dataset.rid);
  el.querySelectorAll("[data-save]").forEach(b => b.addEventListener("click", () => run(b, async () => { await save(itOf(b)); toast("Přidáno do katalogu."); })));
  el.querySelectorAll("[data-discard]").forEach(b => b.addEventListener("click", () => run(b, async () => { await markState([itOf(b).r.id], "zahozeno"); toast("Zahozeno."); })));
  el.querySelectorAll("[data-savegroup]").forEach(b => b.addEventListener("click", () => run(b, async () => {
    const g = gl.find(x => x.tid === b.closest("[data-tid]").dataset.tid), its = g.its.slice().sort((a, c) => (c.r.tree.new ? 1 : 0) - (a.r.tree.new ? 1 : 0));
    for (const it of its) await save(it);
    toast(`Přidáno do katalogu: ${plural(its.length, "pozorování", "pozorování", "pozorování")}.`);
  })));
  el.querySelectorAll("[data-edit]").forEach(b => b.addEventListener("click", () => {
    const li = b.closest("[data-rid]"), it = itOf(b);
    li.querySelector(".in-btns").remove();
    li.querySelector(".in-body").insertAdjacentHTML("beforeend", `<form class="in-edit">${editFields(rec.get(it.r.id))}<span class="in-btns"><button class="btn sm primary">Uložit</button><button type="button" class="btn sm" data-cancel>Zrušit</button></span></form>`);
    const form = li.querySelector("form");
    form.querySelector("[data-cancel]").addEventListener("click", () => renderInbox(el, true));
    // Uložit = jen uložit úpravu (čeká dál), do katalogu až tlačítkem Přidat do katalogu
    form.addEventListener("submit", e => { e.preventDefault(); run(form.querySelector("button"), async () => { await markState([it.r.id], "upraveno", editedRecord(rec.get(it.r.id), form)); toast("Úprava uložena – do katalogu ji přidáte tlačítkem Přidat do katalogu."); }); });
  }));
}
export async function inboxCount() {
  if (!app.repo) return 0;
  await pullTelegram();
  const { items, state } = await loadAll();
  return [...items.values()].filter(it => isOpen(it, state)).length;
}
