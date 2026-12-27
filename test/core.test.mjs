import { test } from "node:test";
import assert from "node:assert/strict";
import { photoFar } from "../src/core/photocheck.js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { sizesFrom } from "../src/core/field.js";
import { emptyTree, applyPatch, mergeRecords, parseCirc, circText, parseCoords, live, serialize, parseRecord, conflictBase, validateTree, fruitObsFrom, parseHabitat, mainPhotoOf, sdOf, roughWhy } from "../src/core/model.js";
import { Repo } from "../src/core/repo.js";
import { NodeDir } from "../tools/nodefs.mjs";

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), "osk-"));

test("obvod kmene", () => {
  assert.deepEqual(parseCirc("170"), { stems: [170], eq: 170, approx: null });
  assert.equal(parseCirc("105+97+36").eq, 147);
  assert.equal(parseCirc("cca 200").approx, true);
  assert.equal(parseCirc(""), null);
  assert.deepEqual(parseCirc("12,18,32").stems, [12, 18, 32]);
  assert.deepEqual(parseCirc("47a54").stems, [47, 54]);
  assert.equal(parseCirc("do 20 cm").bound, "max");
  const g = parseCirc("33; 66; 72+20; 49+52");
  assert.deepEqual(g.members, [[33], [66], [72, 20], [49, 52]]); assert.deepEqual(g.stems, [72, 20]); assert.equal(g.eq, 75);
  const v = parseCirc("190, výmladky 29+37");
  assert.deepEqual(v.stems, [190]); assert.deepEqual(v.sprouts, [29, 37]); assert.equal(v.eq, 190);
  assert.equal(circText(v), "190, výmladky 29+37"); assert.equal(circText(g), "33; 66; 72+20; 49+52"); assert.equal(circText(parseCirc("do 20")), "do 20");
  assert.deepEqual(parseCirc("neměřeno").stems, []);
});

test("souřadnice v různých formátech", () => {
  assert.deepEqual(parseCoords("50.5272475N, 14.0108600E"), { lat: 50.5272475, lon: 14.01086 });
  assert.deepEqual(parseCoords("50,5272475, 14,01086"), { lat: 50.5272475, lon: 14.01086 });
  assert.deepEqual(parseCoords("14.01086E, 50.5272475N"), { lat: 50.5272475, lon: 14.01086 });
  const d = parseCoords(`50°31'38.09"N 14°0'39.10"E`); assert.ok(Math.abs(d.lat - 50.527247) < 1e-5 && Math.abs(d.lon - 14.010861) < 1e-5);
  assert.deepEqual(parseCoords("https://mapy.cz/turisticka?x=14.0108600&y=50.5272475&z=17"), { lat: 50.5272475, lon: 14.01086 });
  assert.deepEqual(parseCoords("https://www.google.com/maps/search/?api=1&query=50.5272475,14.01086"), { lat: 50.5272475, lon: 14.01086 });
  assert.equal(parseCoords("nic"), null);
});

test("úprava zapisuje časy polí a historii", () => {
  const t = emptyTree("abc");
  const { rec, changed } = applyPatch(t, { name: "Ohnivka", alt: 383 }, "Eva", "2026-01-01T00:00:00Z");
  assert.deepEqual(changed, ["name", "alt"]);
  assert.equal(rec._ts.name, "2026-01-01T00:00:00Z");
  assert.equal(rec.history.length, 1);
  const r2 = applyPatch(rec, { name: "Ohnivka" }, "Eva");
  assert.equal(r2.changed.length, 0);
});

test("slučování: různá pole se spojí, stejné pole vyhraje novější", () => {
  const base = applyPatch(emptyTree("x"), { name: "A", alt: 300, measurements: [{ id: "m1", year: 2020, text: "170" }] }, "u", "2026-01-01T00:00:00Z").rec;
  const a = applyPatch(base, { alt: 310, note: "od A" }, "a", "2026-02-01T00:00:00Z").rec;
  const b = applyPatch(base, { note: "od B", height: 9, measurements: [...base.measurements, { id: "m2", year: 2026, text: "180" }] }, "b", "2026-02-02T00:00:00Z").rec;
  const m1 = mergeRecords(a, b), m2 = mergeRecords(b, a);
  assert.deepEqual(m1, { ...m2, _ts: m1._ts }); // nezávisí na pořadí
  assert.equal(m1.alt, 310); assert.equal(m1.height, 9); assert.equal(m1.note, "od B");
  assert.deepEqual(live(m1.measurements).map(m => m.id).sort(), ["m1", "m2"]);
});

test("slučování: smazaná položka se nevrátí", () => {
  const base = applyPatch(emptyTree("x"), { measurements: [{ id: "m1", text: "1" }, { id: "m2", text: "2" }] }, "u", "2026-01-01T00:00:00Z").rec;
  const a = applyPatch(base, { measurements: base.measurements.filter(m => m.id !== "m1") }, "a", "2026-02-01T00:00:00Z").rec;
  const b = applyPatch(base, { name: "jiná změna" }, "b", "2026-02-02T00:00:00Z").rec;
  assert.deepEqual(live(mergeRecords(a, b).measurements).map(m => m.id), ["m2"]);
  assert.deepEqual(live(mergeRecords(b, a).measurements).map(m => m.id), ["m2"]);
});

