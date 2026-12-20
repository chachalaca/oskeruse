// Počítač: balíček stromů pro telefony a zpracování záznamů z terénu (soubory teren-*.zip).
// Soubory přicházejí do složky prichozi/ v katalogu (Syncthing z Androidu) nebo se přetáhnou / vyberou ručně
// (e-mail, WhatsApp, iPhone). Zpracovat může kdokoli – id všech vzniklých položek jsou odvozená z id záznamu,
// takže opakované nebo souběžné zpracování nic nezdvojí. Zpracovaný soubor se přesune do prichozi/zpracovano/.
import { app, $, esc, toast, confirmBox, plural } from "./util.js";
import { emptyTree, live, parseCirc, fruitObsFrom } from "../core/model.js";
import { ripeLabel } from "../core/fruit.js";
import { unzip } from "../core/zip.js";
import { buildPack, derivedId, recordSummary, PACK_FILE, INBOX_DIR, DONE_DIR } from "../core/field.js";
import { processImage } from "./photos.js";

/* ---------- balíček pro telefony ---------- */
let packTimer = null;
function packJSON() { const p = buildPack(app.trees, app.folderName); return JSON.stringify(p); }
// Zapíše teren-balicek.json, jen když se liší od souboru na disku. Katalog mají otevřený i jiné počítače
// (Syncthing): kdyby balíček přepisovaly současně, vznikají konfliktní kopie. Proto:
//  – porovnává se vždy s aktuálním souborem (bez data vytvoření a pisatele), ne s vlastním posledním zápisem,
//  – balíček, který jiný počítač zapsal před méně než PACK_QUIET, se nepřepisuje – jeho změny stromů ještě
//    nemusely dorazit sem; zkusí se to znovu později.
const PACK_QUIET = 10 * 60 * 1000, writerId = (() => {
  try { let w = localStorage.getItem("osk.writer"); if (!w) { w = Math.random().toString(36).slice(2, 10); localStorage.setItem("osk.writer", w); } return w; } catch (e) { return "?"; }
})();
const packCmp = p => JSON.stringify({ ...p, created: undefined, writer: undefined });
export function schedulePack(delay = 3000) {
  if (!app.repo || app.readOnly) return;
  clearTimeout(packTimer);
  packTimer = setTimeout(async () => {
    try {
      const next = JSON.parse(packJSON()), cur = await app.repo.readAux(PACK_FILE).catch(() => null);
      if (cur && packCmp(cur) === packCmp(next)) return;
      const age = cur?.created ? Date.now() - Date.parse(cur.created) : Infinity;
      if (cur && cur.writer !== writerId && age < PACK_QUIET) { schedulePack(PACK_QUIET - age + 5000); return; }
      await app.repo.writeAux(PACK_FILE, { ...next, created: new Date().toISOString(), writer: writerId });
    } catch (e) { console.warn("balíček pro terén", e); }
  }, delay);
}
export function resetInbox() { clearTimeout(packTimer); loaded.clear(); }
async function sharePack() {
  const file = new File([JSON.stringify({ ...JSON.parse(packJSON()), created: new Date().toISOString() })], PACK_FILE, { type: "application/json" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: "Oskeruše – balíček stromů pro terén" }); return; } catch (e) { if (e.name === "AbortError") return; } }
  const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = PACK_FILE; document.body.appendChild(a); a.click(); a.remove();
  toast("Balíček se stáhl – pošlete ho e-mailem nebo WhatsAppem do telefonu a tam ho v terénním režimu načtěte.");
}

