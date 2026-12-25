// Hledání v postranním panelu: bez ohledu na diakritiku, našeptávač (stromy, husté oblasti, místa), klávesy
// ↑ ↓ Enter Esc a „/“ pro skok do hledání.
import { app, $, esc, txtOn } from "./util.js";
import { OUTSIDE } from "../core/clusters.js";

export const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
let sugIdx = -1, sugItems = [];

// pořadí: přesné inv. č. → inv. č. začíná → název začíná → slovo začíná → obsahuje
function rankTree(t, q) {
  const inv = norm(t.invLbl), nm = norm(t.short), sub = norm(t.sub);
  if (inv === q) return 0; if (inv.startsWith(q)) return 1;
  if (nm.startsWith(q)) return 2; if ((" " + nm + " " + sub).includes(" " + q)) return 3;
  return t.searchN.includes(q) ? 4 : 9;
}
function suggestions(raw) {
  const q = norm(raw.trim()); if (!q) return [];
  const words = q.split(/\s+/), T = app.trees.filter(t => !t.archived);
  const trees = T.filter(t => words.every(w => t.searchN.includes(w))).map(t => ({ t, r: rankTree(t, words[0]) }))
    .sort((a, b) => a.r - b.r || (a.t.invNum ?? 1e9) - (b.t.invNum ?? 1e9)).slice(0, 6);
  const count = (get) => { const m = new Map(); T.forEach(t => { const v = get(t); if (v) m.set(v, (m.get(v) || 0) + 1); }); return m; };
  const zones = [...count(t => t.zone !== OUTSIDE ? t.zone : null)].filter(([z]) => norm(z).includes(q)).slice(0, 3);
  const places = [...count(t => t.area)].filter(([p]) => norm(p).includes(q) && !zones.some(([z]) => z === p)).sort((a, b) => b[1] - a[1]).slice(0, 3);
  return [
    ...trees.map(({ t }) => ({ kind: "tree", id: t.id, html: `<span class="dot sm" style="background:${app.hooks.colorOf(t)};color:${txtOn(app.hooks.colorOf(t))}">${esc(t.invLbl)}</span><span class="qs-t"><b>${esc(t.short)}</b>${t.sub ? ` <i>${esc(t.sub)}</i>` : ""}<small>${esc(t.area)}${t.zone && t.zone !== OUTSIDE && t.zone !== t.area ? " · " + esc(t.zone) : ""}</small></span>` })),
    ...zones.map(([z, n]) => ({ kind: "zone", v: z, html: `<span class="qs-ic">◎</span><span class="qs-t">Oblast <b>${esc(z)}</b><small>${n} stromů – vyfiltrovat</small></span>` })),
    ...places.map(([p, n]) => ({ kind: "place", v: p, html: `<span class="qs-ic">⌖</span><span class="qs-t">Místo <b>${esc(p)}</b><small>${n} stromů – vyfiltrovat</small></span>` })),
  ];
}
function draw() {
  const box = $("qSug");
  if (!sugItems.length) { box.hidden = true; return; }
  box.innerHTML = sugItems.map((s, i) => `<div class="qs${i === sugIdx ? " on" : ""}" data-i="${i}">${s.html}</div>`).join("") +
    `<div class="qs-foot">↑ ↓ vybrat · Enter otevřít · Esc zavřít — seznam vlevo je filtrovaný textem</div>`;
  box.hidden = false;
}
function act(s, onText) {
  const q = $("q");
  if (s.kind === "tree") app.hooks.select(s.id, { fly: true });
  else { q.value = ""; onText(""); app.hooks.setFilter(s.kind, { in: [s.v] }); }
  close();
}
function close() { sugItems = []; sugIdx = -1; draw(); }

export function initSearch(onText) {
  const q = $("q"), clr = $("qClear");
  const upd = () => { clr.hidden = !q.value; sugItems = document.activeElement === q ? suggestions(q.value) : []; sugIdx = -1; draw(); onText(q.value); };
  q.addEventListener("input", upd);
  q.addEventListener("focus", () => { if (q.value) { sugItems = suggestions(q.value); draw(); } });
  q.addEventListener("blur", () => setTimeout(close, 150));
  q.addEventListener("keydown", e => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { if (!sugItems.length) return; e.preventDefault(); const n = sugItems.length; sugIdx = e.key === "ArrowDown" ? (sugIdx + 1 >= n ? -1 : sugIdx + 1) : (sugIdx - 1 < -1 ? n - 1 : sugIdx - 1); draw(); }
    else if (e.key === "Enter") { e.preventDefault(); if (sugIdx >= 0) act(sugItems[sugIdx], onText); else if (sugItems.length && sugItems[0].kind === "tree" && sugItems.filter(s => s.kind === "tree").length === 1) act(sugItems[0], onText); else close(); }
    else if (e.key === "Escape") { if (sugItems.length) close(); else if (q.value) { q.value = ""; upd(); } else q.blur(); }
  });
  $("qSug").addEventListener("mousedown", e => { const it = e.target.closest("[data-i]"); if (!it) return; e.preventDefault(); act(sugItems[+it.dataset.i], onText); });
  clr.addEventListener("click", () => { q.value = ""; upd(); q.focus(); });
  // „/“ kdekoli mimo pole formuláře = skok do hledání
  document.addEventListener("keydown", e => {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
    const tg = e.target; if (tg.closest && tg.closest("input,textarea,select,[contenteditable]")) return;
    if (document.querySelector(".modal-bg")) return;
    e.preventDefault(); q.focus(); q.select();
  });
}
export const syncClear = () => { $("qClear").hidden = !$("q").value; };
