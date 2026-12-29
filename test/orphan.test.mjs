import test from "node:test"; import assert from "node:assert/strict";
import { orphanInfo, derivedId } from "../src/core/field.js";
test("pozorování bez záznamu o založení stromu: čeká / zahozeno / uloženo / přiřazeno jinam", () => {
  const tid = derivedId("rodic", "tree", 10), of = { name: "Velemín XIII", lat: 50, lon: 14 }, recs = [{ tree: { id: tid } }, { tree: { id: tid, of } }];
  assert.deepEqual(orphanInfo(tid, recs, {}), { why: "wait", name: "Velemín XIII", to: null });
  assert.deepEqual(orphanInfo(tid, recs.slice(0, 1), { jiny: { st: "zahozeno" } }), { why: "wait", name: null, to: null }); // starší telefon název neposílá
  assert.equal(orphanInfo(tid, recs, { rodic: { st: "uloženo" } }).why, "saved");
  assert.equal(orphanInfo(tid, recs, { rodic: { st: "zahozeno" } }).why, "discarded");
  assert.equal(orphanInfo(tid, recs, { rodic: { st: "zahozeno", note: "přiřazeno ke stromu abc123" } }).to, "abc123");
});
