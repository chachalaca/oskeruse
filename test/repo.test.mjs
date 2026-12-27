// Zápis během kontroly složky na pozadí: složka v paměti, čtení souboru jde podržet.
import test from "node:test";
import assert from "node:assert/strict";
import { Repo } from "../src/core/repo.js";

const err = () => Object.assign(new Error("not found"), { name: "NotFoundError" });
class File_ { constructor(name, fs) { this.kind = "file"; this.name = name; this.fs = fs; this.data = ""; this.m = 1; }
  async getFile() { this.fs.reads++; const { data, m } = this; await this.fs.delay(); return { lastModified: m, size: data.length, text: async () => { await this.fs.hold?.(this.name); return data; } }; }
  async createWritable() { let b = ""; return { write: async d => { b += d; }, close: async () => { this.data = b; this.m++; } }; } }
class Dir { constructor(fs) { this.kind = "directory"; this.fs = fs; this.c = new Map(); }
  async getDirectoryHandle(n, { create } = {}) { if (!this.c.has(n)) { if (!create) throw err(); this.c.set(n, new Dir(this.fs)); } return this.c.get(n); }
  async getFileHandle(n, { create } = {}) { if (!this.c.has(n)) { if (!create) throw err(); this.c.set(n, new File_(n, this.fs)); } return this.c.get(n); }
  async *values() { yield* [...this.c.values()]; } }
const cache = { all: async () => [], put() {}, del() {} };
async function setup(n = 60) {
  const fs = { reads: 0, delay: () => new Promise(r => setImmediate(r)) }, root = new Dir(fs), repo = new Repo(root, { cache }), dir = await root.getDirectoryHandle("stromy", { create: true });
  for (let i = 0; i < n; i++) { const f = await dir.getFileHandle(`strom${i}.json`, { create: true }); f.data = JSON.stringify({ schema: 1, type: "tree", id: "strom" + i, name: "A", photos: [], _ts: {}, history: [] }); }
  return { fs, repo, dir };
}
test("uložení během kontroly složky se nepřepíše starší verzí souboru", async () => {
  const { fs, repo, dir } = await setup(3); await repo.scan();
  const f = await dir.getFileHandle("strom1.json"); f.m += 5; f.data = f.data.replace('"A"', '"B"'); // změna zvenku, kontrola ji začne číst
  let go, at; const reached = new Promise(r => at = r); fs.hold = n => n === "strom1.json" ? (at(), new Promise(r => go = r)) : null;
  const scan = repo.scan(); await reached; fs.hold = null; await repo.update("tree", "strom1", () => ({ note: "uloženo" }), "T"); go(); await scan;
  assert.equal(repo.get("tree", "strom1").note, "uloženo"); await repo.scan(); assert.equal(repo.get("tree", "strom1").note, "uloženo");
});
test("strom založený během kontroly složky nezmizí", async () => {
  const { fs, repo } = await setup(3); await repo.scan();
  let go, at; const reached = new Promise(r => at = r), d0 = fs.delay; fs.delay = () => { at(); return new Promise(r => { const g = go; go = () => { g?.(); r(); }; }); };
  const scan = repo.scan(); await reached; fs.delay = d0; await repo.create("tree", { schema: 1, type: "tree", id: "novy", name: "N", photos: [], _ts: {}, history: [] }, "T"); go(); const res = await scan;
  assert.ok(repo.get("tree", "novy"), "nový strom zůstal"); assert.ok(!res.removed.has("novy"));
});
test("uložení má před kontrolou složky přednost", async () => {
  const { fs, repo } = await setup(300); await repo.scan();
  fs.reads = 0; const scan = repo.scan(); await new Promise(r => setImmediate(r)); await repo.update("tree", "strom5", () => ({ note: "x" }), "T"); const n = fs.reads; await scan;
  assert.ok(n < 60, `před dokončením zápisu se přečetlo ${n} souborů`); assert.ok(fs.reads >= 300, "kontrola doběhla celá");
});
