import { test } from "node:test";
import assert from "node:assert/strict";
import { Tg, encrypt, decrypt, newKey, inviteCode, parseInvite, packRef, findGroups, chunkBySize, digest, packDelay, pack, unpack } from "../src/core/tg.js";
import { packVerdict, packCaption, packChanges, changeLog, changeDetails, authorOf } from "../src/core/changes.js";
import { applyPatch } from "../src/core/model.js";
import { buildPack } from "../src/core/field.js";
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

test("balíček: úpravy se nasbírají, cizí změny se jen později ověří", () => {
  const now = 1e7, d = o => packDelay({ now, ...o });
  assert.equal(d({ first: true }), 60000, "po otevření katalogu"); assert.equal(d({}), 120000); assert.equal(d({ since: now - 300000 }), 120000);
  assert.equal(d({ since: now - 595000 }), 5000, "nejpozději 10 minut od první neodeslané"); assert.equal(d({ since: now - 9e6 }), 0);
  assert.equal(d({ hidden: true }), 30000); assert.equal(d({ hidden: true, since: now - 595000 }), 5000); assert.ok(d({ remote: true }) > d({}));
});

test("balíček: stejná data dají na každém počítači stejný balíček", () => {
  const T = ["c", "a", "b"].map((id, i) => ({ id, inv: null, short: "S" + i, has: id !== "b", archived: false, st: [], meas: [], fobs: [], photos: [], obv: null, fp: {}, lat: 50, lon: 14, tobs: [], nofruit: [], rec: { updated: "2026-0" + (i + 1) } }));
  const a = buildPack(T), b = buildPack([...T].reverse()); assert.deepEqual(a, b); assert.equal(JSON.stringify(a), JSON.stringify(b)); assert.equal(a.upto, "2026-03"); assert.ok(!("catalog" in a));
});

test("balíček: kdy stojí za odeslání", () => {
  const now = Date.parse("2026-12-28T12:00:00Z"), t = (id, o = {}) => ({ id, inv: id, short: id, lat: 1, lon: 1, nd: [], vp: {}, ...o }), P = (trees, o = {}) => ({ created: "2026-12-28T11:00:00Z", upto: "2026-12-28T10:00:00Z", trees, names: trees.map(x => x.short), pending: [], ...o });
  const none = { list: [], gone: [], recalc: 0 }, v = (p, old, ch = none) => packVerdict(p, old, ch, now), A = P([t("a"), t("b")]);
  assert.equal(v(A, null), "send"); assert.equal(v(A, P([t("b"), t("a")], { catalog: "Jiná složka" })), "same", "jiné pořadí a název složky");
  assert.equal(v(A, P([t("a", { alt: 5, typ: "S" }), t("b")])), "same", "starší verze s údaji navíc"); assert.equal(v(P(A.trees, { pending: ["n"] }), A), "same", "nový strom čeká na kontrolu");
  assert.equal(v(A, P(A.trees, { pending: ["n"] })), "send", "zamítnutý nový strom má z telefonu zmizet"); assert.equal(v(P([t("a", { obv: "120" }), t("b")]), A), "send"); assert.equal(v(P([t("a")]), A), "send");
  assert.equal(v(A, A, { ...none, list: [{}] }), "send"); const calc = [t("a", { vp: { circ: 5 } }), t("b")];
  assert.equal(v(P(calc), A), "same", "jen jinak spočítané priority"); assert.equal(v(P(calc), { ...A, created: "2026-12-28T05:00:00Z" }), "send", "po 6 hodinách");
  const newer = { ...A, trees: [t("a", { obv: "130" }), t("b")], upto: "2026-12-28T11:50:00Z" };
  assert.equal(v(A, newer), "stale", "tady ještě nejsou novější data"); assert.equal(v(A, { ...newer, upto: "2026-12-28T11:20:00Z" }), "send", "nečeká se donekonečna");
});

