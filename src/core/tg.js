// Telegram jako schránka pro výměnu dat mezi telefony a počítači – zdarma, bez vlastního serveru.
//
// Soukromá skupina v Telegramu + bot (správce skupiny). Telefon i počítač mluví s Telegramem přímo z prohlížeče
// (jen GET a POST s FormData – na požadavky s JSON Telegram nepovolí prohlížeči přístup).
// Všechno, co odchází, je zašifrované (AES-GCM, 256 bitů). Klíč je jen v katalogu (telegram.json) a v pozvánce
// (QR kód) – Telegram ani členové skupiny bez aplikace polohy stromů nevidí.
//
// Fronta záznamů z terénu: telefon pošle teren-….zip.osk a zprávu připne. Boti nedostávají vlastní zprávy
// (getUpdates), proto počítač čte frontu přes getChat.pinned_message = nejnovější připnutá zpráva; uloží soubor
// do prichozi/, zprávu odepne a pokračuje další. Zpráva sama zůstává ve skupině jako záloha.
// Stahování souborů: Telegram u souborů (api.telegram.org/file/…) nepovolí prohlížeči přečíst odpověď (chybí CORS),
// proto se stahují přes malou proxy na Cloudflare Workers (cfg.proxy, kód v tools/telegram-proxy.js) – vidí jen šifrovaná data.
// Balíček stromů: počítač pošle teren-balicek.json.osk a odkaz na něj zapíše do popisu skupiny
// („[osk1:<id zprávy>:<otisk>:<file_id>]“); telefon si ho podle otisku stáhne, jen když se změnil.
export const TG_FILE = "telegram.json";
const API = "https://api.telegram.org";
const te = new TextEncoder(), td = new TextDecoder();
const F = (...a) => (globalThis.__tgFetch || fetch)(...a); // end-to-end test podstrčí falešný Telegram

export const b64u = {
  enc(b) { let s = ""; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); },
  dec(s) { s = s.replace(/-/g, "+").replace(/_/g, "/"); const bin = atob(s + "=".repeat((4 - s.length % 4) % 4)); const b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return b; },
};

/* ---------- šifrování ---------- */
const MAGIC = "OSKE1";
export const newKey = () => b64u.enc(crypto.getRandomValues(new Uint8Array(32)));
const aesKey = k => crypto.subtle.importKey("raw", b64u.dec(k), "AES-GCM", false, ["encrypt", "decrypt"]);
export async function encrypt(key, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(key), typeof data === "string" ? te.encode(data) : data));
  const out = new Uint8Array(5 + 12 + ct.length); out.set(te.encode(MAGIC)); out.set(iv, 5); out.set(ct, 17); return out;
}
// balíček stromů se před šifrováním zabalí (gzip, asi 9× menší); unpack přečte i nezabalený ze starší verze na počítači
const pipe = async (data, tr) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(tr)).arrayBuffer());
export const pack = json => pipe(json, new CompressionStream("gzip"));
export async function unpack(b) {
  if (b[0] !== 0x1f || b[1] !== 0x8b) return td.decode(b);
  if (typeof DecompressionStream === "undefined") throw new Error("telefon má příliš starý systém – aktualizujte ho (iPhone aspoň iOS 16.4)");
  return td.decode(await pipe(b, new DecompressionStream("gzip")));
}
export async function decrypt(key, buf) {
  const b = new Uint8Array(buf);
  if (td.decode(b.subarray(0, 5)) !== MAGIC) throw new Error("není to soubor z aplikace Oskeruše");
  try { return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.subarray(5, 17) }, await aesKey(key), b.subarray(17))); }
  catch (e) { throw new Error("soubor nejde rozšifrovat – je zašifrovaný jiným klíčem (stará pozvánka?)"); }
}
export async function digest(s) { const h = new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode(s))); return [...h.subarray(0, 6)].map(x => x.toString(16).padStart(2, "0")).join(""); }

