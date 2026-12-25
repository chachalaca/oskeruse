// Sdílené grafy (SVG): histogram (se srovnáním v procentech), vodorovné pruhy, bodový graf.
// Bubliny (data-tip) a kliknutí (data-sel, data-area) obsluhuje catalog.js pro vše uvnitř .charts.
import { app, esc, svgEl, txtOn } from "./util.js";

const AX = "#6f6a5e", GRID = "#eee6d6";
// opts.lab = popisek hodnoty, opts.axis = popis osy, opts.cat = kategorie (popisek pod středem sloupce)
export function histogram(svg, vals, step, lo, hi, colorFn, unit, opts = {}) {
  const W = 520, H = 250, l = 40, r = 10, t = 10, b = 34; svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.innerHTML = "";
  const lab = opts.lab || (v => String(+v.toFixed(2)).replace(".", ","));
  if (!vals.length && !(opts.cmp && opts.cmp.length)) { svgEl("text", { x: W / 2, y: H / 2, "text-anchor": "middle", "font-size": 12, fill: "#9a937f" }, svg).textContent = "ve výběru zatím žádná data"; return; }
  const nb = Math.max(1, Math.round((hi - lo) / step)), bins = [...Array(nb)].map((_, i) => ({ x: lo + i * step, n: 0, ts: [] }));
  vals.forEach(([v, tr]) => { let i = Math.floor((v - lo) / step + 1e-9); i = Math.max(0, Math.min(bins.length - 1, i)); bins[i].n++; bins[i].ts.push(tr); });
  // srovnání (opts.cmp = hodnoty srovnávací skupiny): osa v procentech, srovnání jako přerušovaný obrys
  const cmp = opts.cmp, pctMode = !!cmp, cb = pctMode ? bins.map(() => 0) : null;
  if (pctMode) cmp.forEach(v => { let i = Math.floor((v - lo) / step + 1e-9); i = Math.max(0, Math.min(bins.length - 1, i)); cb[i]++; });
  const val = (n, i) => pctMode ? n / Math.max(1, vals.length) * 100 : n, cval = i => cb[i] / Math.max(1, cmp.length) * 100;
  const maxN = Math.max(1, ...bins.map((bn, i) => Math.max(val(bn.n), pctMode ? cval(i) : 0))), nice = maxN <= 10 ? 2 : maxN <= 40 ? 10 : maxN <= 100 ? 20 : 50, top = Math.ceil(maxN / nice) * nice;
  const Y = n => t + (1 - n / top) * (H - t - b);
  for (let n = 0; n <= top; n += nice) { svgEl("line", { x1: l, x2: W - r, y1: Y(n), y2: Y(n), stroke: n ? GRID : "#cfc6b0" }, svg); const tx = svgEl("text", { x: l - 6, y: Y(n) + 4, "text-anchor": "end", "font-size": 11, fill: AX }, svg); tx.textContent = pctMode ? n + " %" : n; }
  const bw = (W - l - r) / bins.length, every = Math.max(1, Math.round(nb / (opts.cat ? 7 : 10)));
  bins.forEach((bn, i) => {
    const x = l + i * bw; if (bn.n) { const y = Y(val(bn.n)); svgEl("path", { d: `M${x + 1},${Y(0)}V${y + 3}a3,3 0 0 1 3,-3H${x + bw - 4}a3,3 0 0 1 3,3V${Y(0)}Z`, fill: colorFn(bn.x + step / 2) }, svg); }
    if (pctMode && cb[i]) svgEl("path", { d: `M${x + 1},${Y(0)}V${Y(cval(i))}H${x + bw - 1}V${Y(0)}`, fill: "none", stroke: "#2b2a25", "stroke-width": 1.4, "stroke-dasharray": "3 2", "pointer-events": "none" }, svg);
    const rng = opts.cat ? lab(bn.x) : `${lab(bn.x)}–${lab(bn.x + step)} ${unit}`;
    svgEl("rect", { x, y: t, width: bw, height: H - t - b, fill: "transparent", "data-tip": `<b>${rng}</b><br>${bn.n} stromů${pctMode ? ` (${Math.round(val(bn.n))} %) · ${esc(opts.cmpName || "srovnání")}: ${cb[i]} (${Math.round(cval(i))} %)` : ""}${bn.ts.length ? "<br><span style='opacity:.75'>" + bn.ts.slice(0, 4).map(t => esc(t.short)).join(", ") + (bn.ts.length > 4 ? "…" : "") + "</span>" : ""}` }, svg);
    if (i % every === 0) { const tx = svgEl("text", { x: x + (opts.cat ? bw / 2 : 0), y: H - b + 15, "text-anchor": "middle", "font-size": 11, fill: AX }, svg); tx.textContent = lab(bn.x); }
  });
  const tx = svgEl("text", { x: (l + W - r) / 2, y: H - 3, "text-anchor": "middle", "font-size": 11.5, fill: "#2b2a25" }, svg); tx.textContent = opts.axis || (unit === "cm" ? "obvod kmene (cm)" : "nadmořská výška (m n. m.)");
}
export function hbars(svg, items, valFmt, colorFn, attr) {
  const rowH = 22, l = 210, r = 60, W = 520, H = items.length * rowH + 8; svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.innerHTML = "";
  const mx = Math.max(1, ...items.map(i => i.v)), X = v => l + v / mx * (W - l - r);
  items.forEach((it, k) => {
    const y = 4 + k * rowH, g = svgEl("g", { style: "cursor:pointer", "data-tip": it.tip, [attr]: it.key }, svg);
    svgEl("rect", { x: 0, y, width: W, height: rowH, fill: app.sel && it.key === app.sel ? "#f4e2d6" : "transparent" }, g);
    const tl = svgEl("text", { x: l - 8, y: y + 15, "text-anchor": "end", "font-size": 12, fill: "#2b2a25" }, g); tl.textContent = it.label.length > 32 ? it.label.slice(0, 31) + "…" : it.label;
    svgEl("path", { d: `M${l},${y + 4}H${X(it.v) - 3}a3,3 0 0 1 3,3V${y + rowH - 7}a3,3 0 0 1 -3,3H${l}Z`, fill: colorFn(it) }, g);
    const tv = svgEl("text", { x: X(it.v) + 6, y: y + 15, "font-size": 11.5, fill: AX }, g); tv.textContent = valFmt(it.v, it);
  });
  svgEl("line", { x1: l, x2: l, y1: 2, y2: H - 2, stroke: "#cfc6b0" }, svg);
}
export function scatter(svg, pts, xr, yr, xl, yl, xstep, ystep, band) {
  const W = 520, H = 300, l = 48, r = 12, t = 10, b = 38; svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.innerHTML = "";
  const X = v => l + (v - xr[0]) / (xr[1] - xr[0]) * (W - l - r), Y = v => t + (1 - (v - yr[0]) / (yr[1] - yr[0])) * (H - t - b);
  for (let v = xr[0]; v <= xr[1]; v += xstep) { svgEl("line", { x1: X(v), x2: X(v), y1: t, y2: H - b, stroke: GRID }, svg); const tx = svgEl("text", { x: X(v), y: H - b + 15, "text-anchor": "middle", "font-size": 11, fill: AX }, svg); tx.textContent = v; }
  for (let v = yr[0]; v <= yr[1]; v += ystep) { svgEl("line", { x1: l, x2: W - r, y1: Y(v), y2: Y(v), stroke: v === 0 ? "#cfc6b0" : GRID }, svg); const tx = svgEl("text", { x: l - 6, y: Y(v) + 4, "text-anchor": "end", "font-size": 11, fill: AX }, svg); tx.textContent = String(v).replace(".", ","); }
  if (band) svgEl("rect", { x: X(band[0]), y: t, width: X(band[1]) - X(band[0]), height: H - t - b, fill: "rgba(79,107,44,.18)" }, svg);
  const a = svgEl("text", { x: (l + W - r) / 2, y: H - 4, "text-anchor": "middle", "font-size": 11.5, fill: "#2b2a25" }, svg); a.textContent = xl;
  const c = svgEl("text", { x: 12, y: (t + H - b) / 2, "text-anchor": "middle", "font-size": 11.5, fill: "#2b2a25", transform: `rotate(-90 12 ${(t + H - b) / 2})` }, svg); c.textContent = yl;
  pts.forEach(p => {
    const sel = p.id === app.sel, cx = X(Math.max(xr[0], Math.min(xr[1], p.x))), cy = Y(Math.max(yr[0], Math.min(yr[1], p.y)));
    if (p.faint) { svgEl("circle", { cx, cy, r: 3, fill: "#cfc8b8", "fill-opacity": .55, "pointer-events": "none" }, svg); return; }
    const g = svgEl("g", { style: "cursor:pointer", "data-sel": p.id, "data-tip": p.tip }, svg);
    svgEl("circle", { cx, cy, r: 9, fill: "transparent" }, g);
    svgEl("circle", { cx, cy, r: sel ? 7 : 4.5, fill: p.c, stroke: sel ? "#d9481c" : "#fffdf8", "stroke-width": sel ? 3 : 1.5, "fill-opacity": .9 }, g);
    if (p.label) { const tx = svgEl("text", { x: cx, y: cy + 3, "text-anchor": "middle", "font-size": 7, "font-weight": 700, fill: txtOn(p.c), "pointer-events": "none" }, g); tx.textContent = p.label; }
  });
}
export function legendRow(items) { return `<div style="display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;margin:2px 0 6px">${items.map(([l, c]) => `<span style="display:inline-flex;align-items:center;gap:5px"><span style="width:10px;height:10px;border-radius:50%;background:${c}"></span>${l}</span>`).join("")}</div>`; }
