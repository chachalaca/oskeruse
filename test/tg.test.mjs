import { test } from "node:test";
import assert from "node:assert/strict";
import { Tg, encrypt, decrypt, newKey, inviteCode, parseInvite, packRef, findGroups, chunkBySize, digest, packDelay, pack, unpack } from "../src/core/tg.js";
import { packCaption } from "../src/core/changes.js";
import { applyPatch } from "../src/core/model.js";
import { fakeTelegram } from "./fake-telegram.mjs";

const setup = (o) => { const T = fakeTelegram(o); globalThis.__tgFetch = T.fetch; const cfg = { token: T.token, chat: T.chatId, key: newKey(), title: T.title, proxy: "https://proxy.example.workers.dev" }; return { T, cfg }; };

test("šifrování: tam a zpět, cizí klíč neprojde", async () => {
  const k = newKey(), data = new TextEncoder().encode("50.5272475N, 14.0108600E ".repeat(100));
  const enc = await encrypt(k, data);
  assert.ok(!new TextDecoder().decode(enc).includes("50.527"));
  assert.deepEqual(await decrypt(k, enc), data);
  await assert.rejects(decrypt(newKey(), enc), /jiným klíčem/);
  await assert.rejects(decrypt(k, data), /není to soubor/);
});

test("pozvánka: kód i odkaz s kódem", () => {
  const c = { token: "123456:AAbbCCddEEffGGhhIIjjKKll", chat: -1001234567890, key: newKey(), title: "Oskeruše terén", proxy: "", user: "Jana Nováková" };
  const code = inviteCode(c);
  const want = { ...c, title: "" }; // název skupiny ani proxy v kódu nejsou
  assert.deepEqual(parseInvite(code), want);
  assert.deepEqual(parseInvite(`https://example.org/osk/#pripojit=${code}`), want);
  assert.deepEqual(parseInvite(`Ahoj, tady je pozvánka:\n${code}\n`), want);
  assert.throws(() => parseInvite("nic"), /není kód/);
  assert.throws(() => parseInvite(code.slice(0, 60)), /poškozený|neúplný/);
});

test("nastavení: nalezení skupiny a práv bota", async () => {
  const { T, cfg } = setup();
  const g = await findGroups(T.token);
  assert.equal(g.bot.id, T.botId); assert.deepEqual(g.chats, [{ id: T.chatId, title: T.title }]);
  assert.deepEqual(await new Tg(cfg).missingRights(), []);
  await assert.rejects(findGroups("999:wrongwrongwrongwrongwrong"), /neplatný token/);
  const { cfg: c2 } = setup({ rights: false });
  assert.deepEqual(await new Tg(c2).missingRights(), ["správce skupiny"]);
  await assert.rejects(new Tg(c2).sendRecords(new Uint8Array(10), "teren-a.zip", "x"), /potřebná práva/);
});

test("fronta: telefony pošlou, počítač vybere všechno a odepne", async () => {
  const { T, cfg } = setup();
  const phone = new Tg({ ...cfg }), pc = new Tg({ ...cfg });
  await phone.sendRecords(new TextEncoder().encode("A"), "teren-jana-1.zip", "Jana · 1 záznam");
  await phone.sendRecords(new TextEncoder().encode("B"), "teren-petr-1.zip", "Petr · 1 záznam");
  await phone.sendRecords(new TextEncoder().encode("C"), "teren-jana-2.zip", "Jana · 1 záznam");
  const got = [];
  const r = await pc.pullQueue(async (name, bytes) => got.push([name, new TextDecoder().decode(bytes)]));
  assert.equal(r.got, 3); assert.deepEqual(got.map(x => x[1]).sort(), ["A", "B", "C"]);
  assert.ok(got.every(([n]) => /^teren-.*\.zip$/.test(n)));
  assert.equal(T.S.pins.length, 0);
  assert.equal(T.S.msgs.size, 3, "zprávy zůstávají jako záloha");
  assert.equal((await pc.pullQueue(async () => assert.fail())).got, 0);
});