/* ---------- pozvánka (QR kód / text) ---------- */
// co nejkratší (QR kód se pak dá vyfotit i z menší obrazovky): adresu proxy si telefon vezme z popisu skupiny
export const inviteCode = c => "OSK1." + b64u.enc(te.encode(JSON.stringify({ t: c.token, c: c.chat, k: c.key, ...(c.user ? { u: c.user } : {}) })));
export function parseInvite(text) {
  const m = /OSK1\.([A-Za-z0-9_-]{40,})/.exec(String(text || ""));
  if (!m) throw new Error("v textu není kód pozvánky (začíná OSK1.)");
  let j; try { j = JSON.parse(td.decode(b64u.dec(m[1]))); } catch (e) { throw new Error("kód pozvánky je poškozený – zkopírujte ho celý"); }
  if (!/^\d+:[\w-]{20,}$/.test(j.t || "") || !j.c || !j.k || b64u.dec(j.k).length !== 32) throw new Error("kód pozvánky je neúplný");
  return { token: j.t, chat: j.c, key: j.k, title: j.n || "", proxy: j.p || "", user: j.u || "" };
}

/* ---------- volání Telegramu ---------- */
const errText = j => {
  const d = j.description || "";
  if (j.error_code === 401) return "neplatný token bota";
  if (j.error_code === 403) return "bot není ve skupině (byl odebrán?)";
  if (/chat not found/i.test(d)) return "skupina nenalezena";
  if (/not enough rights|administrator rights|CHAT_ADMIN_REQUIRED/i.test(d)) return "bot nemá ve skupině potřebná práva – nastavte ho jako správce (připínání zpráv, změna informací o skupině)";
  if (/file is too big/i.test(d)) return "soubor je pro Telegram příliš velký";
  return d || "chyba Telegramu " + (j.error_code || "");
};
let lastPack = null; // naposledy odeslaný balíček z tohoto počítače { hash, json }
export class Tg {
  constructor(cfg, { onMigrate, onProxy } = {}) { this.cfg = cfg; this.onMigrate = onMigrate; this.onProxy = onProxy; }
  get botId() { return +String(this.cfg.token).split(":")[0]; }
  async call(method, params = {}, { chat = true, retry = 2 } = {}) {
    const fd = new FormData();
    if (chat) fd.append("chat_id", String(this.cfg.chat));
    for (const [k, v] of Object.entries(params)) if (v != null) {
      if (v instanceof Blob) fd.append(k, v, v.name || k); else fd.append(k, typeof v === "object" ? JSON.stringify(v) : String(v));
    }
    let r;
    const empty = fd.keys().next().done; // prázdný formulář Telegram odmítne (HTTP 400) – pak GET
    try { r = await F(`${API}/bot${this.cfg.token}/${method}`, empty ? undefined : { method: "POST", body: fd }); }
    catch (e) { throw Object.assign(new Error("Telegram je nedostupný – bez signálu?"), { offline: true }); }
    const j = await r.json().catch(() => ({ ok: false, error_code: r.status, description: "HTTP " + r.status }));
    if (j.ok) return j.result;
    const to = j.parameters?.migrate_to_chat_id; // skupina se změnila na „supergroup“ a dostala nové id
    if (to && chat && retry) { this.cfg.chat = to; await this.onMigrate?.(this.cfg); return this.call(method, params, { chat, retry: retry - 1 }); }
    if (j.error_code === 429 && retry) { await new Promise(res => setTimeout(res, Math.min(30, j.parameters?.retry_after || 3) * 1000)); return this.call(method, params, { chat, retry: retry - 1 }); }
    throw Object.assign(new Error(errText(j)), { code: j.error_code });
  }
  chat() { return this.call("getChat"); }
  async download(fileId) {
    if (!this.cfg.proxy) throw new Error("chybí adresa pro stahování souborů (proxy) – nastavte ji na počítači a načtěte nový QR kód");
    const f = await this.call("getFile", { file_id: fileId }, { chat: false });
    let r; try { r = await F(`${this.cfg.proxy.replace(/\/+$/, "")}/file/bot${this.cfg.token}/${f.file_path}`); } catch (e) { throw Object.assign(new Error("Telegram je nedostupný – bez signálu?"), { offline: true }); }
    if (!r.ok) throw new Error("soubor z Telegramu nejde stáhnout (HTTP " + r.status + ")");
    return new Uint8Array(await r.arrayBuffer());
  }
  async sendFile(bytes, name, caption) {
    return this.call("sendDocument", { document: new File([bytes], name, { type: "application/octet-stream" }), caption, disable_notification: true });
  }
  // práva bota ve skupině – vrátí seznam chybějících
  async missingRights() {
    const m = await this.call("getChatMember", { user_id: this.botId });
    if (m.status === "creator") return [];
    if (m.status !== "administrator") return ["správce skupiny"];
    return [["can_pin_messages", "připínání zpráv"], ["can_change_info", "změna informací o skupině"], ["can_delete_messages", "mazání zpráv"]].filter(([k]) => m[k] === false).map(x => x[1]);
  }

