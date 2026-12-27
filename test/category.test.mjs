// Zařazení plodů do kategorie podle barvy a výrazné lenticely (src/core/category-model.js) na nakreslených plodech.
import test from "node:test";
import assert from "node:assert/strict";
import { CATEGORIES, categoryOf, colourOf, fruitScore, lenticelScore, lenticelsOf, lentLevel, lentWord, fruitFeatures, spotFeatures } from "../src/core/category-model.js";
import { WEIGHTS } from "../src/core/category-weights.js";
const N = 300, R = 110, line = Array.from({ length: 90 }, (_, i) => [150 + R * Math.cos(i * Math.PI / 45), 150 + R * Math.sin(i * Math.PI / 45)]);
// plod na světlém talíři: barva podle místa, případně pravidelné světlé tečky
function fruit(colour, dots = false) { const d = new Uint8Array(N * N * 3).fill(225);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const q = Math.hypot(x - 150, y - 150); if (q > R) continue; const s = 1 - .25 * (q / R) ** 2, dot = dots && Math.hypot((x % 18) - 9, (y % 18) - 9) < 2.2, c = dot ? [235, 190, 150] : colour(x, y); for (let k = 0; k < 3; k++) d[(y * N + x) * 3 + k] = c[k] * s + (x * 7 + y * 13) % 5; }
  return { W: N, H: N, d }; }
const F = (...a) => fruitFeatures(fruit(...a), line, { x: 150, y: 150 }), green = () => [190, 200, 90], cheek = x => x < 160 ? [205, 45, 50] : [215, 190, 90], dark = () => [62, 34, 28];
test("kategorie plodů: žlutozelený plod, červené líčko a výrazné lenticely", () => {
  const z = categoryOf([F(green), F(green)]), l = categoryOf([F(cheek), F(cheek)]);
  assert.ok(z.p[0] + z.p[1] > z.p[2], JSON.stringify(z)); assert.equal(l.category, "Červené líčko", JSON.stringify(l));
  const d = categoryOf([F(cheek, true)]); assert.ok(d.lent > l.lent + .2, "tečky mají zvýšit skóre výrazných lenticel"); assert.equal(d.category, "Červené líčko", "lenticely nemění barvu");
  assert.deepEqual([0, .3, .6, .9].map(lentLevel), ["ne", "asi ne", "asi ano", "ano"]); assert.ok(Math.abs(z.p.reduce((a, b) => a + b, 0) - 1) < 1e-6);
});
test("kategorie plodů: přezrálé plody se nepočítají", () => {
  assert.equal(categoryOf([F(dark), F(dark)]), null); const a = categoryOf([F(cheek), F(dark)]); assert.equal(a.used, 1); assert.deepEqual(a.p, categoryOf([F(cheek)]).p);
});
test("vybarvení plodů: roste od zelené k červené, přezrálé a zjevně nezralé se nepočítají", () => {
  const f = [green, () => [225, 165, 85], cheek, () => [200, 40, 45]].map(c => F(c)), s = f.map(x => fruitScore(x)), red = f[3];
  assert.ok(s[0] < s[2] && s[1] < s[2] && s[2] <= s[3] + 5, s.join()); assert.ok(s.every(v => v >= 0 && v <= 100)); assert.equal(colourOf([{ x: F(dark) }]), null);
  // pokrytí: žlutý plod s malou červenou skvrnou je mezi žlutým a celým červeným
  const part = r => fruitScore(F((x, y) => Math.hypot(x - 120, y - 150) < r ? [200, 40, 45] : [225, 200, 95])), P = [0, 35, 70, 300].map(part); assert.ok(P[0] < P[1] && P[1] < P[2] && P[2] < P[3] && P[3] > P[1] + 25, P.join());
  const raw = F(() => [110, 170, 60]), mix = colourOf([red, red, red, raw].map((x, i) => ({ x, d: String(i) }))); assert.equal(mix.unripe.length, 1); assert.deepEqual(mix.fruits.map(q => q.d), ["0", "1", "2"]); assert.ok(mix.sd < 1e-6);
  const all = colourOf([raw, raw, raw, raw].map(x => ({ x }))); assert.equal(all.unripe.length, 0); assert.equal(all.n, 4); assert.ok(all.m < mix.m);
});
test("výraznost lenticel: s tečkami stoupne, přezrálé se nepočítají, nezralé ano", () => {
  const a = F(cheek), b = F(cheek, true), s = [a, b].map(x => lenticelScore(x)); assert.ok(s[1] > s[0] + 15 && s.every(v => v >= 0 && v <= 100), s.join());
  const L = lenticelsOf([a, b, F(dark), F(() => [110, 170, 60])].map((x, i) => ({ x, d: String(i) }))); assert.deepEqual(L.fruits.map(f => f.d), ["0", "1", "3"]); assert.equal(L.n, 3); assert.ok(L.sd > 0); assert.equal(lenticelsOf([{ x: F(dark) }]), null);
  assert.deepEqual([null, 0, 24.9, 25, 44.9, 45, 100].map(lentWord), ["", "", "", "s lenticelami", "s lenticelami", "s výraznými lenticelami", "s výraznými lenticelami"]);
});
test("kategorie plodů: počet příznaků odpovídá vahám a prázdný výřez nevadí", () => {
  const n = F(green).length; assert.equal(WEIGHTS.gate.mu.length, n); assert.equal(WEIGHTS.colour.mu.length, 3 * n); assert.equal(WEIGHTS.colour.B.length, CATEGORIES.length);
  assert.ok(spotFeatures(new Uint8Array(224 * 224 * 3), Array(360).fill(0)).every(Number.isFinite));
});