test("pozorování plodů: průměr a slučování po položkách", () => {
  const o = fruitObsFrom({ date: "2026-09-20", weightTotal: "81", weightN: "10", author: "Míra" }, "o1");
  assert.equal(o.weight, 8.1); assert.equal(o.weightN, 10); assert.equal(o.width, null); assert.equal(o.sizeN, null);
  assert.equal(fruitObsFrom({ weightTotal: "", width: "0" }), null);
  const s = fruitObsFrom({ width: 2.4, length: 2.8, sizeN: 18 }, "o2"); assert.equal(s.weight, null); assert.equal(s.sizeN, 18); assert.equal(s.sugar, null);
  // rozptyl mezi plody: SD, počet délek a odhad měřítka jen když jsou známé (starší záznamy se nemění)
  assert.ok(!("widthSd" in s) && !("lengthN" in s) && !("approx" in s));
  const z = sizesFrom([[2, 3], [3, null], [4, 5]]), q = fruitObsFrom({ ...z, approx: true }, "o3");
  assert.deepEqual([q.width, q.widthSd, q.length, q.lengthSd, q.sizeN, q.lengthN, q.approx], [3, 1, 4, 1.41, 3, 2, true]); assert.ok(!("sizes" in q));
  assert.equal(sdOf([2.4]), null); assert.ok(!("widthSd" in fruitObsFrom(sizesFrom([[2.4, 2.8]]))));
  assert.match(roughWhy(q), /jen 3 plody.*měřítko/); assert.equal(roughWhy({ sizeN: 10 }), null); assert.match(roughWhy({ weightN: 4 }, "weight"), /jen 4/);
  assert.equal(fruitObsFrom({ sugar: "19,6" }).sugar, 19.6); assert.equal(fruitObsFrom({ sugar: "120" }), null);
  const base = applyPatch(emptyTree("t1"), { name: "x" }, "a", "2026-01-01T00:00:00Z").rec;
  const a = applyPatch(base, { fruitObs: [o] }, "a", "2026-01-02T00:00:00Z").rec;
  const b = applyPatch(base, { fruitObs: [s] }, "b", "2026-01-03T00:00:00Z").rec;
  const m = mergeRecords(a, b);
  assert.deepEqual(live(m.fruitObs).map(x => x.id).sort(), ["o1", "o2"]);
  assert.ok(serialize(m).indexOf('"fruitObs"') > serialize(m).indexOf('"measurements"'));
});

test("strukturovaná doba zrání", async () => {
  const { parseRipe, ripeLabel } = await import("../src/core/fruit.js");
  const L = (t, o) => ripeLabel(parseRipe(t, o));
  assert.equal(L("pol. 9"), "pol. IX."); assert.equal(L("IX."), "IX."); assert.equal(L("zač. X"), "zač. X.");
  assert.equal(L("konec září, zač. října", { strict: true }), "kon. IX. – zač. X.");
  assert.equal(L("přelom srpna a září", { strict: true }), "kon. VIII. – zač. IX.");
  assert.equal(L("od 2. poloviny září", { strict: true }), "pol. IX. – kon. IX.");
  assert.equal(L("zraje do pol. září", { strict: true }), "zač. IX. – pol. IX.");
  assert.equal(L("Krásné plody, 16.9.2023", { strict: true }), "");
  assert.equal(L("VIII–IX největší"), "kon. VIII. – zač. IX.");
});

test("typ stanoviště podle metodiky", () => {
  assert.equal(parseHabitat("LV").main, "L"); assert.equal(parseHabitat("LV").label, "lesní · výstavek"); assert.equal(parseHabitat("SE").main, "S"); assert.ok(parseHabitat("VLP").poly); assert.equal(parseHabitat("VLP").clean, "VL");
  assert.equal(parseHabitat("P").clean, null); assert.equal(parseHabitat("P").main, "");
  assert.equal(parseHabitat("EL").label, "ekotonový · lesní");
  assert.equal(parseHabitat(null), null);
  assert.deepEqual(parseHabitat("X").unknown, ["X"]);
});

test("serializace je stabilní a čitelná zpět", () => {
  const t = applyPatch(emptyTree("x"), { name: "N" }, "u").rec;
  assert.deepEqual(parseRecord(serialize(t), "x"), t);
  assert.equal(conflictBase("abc.sync-conflict-20261121-101500-ABCDEFG.json"), "abc.json");
});

test("kontrola duplicitního inv. č.", () => {
  const a = { ...emptyTree("a"), name: "A", inv: "22" }, b = { ...emptyTree("b"), name: "B", inv: "22" };
  assert.ok(validateTree(a, [a, b]).some(e => e.f === "inv"));
});

test("úložiště: založení, zápis, mezipaměť, změna zvenku, konflikt", async () => {
  const dir = await tmp();
  const cache = new Map();
  const c = { async all() { return cache; }, put(k, v) { cache.set(k, v); }, del(k) { cache.delete(k); } };
  const repo = new Repo(new NodeDir(dir), { cache: c });
  assert.equal(await repo.readMarker(), null);
  await repo.createCatalog("Test", "Eva");
  const t = await repo.create("tree", { ...emptyTree("t1"), name: "Ohnivka", inv: "22" }, "Eva");
  assert.equal(t.createdBy, "Eva");
  await repo.update("tree", "t1", r => ({ alt: 383 }), "Eva");

  // nová instance: vše z mezipaměti, žádný soubor se nečte znovu
  const repo2 = new Repo(new NodeDir(dir), { cache: c });
  await repo2.loadFromCache();
  assert.equal(repo2.get("tree", "t1").alt, 383);
  const r = await repo2.scan();
  assert.equal(r.changed.size, 0);

  // změna souboru zvenku (jako po synchronizaci)
  const p = path.join(dir, "stromy", "t1.json");
  const ext = applyPatch(JSON.parse(await fs.readFile(p, "utf8")), { height: 12 }, "Jan", "2099-01-01T00:00:00Z").rec;
  await fs.writeFile(p, serialize(ext)); await fs.utimes(p, new Date(), new Date(Date.now() + 5000));
  const r2 = await repo2.scan();
  assert.ok(r2.changed.has("t1")); assert.equal(repo2.get("tree", "t1").height, 12);

  // zápis vždy vychází z aktuálního stavu na disku
  const ext2 = applyPatch(ext, { note: "zvenku" }, "Jan", "2099-01-02T00:00:00Z").rec;
  await fs.writeFile(p, serialize(ext2));
  await repo2.update("tree", "t1", () => ({ crown: 3 }), "Eva");
  const disk = JSON.parse(await fs.readFile(p, "utf8"));
  assert.equal(disk.note, "zvenku"); assert.equal(disk.crown, 3);

  // konfliktní kopie od Syncthingu
  const conf = applyPatch(ext2, { ripening: "IX." }, "Petr", "2099-01-03T00:00:00Z").rec;
  await fs.writeFile(path.join(dir, "stromy", "t1.sync-conflict-20261121-101500-ABCDEFG.json"), serialize(conf));
  await repo2.scan();
  assert.equal(repo2.conflicts.length, 1);
  const res = await repo2.resolveConflicts();
  assert.equal(res.merged, 1);
  const fin = JSON.parse(await fs.readFile(p, "utf8"));
  assert.equal(fin.ripening, "IX."); assert.equal(fin.crown, 3); assert.equal(fin.note, "zvenku");
  assert.deepEqual((await fs.readdir(path.join(dir, "stromy"))), ["t1.json"]);

  // smazaný soubor zmizí z katalogu
  await fs.unlink(p);
  const r3 = await repo2.scan();
  assert.ok(r3.removed.has("t1")); assert.equal(repo2.get("tree", "t1"), null);
});

