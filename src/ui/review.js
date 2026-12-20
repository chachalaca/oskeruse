// „Ke kontrole“ – nejisté a nepřiřazené položky z importů (tools/import-review.mjs).
// Seznam je ve sdíleném souboru ke-kontrole.json ve složce katalogu, nepřiřazené fotky ve foto/_ke-kontrole/.
// Přiřazení zkopíruje fotku ke stromu (jako fotku plodů nebo stromu), položku označí jako vyřešenou a zdrojový
// soubor smaže. Vyřešené položky v souboru zůstávají (kdo, kdy, jak), aby se daly dohledat.
import { app, $, esc, toast, modal, confirmBox } from "./util.js";
import { newId, live, PHOTO_KINDS, nextKind, kindAcc } from "../core/model.js";
import { hydrate, photoURL } from "./photos.js";

export const REVIEW_FILE = "ke-kontrole.json", REVIEW_DIR = "_ke-kontrole";
let DOC; // undefined = nenačteno, null = soubor není
const sel = new Map(); // id položky → Set id stromů vybraných k přiřazení
let showDone = false, busy = false;

export function resetReview() { DOC = undefined; sel.clear(); }
export async function loadReview() {
  if (!app.repo) return null;
  const d = await app.repo.readAux(REVIEW_FILE);
  DOC = d && Array.isArray(d.items) ? d : null;
  return DOC;
}
export const reviewOpen = () => DOC ? DOC.items.filter(i => !i.resolved).length : 0;
export const reviewLoaded = () => DOC !== undefined;

// zápis: znovu načíst (mohl přijít Syncthingem), změnit jen danou položku, uložit
async function markResolved(id, resolved) {
  const d = (await app.repo.readAux(REVIEW_FILE)) || DOC;
  const it = d.items.find(i => i.id === id); if (!it) throw new Error("položka už v seznamu není");
  it.resolved = { at: new Date().toISOString(), by: app.user || null, ...resolved };
  await app.repo.writeAux(REVIEW_FILE, d); DOC = d;
}
async function dropFiles(it) { for (const f of [it.file, it.thumb].filter(Boolean)) { try { await app.repo.removePhotoFile(f); } catch (e) {} } }

async function assign(it, treeIds) {
  const blob = await app.repo.photoFile(it.file), tblob = it.thumb ? await app.repo.photoFile(it.thumb).catch(() => null) : null;
  for (const tid of treeIds) {
    const pid = newId(8);
    await app.repo.writePhoto(tid, pid + ".webp", blob);
    if (tblob) await app.repo.writePhoto(tid, pid + ".t.webp", tblob);
    const ph = { id: pid, kind: it.kind || "fruit", file: `foto/${tid}/${pid}.webp`, thumb: tblob ? `foto/${tid}/${pid}.t.webp` : null,
      caption: it.title + (treeIds.length > 1 ? " (srovnání)" : ""), date: it.date || null, w: it.w || null, h: it.h || null, author: it.author || null, gps: null, original: it.original || null };
    await app.repo.update("tree", tid, r => ({ photos: [...live(r.photos), ph] }), app.user);
  }
  await markResolved(it.id, { action: "assign", trees: treeIds });
  await dropFiles(it);
  app.hooks.dataChanged?.(new Set(treeIds), { keepDetail: true });
}

const treeLbl = t => `${t.invLbl} · ${t.short}`;
function itemHTML(it, ro) {
  const S = sel.get(it.id) || new Set();
  const cands = [...new Set([...(it.candidates || []), ...S])].map(id => app.byId[id]).filter(Boolean);
  const meta = [it.source, it.author, it.date].filter(Boolean).map(esc).join(" · ");
  const acts = ro || it.resolved ? "" : it.file
    ? `<div class="rv-cands">${cands.map(t => `<label class="rv-c${S.has(t.id) ? " on" : ""}"><input type="checkbox" data-rvc="${it.id}" value="${t.id}"${S.has(t.id) ? " checked" : ""}> ${esc(treeLbl(t))}</label>`).join("")}
        <input class="rv-pick" data-rvpick="${it.id}" list="rvTrees" placeholder="jiný strom (inv. č. nebo název)…"></div>
       <div class="rv-btns"><button class="btn sm primary" data-rvassign="${it.id}"${S.size ? "" : " disabled"}>Přiřadit${S.size > 1 ? ` ke ${S.size} stromům` : S.size ? " ke stromu" : ""} jako ${kindAcc(it.kind)}</button>
        <button class="btn sm" data-rvkind="${it.id}" title="Přepnout, jako co se fotka uloží">→ ${PHOTO_KINDS[nextKind(it.kind || "fruit")].toLowerCase()}</button>
        <button class="btn sm" data-rvdrop="${it.id}">Zahodit</button></div>`
    : `<div class="rv-btns">${cands.map(t => `<a data-id="${t.id}">${esc(treeLbl(t))}</a>`).join(" · ")}
        <input class="rv-note" data-rvnote="${it.id}" placeholder="jak to dopadlo (nepovinné)"><button class="btn sm primary" data-rvdone="${it.id}">Vyřešeno</button></div>`;
  const done = it.resolved ? `<div class="rv-done">✓ ${it.resolved.action === "assign" ? "přiřazeno: " + (it.resolved.trees || []).map(id => app.byId[id] ? `<a data-id="${id}">${esc(treeLbl(app.byId[id]))}</a>` : esc(id)).join(", ") : it.resolved.action === "discard" ? "zahozeno" : "vyřešeno" + (it.resolved.note ? ": " + esc(it.resolved.note) : "")}
     <span class="muted">· ${esc(it.resolved.by || "?")}, ${new Date(it.resolved.at).toLocaleDateString("cs-CZ")}</span></div>` : "";
  return `<div class="rv-item${it.resolved ? " resolved" : ""}" data-rv="${it.id}">
    ${it.file ? `<button class="rv-img" data-rvimg="${it.id}" title="Zvětšit">${it.resolved && it.resolved.action !== "keep" ? `<span class="muted">foto</span>` : `<img data-photo="${esc(it.thumb || it.file)}" alt="">`}</button>` : `<div class="rv-img rv-q">?</div>`}
    <div class="rv-body"><b>${esc(it.title)}</b>${meta ? ` <span class="muted">· ${meta}</span>` : ""}
      ${it.hint ? `<div class="rv-hint">${esc(it.hint)}</div>` : ""}${it.original ? `<div class="muted" style="font-size:11.5px">${esc(it.original)}</div>` : ""}${acts}${done}</div></div>`;
}