/* ---------- záznamy z terénu ---------- */
const loaded = new Map(); // název → { buf, src: "složka" | "ruční" }
const parse = buf => { const files = unzip(buf); const j = JSON.parse(new TextDecoder().decode(files.get("zaznamy.json") || new Uint8Array())); if (j.app !== "oskeruse-teren") throw new Error("není to soubor záznamů z terénu"); return { doc: j, files }; };
const treeIdOf = r => r.tree.id || derivedId(r.id, "tree", 10);
export function isApplied(r) {
  const t = app.byId[treeIdOf(r)]; if (!t) return false;
  const rec = t.rec, ids = new Set([...live(rec.photos).map(p => p.id), ...live(rec.fruitObs).map(o => o.id), ...live(rec.measurements).map(m => m.id)]);
  const mine = [...r.photos.map((p, i) => derivedId(r.id, "ph" + i)), r.fruit ? derivedId(r.id, "obs") : null, r.circ ? derivedId(r.id, "m") : null].filter(Boolean);
  if (mine.length) return mine.every(id => ids.has(id));
  return r.tree.new ? true : !!(r.note && (rec.note || "").includes(r.note)) || !!(r.ripe && rec.ripe && rec.ripe.src === "terén:" + r.id);
}
async function applyRecord(r, files) {
  const tid = treeIdOf(r), date = r.at.slice(0, 10), who = r.author || app.user || null;
  if (r.tree.new && !app.byId[tid]) {
    const n = r.tree.new;
    await app.repo.create("tree", { ...emptyTree(tid), name: "Oskeruše " + n.name, short: n.name, area: n.area || "", lat: n.lat, lon: n.lon, acc: n.acc, note: `Založeno v terénu ${date}${who ? " (" + who + ")" : ""}.` }, app.user);
    await app.repo.scan(); app.hooks.dataChanged?.(new Set([tid]));
  }
  if (!app.byId[tid] && !app.repo.get("tree", tid)) throw new Error("strom v katalogu není (byl smazán?)");
  // fotky: na počítači se převedou na WebP v plné velikosti + náhled
  const newPhotos = [];
  for (const [i, p] of r.photos.entries()) {
    const pid = derivedId(r.id, "ph" + i), data = files.get(p.file); if (!data) continue;
    const pr = await processImage(new File([data], p.file, { type: /\.webp$/.test(p.file) ? "image/webp" : "image/jpeg" }));
    await app.repo.writePhoto(tid, pid + ".webp", pr.display.blob); await app.repo.writePhoto(tid, pid + ".t.webp", pr.thumb.blob);
    newPhotos.push({ id: pid, kind: p.kind || "fruit", file: `foto/${tid}/${pid}.webp`, thumb: `foto/${tid}/${pid}.t.webp`, caption: r.note || null, date: p.date || date,
      w: pr.display.w, h: pr.display.h, author: who, gps: p.gps || (r.gps ? { lat: r.gps.lat, lon: r.gps.lon } : null), original: p.file });
  }
  await app.repo.update("tree", tid, rec => {
    const patch = {}, has = (arr, id) => live(arr).some(x => x.id === id);
    const ph = newPhotos.filter(p => !has(rec.photos, p.id)); if (ph.length) patch.photos = [...live(rec.photos), ...ph];
    if (r.fruit) { const id = derivedId(r.id, "obs"); if (!has(rec.fruitObs, id)) { const firstFruit = newPhotos.find(p => p.kind === "fruit");
      const o = fruitObsFrom({ ...r.fruit, date, author: who, note: r.note, photo: firstFruit ? firstFruit.id : null }, id); if (o) patch.fruitObs = [...live(rec.fruitObs), o]; } }
    if (r.circ) { const id = derivedId(r.id, "m"), pc = parseCirc(r.circ); if (pc && pc.eq && !has(rec.measurements, id)) patch.measurements = [...live(rec.measurements), { id, year: +date.slice(0, 4), text: r.circ, ...pc, author: who, source: "terén", date }]; }
    if (r.ripe) patch.ripe = { from: r.ripe.from, to: r.ripe.to, src: "terén:" + r.id };
    if (r.note && !r.fruit && !r.photos.length && !(rec.note || "").includes(r.note)) patch.note = [rec.note, `${date}${who ? " " + who : ""}: ${r.note}`].filter(Boolean).join(" | ");
    return patch;
  }, app.user);
  return tid;
}