test("úložiště: chybný soubor se nahlásí, ostatní se načtou", async () => {
  const dir = await tmp();
  const repo = new Repo(new NodeDir(dir));
  await repo.createCatalog("T");
  await repo.create("tree", { ...emptyTree("ok"), name: "ok" });
  await fs.writeFile(path.join(dir, "stromy", "bad.json"), "{ nejde");
  await fs.writeFile(path.join(dir, "stromy", ".syncthing.x.json.tmp"), "x");
  const r = new Repo(new NodeDir(dir)); await r.scan();
  assert.equal(r.list("tree").length, 1);
  assert.equal(r.errors.length, 1); assert.match(r.errors[0].path, /bad\.json/);
});

test("režim jen pro čtení: složka ze seznamu souborů (webkitdirectory)", async () => {
  const { dirFromFileList } = await import("../src/core/filelist-dir.js");
  const dir = await tmp();
  const w = new Repo(new NodeDir(dir)); await w.createCatalog("T");
  await w.create("tree", { ...emptyTree("a1"), name: "A" }); await w.create("tree", { ...emptyTree("b2"), name: "B" });
  await fs.mkdir(path.join(dir, "foto", "a1"), { recursive: true }); await fs.writeFile(path.join(dir, "foto", "a1", "p.webp"), "x");
  const files = [];
  const walk = async (d, rel) => { for (const e of await fs.readdir(d, { withFileTypes: true })) { const p = path.join(d, e.name), r = rel + "/" + e.name;
    if (e.isDirectory()) await walk(p, r); else { const f = new File([await fs.readFile(p)], e.name, { lastModified: 1 }); Object.defineProperty(f, "webkitRelativePath", { value: r }); files.push(f); } } };
  await walk(dir, "katalog");
  const ro = new Repo(dirFromFileList(files), { readOnly: true });
  assert.equal((await ro.readMarker()).name, "T");
  await ro.scan();
  assert.deepEqual(ro.list("tree").map(t => t.name).sort(), ["A", "B"]);
  assert.equal(await (await ro.photoFile("foto/a1/p.webp")).text(), "x");
  await assert.rejects(ro.update("tree", "a1", () => ({ name: "X" })), /jen pro čtení/);
});

test("vlastnosti plodů z poznámky", async () => {
  const { fruitTraits } = await import("../src/core/fruit.js");
  const f = (n, z) => fruitTraits(n, z);
  assert.deepEqual(f("První zralé plody (2020) nalezeny už na konci srpna, plody jsou velké a chuťově dobré, výrazné lenticely").size, ["velké"]);
  assert.equal(f("První zralé plody (2020) nalezeny už na konci srpna, plody jsou velké a chuťově dobré").ripe.lab, "konec VIII.");
  assert.deepEqual(f("Mladý stromek, cca 3 m, neplodí, původ neznámý").yield, ["neplodí / bez plodů"]);
  assert.deepEqual(f("má dost prostoru, plody sbírá zvěř").yield, ["plodí"]);
  assert.deepEqual(f("jablíčkovitý plod").colour, []);
  assert.deepEqual(f("velké zelenožluté plody").colour, ["zelenožlutý"]);
  assert.deepEqual(f("velké zelenožluté plody").size, ["velké"]);
  assert.equal(f("2025mnoho plodů, ale menší velikost, zraje do pol. září").ripe.lab, "polovina IX.");
  assert.deepEqual(f("2025mnoho plodů, ale menší velikost").size, ["menší"]);
  assert.equal(f("menší plody, švy okolo drobného pupku, pěkně vybarvené, do pol IX").ripe.lab, "polovina IX.");
  assert.equal(f("Velká dutina v kmeni, s červenou turistickou značkou").any, false);
  assert.equal(f("cca 5 let, semenáč").any, false);
  assert.equal(f("", "zač. X").ripe.lab, "X.");
  assert.equal(f("v roce 2023 zralé plody pod stromem ve velkém množství ještě 18.11 !!!").ripe.lab, "XI.");
});

test("husté oblasti: dvě skupiny a osamělý strom", async () => {
  const { denseAreas } = await import("../src/core/clusters.js");
  const at = (lat, lon, n, step = .0008) => [...Array(n)].map((_, i) => ({ lat: lat + (i % 3) * step, lon: lon + Math.floor(i / 3) * step, id: lat + ":" + i }));
  const pts = [...at(50.50, 14.00, 12), ...at(50.60, 14.20, 9), { lat: 50.70, lon: 14.40, id: "sam" }, ...at(50.40, 13.90, 5)];
  const A = denseAreas(pts, { eps: 300, minPts: 8, gap: 0 });
  assert.equal(A.length, 2);
  assert.deepEqual(A.map(a => a.members.length), [12, 9]);
  assert.ok(A.every(a => a.shape.length >= 1 && a.shape[0][0].length >= 3 && a.areaKm2 > 0));
  assert.ok(!A.some(a => a.members.some(p => p.id === "sam")));
});

