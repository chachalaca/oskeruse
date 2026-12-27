import { test } from "node:test";
import assert from "node:assert/strict";
import { threatObsFrom, combine, threatFor, priorityFor, prioText, threatText, staleText, assessWhy } from "../src/core/threat.js";
import { emptyTree, applyPatch, mergeRecords, live } from "../src/core/model.js";
import { obsKind, obsValue } from "../src/core/field.js";
const NOW = new Date("2026-12-26T12:00");
const O = (date, health, ext, causes = []) => threatObsFrom({ date, health, ext, causes }, "o" + date);
const T = (o = {}) => ({ archived: false, st: [], obv: 150, rec: { note: null }, tobs: [], ...o });
const P = o => priorityFor(T(o), NOW)?.k, F = o => threatFor(T(o), NOW);

test("ohrožení: položka pozorování a celkový stupeň", () => {
  assert.equal(threatObsFrom({ health: "", ext: null }), null); assert.equal(threatObsFrom({ health: 7 }), null);
  const o = threatObsFrom({ date: "2026-05-01", health: "2", ext: 0, causes: ["rot", "rot", "fell", "x"] }, "a");
  assert.deepEqual([o.health, o.ext, o.causes], [2, 0, ["rot"]], "příčina jen k části s nenulovým stupněm");
  assert.equal(threatText(o), "zdraví 2 – střední (dutina / hniloba) · rizika 0 – nic nezpozorováno");
  assert.deepEqual([[0, 0], [1, 2], [2, 2], [3, 1], [3, 2], [3, 3], [null, 2], [null, null]].map(a => combine(...a)), [0, 2, 3, 3, 4, 4, 2, null]);
});
test("ohrožení: poslední hodnocení každé části zvlášť, platnost, podezření", () => {
  const a = F({ tobs: [O("2026-01-01", 1, 3, ["fell"]), O("2026-06-01", 2, null, ["dry"])] });
  assert.equal(a.level, 4); assert.ok(!a.atLeast && !a.stale && !a.due); assert.deepEqual(a.parts.ext.causes, ["fell"]);
  const one = F({ tobs: [O("2026-01-01", 1, null)] }); assert.ok(one.atLeast && !one.due && one.level === 1, "samotná chybějící rizika nejsou důvod k posouzení");
  assert.ok(F({ tobs: [O("2026-01-01", null, 1)] }).due, "chybí zdravotní stav"); assert.ok(F({ rec: { note: "okus od zvěře" }, tobs: [O("2026-01-01", 1, null)] }).due, "podezření z poznámky");
  assert.ok(F({ tobs: [O("2025-01-01", 3, 0)] }).stale, "vysoké platí rok"); assert.ok(!F({ tobs: [O("2025-06-01", 2, 0)] }).stale, "střední dva roky");
  assert.ok(F({ tobs: [O("2024-06-01", 2, 0)] }).stale); assert.ok(!F({ tobs: [O("2022", 0, 1)] }).stale, "nízké pět let, stačí rok"); assert.ok(F({ tobs: [O(null, 0, 0)] }).stale, "bez data prošlé");
  assert.ok(F({ tobs: [O("2025-06-01", 2, 3)] }).parts.health.stale, "u kritického rok pro obě části");
  const h = o => F(o).hints.map(x => x.part).join();
  assert.equal(h({ st: ["poškozená"] }), "health"); assert.equal(h({ rec: { note: "v kmeni velká dutina, okus od zvěře" } }), "health,ext");
  assert.equal(h({ rec: { note: "u lomu na těžbu kamene, Nad silnicí I, plody sbírá zvěř, oranžové plody" } }), "", "bez planých podezření");
  assert.equal(h({ st: ["poškozená"], tobs: [O("2026-01-01", 0, null)] }), "", "hodnocení nahradí podezření");
});
test("priorita A–D", () => {
  const old = { obv: 200 };
  assert.equal(P({ ...old, tobs: [O("2026-06-01", 2, 0)] }), "A"); assert.equal(P({ ...old, tobs: [O("2026-06-01", null, 3)] }), "A");
  assert.equal(P(old), "B"); assert.equal(P({ ...old, tobs: [O("2026-06-01", 1, null)] }), "C", "chybějící rizika prioritu nezvyšují"); assert.equal(P({ ...old, tobs: [O("2026-06-01", null, 1)] }), "B", "chybí zdravotní stav");
  assert.equal(P({ ...old, tobs: [O("2026-06-01", 1, 0)] }), "C");
  assert.equal(P({ ...old, tobs: [O("2020-06-01", 3, 0)] }), "A", "prošlé vysoké zůstává"); assert.equal(P({ ...old, tobs: [O("2020-06-01", 2, 0)] }), "B", "prošlé střední ne");
  assert.equal(P({ tobs: [O("2026-06-01", 3, 0)] }), "B"); assert.equal(P({ tobs: [O("2026-06-01", 0, 2)] }), "C"); assert.equal(P({ tobs: [O("2026-06-01", 0, 1)] }), "D");
  assert.equal(P({}), "D"); assert.equal(P({ st: ["poškozená"] }), "C"); assert.equal(P({ st: ["památná"] }), "D", "památnost se nepočítá"); assert.equal(P({ st: ["zaniklá"], ...old }), undefined);
  assert.match(priorityFor(T({ obv: null }), NOW).why.join(), /změřit/);
  const r = o => priorityFor(T(o), NOW).rank; assert.ok(r({ ...old, st: ["poškozená"] }) > r({ obv: 300 }) && r({ obv: 300 }) > r(old), "v B nejdřív podezřelé, pak podle obvodu");
});
test("ohrožení: slučování záznamů dvou lidí a záznam z telefonu", () => {
  const b = emptyTree("t1"), A = applyPatch(b, { obs: [O("2026-01-01", 1, 0)] }, "A", "2026-01-01T10:00:00Z").rec, B = applyPatch(b, { obs: [O("2026-02-01", null, 3, ["fell"])] }, "B", "2026-02-01T10:00:00Z").rec;
  const m = live(mergeRecords(A, B).obs); assert.equal(m.length, 2); assert.deepEqual(m.find(o => o.ext === 3).causes, ["fell"]);
  const r = { kind: "threat", threat: { health: 2, ext: null, causes: ["dry"] }, photos: [], tree: { id: "t1" } };
  assert.equal(obsValue({ kind: "size", fruit: null, photos: [{ kind: "fruit" }] }), "1 foto – rozměry se odečtou z fotky");
  assert.equal(obsKind(r), "threat"); assert.equal(obsValue(r), "zdraví 2 – střední (prosychání)");
});

