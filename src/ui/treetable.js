// Tabulka stromů: sloupce, řazení kliknutím na záhlaví, kliknutí na řádek otevře detail, vykreslují se jen
// viditelné řádky (virtualizace). Používá ji karta Tabulka i detail husté oblasti.
import { app, esc, fmt1, fmtN, fmtGPS, obvStr, scoreColor } from "./util.js";
import { scoreOf, scoreBand } from "../core/needs.js";
import { threatOf, priorityOf, LEVELS, UNRATED, threatRank, staleText } from "../core/threat.js";
import { catName, catCell, scaleCell, colourVal, lentVal, SCALES } from "./fruitcat.js";
import { OUTSIDE } from "../core/clusters.js";

export const COLS = [["inv", "Inv. č."], ["short", "Název"], ["zone", "Hustá oblast"], ["typ", "Typ"], ["alt", "N. m. (m)"], ["h", "Výška (m)"], ["kor", "Nasaz. koruny (m)"], ["obv", "Obvod (cm)"], ["obvYear", "Rok měř."], ["growth", "Přírůst. cm/rok"], ["zr", "Zrání"], ["fcat", "Kategorie vybarvení"], ["flent", "Lenticely (0–10)"], ["fcol", "Vybarvení (0–10)"], ["fsizecat", "Kategorie velikosti"], ["st", "Kategorie"], ["ph", "Foto"], ["score", "Úplnost"], ["threat", "Ohrožení"], ["gps", "GPS"], ["note", "Poznámka"]];
const DESC = ["obv", "alt", "h", "kor", "growth", "obvYear", "ph", "score", "threat", "flent", "fcol", "fsizecat"];
// úplnost údajů: číslo s barevnou tečkou pásma, v title body, které chybí nejvíc
export function scoreCell(t) {
  const r = scoreOf(t); if (!r) return "";
  const b = scoreBand(r.score), top = r.parts.filter(p => p.got < 1).sort((a, c) => c.w * (1 - c.got) - a.w * (1 - a.got)).slice(0, 4).map(p => `${p.label}: ${p.why} (−${fmt1(p.w * (1 - p.got))})`).join("\n");
  return `<span class="sc-n" title="${esc(`Úplnost údajů ${r.score} / 100 – ${b[2]}${top ? "\n" + top : ""}`)}"><i style="background:${scoreColor(r.score)}"></i>${r.score}</span>`;
}
// stupeň ohrožení; u zastaralého hodnocení rok, podezření „!“
export function threatCell(t) {
  if (!priorityOf(t)) return ""; const T = threatOf(t), l = T.level == null ? UNRATED : LEVELS[T.level];
  return `<span class="sc-n" title="${esc([T.stale ? `hodnocení: ${staleText(T)}` : "", ...T.hints.map(h => "podezření: " + h.why)].filter(Boolean).join("\n"))}"><i style="background:${l[1]}"></i>${T.level == null ? (T.hints.length ? "podezření" : "—") : `${l[0]}${T.stale ? ` (${staleText(T, true)})` : ""}${T.hints.length ? " !" : ""}`}</span>`;
}
function tval(t, k) { if (k === "fsizecat") return t.sizeCat?.m ?? -1; if (k === "fcat") return catName(t) || "\uffff"; if (k === "fcol") return colourVal(t)?.m ?? -1; if (k === "flent") return lentVal(t)?.m ?? -1; if (k === "threat") return threatRank(t) ?? -1e9; if (k === "inv") return t.invNum ?? 1e9; if (k === "st") return t.st.join(", "); if (k === "gps") return t.lat ?? 99; if (k === "obv") return t.obv ?? -1; if (k === "ph") return t.photos.length; if (k === "score") return scoreOf(t)?.score ?? -1; if (k === "zr") return t.ripe ? t.ripe.from + (t.ripe.to ?? t.ripe.from) / 100 : 1e9; return t[k] ?? (["alt", "h", "kor", "obvYear", "growth"].includes(k) ? -1e9 : ""); }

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
   <td>${esc(t.invLbl)}</td><td>${esc(t.short)}${t.sub ? ` <span class="muted">${esc(t.sub)}</span>` : ""}</td><td>${t.zone && t.zone !== OUTSIDE ? esc(t.zone) : ""}</td><td title="${esc([t.hab ? t.hab.label : "", t.poly ? "polykormon / vícekmen" : ""].filter(Boolean).join(" · "))}">${esc(t.typ || "")}${t.poly ? `${t.typ ? " " : ""}<span class="muted">+P</span>` : ""}</td><td class="num">${t.altTxt ? esc(t.altTxt) : t.alt ?? ""}</td><td class="num">${t.h != null ? fmtN(t.h) : ""}</td><td class="num">${t.kor != null ? fmtN(t.kor) : ""}</td>
   <td class="num">${t.obv ? esc(obvStr(t).replace(" cm", "")) : ""}</td><td class="num">${t.obvYear || ""}</td><td class="num">${t.growth != null ? fmt1(t.growth) : ""}</td><td title="${esc(t.rec.ripening || "")}">${esc(t.zr || "")}</td><td>${catCell(t)}</td><td class="num">${scaleCell(t, "len")}</td><td class="num"${colourVal(t) ? ` title="± ${SCALES.col.num(colourVal(t).sd ?? 0)}, plodů: ${colourVal(t).n}"` : ""}>${scaleCell(t, "col")}</td><td${t.sizeCat ? ` title="${t.sizeCat.by === "weight" ? "hmotnost" : "objem ≈"} ${fmt1(t.sizeCat.m)} ${t.sizeCat.by === "weight" ? "g" : "cm³"}, plodů: ${t.sizeCat.n}"` : ""}>${t.sizeCat?.cat || ""}</td><td>${esc(t.st.join(", "))}</td><td class="num">${t.photos.length || ""}</td><td class="num">${scoreCell(t)}</td><td>${threatCell(t)}</td>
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