test("fronta: chyba uložení nechá zprávu připnutou, poškozený soubor ji neblokuje", async () => {
  const { T, cfg } = setup();
  const phone = new Tg({ ...cfg }), pc = new Tg({ ...cfg });
  await phone.sendRecords(new TextEncoder().encode("A"), "teren-a.zip", "");
  await assert.rejects(pc.pullQueue(async () => { throw new Error("disk"); }), /disk/);
  assert.equal(T.S.pins.length, 1);
  const bad = new Tg({ ...cfg, key: newKey() });
  await bad.sendRecords(new TextEncoder().encode("X"), "teren-cizi.zip", "");
  const r = await pc.pullQueue(async () => {});
  assert.equal(r.got, 1); assert.equal(r.bad.length, 1); assert.match(r.bad[0], /teren-cizi/);
  assert.equal(T.S.pins.length, 0);
});

test("fronta: ruční připnutí cizí zprávy se ohlásí", async () => {
  const { T, cfg } = setup();
  await new Tg(cfg).sendRecords(new TextEncoder().encode("A"), "teren-a.zip", "");
  T.humanPin("sraz v sobotu v 9");
  const r = await new Tg(cfg).pullQueue(async () => {});
  assert.equal(r.got, 0); assert.match(r.foreign.text, /sraz/);
});

