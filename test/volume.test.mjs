// Model objemu plodu: na vymyšlených datech se známými vlivy je najde a náhodný údaj nevydává za souvislost
import test from "node:test"; import assert from "node:assert/strict";
import { volumeModel, places } from "../src/core/volume-model.js";
function rng(s) { return () => (s = Math.imul(s ^ (s >>> 15), 2246822519) + 1640531527 | 0, (s >>> 0) / 4294967296); }
function data(eff, n = 160) { const r = rng(3), g = () => r() + r() + r() + r() - 2; return Array.from({ length: n }, (_, i) => { const p = i % 20, alt = 200 + (p * 37) % 300, year = [2021, 2022, 2025][i % 3]; const v = 10 * Math.exp((year === 2021 ? .4 : 0) * eff - .15 * eff * (alt - 350) / 100 + g() * .12); return { id: "t" + i, vol: v, n: 5, year, date: `${year}-09-10`, alt, lat: 50 + p * .05 + r() * .003, lon: 14, x: { alt, noise: r(), noise2: r() } }; }); }
test("model objemu plodu: najde sezónu a výšku, šum ne", () => {
  const M = volumeModel(data(1), ["alt", "noise"], ["noise", "noise2"]);
  assert.equal(M.places, 20); assert.ok(Math.abs(M.alt.x - Math.exp(-.15)) < .04, String(M.alt.x)); assert.ok(M.alt.ci[1] < 1); assert.equal(M.season.hi.year, 2021); assert.ok(M.season.x > 1.35 && M.season.x < 1.65);
  assert.ok(M.r2 > .5, String(M.r2)); assert.ok(M.rel.find(r => r.k === "alt").sure); assert.ok(!M.rel.find(r => r.k === "noise").sure);
  { const e = M.effect("noise", .5, [0, .33, .66, 2]); assert.ok(e.ci[0] < 1 && e.ci[1] > 1 && e.p > .05 && e.cls.length === 3 && e.cls.reduce((s, c) => s + c.n, 0) === 160, JSON.stringify(e)); }
  { const D = data(1).map(r => ({ ...r, x: { ...r.x, g: r.x.noise * 300 }, vol: r.vol * Math.exp(r.x.noise * .6) })), e = volumeModel(D, ["g"]).effect("g", 50, [0, 100, 200, 400]); assert.ok(Math.abs(e.x - Math.exp(.1)) < .03 && e.ci[0] > 1 && e.p < .01, JSON.stringify(e)); }
  { const D = data(1).map(r => ({ ...r, x: { ...r.x, g: r.x.noise * 300 } })), old = r => r.x.g >= 200, share = L => volumeModel(L, ["g"]).bigShare("g", [200]).cuts[0]; // staré stromy zčásti velkoplodé → najde; bez rozdílu → nenajde
    const a = share(D.map((r, i) => old(r) && i % 2 ? { ...r, vol: r.vol * 1.8 } : r)), b = share(D); assert.ok(a.old / a.nOld > .35 && a.p < .01, JSON.stringify(a)); assert.ok(b.p > .05 && a.nOld + a.nYoung === 160, JSON.stringify(b)); }
  assert.ok(M.compare.find(c => c.k === "all").r2 <= M.r2 + .02, "šum model nezlepší"); assert.ok(M.predict(200) > M.predict(500));
});
test("model objemu plodu: bez vlivů nic netvrdí, málo dat odmítne", () => {
  assert.ok(volumeModel(data(0), ["alt"], []).r2 < .1); assert.ok(volumeModel(data(1, 20), ["alt"]).few);
  assert.equal(new Set(places([{ id: "a", lat: 50, lon: 14 }, { id: "b", lat: 50.005, lon: 14 }, { id: "c", lat: 50.01, lon: 14 }, { id: "d", lat: 51, lon: 14 }]).values()).size, 2, "řetěz sousedů je jedna lokalita");
});