export function renderReview(el) {
  if (DOC === undefined) { el.innerHTML = `<p class="muted">Načítám…</p>`; loadReview().then(() => { renderReview(el); app.hooks.updateBadge?.(); }); return; }
  if (!DOC || !DOC.items.length) { el.innerHTML = `<p class="ok">✓ Žádné položky z importů ke kontrole.</p>`; return; }
  const ro = app.readOnly, open = DOC.items.filter(i => !i.resolved), done = DOC.items.filter(i => i.resolved);
  el.innerHTML = `<p class="muted" style="font-size:12.5px;margin:0 0 8px">Fotky a otázky z importů, které se nepodařilo jistě přiřadit. Kdo strom zná, vybere ho (zaškrtnutím nabídnutého nebo vyhledáním) a přiřadí – fotka se uloží ke stromu a ze seznamu zmizí. Seznam je sdílený přes Syncthing (soubor <code>${REVIEW_FILE}</code>).</p>
    <datalist id="rvTrees">${app.trees.filter(t => !t.archived).map(t => `<option value="${esc(treeLbl(t))}">`).join("")}</datalist>
    ${open.length ? open.map(i => itemHTML(i, ro)).join("") : `<p class="ok">✓ Vše vyřešeno.</p>`}
    ${done.length ? `<p style="margin-top:10px"><a href="#" id="rvToggle">${showDone ? "skrýt" : "zobrazit"} vyřešené (${done.length})</a></p>${showDone ? done.map(i => itemHTML(i, true)).join("") : ""}` : ""}`;
  hydrate(el);
  const find = id => DOC.items.find(i => i.id === id), rer = () => renderReview(el);
  el.querySelector("#rvToggle")?.addEventListener("click", e => { e.preventDefault(); showDone = !showDone; rer(); });
  el.querySelectorAll("a[data-id]").forEach(a => a.addEventListener("click", e => { e.preventDefault(); app.hooks.select(a.dataset.id, { fly: false }); }));
  el.querySelectorAll("[data-rvc]").forEach(c => c.addEventListener("change", () => { const S = sel.get(c.dataset.rvc) || new Set(); c.checked ? S.add(c.value) : S.delete(c.value); sel.set(c.dataset.rvc, S); rer(); }));
  el.querySelectorAll("[data-rvpick]").forEach(inp => inp.addEventListener("change", () => {
    const t = app.trees.find(t => !t.archived && treeLbl(t) === inp.value) || app.trees.find(t => !t.archived && String(t.inv ?? "").trim() === inp.value.trim());
    if (!t) { toast("Strom nenalezen – vyberte ho z nabídky.", "err"); return; }
    const S = sel.get(inp.dataset.rvpick) || new Set(); S.add(t.id); sel.set(inp.dataset.rvpick, S); rer();
  }));
  el.querySelectorAll("[data-rvimg]").forEach(b => b.addEventListener("click", async () => {
    const it = find(b.dataset.rvimg); if (!it || it.resolved) return;
    try { const u = await photoURL(it.file); modal(`<div class="mbody" style="padding:6px"><img src="${u}" style="max-width:100%;max-height:80vh;display:block;margin:auto"></div><div class="mfoot"><span class="muted" style="margin-right:auto">${esc(it.title)}</span><button class="btn" data-close>Zavřít</button></div>`, { wide: true }); }
    catch (e) { toast("Soubor fotky ve složce chybí (možná se ještě synchronizuje).", "err"); }
  }));
  const act = (sel_, fn) => el.querySelectorAll(sel_).forEach(b => b.addEventListener("click", async () => {
    if (busy) return; busy = true; b.disabled = true;
    try { await fn(b); } catch (e) { console.error(e); toast("Nepodařilo se: " + esc(e.message || e), "err"); }
    busy = false; rer(); app.hooks.updateBadge?.();
  }));
  act("[data-rvassign]", async b => { const it = find(b.dataset.rvassign), S = [...(sel.get(it.id) || [])]; await assign(it, S); sel.delete(it.id); toast(`Fotka přiřazena (${S.map(id => esc(app.byId[id]?.invLbl ?? "")).join(", ")}).`); });
  act("[data-rvkind]", async b => { const it = find(b.dataset.rvkind); const d = (await app.repo.readAux(REVIEW_FILE)) || DOC; const x = d.items.find(i => i.id === it.id); x.kind = nextKind(x.kind || "fruit"); await app.repo.writeAux(REVIEW_FILE, d); DOC = d; });
  act("[data-rvdrop]", async b => { const it = find(b.dataset.rvdrop); if (!await confirmBox("Zahodit tuto fotku? Ze složky katalogu se smaže.", "Zahodit", true)) return; await markResolved(it.id, { action: "discard" }); await dropFiles(it); });
  act("[data-rvdone]", async b => { const it = find(b.dataset.rvdone), note = el.querySelector(`[data-rvnote="${it.id}"]`)?.value.trim() || null; await markResolved(it.id, { action: "done", note }); });
}
