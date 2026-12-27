// Rozměry plodů z fotek: měří se v tomto počítači (nic se nikam neposílá). Fotky z telefonu se měří a kontrolují už v záložce Z terénu
// (ui/inbox.js) a s přidáním do katalogu se uloží i rozměry; sem do Kontroly dat zbývají fotky nahrané v katalogu a ty, které se změřit nepodařilo.
// Fotka si nese jen stav fm: { v (verze měření), st: "ok" (změřeno, čeká na potvrzení) | "bad" (nepovedlo se, why = důvod) | "done" | "no" (nepoužít) }.
// Potvrzuje se v Kontrole dat; obrysy se neukládají, pro náhled se spočítají znovu. Co nesedí, opraví se krok za krokem v measure-tool.js.
import { app, esc, toast } from "./util.js";
import { live, fruitObsFrom } from "../core/model.js";
import { derivedId } from "../core/field.js";
import { autoSummary } from "../core/fruit.js";
import { measure, autoOf, axisAt, VERSION } from "../core/fruit-measure.js";
import { WHY } from "../core/fruit-training.js";
import { hydrate, openLightbox } from "./photos.js";

// fotka jako RGB po bajtech
export async function rgbOf(blob) {
  const bmp = await createImageBitmap(blob), W = bmp.width, H = bmp.height, c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(bmp, 0, 0); bmp.close?.();
  const a = g.getImageData(0, 0, W, H).data, d = new Uint8Array(W * H * 3);
  for (let i = 0, j = 0; i < a.length; i += 4) { d[j++] = a[i]; d[j++] = a[i + 1]; d[j++] = a[i + 2]; }
  return { W, H, d };
}
export async function sha1Of(blob) { try { return [...new Uint8Array(await crypto.subtle.digest("SHA-1", await blob.arrayBuffer()))].map(b => b.toString(16).padStart(2, "0")).join(""); } catch (e) { return null; } }
// změřené plody → pole pozorování
export const dimsOf = auto => { const s = autoSummary(auto), r2 = v => Math.round(v * 100) / 100; return { width: r2(s.w.m), length: r2(s.len.m), sizeN: s.n, widthSd: s.w.sd, lengthSd: s.len.sd, lengthN: null, approx: false, auto }; };
export const dimsText = auto => { const s = autoSummary(auto); return `<b>${n1(s.w.m)} × ${n1(s.len.m)} cm</b> <span class="muted">průměr z ${s.n} ${s.n === 1 ? "plodu" : "plodů"} · tvar ${s.shape}</span>`; };
// osy změřených plodů: [konec u stopky, konec u kalichu, nejistý směr]
export const axisOf = (line, deg, unsure = false) => { const a = axisAt(line, deg); return [a.stalk, a.calyx, unsure]; };
export const axesOf = fruits => fruits.map(f => axisOf(f.line, f.dir, f.unsure));
// obrysy a osy přes fotku, šipka míří ke stopce, nejistá je čárkovaná
export const arrow = ([s, k, un]) => { const t = v => v.map(q => q.toFixed(1)).join(" "), d = [k[0] - s[0], k[1] - s[1]], h = (a, b) => [s[0] + d[0] * a - d[1] * b, s[1] + d[1] * a + d[0] * b], p = `M${t(k)}L${t(s)}M${t(h(.2, .13))}L${t(s)}L${t(h(.2, -.13))}`; return `<path class="fm-ab" d="${p}"/><path class="fm-a${un ? " un" : ""}" d="${p}"/>`; };
// left = vynechané plody, čárkovaně
export const outlineSvg = (W, H, lines, axes = [], left = []) => `<svg viewBox="0 0 ${W} ${H}">${left.map(f => `<polygon class="off" points="${f.line.map(q => q.join(",")).join(" ")}"/>`).join("")}${lines.map(l => `<polygon points="${l.map(q => q.join(",")).join(" ")}"/>`).join("")}${axes.map(arrow).join("")}</svg>`;
export const axisNote = axes => { const n = axes.filter(a => a[2]).length; return `<div class="muted fm-note">šipka míří ke stopce</div>${n ? `<div class="fm-note fm-un">čárkovaně ${n === 1 ? "1 plod" : n < 5 ? `${n} plody` : `${n} plodů`} s nejistým směrem: míří šipka opravdu ke stopce?</div>` : ""}`; };
export const leftNote = (left = []) => left.length ? `<div class="muted fm-note">${left.length === 1 ? "1 plod vynechán" : left.length < 5 ? `${left.length} plody vynechány` : `${left.length} plodů vynecháno`}: ${[...new Set(left.map(f => WHY[f.skip]))].join(", ")}</div>` : "";
export async function measureBlob(blob) { const i = await rgbOf(blob); return { ...measure(i), W: i.W, H: i.H }; }
// stav pro novou fotku plodů; must = fotka je pořízená kvůli rozměrům, takže se hlásí i chybějící pravítko
export async function measureNew(blob, must) {
  try { const r = await measureBlob(blob); return r.ok ? { v: VERSION, st: "ok" } : must || r.ruler ? { v: VERSION, st: "bad", why: r.why } : null; }
  catch (e) { console.error(e); return must ? { v: VERSION, st: "bad", why: "fotku nejde přečíst" } : null; }
}
export function fmOpen(ids = null) {
  const out = [];
  for (const t of app.trees) { if (t.archived || (ids && !ids.has(t.id))) continue;
    for (const p of live(t.rec.photos)) if (p.kind === "fruit" && (p.fm?.st === "ok" || p.fm?.st === "bad") && !live(t.rec.fruitObs).some(o => o.photo === p.id && o.auto)) out.push({ t, p }); }
  return out;
}
export function fmNote(ids) {
  const a = fmOpen(ids), ok = a.filter(x => x.p.fm.st === "ok").length, bad = a.length - ok, f = n => n === 1 ? "1 fotka" : n < 5 ? `${n} fotky` : `${n} fotek`;
  return a.length ? ` Rozměry plodů (Kontrola dat): ${[ok && `${f(ok)} k potvrzení`, bad && `${f(bad)} bez výsledku`].filter(Boolean).join(", ")}.` : "";
}
export const HINT = { "bez čitelného pravítka": "Na fotce má být vidět rovné pravítko nebo metr s milimetry. Když je na ní místo něj česká mince, stačí vybrat její hodnotu.", "metr není rovný": "Ohnutý nebo zkroucený metr má na každém místě jiné měřítko. Položte ho rovně, nebo vezměte pravítko.", "plody nejsou na bílém podkladu": "Plody patří na bílý talíř nebo papír.",
  "nalezeny méně než 3 plody": "Na fotce mají být 3–8 plodů s mezerami.", "mnoho plodů, část mohla uniknout": "Na jedné fotce má být nejvýš 8 plodů, víc plodů rozdělte na víc fotek.", "k měření se hodí méně než 3 plody": "Ostatní jsou zakryté nebo míří stopkou či kalichem k fotoaparátu. Položte je na bok a s mezerami.", "plody se slévají": "Mezi plody musí být mezery." };
