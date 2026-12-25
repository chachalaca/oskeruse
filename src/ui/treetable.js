// Tabulka stromů: sloupce, řazení kliknutím na záhlaví, kliknutí na řádek otevře detail, vykreslují se jen
// viditelné řádky (virtualizace). Používá ji karta Tabulka i detail husté oblasti.
import { app, esc, fmt1, fmtN, fmtGPS, obvStr } from "./util.js";

export const COLS = [["inv", "Inv. č."], ["short", "Název"], ["area", "Lokalita"], ["typ", "Typ"], ["alt", "N. m. (m)"], ["h", "Výška (m)"], ["kor", "Nasaz. koruny (m)"], ["obv", "Obvod (cm)"], ["obvYear", "Rok měř."], ["growth", "Přírůst. cm/rok"], ["zr", "Zrání"], ["st", "Kategorie"], ["ph", "Foto"], ["gps", "GPS"], ["note", "Poznámka"]];
const DESC = ["obv", "alt", "h", "kor", "growth", "obvYear", "ph"];
function tval(t, k) { if (k === "inv") return t.invNum ?? 1e9; if (k === "st") return t.st.join(", "); if (k === "gps") return t.lat ?? 99; if (k === "obv") return t.obv ?? -1; if (k === "ph") return t.photos.length; if (k === "zr") return t.ripe ? t.ripe.from + (t.ripe.to ?? t.ripe.from) / 100 : 1e9; return t[k] ?? (["alt", "h", "kor", "obvYear", "growth"].includes(k) ? -1e9 : ""); }

// wrap = posuvný obal, table = <table>, getTrees() = stromy k zobrazení
// opts.sort = výchozí řazení, opts.info(n) = popisek počtu, opts.dim() = Set id stromů, které se NEzobrazí šedě (null = vše normálně)
export function treeTable(wrap, table, getTrees, opts = {}) {
  let sort = opts.sort || { k: "inv", dir: 1 }, raf = null;
  const render = () => {
    const dim = opts.dim ? opts.dim() : null;
    const arr = [...getTrees()].sort((a, b) => { const va = tval(a, sort.k), vb = tval(b, sort.k); return (typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb), "cs")) * sort.dir; });
    if (opts.info) opts.info(arr.length);
    const rowH = 29, head = 30;
    const first = Math.max(0, Math.floor((wrap.scrollTop - head) / rowH) - 20), last = Math.min(arr.length, first + Math.ceil((wrap.clientHeight || 800) / rowH) + 40);
    const row = t => { const off = dim && !dim.has(t.id); return `<tr data-id="${t.id}" class="${app.sel === t.id ? "active" : ""}${off ? " ins-dim" : ""}"${off ? ' title="Neodpovídá filtru"' : ""}>
   <td>${esc(t.invLbl)}</td><td>${esc(t.short)}${t.sub ? ` <span class="muted">${esc(t.sub)}</span>` : ""}</td><td>${esc(t.area)}</td><td title="${esc([t.hab ? t.hab.label : "", t.poly ? "polykormon / vícekmen" : ""].filter(Boolean).join(" · "))}">${esc(t.typ || "")}${t.poly ? `${t.typ ? " " : ""}<span class="muted">+P</span>` : ""}</td><td class="num">${t.altTxt ? esc(t.altTxt) : t.alt ?? ""}</td><td class="num">${t.h != null ? fmtN(t.h) : ""}</td><td class="num">${t.kor != null ? fmtN(t.kor) : ""}</td>
   <td class="num">${t.obv ? esc(obvStr(t).replace(" cm", "")) : ""}</td><td class="num">${t.obvYear || ""}</td><td class="num">${t.growth != null ? fmt1(t.growth) : ""}</td><td title="${esc(t.rec.ripening || "")}">${esc(t.zr || "")}</td><td>${esc(t.st.join(", "))}</td><td class="num">${t.photos.length || ""}</td>
   <td style="font-size:12px">${t.has ? fmtGPS(t) : "—"}</td><td class="wrap" style="font-size:12px;color:var(--muted)" title="${esc(t.note || "")}">${esc(t.note || "")}</td></tr>`; };
    table.innerHTML = `<thead><tr>${COLS.map(([k, l]) => `<th data-k="${k}">${l}${sort.k === k ? (sort.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead><tbody>
    <tr style="height:${first * rowH}px"></tr>${arr.slice(first, last).map(row).join("")}<tr style="height:${(arr.length - last) * rowH}px"></tr></tbody>`;
  };
  table.addEventListener("click", e => {
    const th = e.target.closest("th"); if (th) { const k = th.dataset.k; sort = { k, dir: sort.k === k ? -sort.dir : (DESC.includes(k) ? -1 : 1) }; render(); return; }
    const tr = e.target.closest("tr[data-id]"); if (tr) app.hooks.select(tr.dataset.id);
  });
  wrap.addEventListener("scroll", () => { if (raf) return; raf = requestAnimationFrame(() => { raf = null; render(); }); });
  return { render };
}