  /* telefon → fronta */
  async sendRecords(zipBytes, name, caption) {
    const m = await this.sendFile(await encrypt(this.cfg.key, zipBytes), name + ".osk", caption);
    await this.call("pinChatMessage", { message_id: m.message_id, disable_notification: true });
    return m.message_id;
  }
  /* fronta → počítač. save(name, zipBytes) uloží soubor (chyba = zpráva zůstane připnutá a zkusí se příště). */
  async pullQueue(save, check = () => {}) {
    const out = { got: 0, bad: [], foreign: null }, seen = new Set();
    for (let i = 0; i < 300; i++) {
      const pm = (await this.chat()).pinned_message;
      if (!pm || seen.has(pm.message_id)) break; seen.add(pm.message_id);
      const name = pm.document?.file_name || "";
      if (pm.from?.id !== this.botId || !/^teren-.*\.zip\.osk$/.test(name)) { out.foreign = pm; break; }
      let bytes = null;
      try { bytes = await decrypt(this.cfg.key, await this.download(pm.document.file_id)); check(bytes); }
      catch (e) { if (e.offline) throw e; out.bad.push(`${name}: ${e.message}`); bytes = null; }
      if (bytes) { await save(name.replace(/\.osk$/, ""), bytes); out.got++; }
      await this.call("unpinChatMessage", { message_id: pm.message_id });
    }
    return out;
  }

  /* balíček stromů */
  // popis skupiny nese i adresu proxy – telefony si ji odtud vezmou samy (bez nového QR kódu)
  // caption = text, nebo funkce (minulý balíček | null, byl nějaký?) → { text, json, hash } nebo jen text (vysvětlení změn; když selže,
  // balíček odejde i bez něj); null = není proč posílat, ve skupině zůstane minulý
  async publishPack(json, hash, caption, tries = 3) {
    let ch = await this.chat(); const old = packRef(ch.description), proxy = (this.cfg.proxy || "").replace(/\/+$/, "");
    const sameProxy = !proxy || proxyRef(ch.description) === proxy;
    if (old && old.hash === hash && sameProxy) return false;
    let mark, keep = old?.hash === hash; const make = caption;
    if (!keep && typeof caption === "function") {
      try { const r = await caption(old ? await this.prevPack(old) : null, !!old); if (r === null) keep = !!old; else if (typeof r === "string") caption = r; else ({ text: caption, json = json, hash = hash } = r); }
      catch (e) { console.warn("Telegram – popis změn", e); caption = "🌳 Balíček stromů pro terén"; }
      if (keep && sameProxy) return false;
      ch = await this.chat(); const now = packRef(ch.description); // mezitím mohl balíček poslat jiný počítač: porovnat znovu s jeho
      if (now?.hash !== old?.hash && tries > 1) return this.publishPack(json, hash, make, tries - 1);
      if (old?.hash === hash) keep = true;
    }
    if (keep) mark = `[osk1:${old.msg}:${old.hash}:${old.file}]`; // jen doplnit adresu proxy
    else {
      const m = await this.sendFile(await encrypt(this.cfg.key, await pack(json)), "teren-balicek.json.osk", caption); mark = `[osk1:${m.message_id}:${hash}:${m.document.file_id}]`;
      lastPack = { hash, json };
    }
    if (proxy) mark += ` [oskp:${proxy}]`;
    const base = (ch.description || "").replace(MARK_G, "").replace(PMARK_G, "").trim() || "Oskeruše – výměna dat z terénu (šifrované, otevírá je jen aplikace).";
    await this.call("setChatDescription", { description: (base.slice(0, Math.max(0, 254 - mark.length)).trim() + " " + mark).trim() });
    if (old && !keep) await this.call("deleteMessage", { message_id: old.msg }).catch(() => {});
    return true;
  }
  async readPack(file) { return JSON.parse(await unpack(await decrypt(this.cfg.key, await this.download(file)))); }
  // minulý balíček pro popis změn: vlastní z paměti, od jiného počítače stáhnout jednou (nejvýš 10 s, ať nezdrží odeslání)
  async prevPack(ref) {
    if (lastPack?.hash === ref.hash) return JSON.parse(lastPack.json);
    let t; const late = new Promise(res => { t = setTimeout(res, 10000, null); });
    try { const p = await Promise.race([this.readPack(ref.file).catch(() => null), late]); if (p) lastPack = { hash: ref.hash, json: JSON.stringify(p) }; return p; } finally { clearTimeout(t); }
  }
  async fetchPack(haveHash) {
    const desc = (await this.chat()).description, ref = packRef(desc), p = proxyRef(desc);
    if (p && p !== this.cfg.proxy) { this.cfg.proxy = p; await this.onProxy?.(this.cfg); }
    if (!ref) return null;
    if (ref.hash === haveHash) return { same: true, hash: ref.hash };
    return { pack: await this.readPack(ref.file), hash: ref.hash };
  }
}
const MARK = /\[osk1:(\d+):(\w+):([\w-]+)\]/, MARK_G = /\s*\[osk1:[^\]]*\]/g, PMARK = /\[oskp:(https:\/\/[^\]\s]+)\]/, PMARK_G = /\s*\[oskp:[^\]]*\]/g;
export const proxyRef = desc => (PMARK.exec(desc || "") || [])[1] || null;
export function packRef(desc) { const m = MARK.exec(desc || ""); return m ? { msg: +m[1], hash: m[2], file: m[3] } : null; }

