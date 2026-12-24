#!/usr/bin/env node
// Nastaví výměnu dat přes Telegram bez klikání v aplikaci: z tokenu bota (proměnná prostředí) najde skupinu,
// zkontroluje práva bota a zapíše telegram.json do složky katalogu – Syncthing ho rozešle a všechny počítače
// ho načtou samy. Telefony se pak připojí QR kódem (záložka Z terénu → Připojit telefon).
//
//   TELEGRAM_TOKEN=… node tools/telegram-setup.mjs --catalog data [--proxy https://….workers.dev] [--chat <id>] [--new-key] [--dry-run]
//
// --proxy    adresa Cloudflare Workeru pro stahování souborů (tools/telegram-proxy.js); bez ní se ponechá dosavadní
// --chat     id skupiny, když je bot ve více skupinách (vypíše se seznam)
// --new-key  vytvořit nový šifrovací klíč i pro stejnou skupinu (připojené telefony je pak nutné připojit znovu)
// Token se nikam nevypisuje. Existující nastavení se stejným botem a skupinou si klíč ponechá.
import { NodeDir } from "./nodefs.mjs";
import { Repo } from "../src/core/repo.js";
import { Tg, TG_FILE, findGroups, newKey } from "../src/core/tg.js";

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : null; };
const CATALOG = opt("catalog") || "data", CHAT = opt("chat"), PROXY = opt("proxy"), NEWKEY = args.includes("--new-key"), DRY = args.includes("--dry-run");
const token = (process.env[opt("token-env") || "TELEGRAM_TOKEN"] || "").trim();
const die = m => { console.error(m); process.exit(1); };
if (!/^\d+:[\w-]{20,}$/.test(token)) die("Proměnná TELEGRAM_TOKEN chybí nebo nemá tvar tokenu (123456789:AA…).");

const repo = new Repo(new NodeDir(CATALOG));
if (!(await repo.readMarker())) die(`${CATALOG} není složka katalogu.`);

const { bot, chats } = await findGroups(token).catch(e => die("Telegram: " + e.message));
console.log(`Bot: @${bot.username}`);
if (!chats.length) die("Bot zatím o žádné skupině neví. Přidejte ho do skupiny jako správce, napište tam libovolnou zprávu a spusťte znovu.");
let chat = CHAT ? chats.find(c => String(c.id) === String(CHAT)) : chats.length === 1 ? chats[0] : null;
if (!chat) die(`${CHAT ? "Skupina " + CHAT + " nenalezena. " : ""}Bot je ve více skupinách – vyberte --chat:\n` + chats.map(c => `  --chat ${c.id}   ${c.title}`).join("\n"));
console.log(`Skupina: ${chat.title} (${chat.id})`);

const old = await repo.readAux(TG_FILE);
const keep = old && old.key && old.token === token && String(old.chat) === String(chat.id) && !NEWKEY;
const proxy = (PROXY ?? old?.proxy ?? "").replace(/\/+$/, "");
const cfg = { token, chat: chat.id, title: chat.title, key: keep ? old.key : newKey(), proxy, created: keep ? old.created : new Date().toISOString(), by: keep ? old.by ?? null : "telegram-setup" };
const tg = new Tg(cfg);
const miss = await tg.missingRights().catch(e => die("Telegram: " + e.message));
console.log(miss.length ? `⚠ Bot nemá práva: ${miss.join(", ")} – doplňte je v nastavení správců skupiny, jinak telefony nemohou odesílat.` : "Práva bota: v pořádku.");
if (!proxy) console.log("⚠ Chybí --proxy (adresa Cloudflare Workeru) – bez ní prohlížeč soubory z Telegramu nestáhne.");
else {
  // ověřit proxy: odpovídá s hlavičkou pro prohlížeč a nepustí cizí cesty
  const r = await fetch(`${proxy}/file/bot${bot.id}:x/nic`, { headers: { Origin: "https://example.org" } }).catch(e => ({ err: e.message }));
  if (r.err) console.log(`⚠ Proxy ${proxy} nedostupná: ${r.err}`);
  else if (r.headers.get("access-control-allow-origin") !== "*") console.log(`⚠ Proxy ${proxy} neposílá hlavičku Access-Control-Allow-Origin – je nasazený kód z tools/telegram-proxy.js?`);
  else console.log(`Proxy: ${proxy} odpovídá.`);
}
if (old && old.key && !keep) console.log(`⚠ ${TG_FILE} už existuje (${old.title || old.chat}) – přepíše se a vznikne nový klíč; dříve připojené telefony bude nutné připojit znovu.`);
if (DRY) { console.log("--dry-run: nic se nezapsalo."); process.exit(0); }
await repo.writeAux(TG_FILE, cfg);
console.log(`Zapsáno ${CATALOG}/${TG_FILE}${keep ? " (klíč ponechán)" : " (nový klíč)"}. Počítače ho načtou samy; telefony připojte QR kódem v záložce Z terénu.`);