test("husté oblasti: blízké oblasti se sloučí podle odstupu", async () => {
  const { denseAreas } = await import("../src/core/clusters.js");
  const at = (lat, lon) => [...Array(6)].map((_, i) => ({ lat: lat + (i % 2) * .0005, lon: lon + Math.floor(i / 2) * .0005 }));
  const pts = [...at(50.5, 14.0), ...at(50.5, 14.0085)]; // mezera cca 500 m
  const sep = denseAreas(pts, { eps: 300, minPts: 4, gap: 0 });
  assert.equal(sep.length, 2); assert.ok(sep[0].nearest > 400 && sep[0].nearest < 600);
  const merged = denseAreas(pts, { eps: 300, minPts: 4, gap: 700 });
  assert.equal(merged.length, 1); assert.equal(merged[0].members.length, 12); assert.equal(merged[0].nearest, null);
});

test("husté oblasti: obrys podle stromů je menší než konvexní a může mít víc částí", async () => {
  const { denseAreas } = await import("../src/core/clusters.js");
  const at = (lat, lon) => [...Array(6)].map((_, i) => ({ lat: lat + (i % 2) * .0005, lon: lon + Math.floor(i / 2) * .0005 }));
  const pts = [...at(50.5, 14.0), ...at(50.5, 14.0085)];
  const [c] = denseAreas(pts, { eps: 300, minPts: 4, gap: 700, convex: true }), [n] = denseAreas(pts, { eps: 300, minPts: 4, gap: 700 });
  assert.equal(c.shape.length, 1); assert.equal(n.shape.length, 2); // sloučená oblast = dvě oddělené části
  assert.ok(n.areaKm2 < c.areaKm2 && n.areaKm2 > 0);
});

test("husté oblasti: vyhlazení spojí části a zvětšuje plochu až ke konvexnímu obalu", async () => {
  const { denseAreas } = await import("../src/core/clusters.js");
  const at = (lat, lon) => [...Array(6)].map((_, i) => ({ lat: lat + (i % 2) * .0005, lon: lon + Math.floor(i / 2) * .0005 }));
  const pts = [...at(50.5, 14.0), ...at(50.5, 14.0085)], o = { eps: 300, minPts: 4, gap: 700 };
  const a = [0, 150, 600].map(smooth => denseAreas(pts, { ...o, smooth })[0]), c = denseAreas(pts, { ...o, convex: true, pad: 150 })[0];
  assert.equal(a[0].shape.length, 2); assert.equal(a[2].shape.length, 1);
  assert.ok(a[0].areaKm2 < a[1].areaKm2 && a[1].areaKm2 <= a[2].areaKm2 && a[2].areaKm2 <= c.areaKm2 * 1.02);
});

test("oblasti v katalogu: členové, zaniklé, bez GPS podle místa, názvy bez okrajových míst", async () => {
  const { zonesFor, OUTSIDE } = await import("../src/core/clusters.js");
  const T = [];
  for (let i = 0; i < 10; i++) T.push({ id: "a" + i, lat: 50.5 + (i % 3) * .0006, lon: 14 + Math.floor(i / 3) * .0006, has: true, area: i < 7 ? "Skalky" : i < 9 ? "Encovany" : "Kočka" });
  T.push({ id: "dead", lat: 50.5012, lon: 14.0006, has: true, area: "Skalky", dead: true });
  T.push({ id: "nogps", has: false, area: "Skalky" }, { id: "nogps2", has: false, area: "Jinde" });
  T.push({ id: "far", lat: 50.7, lon: 14.4, has: true, area: "Jinde" });
  const { byId, zones } = zonesFor(T);
  assert.equal(zones.length, 1);
  assert.equal(zones[0].name, "Skalky – Encovany"); // Kočka má 10 % → vynechána
  assert.equal(byId.get("dead"), zones[0].name); assert.equal(byId.get("nogps"), zones[0].name);
  assert.equal(byId.get("nogps2"), OUTSIDE); assert.equal(byId.get("far"), OUTSIDE);
});

test("vlastnosti plodů jako pole stromu (návrh z poznámky, normalizace)", async () => {
  const { fruitPropsFromNote: p, normFruit } = await import("../src/core/fruit.js");
  assert.deepEqual(p("plody dozrávají na konci září, žluté jen s jemným červeným líčkem, velmi dobré", "").fruit,
    { shape: null, colour: ["žlutý", "s líčkem / dvoubarevný"], nice: null, seeds: null, taste: "dobrá" });
  assert.equal(p("má chuťově výborné plody (2019)", "").fruit.taste, "výborná");
  assert.equal(p("slabší kmen", "Nevýrazná chuť").fruit.taste, "nevýrazná");
  assert.equal(p("výborný stav stromu", "").fruit, null); // „výborný“ bez vztahu k plodům
  assert.equal(p("plody obsahují více semen i 5 a více!!!", "").fruit.seeds, "hodně (5 a více)");
  const r = p("pěkné žluté plody, kulaté i oválné", "");
  assert.equal(r.fruit.nice, true); assert.equal(r.fruit.shape, "jablkovitý / kulatý"); assert.equal(r.ambiguous.length, 1);
  assert.equal(normFruit({ shape: "čtvercový", colour: ["modrý"], nice: false }), null);
  assert.deepEqual(normFruit({ colour: ["žlutý", "modrý"], nice: true }), { shape: null, colour: ["žlutý"], nice: true, seeds: null, taste: null });
});