test("vysvětlení priority v návrhu návštěvy", () => {
  const x = (o, n = 10) => prioText(T(o), n, NOW);
  assert.equal(x({ obv: 229.4, st: ["poškozená"] }), "Starý strom (obvod 229 cm), podezření na ohrožení.");
  assert.equal(x({ obv: 250, tobs: [O("2024-06-01", 3, null)] }), "Starý strom (obvod 250 cm), ohrožení vysoké (2024, dlouho neaktualizováno).");
  assert.equal(x({ obv: 250, tobs: [O(null, 3, null)] }), "Starý strom (obvod 250 cm), ohrožení vysoké (bez data).");
  assert.equal(staleText(F({ tobs: [O("2021", 2, null), O("2019-05-01", null, 1)] })), "2019, dlouho neaktualizováno", "rok nejstarší části"); assert.equal(staleText(F({ tobs: [O("2026-06-01", 2, 0)] })), "");
  assert.equal(assessWhy(T({ obv: 250, tobs: [O(null, 3, null)] }), NOW), "hodnocení je bez data");
  assert.equal(x({ obv: 203, meas: [{ stems: [147, 140] }] }), "Starý strom (přepočtený obvod kmenů 203 cm).");
  assert.equal(x({ obv: null, st: ["poškozená"] }), "Obvod neznámý, podezření na ohrožení.");
  assert.equal(x({ obv: 165 }), "Přednost podle velikosti: obvod 165 cm."); assert.equal(x({ obv: 80 }, 0), null); assert.equal(x({ obv: null }), null, "bez obvodu není co vysvětlit");
  assert.equal(x({ obv: null, st: ["mladá"] }, 0), "Mladý strom, obvod nezměřen."); assert.equal(x({ obv: null, st: ["mladá", "poškozená"] }), "Mladý strom, obvod nezměřen, podezření na ohrožení."); assert.equal(x({ obv: 30, st: ["mladá"] }, 0), null); assert.equal(x({ st: ["zaniklá"] }), null);
});