test("balíček: null = neposílat, souběžně poslaný balíček jiného počítače se porovná znovu", async () => {
  const { T, cfg } = setup(), mk = async id => { const j = JSON.stringify({ trees: [{ id }] }); return [j, await digest(j)]; }, a = await mk("a"), pc = new Tg(cfg);
  assert.equal(await pc.publishPack(...a, () => "x"), true); const d = T.S.desc, n = T.S.msgs.size;
  assert.equal(await pc.publishPack(...await mk("b"), () => null), false); assert.equal(T.S.desc, d); assert.equal(T.S.msgs.size, n);
  const other = await mk("c"), seen = [];
  assert.equal(await pc.publishPack(...await mk("b"), async old => { seen.push(old.trees[0].id); if (seen.length === 1) { T.S.files.set("JINY", await encrypt(cfg.key, await pack(other[0]))); T.S.desc = d.replace(/\[osk1:[^\]]*\]/, `[osk1:1:${other[1]}:JINY]`); return "první"; } return null; }), false);
  assert.deepEqual(seen, ["a", "c"]); assert.match(T.S.desc, /JINY/);
});

test("balíček: zabalený je mnohem menší, starší nezabalený se přečte také", async () => {
  const json = JSON.stringify({ trees: Array.from({ length: 300 }, (_, i) => ({ id: "t" + i, short: "Oskeruše č. " + i, zr: null })) }), z = await pack(json);
  assert.ok(z.length * 5 < new TextEncoder().encode(json).length, String(z.length)); assert.equal(await unpack(z), json); assert.equal(await unpack(new TextEncoder().encode(json)), json);
});

test("popis balíčku: přesně změny, které si ho vyžádaly", () => {
  const P = (T, o = {}) => ({ created: "5", names: T.map(t => t.rec.short), trees: T.filter(t => t.rec.lat != null).map(t => ({ id: t.id, inv: t.inv, short: t.rec.short, lat: t.rec.lat, obv: t.rec.measurements.at(-1)?.text, nd: [t.rec.photos.length], ...(t.rec.visit ? { vis: t.rec.visit.note } : {}) })), ...o });
  const at = h => new Date(Date.UTC(2026, 11, 27, h)).toISOString(), T0 = (id, inv) => ({ id, inv, rec: { type: "tree", id, short: "Tajná " + id, lat: 50, lon: 14, note: null, status: [], photos: [], measurements: [{ id: "m", text: "120", year: 2020, ts: "0" }], obs: [], created: at(0), history: [{ at: at(0), by: "import", fields: ["short"] }] } });
  let T = [T0("a", 13), T0("b", 5), T0("c", 740), T0("d", 8)]; const old = P(T, { created: at(5) });
  const step = (i, h, patch, who, from) => { T = T.map((t, k) => k === i ? { ...t, rec: applyPatch(t.rec, patch, who, at(h), from).rec } : t); };
  step(0, 6, { measurements: [{ id: "m", text: "120", year: 2020 }, { id: "n", text: "130", year: 2026 }] }, "Jana", "Petr");
  step(0, 7, { measurements: [{ id: "m", text: "120", year: 2020 }, { id: "n", text: "133", year: 2026 }] }, "Jana", "Petr"); // oprava před odesláním → jen výsledek
  step(1, 8, { short: "Tajemství", photos: [{ id: "p", kind: "tree", caption: "u chaty" }] }, "Jana"); step(1, 8.5, { mainPhoto: "p" }, "Jana");
  step(2, 9, { visit: { note: "klíče u souseda", at: at(9) } }, "Jana");
  step(3, 9, { cultivars: ["x"] }, "Eva"); // balíček nemění
  const now = P(T), ch = packChanges(T, now, old), c = packCaption(4, ch, { waiting: ["Petr"] });
  assert.equal(c, "🌳 Balíček stromů pro terén · 4 stromy\n\n• Petr\n   č. 13: obvod kmene 133 cm (2026)\n• Jana\n   č. 5: název; fotky přidáno: strom\n   č. 740: seznam k návštěvě přidáno\n• nové stromy z terénu čekají na kontrolu: 1 (Petr)");
  assert.deepEqual(ch.list.map(x => [x.id, x.at]), [["a", [at(6), at(7)]], ["b", [at(8)]], ["c", [at(9)]]]);
  // po odeslání už nic nezbývá; jen přepočet; smazaný a nový strom; změna, která dorazila později
  assert.equal(packChanges(T, now, now).list.length, 0);
  const re = structuredClone(old); re.trees[3].nd = [1]; const T3 = [T[3]];
  assert.match(packCaption(1, packChanges(T3, P(T3), { ...P(T3), trees: re.trees.slice(3), created: at(20) })), /Přepočet priorit a potřeb sběru \(1 strom\)/);
  const n = T0("e", 9); n.rec.created = n.rec.history[0].at = at(10); n.rec.history[0].by = "Eva";
  assert.match(packCaption(4, packChanges([...T.slice(1), n], P([...T.slice(1), n]), { ...now, created: at(9.5) })), /\n• Eva\n   č\. 9: nový strom\n• smazáno: č\. 13$/);
  assert.match(packCaption(4, packChanges(T, now, { ...old, created: at(20) })), /č\. 13: obvod kmene/);
  const v0 = structuredClone(now); v0.trees.forEach(t => Object.assign(t, { alt: 1, typ: "S", ph: 2 })); assert.match(packCaption(4, packChanges(T, now, v0)), /se nezměnily/, "údaje ze staršího formátu nejsou změna");
  // hromadná úprava: jen druhy; limit Telegramu
  const many = Array.from({ length: 300 }, (_, i) => T0("t" + i, i)), mo = P(many, { created: at(5) }), up = many.map((t, i) => ({ ...t, rec: applyPatch(t.rec, { measurements: [{ id: "m", text: String(100 + i), year: 2026 }] }, i < 200 ? "auto: přepočet" : "Autor s dlouhým jménem " + i, at(6)).rec }));
  const m = packCaption(300, packChanges(up, P(up), mo)); assert.ok(m.length <= 1024 && /… a další \(\d+\)$/.test(m), m);
  assert.match(packCaption(200, packChanges(up.slice(0, 200), P(up.slice(0, 200)), P(many.slice(0, 200), { created: at(5) }))), /• automatické úpravy \(přepočet\)\n   \d+ stromů: obvod kmene$/);
  assert.match(packCaption(4, null, { first: true }), /První seznam/); assert.match(packCaption(4, null), /nepodařilo stáhnout/);
});