test("potřeby sběru podle standardů katalogu", async () => {
  const { needsFor, activeNeeds, inSeason, topPri, badgeFor, NEED } = await import("../src/core/needs.js");
  const NOW = new Date("2026-09-20");
  const T = (o = {}) => ({ archived: false, st: [], has: true, lat: 50.5, lon: 14, acc: 3, poly: false, typ: "S", ripe: { from: 27, to: 29 },
    fp: { shape: "hruškovitý", colour: ["žlutý"], seeds: "běžně (2–4)", taste: "dobrá" }, rec: { note: "plodí", ripening: null },
    meas: [{ year: 2024, eq: 150, stems: [150], text: "150" }],
    fobs: [2022, 2023, 2024].map(y => ({ date: `${y}-09-10`, weight: 10, weightN: 10, width: 2, length: 2, sizeN: 10 })),
    photos: [{ kind: "tree", date: "2025-05-01" }, { kind: "fruit", date: "2025-09-01" }, { kind: "fruit", date: "2024-09-10" }, { kind: "seed", date: "2024-09-01" }], ...o });
  const c = t => needsFor(t, NOW).map(n => `${n[0]}${n[1]}`);
  assert.deepEqual(c(T()), [], "strom podle standardů nemá potřeby");
  assert.deepEqual(c(T({ st: ["zaniklá"] })), []); assert.deepEqual(c(T({ archived: true })), []);
  assert.deepEqual(c(T({ st: ["nenalezena"] })), ["exist1"]);
  assert.ok(c(T({ rec: { note: "nenalezen při poslední návštěvě", ripening: null } })).includes("exist1"));
  assert.ok(!c(T({ meas: [{ year: 2001, eq: 150, stems: [150], text: "150" }], fobs: [], photos: [] })).includes("exist1"), "starý záznam bez potřeby ověření");
  assert.ok(c(T({ meas: [] })).includes("circ1")); assert.ok(c(T({ st: ["mladá"], meas: [] })).includes("circ2"));
  assert.ok(c(T({ meas: [{ year: 2019, eq: 150, stems: [150], text: "150" }] })).includes("circ3"), "obvod starší 5 let: nízká priorita");
  assert.ok(c(T({ meas: [{ year: null, eq: 150, stems: [150], text: "150" }] })).includes("circ2"), "bez roku");
  assert.ok(c(T({ meas: [{ year: 2016, eq: 200, stems: [200], text: "200" }, { year: 2024, eq: 150, stems: [150], text: "150" }] })).includes("circ1"), "pokles obvodu = nevěrohodné");
  assert.ok(c(T({ meas: [{ year: 2024, eq: 150, stems: [150], text: "cca 150", approx: true }] })).includes("circ2"));
  assert.ok(c(T({ poly: true })).includes("circ2"), "vícekmen jedním číslem");
  // poloha podle přesnosti
  assert.ok(c(T({ acc: 40 })).includes("pos1")); assert.ok(c(T({ acc: 15 })).includes("pos2")); assert.ok(!c(T({ acc: null })).some(x => x.startsWith("pos")), "neuvedená přesnost bez potřeby"); assert.ok(c(T({ acc: 8 })).includes("pos3"));
  { const far = { kind: "tree", date: "2025-05-01", gps: { lat: 50.502, lon: 14 } }; // fotka daleko od stromu není důvod upřesňovat polohu, hlásí se u fotky
    assert.ok(!c(T({ photos: [far, ...T().photos.slice(1)] })).some(x => x.startsWith("pos")));
    const at = { lat: 50.5, lon: 14 }; assert.ok(Math.abs(photoFar(at, far) - 222) < 3);
    assert.equal(photoFar(at, { ...far, kind: "fruit" }), null); assert.equal(photoFar(at, { ...far, checked: true }), null); assert.equal(photoFar(at, { ...far, gps: { lat: 50.5003, lon: 14 } }), null); }
  // fotka stromu: žádná vysoká, >10 let střední, 5–10 let nízká; s chybějícím typem stanoviště
  const noPh = needsFor(T({ typ: null, photos: T().photos.slice(1) }), NOW).find(n => n[0] === "ptree");
  assert.equal(noPh[1], 1); assert.deepEqual(noPh[3], ["typ"]);
  assert.ok(c(T({ photos: [{ kind: "tree", date: "2014-05-01" }, ...T().photos.slice(1)] })).includes("ptree2"));
  assert.ok(c(T({ photos: [{ kind: "tree", date: "2019-05-01" }, ...T().photos.slice(1)] })).includes("ptree3"));
  // plody: počet různých let s měřením (cíl 3), letos aspoň 10 plodů
  assert.ok(c(T({ fobs: [] })).includes("wt2"), "nikdy nevážené = střední"); assert.ok(c(T({ fobs: T().fobs.slice(0, 1) })).includes("wt2")); assert.ok(c(T({ fobs: T().fobs.slice(0, 2) })).includes("sz3"));
  assert.ok(c(T({ fobs: [...T().fobs, { date: "2026-09-01", weight: 9, weightN: 4 }] })).includes("wt3"), "letos jen 4 plody");
  assert.ok(!c(T({ st: ["mladá"], fobs: [] })).includes("wt2"), "mladý strom bez plodů");
  assert.ok(!c(T({ meas: [{ year: 2024, eq: 30, stems: [30], text: "30" }], fobs: [], photos: [{ kind: "tree", date: "2025-05-01" }] })).some(x => /^(wt|sz|pfruit)/.test(x)), "obvod pod 40 cm bez plodů");
  // tvar a zbarvení se počítají z rozměrů a fotek: ručně se neshánějí; plody chceme focené aspoň ve 2 dnech
  assert.deepEqual(c(T({ fp: { seeds: "běžně (2–4)", taste: "dobrá" } })), [], "bez ručně zadaného tvaru a zbarvení nic nechybí");
  assert.deepEqual(c(T({ photos: T().photos.filter(p => p.date !== "2024-09-10") })), ["pfruit3"], "jen jeden den focení");
  assert.deepEqual(badgeFor([["pfruit", 1, "žádná fotka plodů", ["shape", "colour"]]], "photo_fruit").miss, [], "starší balíček v telefonu");
  // sezóna: zrání IX. → od kon. VIII. do zač. X.; bez doby zrání 20. 8. – 31. 10.
  assert.equal(inSeason({ from: 27, to: 29 }, new Date("2026-08-25")), true); assert.equal(inSeason({ from: 27, to: 29 }, new Date("2026-10-15")), false);
  assert.equal(inSeason(null, new Date("2026-10-30")), true); assert.equal(inSeason(null, new Date("2026-07-01")), false);
  // telefon: mimo sezónu bez potřeb plodů, splněné pozorováním z telefonu zmizí, „existence“ splní cokoli
  const nd = needsFor(T({ fobs: [], meas: [], st: [] }), NOW);
  assert.ok(activeNeeds(nd, { from: 27, to: 29 }, new Set(), new Date("2026-06-01")).every(n => !["wt", "sz"].includes(n[0])));
  assert.ok(!activeNeeds(nd, { from: 27, to: 29 }, new Set(["circ"]), NOW).some(n => n[0] === "circ"));
  // rok bez plodů: počítá se do 3 let; letos bez plodů → letos už žádné potřeby plodů; v telefonu je splní „Letos bez plodů“
  assert.ok(!c(T({ fobs: T().fobs.slice(0, 1), nofruit: [{ kind: "nofruit", date: "2023" }, { kind: "nofruit", date: "2024" }] })).some(x => /^(wt|sz)/.test(x)));
  assert.ok(!c(T({ fobs: T().fobs.slice(0, 1), nofruit: [{ kind: "nofruit", date: "2026-09-01" }] })).some(x => /^(wt|sz)/.test(x)), "letos bez plodů");
  assert.equal(activeNeeds(nd, { from: 27, to: 29 }, new Set(["nofruit"]), NOW).filter(n => NEED[n[0]].s).length, 0);
  const bar = needsFor(T({ fobs: [], photos: [{ kind: "tree", date: "2025-05-01" }], nofruit: [{ kind: "nofruit", date: "2024" }, { kind: "nofruit", date: "2025" }] }), NOW).map(n => `${n[0]}${n[1]}`);
  assert.ok(bar.includes("fcheck3") && !bar.some(x => /^(wt|sz|pfruit)/.test(x)), "neplodný: jen otázka „plodí letos?“");
  const ex = needsFor(T({ st: ["nenalezena"] }), NOW);
  assert.equal(activeNeeds(ex, null, new Set(["photo_tree"]), NOW).length, 0);
  assert.equal(topPri(activeNeeds(nd, { from: 27, to: 29 }, new Set(), NOW)), 1);
  const b = badgeFor(needsFor(T({ typ: null, poly: null, photos: T().photos.slice(1) }), NOW), "photo_tree");
  assert.equal(b.p, 1); assert.deepEqual(b.miss, ["typ stanoviště", "vícekmen (ano / ne)"]);
});