const cache = new Map(), n1 = v => v.toFixed(1).replace(".", ",");
const result = p => { if (!cache.has(p.id)) cache.set(p.id, app.repo.photoFile(p.file).then(measureBlob)); return cache.get(p.id); };
const setFm = (id, pid, fm, more = () => ({})) => app.hooks.saveTree(id, r => ({ photos: live(r.photos).map(p => p.id === pid ? { ...p, fm } : p), ...more(r) }));

export async function renderMeasured(el) {
  const L = fmOpen(), ro = app.readOnly;
  el.innerHTML = !L.length ? `<p class="ok">✓ Žádná fotka nečeká.</p>` : `<p class="muted" style="font-size:12.5px;margin:0 0 6px">Fotky plodů s pravítkem, které čekají na potvrzení nebo se je nepodařilo změřit (fotky z telefonů se kontrolují už v záložce Z terénu). Zkontrolujte, že modré obrysy a osy sedí na plodech, a potvrďte je, nebo opravte. Dokud strom nemá uložené rozměry, telefon o ně dál žádá.</p>
    ${L.map(({ t, p }) => `<div class="pc-row fm-row" data-fm="${t.id}|${p.id}"><button class="pc-img fm-img" title="Zvětšit"><img data-photo="${esc(p.fm.st === "ok" ? p.file : p.thumb || p.file)}" alt="plody"></button>
      <div><a data-id="${t.id}">${esc(t.invLbl)} · ${esc(t.short)}</a> <span class="muted">${esc(p.date ? String(p.date).slice(0, 10) : "")}</span>
      <div class="fm-res">${p.fm.st === "ok" ? "Měřím…" : `Změřit se nepodařilo: ${esc(p.fm.why)}. <span class="muted">${esc(HINT[p.fm.why] || "")}</span>`}</div>
      ${ro ? "" : `<div class="pc-act">${p.fm.st === "ok" ? `<button class="btn sm primary" data-fmok disabled>Uložit rozměry</button><button class="btn sm" data-fmfix>Opravit…</button><button class="btn sm" data-fmno>Nepoužít</button>` : `<button class="btn sm primary" data-fmfix>Změřit ručně…</button><button class="btn sm" data-fmno>Nejde změřit</button>`}</div>`}</div></div>`).join("")}`;
  hydrate(el);
  const again = () => { if (el.isConnected) renderMeasured(el); app.hooks.updateBadge?.(); };
  for (const { t, p } of L) {
    const row = el.querySelector(`[data-fm="${t.id}|${p.id}"]`);
    row.querySelector("a").onclick = () => app.hooks.select(t.id, { fly: false });
    row.querySelector(".fm-img").onclick = () => openLightbox(t.id, p.id);
    row.querySelector("[data-fmfix]")?.addEventListener("click", () => app.hooks.measureFruits(t.id, p.id, again));
    row.querySelector("[data-fmno]")?.addEventListener("click", async e => { e.target.disabled = true; if (await setFm(t.id, p.id, { v: VERSION, st: "no" }, undefined)) toast("Fotka se k měření nepoužije, u stromu zůstane."); again(); });
  }
  for (const { t, p } of L) { // postupně, měření jedné fotky trvá zhruba půl sekundy
    if (p.fm.st === "bad" && (ro || p.fm.v >= VERSION)) continue;
    await new Promise(r => setTimeout(r, 20)); if (!el.isConnected) return;
    const row = el.querySelector(`[data-fm="${t.id}|${p.id}"]`); if (!row) return;
    let r; try { r = await result(p); } catch (e) { row.querySelector(".fm-res").textContent = "Soubor fotky zatím není ve složce (možná se ještě synchronizuje)."; continue; }
    if (!r.ok || p.fm.st === "bad") { // novější verze měření: neúspěšné fotky zkusí znovu, výsledek se může změnit oběma směry
      if (!ro) { await setFm(t.id, p.id, r.ok ? { v: VERSION, st: "ok" } : { v: VERSION, st: "bad", why: r.why }); return again(); } continue; }
    const auto = autoOf(r);
    row.querySelector(".fm-img").insertAdjacentHTML("beforeend", outlineSvg(r.W, r.H, r.fruits.map(f => f.line), axesOf(r.fruits), r.left));
    row.querySelector(".fm-res").innerHTML = dimsText(auto) + axisNote(axesOf(r.fruits)) + leftNote(r.left);
    const b = row.querySelector("[data-fmok]"); if (!b) continue; b.disabled = false;
    b.onclick = async () => { b.disabled = true;
      const o = fruitObsFrom({ date: p.date ? String(p.date).slice(0, 10) : null, author: p.author, photo: p.id, ...dimsOf(auto) }, derivedId(p.id, "fm"));
      if (await setFm(t.id, p.id, { v: VERSION, st: "done" }, rec => ({ fruitObs: [...live(rec.fruitObs).filter(x => x.id !== o.id), o] }))) toast("Rozměry plodů uloženy."); again(); };
  }
}
