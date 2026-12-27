// Automatické měření plodů z fotky (src/core/fruit-measure.js) na nakreslené fotce se známými rozměry.
import test from "node:test";
import assert from "node:assert/strict";
import { measure, mean, shape } from "../src/core/fruit-measure.js";
import { photo, turned, coin, PX } from "./plody-foto.mjs";

test("měření z fotky: měřítko, počet a oba průměry, stopka nevadí", () => {
  const r = measure(photo()); assert.equal(r.ok, true, r.why); assert.equal(r.fruits.length, 5);
  assert.ok(Math.abs(r.px - PX) < .05, `měřítko ${r.px}`);
  assert.ok(Math.abs(mean(r.fruits.map(f => f.min)) - 25) < .7, `min ${r.fruits.map(f => f.min.toFixed(1))}`);
  assert.ok(Math.abs(mean(r.fruits.map(f => f.max)) - 27) < 1, `max ${r.fruits.map(f => f.max.toFixed(1))}`);
});
test("měření z fotky: bez pravítka, na tmavém podkladu a s málo plody raději nic", () => {
  assert.equal(measure(photo({ ruler: false })).ruler, false);
  assert.equal(measure(photo({ bg: 95 })).ok, false);
  assert.equal(measure(photo({ fruits: [[26, 28], [24, 27]] })).ok, false);
});
test("měření z fotky: měkký stín vedle plodu se nepočítá", () => {
  const img = photo(), W = img.W, src = Uint8Array.from(img.d);
  for (let y = 250; y < 500; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3; if (src[i] !== 235) continue; // stín vlevo pod plody, slábne do ztracena
    let n = 0; for (let k = 1; k <= 60; k++) if (x + k < W && y - (k >> 1) >= 0 && src[((y - (k >> 1)) * W + x + k) * 3] === 170) { n = 61 - k; break; }
    if (n) { img.d[i] = 235 - n * 2.6; img.d[i + 1] = 235 - n * 2.9; img.d[i + 2] = 235 - n * 3.1; } }
  const r = measure(img); assert.equal(r.ok, true, r.why);
  assert.ok(Math.abs(mean(r.fruits.map(f => f.min)) - 25) < .9, `min ${r.fruits.map(f => f.min.toFixed(1))}`);
  assert.ok(Math.abs(mean(r.fruits.map(f => f.max)) - 27) < 1.2, `max ${r.fruits.map(f => f.max.toFixed(1))}`);
});
test("tvar z obrysu: koule, ovál a hruška, osa podle špičky i podle stopky", () => {
  const P = (f, d) => Array.from({ length: 180 }, (_, i) => { const [x, y] = f(i * Math.PI / 90); return [300 + x * Math.cos(d) - y * Math.sin(d), 300 + x * Math.sin(d) + y * Math.cos(d)]; }), up = -Math.PI / 2;
  const el = k => t => [100 * k * Math.cos(t), 100 * Math.sin(t)], pear = t => [118 * Math.cos(t), 100 * Math.sin(t) * (1 - .25 * Math.cos(t))];
  assert.equal(shape(P(el(1), 0)).kind, "kulatý");
  const o = shape(P(el(1.2), up)); assert.equal(o.kind, "ovál"); assert.ok(Math.abs(o.elong - 1.2) < .02 && Math.abs(o.tip - 1) < .03, JSON.stringify(o));
  for (const d of [up, up + .5]) { const h = shape(P(pear, d)); assert.equal(h.kind, "hruška"); assert.ok(Math.hypot(h.stalk[0] - 300 - 118 * Math.cos(d), h.stalk[1] - 300 - 118 * Math.sin(d)) < 15, JSON.stringify(h.stalk)); }
  const flat = shape(P(el(1.2), 0), [300, 200]); assert.equal(flat.kind, "kulatý"); assert.ok(flat.elong < .9, "zploštělý plod se stopkou nahoře není ovál");
});
test("rozměry podél osy: elipsa a vejce otočené o 30°, stopka nahoře", async () => {
  const { profile } = await import("../src/core/fruit-measure.js"), r = Math.PI / 6;
  const mk = k => { const T = (x, y) => [200 + x * Math.cos(r) - y * Math.sin(r), 200 + x * Math.sin(r) + y * Math.cos(r)]; // k = zúžení ke stopce
    return [Array.from({ length: 360 }, (_, i) => { const a = i * Math.PI / 180, y = -60 * Math.cos(a); return T(50 * Math.sin(a) * (1 + k * y / 60), y); }), { stalk: T(0, -60), calyx: T(0, 60) }]; };
  const e = profile(...mk(0)), v = profile(...mk(.2)), near = (a, b, m) => assert.ok(Math.abs(a - b) < .6, `${m}: ${a} místo ${b}`), q = 100 * Math.sqrt(.75);
  near(e.length, 120, "délka"); near(e.width, 100, "šířka"); near(e.wStalk, q, "u stopky"); near(e.wCalyx, q, "u kalichu");
  near(v.wStalk, q * .9, "vejce u stopky"); near(v.wCalyx, q * 1.1, "vejce u kalichu");
  const ys = e.line.map(p => p[1]); assert.ok(Math.min(...ys) > -1e-9 && Math.max(...ys) < 1 + 1e-9);
});
test("ruční oprava: osa daná směrem platí, jak ji člověk nastavil; dřívější pravidlo ji otáčí užším koncem nahoru", async () => {
  const { axisAt, autoOf, outlineSize, narrowDeg } = await import("../src/core/fruit-measure.js"), egg = Array.from({ length: 180 }, (_, i) => { const t = i * Math.PI / 90; return [300 + 100 * Math.cos(t) * (1 - .2 * Math.sin(t)), 300 + 125 * Math.sin(t)]; }); // užší konec dole
  for (const deg of [90, -90]) { assert.equal((narrowDeg(egg, deg) + 360) % 360, 90, "užší konec je dole"); const a = axisAt(egg, deg); assert.equal(a.stalk[1] > a.calyx[1], deg === 90, "směr se nemění");
    const f = autoOf({ px: 10, fruits: [{ line: egg, axis: a, min: 20, max: 25, x: 300, y: 300 }] }).fruits[0]; assert.ok(Math.abs(f.len - 25) < .1 && f.w > 19.9 && f.w < 21 && f.ws < f.wc === (deg === 90) && f.up === 1, JSON.stringify(f)); }
  const side = axisAt(egg, 0), g = autoOf({ px: 10, fruits: [{ line: egg, axis: side, min: 20, max: 25, x: 300, y: 300 }] }).fruits[0]; assert.ok(g.len < g.w, "osa napříč dá délku menší než šířku");
  const z = outlineSize(egg); assert.ok(Math.abs(z.x - 300) < 1 && z.max > z.min);
});
test("trénovací data: uložení a načtení opravy nic neztratí, návrh programu zůstane vedle opravy", async () => {
  const { trainingDoc, fromTraining } = await import("../src/core/fruit-training.js"), L = [[1, 2], [3.04, 4], [5, 6]], L0 = [[1, 2], [3, 4], [5, 5]];
  const S = { seg: [[10, 20], [510, 20]], mm: 50, scaleSrc: "user", autoPx: 9.8, complete: true, fEd: true, F: [
    { id: 1, x: 100, y: 90, r: 40, p0: { x: 98, y: 90, r: 38 }, line: L, line0: L0, lineEd: true, pins: [1], sawL: true, deg: -80, degEd: true, sawA: true },
    { id: 2, x: 200, y: 90, r: 41, p0: { x: 200, y: 90, r: 41 }, line: L, off: true, why: "other", whyNote: "list" }, { id: 3, x: 300, y: 90, r: 42, own: true, line: L, sawL: true, deg: 10, sawA: true }] };
  const M = { photo: { id: "abc", file: "foto/t/abc.webp" }, w: 800, h: 600, sha1: "x", tree: "t", by: "T", at: "2026-12-27T10:00:00Z", detector: 5 }, d = JSON.parse(JSON.stringify(trainingDoc(S, M)));
  assert.equal(d.scale.px, 10); assert.equal(d.scale.auto, 9.8); assert.deepEqual(d.fruits.map(f => [f.use, f.why, f.src, f.lineBy, f.lineSeen, f.axisBy]), [[true, null, "auto", "user", true, "user"], [false, "other", "auto", "auto", false, "auto"], [true, null, "user", "auto", true, "auto"]]);
  assert.deepEqual(d.fruits[0].lineAuto, L0); assert.deepEqual(d.fruits[0].proposed, { x: 98, y: 90, r: 38 }); assert.equal(d.fruits[2].proposed, null);
  assert.deepEqual(JSON.parse(JSON.stringify(trainingDoc(fromTraining(d, "abc", 800, 600), M))), d); assert.equal(fromTraining(d, "jiná", 800, 600), null); assert.equal(fromTraining(d, "abc", 801, 600), null);
});
test("osa: šikmo ležící plod mezi protáhlými se neměří napříč, zploštělý plod stopkou nahoru zůstane", async () => {
  const { shape, shapes } = await import("../src/core/fruit-measure.js");
  // k = délka : šířka; taper zužuje jeden konec, takže je plod souměrný jen podle osy ve směru deg
  const el = (k, taper, deg) => ({ stalk: null, line: Array.from({ length: 180 }, (_, i) => { const t = i * Math.PI / 90, a = deg * Math.PI / 180, x = 100 * k * Math.cos(t), y = 100 * Math.sin(t) * (1 - taper * Math.cos(t)); return [300 + x * Math.cos(a) - y * Math.sin(a), 300 + x * Math.sin(a) + y * Math.cos(a)]; }) });
  const up = [1, 2, 3, 4].map(() => el(1.2, 0, -90)), tilted = el(.85, .15, -50), flat = el(.85, .15, -90);
  assert.ok(shape(tilted.line, null).elong < .97, "sám o sobě vyjde napříč");
  assert.ok(shapes([...up, tilted])[4].elong >= 1, "mezi protáhlými se otočí");
  assert.ok(shapes([...up, flat])[4].elong < .97, "stojící stopkou nahoru se nemění");
  assert.ok(shapes([flat, flat, flat, flat, tilted])[4].elong < .97, "mezi zploštělými se nemění");
});
test("oprava obrysu kliknutím: projde bodem, dřívější body drží, okolí je hladké, klik mimo nic nedělá", async () => {
  const { pullTo } = await import("../src/core/fruit-measure.js"), at = (deg, r) => [300 + r * Math.cos(deg * Math.PI / 180), 300 + r * Math.sin(deg * Math.PI / 180)], rad = p => Math.hypot(p[0] - 300, p[1] - 300), C = [300, 300];
  const near = (L, q) => Math.min(...L.map(p => Math.hypot(p[0] - q[0], p[1] - q[1])));
  // obrys přetekl do souseda: kolem 0° je až o 50 % dál
  let L = Array.from({ length: 180 }, (_, i) => { const d = i * 2 > 180 ? i * 2 - 360 : i * 2; return at(d, 100 + 50 * Math.exp(-((d / 28) ** 2))); }), pins = []; const orig = L;
  for (const d of [0, 32, -32]) { const r = pullTo(L, pins, C, 95, at(d, 100)); L = r.line; pins = r.pins; }
  assert.equal(pins.length, 3); for (const d of [0, 32, -32]) assert.ok(near(L, at(d, 100)) < .01, `bod ${d}° se posunul`);
  assert.ok(L.every(p => Math.abs(rad(p) - 100) < 8), `největší odchylka ${Math.max(...L.map(p => Math.abs(rad(p) - 100)))}`);
  assert.ok(Math.max(...L.map((p, i) => Math.abs(rad(p) - rad(L[(i + 1) % 180])))) < 4, "bez špičky"); assert.ok(near([L[90]], orig[90]) < .01, "protější strana zůstala");
  assert.equal(pullTo(L, pins, C, 95, [305, 300]), null); assert.equal(pullTo(L, pins, C, 95, at(90, 200)), null);
  const again = pullTo(L, pins, C, 95, at(0, 104)); assert.equal(again.pins.length, 3); assert.ok(near(again.line, at(0, 104)) < .01);
});
test("model stopky: nakreslený plod se stopkou, otočení plodu otočí i směr", async () => {
  const { stalkDir } = await import("../src/core/stalk-model.js"), { orient, autoOf } = await import("../src/core/fruit-measure.js"), W = 400, H = 400;
  const draw = deg => { const d = new Uint8Array(W * H * 3), a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); // zelenožlutý plod, hnědá stopka ven, tmavý kalich naproti
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = (x - 200) * c + (y - 200) * s, v = (y - 200) * c - (x - 200) * s, R = Math.hypot(u, v), q = R < 100 ? (u < -78 && Math.abs(v) < 20 ? [70, 50, 35] : [190 - R * .4, 165 - R * .4, 70]) : u > 0 && u < 145 && Math.abs(v) < 6 ? [95, 70, 40] : [235, 235, 232]; d.set(q, (y * W + x) * 3); }
    return { W, H, d }; };
  const line = Array.from({ length: 180 }, (_, i) => [200 + 100 * Math.cos(i * Math.PI / 90), 200 + 100 * Math.sin(i * Math.PI / 90)]);
  for (const deg of [270, 0, 45, 200]) { const r = stalkDir(draw(deg), line, { x: 200, y: 200 }), e = Math.abs(((r.deg - deg) % 360 + 540) % 360 - 180); assert.ok(e < 15 && r.conf > .5, JSON.stringify({ deg, r })); }
  const [f] = orient(draw(90), [{ line, min: 20, max: 20, x: 200, y: 200 }]); assert.ok(Math.abs(f.dir - 90) < 15); assert.equal(autoOf({ px: 10, fruits: [f] }).fruits[0].up, 1, "směr ke stopce je změřený");
});
test("trénovací data ze starší verze: osa se při načtení otočí na užší konec, jak se tehdy měřilo", async () => {
  const { fromTraining, trainingDoc } = await import("../src/core/fruit-training.js"), egg = Array.from({ length: 180 }, (_, i) => { const t = i * Math.PI / 90; return [300 + 100 * Math.cos(t) * (1 - .2 * Math.sin(t)), 300 + 125 * Math.sin(t)]; }); // užší konec dole
  const S = { seg: [[0, 0], [500, 0]], mm: 50, F: [{ x: 300, y: 300, r: 95, line: egg, deg: -90, sawA: true, conf: .4 }] }, doc = v => JSON.parse(JSON.stringify(trainingDoc(S, { photo: { id: "a", file: "a" }, w: 600, h: 600, tree: "t", at: "x", detector: v })));
  assert.equal(fromTraining(doc(4), "a", 600, 600).F[0].deg, 90); const n = fromTraining(doc(5), "a", 600, 600).F[0]; assert.equal(n.deg, -90); assert.equal(n.unsure, true);
});
test("měřítko: pravítko šikmo na fotce, bez pravítka nic", async () => {
  const { findScale } = await import("../src/core/fruit-measure.js");
  for (const deg of [20, -33]) { const s = findScale(turned(photo(), deg)); assert.ok(s, `${deg}°`); assert.ok(Math.abs(s.px / PX - 1) < .015, `${deg}°: ${s.px}`); const a = Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0]) * 180 / Math.PI; assert.ok(Math.abs(Math.sin((a - deg) * Math.PI / 180)) < .05, `směr ${a}`); }
  assert.equal(findScale(photo({ ruler: false })), null);
});
test("měřítko podél pravítka: na šikmé fotce má každý plod svoje", async () => {
  const { ratioAt } = await import("../src/core/fruit-measure.js"), s = { px: 10, slope: 1e-4, u: [1, 0], c: [500, 700], a: [0, 700], b: [1000, 700] };
  assert.equal(ratioAt(s, 500, 100), 1); assert.ok(Math.abs(ratioAt(s, 1000, 300) - Math.exp(.05)) < 1e-9); assert.equal(ratioAt(s, 5000, 0), ratioAt(s, 9000, 0)); assert.equal(ratioAt(null, 1, 1), 1);
});
test("mince: najde se mezi plody, průměr sedí; na prázdném papíru nic", async () => {
  const { findCoin, ellipse, COINS } = await import("../src/core/coin-model.js"), { prepare } = await import("../src/core/fruit-measure.js"), img = photo({ ruler: false });
  const empty = photo({ ruler: false, fruits: [] }); assert.equal(findCoin(empty, prepare(empty, 3).wb), null); coin(img, COINS[20], 1200, 700); const c = findCoin(img, prepare(img, 3).wb);
  assert.ok(c, "mince nenalezena"); assert.ok(Math.hypot(c.x - 1200, c.y - 700) < 5); assert.ok(Math.abs(2 * c.a / COINS[20] / PX - 1) < .03, `průměr ${2 * c.a / PX}`); assert.equal(c.tilted, false);
  const e = ellipse(Array.from({ length: 180 }, (_, i) => { const t = i * Math.PI / 90, x = 50 * Math.cos(t), y = 40 * Math.sin(t); return [x * .8 - y * .6 + 100, x * .6 + y * .8 + 200]; })); // 50 × 40 otočená o 36,9°
  assert.ok(Math.abs(e.a - 50) < .1 && Math.abs(e.b - 40) < .1 && Math.abs(e.t - Math.atan2(.6, .8)) < .01, JSON.stringify(e));
});
test("trénovací data: měřítko z mince a nalezené pravítko přežijí uložení", async () => {
  const { trainingDoc, fromTraining } = await import("../src/core/fruit-training.js"), m = { photo: { id: "f1", file: "x" }, w: 100, h: 100, tree: "t", at: "2026", detector: 7 }, back = S => fromTraining(JSON.parse(JSON.stringify(trainingDoc({ seg: [[0, 0], [50, 0]], mm: 26, F: [], ...S }, m))), "f1", 100, 100);
  const c = back({ scaleSrc: "coin", coin: { x: 1, y: 2, a: 25, b: 24, t: 0, line: [[0, 0], [1, 1]], tilted: false, kc: 20 } }); assert.equal(c.coin.kc, 20); assert.equal(c.scaleSrc, "coin"); assert.equal(c.sc, null);
  const r = back({ scaleSrc: "auto", sc: { px: 2, slope: .001, u: [1, 0], c: [25, 0], a: [0, 0], b: [50, 0], bent: 0 } }); assert.equal(r.sc.slope, .001); assert.equal(r.coin, null);
});