test("úplnost údajů stromu (skóre 0–100)", async () => {
  const { scoreFor, scoreBand, SCORE_W } = await import("../src/core/needs.js");
  const NOW = new Date("2026-09-20");
  const T = (o = {}) => ({ archived: false, st: [], has: true, lat: 50.5, lon: 14, acc: 3, poly: false, typ: "S", ripe: { from: 27, to: 29 },
    fp: { shape: "hruškovitý", colour: ["žlutý"], seeds: "běžně (2–4)", taste: "dobrá" }, rec: { note: "plodí", ripening: null, site: { key: "50.5,14", soil: { typ: "kambizem" } } },
    meas: [{ year: 2024, eq: 150, stems: [150], text: "150" }],
    fobs: [2022, 2023, 2024].map(y => ({ date: `${y}-09-10`, weight: 10, weightN: 10, width: 2, length: 2, sizeN: 10 })),
    photos: [{ kind: "tree", date: "2025-05-01" }, { kind: "fruit", date: "2025-09-01" }, { kind: "fruit", date: "2024-09-10" }, { kind: "seed", date: "2024-09-01" }], ...o });
  const s = o => scoreFor(T(o), NOW).score, part = (o, k) => scoreFor(T(o), NOW).parts.find(p => p.k === k);
  assert.equal(s(), 100, "strom podle standardů");
  assert.equal(scoreFor(T({ st: ["zaniklá"] }), NOW), null); assert.equal(scoreFor(T({ archived: true }), NOW), null);
  assert.ok(s({ st: ["nenalezena"] }) <= 30, "nenalezený nejvýš 30");
  assert.equal(part({ meas: [{ year: 2001, eq: 150, stems: [150], text: "150" }], fobs: [], photos: [] }, "exist").got, 1, "starý záznam existenci nezpochybní");
  assert.equal(part({ rec: { ...T().rec, note: "podle souřadnic, je potřeba v terénu ověřit" } }, "exist").got, 0, "poznámka žádá ověření");
  assert.equal(s({ acc: null }), 100, "neuvedená přesnost = dostatečná");
  assert.equal(part({ acc: 8 }, "pos").got, .8); assert.equal(part({ acc: 40 }, "pos").got, 0);
  assert.equal(s({ meas: [] }), 85, "bez obvodu −15");
  const yc = scoreFor(T({ st: ["mladá"], meas: [] }), NOW).parts.find(p => p.k === "circ"); assert.deepEqual([yc.got, yc.why], [.7, "nezměřeno, mladý strom"], "mladý bez obvodu ztrácí jen 30 %");
  assert.equal(part({ meas: [{ year: 2019, eq: 150, stems: [150], text: "cca 150", approx: true }] }, "circ").got, .6, "starý a přibližný");
  const cy = y => part({ meas: [{ year: y, eq: 150, stems: [150], text: "150" }] }, "circ").got;
  assert.deepEqual([NOW.getFullYear() - 5, NOW.getFullYear() - 6, NOW.getFullYear() - 16, null].map(cy), [1, .9, .8, .7], "opakované měření ubírá málo");
  assert.equal(part({ fobs: T().fobs.slice(0, 1) }, "wt").got, 1 / 3, "1 rok z 3");
  assert.equal(part({ fobs: [{ date: "2024-09-01", weight: 9, weightN: 4 }] }, "wt").got, 1 / 6, "rok s méně než 10 plody = půl roku");
  assert.equal(part({ photos: [{ kind: "tree", date: "2018-05-01" }] }, "ptree").got, .6);
  assert.equal(part({ typ: null, rec: { note: "plodí" } }, "site").got, 1 / 3, "chybí typ a půda");
  // plody: tvar a zbarvení bez vlastních bodů, fotka 70 % za stáří a 30 % za 2 dny focení
  assert.equal(s({ fp: { seeds: "běžně (2–4)", taste: "dobrá" } }), 100, "chybějící ruční tvar a zbarvení neubírá");
  { const pf = (...d) => part({ photos: d.map(date => ({ kind: "fruit", date })) }, "pfruit").got;
    assert.deepEqual([pf(), pf("2025-09-01"), pf("2025-09-01", "2025-09-01"), pf("2025-09-01", "2025-09-20"), pf("2015-09-01"), pf("2015-09-01", "2016-09-01"), pf(null)], [0, .7, .7, 1, .35, .65, .35]); }
  assert.equal(Object.values(SCORE_W).reduce((a, b) => a + b, 0), 100, "váhy dohromady 100");
  // mladý strom se plody nehodnotí: skóre z 57 bodů
  const y = scoreFor(T({ st: ["mladá"], fobs: [], photos: [{ kind: "tree", date: "2025-05-01" }] }), NOW);
  assert.equal(y.score, 100); assert.ok(!y.parts.some(p => p.k === "wt"));
  // obvod pod 63 cm: plody se nehodnotí, dokud nejsou zapsané
  const thin = { meas: [{ year: 2024, eq: 30, stems: [30], text: "30" }], fobs: [], photos: [{ kind: "tree", date: "2025-05-01" }] };
  assert.ok(!part(thin, "wt"), "tenký strom bez plodů"); assert.equal(s(thin), 100);
  assert.ok(part({ ...thin, photos: [...thin.photos, { kind: "fruit", date: "2025-09-01" }] }, "wt"), "tenký strom s fotkou plodů se hodnotí");
  assert.ok(!part({ meas: [{ year: 2024, eq: 60, stems: [60], text: "60" }], fobs: [], photos: [] }, "wt"), "obvod 60 cm bez plodů se nehodnotí");
  assert.ok(part({ meas: [{ year: 2024, eq: 70, stems: [70], text: "70" }], fobs: [] }, "wt"), "obvod 70 cm se hodnotí");
  // rok bez plodů = jako by se v něm naměřilo všechno (hmotnost, rozměry, fotka plodů)
  const nofr = { fobs: T().fobs.slice(0, 1), nofruit: [{ kind: "nofruit", date: "2023" }, { kind: "nofruit", date: "2025-09-01" }], photos: [{ kind: "tree", date: "2025-05-01" }] };
  assert.equal(part(nofr, "wt").got, 1, "1 rok s plody + 2 roky bez plodů = 3 roky"); assert.equal(part(nofr, "pfruit").got, 1, "rok bez plodů 2025 jako fotka plodů");
  assert.ok(/bez plodů/.test(part(nofr, "wt").why));
  // neplodný: 2 roky bez plodů za 5 let a nikdy plody → plody se nehodnotí; jeden prázdný rok nestačí
  const nf = (...ys) => ys.map(y => ({ kind: "nofruit", date: String(y) }));
  const bare = { fobs: [], photos: [{ kind: "tree", date: "2025-05-01" }] };
  assert.ok(!part({ ...bare, nofruit: nf(2024, 2026) }, "wt"), "neplodný");
  assert.equal(part({ ...bare, nofruit: nf(2025) }, "wt").got, 1 / 3, "jeden rok bez plodů = jen dokončená sezóna");
  assert.ok(part({ ...bare, nofruit: nf(2015, 2016) }, "wt"), "staré záznamy (přes 5 let) neplodnost neurčí");
  // bez skutečného měření nejvýš ⅔
  assert.equal(part({ fobs: [], photos: [{ kind: "fruit", date: "2020-09-01" }], nofruit: nf(2022, 2023, 2024) }, "wt").got, 2 / 3);
  assert.equal(scoreBand(95)[0], 90); assert.equal(scoreBand(49)[0], 0); assert.equal(scoreBand(null), null);
});

