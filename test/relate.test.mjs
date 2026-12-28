import test from "node:test";
import assert from "node:assert/strict";
import { spearman, bandMedians, groupTest, tableTest, axis, network } from "../src/core/relate.js";
const N = 60, xs = [...Array(N)].map((_, i) => i), noise = xs.map(i => (i * 37) % 61);
test("souvislost: korelace, rozmezí a málo dat", () => {
  const a = spearman(xs, xs.map(x => x ** 3)); assert.ok(a.r > .999 && a.sure);
  assert.ok(spearman(xs, xs.map(x => -x)).hi < 0);
  const z = spearman(xs, noise); assert.ok(Math.abs(z.r) < .25 && !z.sure && z.lo < 0 && z.hi > 0);
  assert.equal(spearman([1, 2, 3], [1, 2, 3]), null); assert.equal(spearman(xs, xs.map(() => 5)), null, "samé stejné hodnoty");
});
test("souvislost: pásma mají všechny stromy a stejné x nerozdělí", () => {
  const B = bandMedians(xs.map(x => ({ x: Math.floor(x / 25), y: x }))); assert.equal(B.reduce((s, b) => s + b.n, 0), N);
  assert.deepEqual(B.map(b => b.x), [0, 1, 2]); assert.ok(B[0].y < B[1].y && B[1].lo <= B[1].y && B[1].y <= B[1].hi);
  assert.deepEqual(bandMedians(xs.slice(0, 20).map(x => ({ x, y: x }))), [], "málo stromů");
});
test("souvislost: rozdíly mezi skupinami, i když je strom ve více skupinách", () => {
  const g = xs.map(i => [i < 30 ? "a" : "b"]); assert.ok(groupTest(g, xs).sure); assert.ok(!groupTest(xs.map(i => [i % 2 ? "a" : "b"]), xs).sure);
  assert.ok(groupTest(xs.map(i => i < 30 ? ["a", "c"] : ["b"]), xs).sure); assert.equal(groupTest(xs.map(() => ["a"]), xs), null);
  assert.ok(tableTest(g, xs.map(i => [i < 28 ? "x" : "y"])).sure); assert.ok(!tableTest(g, xs.map(i => [i % 2 ? "x" : "y"])).sure);
});
test("souvislost: osa má kulaté dílky a nenechá se roztáhnout jednou hodnotou", () => {
  const a = axis(xs); assert.deepEqual([a.lo, a.hi, a.out], [0, 60, 0]);
  const b = axis([...xs, ...xs, 5000]); assert.equal(b.out, 1); assert.ok(b.hi < 100);
  assert.ok(axis([3, 3, 3]).ticks.length > 1); assert.deepEqual(axis([.8, 1.2]).ticks.at(-1), 1.2);
});
test("souvislost: síť má jen prokázané dvojice nad hranicí a počítá jen společné stromy", () => {
  const cols = [{ k: "a", v: xs }, { k: "b", v: xs.map(x => -x) }, { k: "sum", v: noise }, { k: "malo", v: xs.map(x => x < 15 ? x : null) }, { k: "pul", v: xs.map(x => x % 2 ? x : null) }], E = network(cols), K = E.map(e => e.a + e.b);
  assert.deepEqual([...K].sort(), ["ab", "apul", "bpul"]); assert.equal(E.find(e => e.b === "pul").n, 30); assert.ok(E.find(e => e.a + e.b === "ab").r < -.99);
});