export async function renderInbox(el) {
  el.innerHTML = `<p class="muted">Načítám…</p>`;
  const names = app.repo ? await app.repo.listDir(INBOX_DIR) : [];
  for (const n of names.filter(n => /\.zip$/i.test(n))) if (!loaded.has(n)) { try { loaded.set(n, { buf: await (await app.repo.readFile(INBOX_DIR, n)).arrayBuffer(), src: "složka" }); } catch (e) {} }
  for (const [n, x] of loaded) if (x.src === "složka" && !names.includes(n)) loaded.delete(n); // mezitím zpracoval někdo jiný
  if (!el.isConnected) return; // mezitím se záložka překreslila
  const ro = app.readOnly;
  const blocks = [...loaded.entries()].map(([name, x]) => {
    let P; try { P = parse(x.buf); } catch (e) { return `<div class="in-file"><b>${esc(name)}</b> – <span class="err">${esc(e.message)}</span></div>`; }
    const recs = P.doc.records, open = recs.filter(r => !isApplied(r));
    return `<div class="in-file" data-file="${esc(name)}"><div class="in-h"><b>${esc(name)}</b> <span class="muted">· ${esc(P.doc.author || "?")} · ${esc(new Date(P.doc.created).toLocaleString("cs-CZ"))} · ${plural(recs.length, "záznam", "záznamy", "záznamů")}${open.length < recs.length ? `, uloženo ${recs.length - open.length}` : ""}</span>
      ${ro ? "" : `${open.length ? `<button class="btn sm primary" data-all="${esc(name)}">Uložit vše (${open.length})</button>` : ""}<button class="btn sm" data-done="${esc(name)}">${open.length ? "Zahodit soubor" : "Hotovo – přesunout do zpracovaných"}</button>`}</div>
      <ul>${recs.map(r => { const t = app.byId[treeIdOf(r)], ok = isApplied(r);
        return `<li class="${ok ? "in-ok" : ""}"><span class="in-ph">${r.photos.map((p, i) => `<img data-zip="${esc(name)}" data-f="${esc(p.file)}" alt="">`).join("")}</span>
          <span><b>${r.tree.new ? `nový strom: ${esc(r.tree.new.name)}${r.tree.new.lat != null ? ` <span class="muted">(${r.tree.new.lat.toFixed(5)}, ${r.tree.new.lon.toFixed(5)} ±${r.tree.new.acc ?? "?"} m)</span>` : ""}` : t ? `<a data-id="${t.id}">${esc(t.invLbl)} · ${esc(t.short)}</a>` : `neznámý strom ${esc(r.tree.id)}`}</b>
          <span class="muted"> · ${esc(new Date(r.at).toLocaleString("cs-CZ"))} · ${esc(r.author || "")}</span><br>${esc(recordSummary(r))}${r.ripe ? ` · zrání ${esc(ripeLabel(r.ripe))}` : ""}${r.note ? `<div class="muted">„${esc(r.note)}“</div>` : ""}</span>
          ${ok ? `<span class="in-tag">✓ uloženo</span>` : ro ? "" : `<button class="btn sm" data-one="${esc(name)}" data-rid="${esc(r.id)}">Uložit</button>`}</li>`; }).join("")}</ul></div>`;
  });
  el.innerHTML = `<p class="muted" style="font-size:12.5px;margin:0 0 6px">Záznamy z telefonů (terénní režim aplikace). Soubory <code>teren-*.zip</code> se ukládají do složky <code>${INBOX_DIR}/</code> v katalogu (Syncthing), nebo je sem přetáhněte, když přišly e-mailem či WhatsAppem. Zpracovat je může kdokoli – stejný záznam se nikdy neuloží dvakrát.</p>
    <div class="in-acts">${ro ? "" : `<label class="btn sm">Načíst soubor z terénu…<input type="file" id="inPick" accept=".zip,application/zip" multiple hidden></label>`}
      <button class="btn sm" id="inPack" title="Pro iPhone a telefony bez Syncthingu: pošlete si balíček e-mailem nebo WhatsAppem a v telefonu ho načtěte v terénním režimu">Poslat balíček stromů do telefonu</button>
      <span class="muted" style="font-size:12px">Telefon: otevřete aplikaci v prohlížeči a zvolte <b>Terénní režim</b>.</span></div>
    <div id="inDrop" class="in-drop">${blocks.join("") || `<p class="ok">✓ Žádné nezpracované záznamy z terénu.</p>`}</div>`;
  // náhledy fotek ze ZIPu
  el.querySelectorAll("img[data-zip]").forEach(img => { try { const f = parse(loaded.get(img.dataset.zip).buf).files.get(img.dataset.f); if (f) img.src = URL.createObjectURL(new Blob([f])); } catch (e) {} });
  el.querySelectorAll("a[data-id]").forEach(a => a.addEventListener("click", () => app.hooks.select(a.dataset.id, { fly: true })));
  el.querySelector("#inPack")?.addEventListener("click", sharePack);
  const addFiles = async fs => { for (const f of fs) { if (!/\.zip$/i.test(f.name)) continue; const buf = await f.arrayBuffer(); try { parse(buf); loaded.set(f.name, { buf, src: "ruční" }); if (!app.readOnly) await app.repo.writeFile(INBOX_DIR, f.name, new Blob([buf])); } catch (e) { toast(esc(f.name) + ": " + esc(e.message), "err"); } } renderInbox(el); };
  el.querySelector("#inPick")?.addEventListener("change", e => addFiles([...e.target.files]));
  const dz = el.querySelector("#inDrop"); dz.addEventListener("dragover", e => { e.preventDefault(); dz.classList.add("over"); }); dz.addEventListener("dragleave", () => dz.classList.remove("over"));
  dz.addEventListener("drop", e => { e.preventDefault(); dz.classList.remove("over"); addFiles([...e.dataTransfer.files]); });
  const run = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (e) { console.error(e); toast("Nepodařilo se: " + esc(e.message || e), "err"); } renderInbox(el); app.hooks.updateBadge?.(); };
  el.querySelectorAll("[data-one]").forEach(b => b.addEventListener("click", () => run(b, async () => { const P = parse(loaded.get(b.dataset.one).buf), r = P.doc.records.find(x => x.id === b.dataset.rid); const tid = await applyRecord(r, P.files); app.hooks.dataChanged?.(new Set([tid]), { keepDetail: true }); toast("Záznam uložen."); })));
  el.querySelectorAll("[data-all]").forEach(b => b.addEventListener("click", () => run(b, async () => { const P = parse(loaded.get(b.dataset.all).buf), ch = new Set(); let n = 0;
    for (const r of P.doc.records) if (!isApplied(r)) { ch.add(await applyRecord(r, P.files)); n++; app.hooks.dataChanged?.(new Set(ch), { keepDetail: true }); }
    toast(`Uloženo ${plural(n, "záznam", "záznamy", "záznamů")}.`); })));
  el.querySelectorAll("[data-done]").forEach(b => b.addEventListener("click", () => run(b, async () => { const name = b.dataset.done, x = loaded.get(name), P = parse(x.buf), open = P.doc.records.filter(r => !isApplied(r)).length;
    if (open && !await confirmBox(`V souboru ${plural(open, "zbývá", "zbývají", "zbývá")} ${open} neuložených záznamů. Opravdu ho zahodit?`, "Zahodit", true)) return;
    if (!app.readOnly) { await app.repo.writeFile(`${INBOX_DIR}/${DONE_DIR}`, name, new Blob([x.buf])); await app.repo.removeFile(INBOX_DIR, name); }
    loaded.delete(name); })));
}
export async function inboxCount() {
  if (!app.repo) return 0; let n = 0;
  for (const name of (await app.repo.listDir(INBOX_DIR)).filter(n => /\.zip$/i.test(n))) { try { const x = loaded.get(name) || { buf: await (await app.repo.readFile(INBOX_DIR, name)).arrayBuffer(), src: "složka" }; loaded.set(name, x); n += parse(x.buf).doc.records.filter(r => !isApplied(r)).length; } catch (e) {} }
  return n;
}