test("hlavní fotka: vybraná, jinak nejnovější fotka stromu", () => {
  const ph = [{ id: "a", kind: "tree" }, { id: "b", kind: "tree" }, { id: "c", kind: "fruit" }];
  assert.equal(mainPhotoOf({ photos: ph }).id, "b");
  assert.equal(mainPhotoOf({ photos: ph, mainPhoto: "a" }).id, "a");
  assert.equal(mainPhotoOf({ photos: ph, mainPhoto: "c" }).id, "b", "plody hlavní být nemohou");
  assert.equal(mainPhotoOf({ photos: [{ ...ph[0], deleted: true }, ph[1]], mainPhoto: "a" }).id, "b", "smazaná");
  assert.equal(mainPhotoOf({ photos: [ph[2]] }), null); assert.equal(mainPhotoOf({}), null);
});
test("plody změřené programem z fotky: zůstanou u pozorování s fotkou, souhrn velikosti a tvaru", async () => {
  const { autoSummary, fruitOutline, withMeasured } = await import("../src/core/fruit.js"), f = (w, len, st = .9) => ({ len, w, ws: w * .9 * st, wc: w * .9, min: w, max: len, x: 1, y: 1 });
  const auto = { v: 4, px: 8, fruits: [f(24, 28, .8), f(26, 30, .8), f(25, 26, .95), f(25, 28, .85)] };
  assert.deepEqual(fruitObsFrom({ width: 2.5, length: 2.8, sizeN: 4, photo: "p1", auto }, "o1").auto, auto);
  assert.ok(!("auto" in fruitObsFrom({ width: 2.5, sizeN: 4, auto }, "o1")), "bez fotky se neukládají");
  const s = autoSummary(auto); assert.equal(s.n, 4); assert.equal(s.w.m.toFixed(2), "2.50"); assert.equal(s.len.m.toFixed(2), "2.80"); assert.equal(s.shape, "hruškovitý");
  assert.equal(autoSummary({ fruits: [f(25, 28), f(25, 28)] }).shape, "oválný"); assert.equal(autoSummary({ fruits: [f(25, 26), f(25, 25)] }).shape, "kulatý"); assert.equal(autoSummary(null), null);
  const up = autoSummary({ fruits: [{ len: 26, w: 25, ws: 24, wc: 18 }, { len: 26, w: 25, ws: 18, wc: 24 }] }); assert.deepEqual(up.fruits.map(x => [x.ws, x.wc]), [[18, 24], [18, 24]], "u starších měření je užší konec nahoře"); assert.deepEqual(autoSummary({ fruits: [{ len: 26, w: 25, ws: 24, wc: 18, up: 1 }] }).fruits.map(x => [x.ws, x.wc]), [[24, 18]], "změřený směr ke stopce se neotáčí"); assert.equal(up.taper.m, .75); assert.equal(up.shape, "hruškovitý");
  const { measuredShape } = await import("../src/core/fruit.js"); assert.equal(measuredShape([{ weight: 9 }]), null); assert.equal(measuredShape([{ auto: { fruits: [f(25, 26)] } }, { auto: { fruits: [f(25, 25)] } }]), "jablkovitý / kulatý");
  assert.equal(autoSummary({ fruits: [f(25, 26, .8), f(25, 26, 1), f(25, 26, 1)] }).shape, "kulatý", "rozhoduje průměr, ne jednotlivý plod");
  const w = withMeasured({ id: "o", width: 3.3, length: 3.4, sizeN: 5, lengthN: 2, auto }); assert.deepEqual([w.width, w.length, w.sizeN, w.widthSd, "lengthN" in w], [2.5, 2.8, 4, .08, false]); assert.equal(withMeasured(w.x = { width: 3 }), w.x);
  // obrys složený ze čtyř rozměrů jimi prochází
  for (const o of [{ len: 30, w: 26, ws: 20, wc: 24.5 }, { len: 28, w: 29, ws: 25, wc: 25 }, { len: 30, w: 25, ws: 24.5, wc: 18 }]) { const h = fruitOutline(o), T = Array.from({ length: 99 }, (_, i) => h((i + 1) / 100) * 2 * o.len), near = (a, b) => assert.ok(Math.abs(a - b) < .15, `${a} místo ${b}`);
    near(T[24], o.ws); near(T[74], o.wc); near(Math.max(...T), o.w); assert.equal(h(0), 0); assert.equal(h(1), 0); }
});
test("odhad objemu plodu: koule, hruškovitý plod, ruční rozměry a souhrn stromu", async () => {
  const { fruitVolume, obsVolume, poolVolume } = await import("../src/core/fruit.js"), q = Math.sqrt(3) / 2, near = (a, b, e) => assert.ok(Math.abs(a - b) < e, `${a} místo ${b}`);
  const ball = { len: 20, w: 20, ws: 20 * q, wc: 20 * q }, pear = { len: 30, w: 26, ws: 18, wc: 25 };
  near(fruitVolume(ball), 4 / 3 * Math.PI, .03); near(fruitVolume(pear), fruitVolume({ ...pear, ws: 25, wc: 18 }), 1e-3); assert.ok(fruitVolume(pear) < Math.PI / 6 * 26 * 26 * 30 / 1000);
  const a = { auto: { fruits: [ball, { ...ball }] } }, b = { width: 3, length: 3, sizeN: 2 };
  assert.equal(obsVolume({ width: 3 }), null); assert.equal(obsVolume({ weight: 9 }), null); near(obsVolume(a).sd, 0, 1e-9); near(obsVolume(b).m, 13.85, .02);
  const p = poolVolume([a, b, { sugar: 20 }]); assert.equal(p.n, 4); near(p.m, (obsVolume(a).m + obsVolume(b).m) / 2, 1e-9); assert.equal(p.sd, null); assert.equal(poolVolume([{ sugar: 20 }]), null);
});
test("kategorie velikosti: přednost má hmotnost, objem jen když se nevážilo nebo se vážilo málo plodů", async () => {
  const { sizeCategory: c } = await import("../src/core/fruit.js"), w = (weight, weightN) => ({ weight, weightN }), v = n => ({ width: 3, length: 3, sizeN: n }); // objem asi 13,9 cm³ = velké
  assert.equal(c([]), null); assert.equal(c([{ sugar: 20 }]), null);
  assert.deepEqual([6.9, 6.96, 7, 11.9, 12].map(m => c([w(m, 10)]).cat), ["malé", "střední", "střední", "střední", "velké"]);
  assert.deepEqual([[w(8, 10), v(20)], [w(8, 5), v(20)], [w(8, 4), v(20)], [w(8, 4), v(9)], [v(3)]].map(o => c(o)).map(x => [x.by, x.cat]), [["weight", "střední"], ["weight", "střední"], ["volume", "velké"], ["weight", "střední"], ["volume", "velké"]]);
});
test("souhrn plodů přes víc pozorování: vážený průměr a rozptyl všech plodů", async () => {
  const { poolObs } = await import("../src/core/fruit.js"), A = [2, 3, 4], B = [5, 6], sd = v => { const m = v.reduce((a, b) => a + b) / v.length; return Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (v.length - 1)); };
  const o = (v, x = {}) => ({ length: v.reduce((a, b) => a + b) / v.length, sizeN: v.length, lengthSd: sd(v), ...x }), p = poolObs([o(A), o(B), { sugar: 20 }], "length");
  assert.equal(p.n, 5); assert.equal(p.obs, 2); assert.ok(Math.abs(p.m - 4) < 1e-9); assert.ok(Math.abs(p.sd - sd([...A, ...B])) < 1e-9);
  assert.equal(poolObs([o(A), o(B, { lengthSd: null })], "length").sd, null); assert.equal(poolObs([o(A)], "weight"), null); assert.equal(poolObs([{ weight: 10, weightN: 9 }, { weight: 20, weightN: 1 }], "weight").m, 11);
});