// Za jak dlouho po změně katalogu poslat balíček. Každé odeslání je zpráva ve skupině, proto se úpravy sbírají: 2 minuty klidu od poslední
// vlastní úpravy, při stálých úpravách nejpozději 10 minut od první neodeslané. Když uživatel přejde jinam (hidden), půl minuty.
// Změny od jiného počítače (remote) posílá ten, kde vznikly; ostatní jen po delší době ověří, že se to stalo (třeba byl zavřený).
// Po otevření katalogu (first) minuta, ať se nejdřív načtou změny ze složky. since = první neodeslaná změna (0 = nic nečeká)
export const PACK_WAIT = { first: 60000, quiet: 120000, max: 600000, hidden: 30000, remote: 300000 };
export const packDelay = ({ first = false, remote = false, hidden = false, since = 0, now }, W = PACK_WAIT) => first ? W.first : remote ? W.remote
  : Math.max(0, Math.min(hidden ? W.hidden : W.quiet, (since || now) + W.max - now));

/* ---------- nastavení: najít skupiny, kam byl bot přidán ---------- */
export async function findGroups(token) {
  const tg = new Tg({ token });
  const bot = await tg.call("getMe", {}, { chat: false });
  const ups = await tg.call("getUpdates", { timeout: 0 }, { chat: false });
  const chats = new Map();
  for (const u of ups) {
    const m = u.message || u.my_chat_member || u.edited_message, c = m?.chat;
    if (!c || !/group/.test(c.type)) continue;
    if (u.message?.migrate_to_chat_id) { chats.delete(c.id); chats.set(u.message.migrate_to_chat_id, c.title); continue; }
    if (u.my_chat_member && /left|kicked/.test(u.my_chat_member.new_chat_member?.status)) { chats.delete(c.id); continue; }
    chats.set(c.id, c.title);
  }
  return { bot, chats: [...chats].map(([id, title]) => ({ id, title })) };
}

// rozdělí záznamy do dávek, aby každý soubor byl pod limitem stahování botem (20 MB)
export function chunkBySize(items, sizeOf, max = 15e6) {
  const out = []; let cur = [], s = 0;
  for (const it of items) { const n = sizeOf(it); if (cur.length && s + n > max) { out.push(cur); cur = []; s = 0; } cur.push(it); s += n; }
  if (cur.length) out.push(cur); return out;
}