test("historie: kdo údaj pořídil v terénu a kdo ho přidal", () => {
  const r = { type: "tree", id: "a", created: "s" };
  assert.deepEqual(applyPatch(r, { note: "x" }, "Jana", "t", "Petr").rec.history, [{ at: "t", by: "Jana", from: "Petr", fields: ["note"], was: { note: null } }]);
  assert.deepEqual(applyPatch(r, { note: "x" }, "Jana", "t", "Jana").rec.history, [{ at: "t", by: "Jana", fields: ["note"], was: { note: null } }]);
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

test("historie katalogu: dny, bloky práce s přestávkami, výběr", () => {
  const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).toISOString(), R = (id, history, o = {}) => ({ type: "tree", id, history, ...o });
  const recs = [
    R("a", [{ at: at(1, 8), by: "import", fields: ["name", "lat"] }, { at: at(5, 9), by: "Jana", from: "Petr", fields: ["measurements"] }, { at: at(5, 11), by: "Jana", fields: ["photos", "site"] }], { created: at(1, 8) }),
    R("b", [{ at: at(5, 11, 20), by: "Jana", fields: ["photos"] }, { at: at(5, 14), by: "Jana", fields: ["note"] }]),
    R("s", [{ at: at(4, 9), by: null, fields: ["rows"] }], { type: "orchard" }),
  ];
  const L = changeLog(recs), sum = d => d.rows.map(r => [r.who, r.by, r.first, r.last, r.items.map(x => x.id + x.i).join()]);
  assert.deepEqual(L.map(d => d.day), ["2026-12-05", "2026-12-04", "2026-12-01"]);
  assert.deepEqual(sum(L[0]), [["Jana", null, at(5, 14), at(5, 14), "b1"], ["Jana", null, at(5, 11), at(5, 11, 20), "b0,a2"], ["Petr", "Jana", at(5, 9), at(5, 9), "a1"]]);
  assert.deepEqual([L[1].rows[0].who, L[1].rows[0].items[0].labels, L[2].rows[0].items[0].labels], ["neznámý autor", ["řady"], ["nový strom"]]);
  const s = changeLog([], () => true, [{ at: at(6, 9), by: "Jana", text: "x" }])[0].rows[0]; assert.deepEqual([s.who, s.items[0].send.text], ["automatické úpravy", "x"]);
  assert.deepEqual(changeLog(recs, (r, c) => c.label === "fotky" && r.id === "a").map(d => sum(d)[0][4]), ["a2"]);
});

test("historie: přesné změny s původní a novou hodnotou", () => {
  let r = { type: "tree", id: "a", created: "0", short: "Stará", note: null, lat: 50, lon: 14, status: [], photos: [], obs: [], measurements: [{ id: "m", text: "120", year: 2020, ts: "0" }], history: [{ at: "0", by: "x", fields: ["short"] }] };
  const step = (at, patch) => { r = applyPatch(r, patch, "Jana", at).rec; }, D = i => changeDetails(r, i).map(d => `${d.label}: ${d.text}`);
  step("1", { measurements: [{ id: "m", text: "133", year: 2020 }, { id: "n", text: "140", year: 2026 }], short: "Nová" });
  step("2", { short: "Třetí", lat: 50.5, photos: [{ id: "p", kind: "tree" }, { id: "q", kind: "tree" }], visit: { note: "změřit", at: "2" } });
  step("3", { measurements: [{ id: "n", text: "141", year: 2026 }], photos: [{ id: "p", kind: "fruit" }, { id: "q", kind: "tree", gpsOrig: {} }], visit: null, status: ["zaniklá"], obs: [{ id: "o", kind: "height", value: 12.5 }] });
  assert.deepEqual(D(0), ["nový strom: "]);
  assert.deepEqual(D(1), ["obvod kmene: 120 cm (2020) → 133 cm (2020)", "obvod kmene: 140 cm (2026)", "název: Stará → Nová"], "nová hodnota i po další změně");
  assert.deepEqual(D(2), ["název: Nová → Třetí", "GPS: 50; 14 → 50,5; 14", "fotky: přidáno: strom (2×)", "seznam k návštěvě: přidáno: změřit"]);
  assert.deepEqual(D(3).sort(), ["fotky: opravena poloha: strom", "fotky: strom → plody", "kategorie: zaniklá", "obvod kmene: 140 cm (2026) → 141 cm (2026)", "obvod kmene: smazáno: 133 cm (2020)", "seznam k návštěvě: odebráno", "výška: 12,5 m"].sort());
  // starší historie bez was: nová hodnota, jen když ji od té doby nikdo nepřepsal
  const o = { type: "tree", id: "b", created: "0", note: "ahoj", _ts: { note: "5" }, measurements: [{ id: "m", text: "99", year: 1959, ts: "5" }], history: [{ at: "4", by: "x", fields: ["note", "measurements"] }, { at: "5", by: "x", fields: ["note", "measurements"] }] };
  assert.deepEqual(changeDetails(o, 1).map(d => d.text), ["ahoj", "99 cm (1959)"]); assert.deepEqual(changeDetails(o, 0).map(d => d.text), ["", ""]);
  // velké a dopočítané části se do historie neukládají
  const f = applyPatch({ ...r, fruitObs: [{ id: "f", width: 2, auto: { fruits: [1] }, ts: "0" }] }, { fruitObs: [{ id: "f", width: 3 }], site: { key: 1 } }, "Jana", "9").rec.history.at(-1);
  assert.deepEqual(f.was, { fruitObs: { f: { id: "f", width: 2 } } });
});

test("historie: automatické úpravy mají jednoho autora", () => {
  const a = (by, fields = ["note"], o = {}) => { const x = authorOf({ by, fields, ...o }); return [x.who, x.by, x.why]; }, A = "automatické úpravy";
  assert.deepEqual([a("import"), a("import fotek"), a("výběr hlavních fotek"), a("auto: oprava GPS"), a("Jana", ["site"])],
    [[A, null, "import"], [A, null, "import fotek"], [A, null, "výběr hlavních fotek"], [A, null, "oprava GPS"], [A, null, "stažení stanovištních údajů"]]);
  const F = "František Blachowicz"; // jeden člověk pod více jmény
  assert.deepEqual([a("F"), a("Frantisek Blachowicz"), a("František", ["note"], { from: "F" }), a("F", ["note"], { from: "Petr" })], [[F, null, null], [F, null, null], [F, null, null], ["Petr", F, null]]);
  assert.deepEqual([a("Jana", ["site", "note"]), a("Jana", ["note"], { from: "Petr" }), a("bbb"), a(null)], [["Jana", null, null], ["Petr", "Jana", null], ["bbb", null, null], ["neznámý autor", null, null]]);
});
