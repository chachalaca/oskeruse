import { test } from "node:test";
import assert from "node:assert/strict";
import { suspectPhotos } from "../src/core/photocheck.js";
const tree = (id, short, lat, photos = [], o = {}) => ({ id, short, lat, lon: 14, photos: photos.map((p, i) => ({ id: id + i, kind: "tree", ...p })), ...o });
const run = (...T) => suspectPhotos(T).map(x => [x.p.id, x.trees.join()]);

test("fotky u nesprávného stromu: popisek", () => {
  const O = tree("o", "Pod Ostrým V", 50.6), M = tree("m", "Michalovice II", 50.7);
  assert.deepEqual(run(O, tree("d", "Pod Deblíkem III", 50.5, [{ caption: "pod Ostrým V, 2018" }, { caption: "pod Deblíkem III" }, { original: "350 Oskeruše pod Deblíkem.jpg" }])), [["d0", "o"]]);
  assert.deepEqual(run(M, tree("u", "U Michalovic", 50.5, [{ caption: "Michalovice, pata kmene" }])), [], "skloňovaný vlastní název");
  assert.deepEqual(run(O, tree("d", "Pod Deblíkem III", 50.5, [{ caption: "pod Ostrým V", kind: "fruit" }, { caption: "pod Ostrým V", checked: true }, { caption: "pod Ostrým V", deleted: true }])), [], "plody, zkontrolovaná, smazaná");
  assert.deepEqual(run(O, tree("d", "Bílinka", 50.5, [{ caption: "pod Ostrým V" }], { formerNames: ["Pod Ostrým I"] })), [], "dřívější název");
});
test("fotky u nesprávného stromu: místo pořízení", () => {
  const near = tree("n", "Bílinka II", 50.51), gps = lat => ({ gps: { lat, lon: 14 } });
  assert.deepEqual(run(near, tree("a", "Bílinka I", 50.5, [gps(50.5101)])), [["a0", "n"]]);
  assert.deepEqual(run(near, tree("a", "Bílinka I", 50.5, [gps(50.53)])), [], "daleko, ale u žádného stromu – poloha je nespolehlivá");
  assert.deepEqual(run(near, tree("a", "Bílinka I", 50.5, [gps(50.501)])), [], "do 150 m");
});