test("balíček: zveřejnění, stažení jen při změně, stará zpráva se smaže", async () => {
  const { T, cfg } = setup();
  const pc = new Tg({ ...cfg }), phone = new Tg({ ...cfg });
  assert.equal(await phone.fetchPack(null), null);
  const p1 = JSON.stringify({ app: "oskeruse-balicek", trees: [{ id: "a", lat: 50.5 }] }), h1 = await digest(p1);
  assert.equal(await pc.publishPack(p1, h1, "Balíček"), true);
  assert.equal(await pc.publishPack(p1, h1, "Balíček"), false, "stejný obsah se neposílá znovu");
  assert.ok(T.S.desc.length <= 255 && packRef(T.S.desc).hash === h1, T.S.desc);
  const got = await phone.fetchPack(null); assert.equal(got.pack.trees[0].id, "a");
  assert.deepEqual(await phone.fetchPack(h1), { same: true, hash: h1 });
  const first = packRef(T.S.desc).msg;
  const p2 = JSON.stringify({ app: "oskeruse-balicek", trees: [{ id: "b" }] });
  await pc.publishPack(p2, await digest(p2), "Balíček");
  assert.ok(!T.S.msgs.has(first)); assert.equal((await phone.fetchPack(h1)).pack.trees[0].id, "b");
  assert.equal(T.S.desc.match(/\[osk1:/g).length, 1);
});

test("stahování jen přes proxy (Telegram u souborů nepovolí prohlížeči přístup)", async () => {
  const { T, cfg } = setup();
  const p = JSON.stringify({ app: "oskeruse-balicek", trees: [] }), h = await digest(p);
  await new Tg({ ...cfg, proxy: "" }).publishPack(p, h, "");          // počítač bez proxy
  await assert.rejects(new Tg({ ...cfg, proxy: "" }).fetchPack(null), /chybí adresa pro stahování/);
  await assert.rejects(new Tg({ ...cfg, proxy: "https://api.telegram.org" }).fetchPack(null), /nedostupný/);
  assert.equal((await new Tg(cfg).fetchPack(null)).pack.app, "oskeruse-balicek");
  assert.equal(parseInvite(inviteCode({ ...cfg, proxy: undefined })).proxy, "");
  // počítač s proxy doplní adresu do popisu (balíček se kvůli tomu znovu neposílá)…
  const nMsgs = T.S.msgs.size;
  assert.equal(await new Tg(cfg).publishPack(p, h, ""), true);
  assert.equal(T.S.msgs.size, nMsgs); assert.ok(T.S.desc.length <= 255 && T.S.desc.includes("[oskp:https://proxy.example.workers.dev]"), T.S.desc);
  assert.equal(await new Tg(cfg).publishPack(p, h, ""), false);
  // …a telefon se starou pozvánkou bez proxy si ji vezme sám
  let saved = null; const phone = new Tg({ ...cfg, proxy: "" }, { onProxy: c => { saved = c.proxy; } });
  assert.equal((await phone.fetchPack(null)).pack.app, "oskeruse-balicek");
  assert.equal(saved, "https://proxy.example.workers.dev");
});

test("dávky pod limitem velikosti", () => {
  assert.deepEqual(chunkBySize([5, 5, 5, 20, 1], x => x, 10), [[5, 5], [5], [20], [1]]);
  assert.deepEqual(chunkBySize([], x => x, 10), []);
});

test("strom založený v telefonu: vidět, dokud čeká; po zahození / smazání zmizí", async () => {
  const { localTreeVisible } = await import("../src/core/field.js");
  const r = { sent: "2026-12-24T10:00:00Z" }, id = "abc";
  assert.equal(localTreeVisible({ sent: null }, { created: "2026-12-24T11:00:00Z", pending: [] }, id), true, "neodeslaný");
  assert.equal(localTreeVisible(r, null, id), true, "bez balíčku");
  assert.equal(localTreeVisible(r, { created: "2026-12-24T11:00:00Z" }, id), true, "starý balíček bez pending");
  assert.equal(localTreeVisible(r, { created: "2026-12-24T09:00:00Z", pending: [] }, id), true, "balíček starší než odeslání");
  assert.equal(localTreeVisible(r, { created: "2026-12-24T11:00:00Z", pending: [id] }, id), true, "čeká na kontrolu");
  assert.equal(localTreeVisible(r, { created: "2026-12-24T11:00:00Z", pending: [] }, id), false, "zahozen nebo smazán");
});

test("balíček: první úprava hned, další 15 s po poslední, při stálých úpravách do 2 minut", () => {
  const T = 1e6;
  assert.equal(packDelay(true, 0, 0, T), 60000, "po otevření katalogu");
  assert.equal(packDelay(false, 0, 0, T), 500, "první úprava"); assert.equal(packDelay(false, 0, T - 15000, T), 500, "první po klidu");
  assert.equal(packDelay(false, 0, T - 3000, T), 15000, "další krátce po odeslané"); assert.equal(packDelay(false, T - 90000, T - 5000, T), 15000);
  assert.equal(packDelay(false, T - 30000, T - 20000, T), 15000, "když už něco čeká, neposílá se zvlášť");
  assert.equal(packDelay(false, T - 115000, T - 1000, T), 5000, "odklad jen do 2 minut od první neodeslané"); assert.equal(packDelay(false, T - 500000, T - 1000, T), 0);
});

test("balíček: zabalený je mnohem menší, starší nezabalený se přečte také", async () => {
  const json = JSON.stringify({ trees: Array.from({ length: 300 }, (_, i) => ({ id: "t" + i, short: "Oskeruše č. " + i, zr: null })) }), z = await pack(json);
  assert.ok(z.length * 5 < new TextEncoder().encode(json).length, String(z.length)); assert.equal(await unpack(z), json); assert.equal(await unpack(new TextEncoder().encode(json)), json);
});

test("popis balíčku: co se změnilo a kdo, bez názvů a poloh", () => {
  const now = Date.parse("2026-12-27T12:00:00Z"), at = h => new Date(now - h * 36e5).toISOString();
  const T = (id, inv, history, o = {}) => ({ id, inv, rec: { created: "2020-01-01T00:00:00.000Z", history, ...o } });
  const P = (trees, o = {}) => ({ trees: trees.map(t => ({ id: t.id, inv: t.inv, short: "Tajná " + t.id, lat: 50.5, lon: 14 })), ...o });
  const trees = [
    T("a", 13, [{ at: at(100), by: "Starý", fields: ["note"] }, { at: at(2), by: "Jana", from: "Petr", fields: ["measurements", "photos"] }]),
    T("b", 5, [{ at: at(3), by: "Petr", fields: ["measurements", "photos", "site"] }, { at: at(1), by: "Jana", fields: ["lat", "lon"] }]),
    T("c", 740, [{ at: at(4), by: "Jana", fields: ["name", "lat"] }], { created: at(4) }),
  ];
  const c = packCaption(trees, P(trees, { pending: ["x"] }), { ...P([...trees, { id: "z", inv: 99 }]), created: at(1) }, now);
  assert.equal(c, "🌳 Balíček stromů pro terén · 3 stromy\n\nZměny za posledních 24 hodin:\n• Jana: GPS (č. 5); nový strom (č. 740)\n• Petr: obvod kmene, fotky (č. 5, 13)\n• smazáno: č. 99\n• nové stromy z terénu čekají na kontrolu: 1");
  // minulý balíček starší než den → změny od něj; starší změna, která dorazila později, se pozná z rozdílu balíčků
  assert.match(packCaption(trees, P(trees), { ...P(trees), created: at(120) }, now), /Změny od 22\. ?12\. ?2026:[^]*Starý: poznámka \(č\. 13\)/);
  const late = [T("d", 7, [{ at: at(60), by: "Eva", fields: ["measurements", "note"] }])], op = P(late); op.trees[0].obv = "100";
  assert.match(packCaption(late, P(late), { ...op, created: at(1) }, now), /• Eva: obvod kmene \(č\. 7\)$/);
  assert.match(packCaption(late, P(late), { ...P(late), created: at(1) }, now), /Přepočet priorit/);
  const obs = [T("o", 8, [{ at: at(1), by: "Eva", fields: ["obs"] }], { obs: [{ id: "1", kind: "threat", ts: at(1) }, { id: "2", kind: "height", ts: at(9) }] })];
  assert.match(packCaption(obs, P(obs), null, now), /• Eva: ohrožení \(č\. 8\)$/);
  // hodně autorů i stromů se vejde do limitu Telegramu
  const many = Array.from({ length: 300 }, (_, i) => T("t" + i, i, [{ at: at(1), by: "Autor s dlouhým jménem " + i % 60, fields: ["note", "photos"] }])), m = packCaption(many, P(many), null, now);
  assert.ok(m.length <= 1024 && /… a další \(\d+\)$/.test(m), m);
});

test("historie: kdo údaj pořídil v terénu a kdo ho přidal", () => {
  const r = { type: "tree", id: "a" };
  assert.deepEqual(applyPatch(r, { note: "x" }, "Jana", "t", "Petr").rec.history, [{ at: "t", by: "Jana", from: "Petr", fields: ["note"] }]);
  assert.deepEqual(applyPatch(r, { note: "x" }, "Jana", "t", "Jana").rec.history, [{ at: "t", by: "Jana", fields: ["note"] }]);
});

test("balíček: popis změn dostane minulý balíček, chyba popisu odeslání nezastaví", async () => {
  const { T, cfg } = setup(), cap = () => T.S.msgs.get(packRef(T.S.desc).msg).caption;
  const mk = async id => { const j = JSON.stringify({ app: "oskeruse-balicek", trees: [{ id }] }); return [j, await digest(j)]; };
  await new Tg(cfg).publishPack(...await mk("a"), old => "minulý " + old); assert.equal(cap(), "minulý null");
  await new Tg(cfg).publishPack(...await mk("b"), old => old.trees[0].id); assert.equal(cap(), "a");
  await new Tg(cfg).publishPack(...await mk("c"), () => { throw new Error("x"); }); assert.match(cap(), /Balíček/);
  // balíček od jiného počítače se stáhne; bez proxy odejde i tak
  const other = await mk("d"), id = 1; T.S.files.set("JINY", await encrypt(cfg.key, await pack(other[0]))); T.S.desc = `[osk1:${id}:${other[1]}:JINY]`;
  await new Tg(cfg).publishPack(...await mk("e"), old => old.trees[0].id); assert.equal(cap(), "d");
  T.S.desc = `[osk1:${id}:${other[1]}:JINY]`;
  await new Tg({ ...cfg, proxy: "" }).publishPack(...await mk("f"), old => "bez: " + old); assert.equal(cap(), "bez: null");
});
