// Přehled a grafy → Souvislosti: síť souvislostí a jak spolu souvisejí dva údaje. Uživatel vybere libovolné dva údaje katalogu; podle jejich druhu se nakreslí
// bodový graf (číslo × číslo), rozložení po skupinách (číslo × skupina) nebo tabulka podílů (skupina × skupina).
// Údaje se berou z definic filtrů (filters.js), takže nový filtr se tu objeví sám. Výpočty jsou v core/relate.js.
// Nic se neukládá: počítá se při každém vykreslení ze stromů podle filtru, a překreslí se při každé změně dat i filtru (catalog.js).
import { app, $, esc, plural, svgEl, TYP_GROUPS } from "./util.js";
import { ripeLabel1 } from "../core/fruit.js";
import { spearman, bandMedians, groupTest, tableTest, axis, quant, MIN_N, network, NET_MIN, NET_N, MANY_Z } from "../core/relate.js";
import { metricDefs, metricOptions } from "./filters.js";
import { catLeft } from "./fruitcat.js";

const AX = "#6f6a5e", GRID = "#eee6d6", INK = "#2b2a25", DOT = "#8a7f5c", MINE = "#d9481c", REST = "ostatní";
const KEY = "oskeruse.relate", R = { x: "alt", y: "fvol", col: "" };
try { Object.assign(R, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (e) { /* bez uložené volby */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(R)); } catch (e) { /* soukromé okno */ } };
// co není vlastnost stromu, nebo má jen jednu hodnotu
const SKIP = new Set(["gps", "view", "near", "upd", "new", "archived", "visit", "sub", "ftop", "old"]), SKIP_G = new Set(["Pozorování", "Výsadby"]); // počty a roky záznamů a výsadby nevypovídají o stromu
// údaje, které popisují totéž nebo se jeden z druhého počítá: souvislost mezi nimi nic nového neříká
const SAME = [["fw", "fwid", "flen", "fws", "fwc", "fvol", "fsizecat"], ["fwid", "flen", "fws", "fwc", "felong", "ftaper", "fshape"], ["obv", "age"], ["fcol", "fcat"], ["soil", "soilq"], ["nbd", "nbn"], ["zone", "place"], ["alt", "bpej"], ["aspect", "sun"], ["slope", "sun"],
  ["threat", "thrDue", "thrCause"]];
const same = (a, b) => SAME.some(g => g.includes(a) && g.includes(b));
const cz = (v, d = 2) => String(+v.toFixed(d)).replace("-", "−").replace(".", ",");
let M = null;
// { k, name, group, num, get → číslo | pole klíčů | null, fmt, unit, opts, order }
function metrics() {
  if (M) return M; M = {};
  for (const [k, name, group, kind, get, o, , step] of metricDefs()) {
    if (SKIP.has(k) || SKIP_G.has(group)) continue; const b = { k, name, group };
    if (kind === "range") M[k] = { ...b, num: true, get: t => { const v = get(t); return v == null || !isFinite(v) ? null : v; }, unit: o || "", fmt: v => cz(v, step ? 2 : 1) };
    else if (kind === "ripe") M[k] = { ...b, num: true, get: t => { const r = get(t); return r?.from != null ? (r.from + (r.to ?? r.from)) / 2 : null; }, unit: "", fmt: v => ripeLabel1(Math.round(v)) };
    else if (kind === "bool") M[k] = { ...b, get: t => k === "poly" ? t.poly == null ? null : [t.poly ? "ano" : "ne"] : [get(t) ? "ano" : "ne"], opts: () => [["ano", "ano"], ["ne", "ne"]], order: true };
    else if (kind === "multi") M[k] = { ...b, get: t => { const v = get(t), a = (Array.isArray(v) ? v : [v]).filter(x => x != null && x !== ""); return a.length ? a : null; }, opts: T => metricOptions(k, T), order: typeof o !== "function" };
  }
  return M;
}
const full = m => m.name + (m.unit ? ` (${m.unit})` : ""), val = (m, v) => `${m.fmt(v)}${m.unit ? " " + m.unit : ""}`;
const title = t => `<b>${esc(t.invLbl)} · ${esc(t.short)}</b>`;
const select = (id, cur, none) => { const D = Object.values(metrics()), G = [...new Set(D.map(m => m.group))];
  return `<select id="${id}">${none ? `<option value="">${none}</option>` : ""}${G.map(g => `<optgroup label="${esc(g)}">${D.filter(m => m.group === g).map(m => `<option value="${m.k}"${m.k === cur ? " selected" : ""}>${esc(full(m))}</option>`).join("")}</optgroup>`).join("")}</select>`; };
// skupiny seřazené podle pevného pořadí, jinak podle četnosti; přes max se slijí do „ostatní“
function groups(m, rows, i, max) {
  const lbl = new Map(m.opts(rows.map(r => r.t))), n = new Map(); rows.forEach(r => r.v[i].forEach(k => n.set(k, (n.get(k) || 0) + 1)));
  const by = [...n.keys()].sort((a, b) => n.get(b) - n.get(a)), keep = new Set(by.length > max ? by.slice(0, max - 1) : by), order = m.order ? [...lbl.keys()].filter(k => keep.has(k)) : by.filter(k => keep.has(k));
  const list = order.map(k => ({ k, name: lbl.get(k) || k })); if (by.length > keep.size) list.push({ k: REST, name: `${REST} (${by.length - keep.size})`, rest: true });
  return { list, of: r => [...new Set(r.v[i].map(k => keep.has(k) ? k : REST))] };
}

export const relateUsesColour = () => ["fcol", "fcat", "flent"].some(k => k === R.x || k === R.y);
// A = stromy, act = je nastavený filtr
export function renderRelate(A, act) {
  const el = $("insRel"), was = el.contains(document.activeElement) ? document.activeElement.id : "", open = !!el.querySelector(".rel-tbl")?.open, D = metrics(); if (!D[R.x]) R.x = R.y === "alt" ? "fvol" : "alt"; if (!D[R.y]) R.y = R.x === "fvol" ? "alt" : "fvol"; if (!["", "typ", "age"].includes(R.col)) R.col = "";
  const X = D[R.x], Y = D[R.y];
  const rows = A.map(t => ({ t, v: [X.get(t), Y.get(t)] })).filter(r => r.v[0] != null && r.v[1] != null), kind = X.num && Y.num ? "dots" : X.num || Y.num ? "strips" : "table";
  el.innerHTML = `<div class="rel-net">${netHtml(A, D)}</div><div class="ins-ctl"><label>Vodorovně ${select("relX", R.x)}</label><button class="btn" id="relSwap" title="Prohodit osy" aria-label="Prohodit osy">⇄</button><label>Svisle ${select("relY", R.y)}</label>
      ${kind === "table" ? "" : `<label>Barva teček <select id="relCol">${[["", "jedna"], ["typ", "typ stanoviště"], ["age", "věková třída"]].map(([k, l]) => `<option value="${k}"${k === R.col ? " selected" : ""}>${l}</option>`).join("")}</select></label>`}</div>
    <div class="rel-out"><div class="rel-main"></div><div class="rel-side"></div></div>`;
  const main = el.querySelector(".rel-main"), side = el.querySelector(".rel-side");
  const rerun = () => { save(); app.hooks.renderRelate(); };
  const pick = (a, b) => e => { const v = e.target.value; if (v === R[b]) R[b] = R[a]; R[a] = v; rerun(); }; // stejný údaj na obou osách = prohodit
  $("relX").addEventListener("change", pick("x", "y")); $("relY").addEventListener("change", pick("y", "x"));
  $("relSwap").addEventListener("click", () => { [R.x, R.y] = [R.y, R.x]; rerun(); });
  $("relCol")?.addEventListener("change", e => { R.col = e.target.value; rerun(); });
  side.innerHTML = suggest(A, X, Y, D); side.parentNode.classList.toggle("two", !!side.innerHTML); bindNet(el, (a, b) => { if (b) { if (!(a === R.x || b === R.y)) [a, b] = [b, a]; R.x = a; R.y = b; } else if (a === R.x) R.x = R.y, R.y = a; else R.y = a; rerun(); });
  side.querySelectorAll("[data-rel]").forEach(b => b.addEventListener("click", () => { R[b.dataset.ax] = b.dataset.rel; rerun(); }));
  if (was) $(was)?.focus({ preventScroll: true });
  const left = relateUsesColour() ? catLeft() : 0;
  if (rows.length < MIN_N) { main.innerHTML = `<p class="muted">Oba údaje má zatím jen ${plural(rows.length, "strom", "stromy", "stromů")}${act ? " z vybraných filtrem" : ""}. Na graf je potřeba aspoň ${MIN_N}.</p>`; return; }
  const said = kind === "dots" ? dots(main, rows, X, Y) : kind === "strips" ? strips(main, rows, X.num ? Y : X, X.num ? X : Y, X.num ? 1 : 0) : shares(main, rows, X, Y);
  main.insertAdjacentHTML("afterbegin", `<p class="rel-say">${said.map(s => `<span>${s}</span>`).join(" ")} <span class="muted">${plural(rows.length, "strom", "stromy", "stromů")} s oběma údaji${act ? `, z ${A.length} vybraných filtrem` : ""}.</span></p>${left ? `<p class="rel-warn">Vybarvení a lenticely se ještě počítají z fotek (zbývá ${left}), graf se průběžně doplňuje.</p>` : ""}${same(R.x, R.y) ? `<p class="rel-warn">Tyto údaje popisují totéž nebo se jeden z druhého počítá, takže spolu souvisejí už z podstaty.</p>` : ""}`);
  const tbl = document.createElement("details"); tbl.className = "rel-tbl"; tbl.innerHTML = `<summary>Hodnoty jednotlivých stromů</summary>`; main.append(tbl);
  tbl.addEventListener("toggle", () => { if (!tbl.open || tbl.querySelector("table")) return; const show = (m, v) => m.num ? m.fmt(v) : (o => v.map(k => o.get(k) || k).join(", "))(m._o ||= new Map(m.opts(A)));
    const S = [...rows].sort((a, b) => X.num ? a.v[0] - b.v[0] : String(a.v[0]).localeCompare(String(b.v[0]), "cs")); delete X._o; delete Y._o;
    tbl.insertAdjacentHTML("beforeend", `<div class="ins-scroll"><table class="tbl ins-tbl"><tr><th>Strom</th><th>${esc(full(X))}</th><th>${esc(full(Y))}</th></tr>${S.map(r => `<tr data-sel="${r.t.id}" style="cursor:pointer"><td>${esc(r.t.invLbl)} · ${esc(r.t.short)}</td><td>${esc(show(X, r.v[0]))}</td><td>${esc(show(Y, r.v[1]))}</td></tr>`).join("")}</table></div>`); });
  if (open) tbl.open = true; // překreslení po změně dat nechá tabulku rozbalenou
  main.addEventListener("click", e => { const s = e.target.closest("[data-sel]"); if (!s) return; app.hooks.select(s.dataset.sel, { fly: false }); main.querySelectorAll("svg [data-sel]").forEach(c => c.classList.toggle("on", c.dataset.sel === s.dataset.sel)); });
}

/* ---------- barvy teček ---------- */
const AGE = [["young", "mladé", "#2e8b57"], ["mature", "středně staré", "#d9a441"], ["old", "staré", "#8a3b1f"], ["unknown", "bez měření", "#cfc8b8"], ["gone", "zaniklé", "#8d8a82"]];
const palette = () => R.col === "typ" ? { of: t => t.tg || "", list: TYP_GROUPS } : R.col === "age" ? { of: t => metrics().age.get(t)[0], list: AGE } : null;
function legend(P, rows) { if (!P) return ""; const n = {}; rows.forEach(r => { const k = P.of(r.t); n[k] = (n[k] || 0) + 1; });
  return `<div class="ins-lg rel-lg">${P.list.filter(([k]) => n[k]).map(([k, l, c]) => `<span><i style="background:${c}"></i>${esc(l)} (${n[k]})</span>`).join("")}</div>`; }
const colour = (P, t) => P ? P.list.find(([k]) => k === P.of(t))?.[2] || "#cfc8b8" : DOT;
const jit = id => { let h = 7; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return (h % 1000) / 500 - 1; }; // stálé rozhození −1 až 1
function dot(svg, cx, cy, r, P, tip, out) { return svgEl("circle", { cx: cx.toFixed(1), cy: cy.toFixed(1), r: 4.2, fill: out ? "#fffdf8" : colour(P, r.t), "fill-opacity": out ? 1 : .6, stroke: out ? colour(P, r.t) : "#fff", "stroke-width": out ? 1.8 : 1, class: "rel-d" + (r.t.id === app.sel ? " on" : ""), "data-sel": r.t.id, "data-tip": tip }, svg); }
const outNote = n => n ? ` Prázdný kroužek na okraji = hodnota mimo osu (${n}).` : "";
// graf se kreslí v šířce, kterou má k dispozici, aby písmo vedle tabulky nebylo drobné (při změně okna se překreslí)
const wide = el => Math.max(420, Math.min(860, el.clientWidth || 760));
const frame = (el, note, P, rows, W, H) => { el.innerHTML = `${legend(P, rows)}<svg class="rel-svg" viewBox="0 0 ${W} ${H}" role="img"></svg><p class="note">${note}</p>`; return el.querySelector("svg"); };
const text = (svg, x, y, s, o = {}) => { const e = svgEl("text", { x, y, "font-size": 11.5, fill: AX, "text-anchor": "middle", ...o }, svg); e.textContent = s; return e; };

/* ---------- číslo × číslo ---------- */
const strength = r => { const a = Math.abs(r); return a < .1 ? "téměř žádná" : a < .3 ? "slabá" : a < .5 ? "středně silná" : "silná"; };
function dots(el, rows, X, Y) {
  const xs = rows.map(r => r.v[0]), ys = rows.map(r => r.v[1]), S = spearman(xs, ys), ax = axis(xs, wide(el) < 600 ? 5 : 7), ay = axis(ys, 6), W = wide(el), H = Math.round(Math.max(340, W * .6)), l = 62, r = 16, t = 12, b = 48, P = palette();
  const cl = (v, a) => Math.max(a.lo, Math.min(a.hi, v)), PX = v => l + (cl(v, ax) - ax.lo) / (ax.hi - ax.lo) * (W - l - r), PY = v => t + (1 - (cl(v, ay) - ay.lo) / (ay.hi - ay.lo)) * (H - t - b), few = new Set(xs).size <= 12 ? 9 : 0; // pár různých hodnot: tečky se do stran rozhodí, ať se nekryjí
  const B = bandMedians(rows.map(q => ({ x: q.v[0], y: q.v[1] }))), out = rows.filter(q => q.v[0] !== cl(q.v[0], ax) || q.v[1] !== cl(q.v[1], ay)).length;
  const svg = frame(el, `Každá tečka je strom, kliknutím otevřete detail.${B.length ? " Čára spojuje mediány v pásmech s podobným počtem stromů, stín je prostřední polovina hodnot." : ""}${few ? " Tečky jsou do stran mírně rozhozené, aby se nekryly." : ""}${outNote(out)}`, P, rows, W, H);
  svg.setAttribute("aria-label", `${full(Y)} podle: ${full(X)}`);
  ay.ticks.forEach(v => { svgEl("line", { x1: l, x2: W - r, y1: PY(v), y2: PY(v), stroke: GRID }, svg); text(svg, l - 7, PY(v) + 4, Y.fmt(v), { "text-anchor": "end" }); });
  svgEl("line", { x1: l, x2: W - r, y1: H - b, y2: H - b, stroke: "#cfc6b0" }, svg); ax.ticks.forEach(v => text(svg, PX(v), H - b + 17, X.fmt(v)));
  text(svg, (l + W - r) / 2, H - 6, full(X), { "font-size": 12.5, fill: INK }); text(svg, 13, (t + H - b) / 2, full(Y), { "font-size": 12.5, fill: INK, transform: `rotate(-90 13 ${(t + H - b) / 2})` });
  if (B.length) svgEl("path", { d: "M" + B.map(q => `${PX(q.x).toFixed(1)},${PY(q.hi).toFixed(1)}`).join("L") + "L" + [...B].reverse().map(q => `${PX(q.x).toFixed(1)},${PY(q.lo).toFixed(1)}`).join("L") + "Z", fill: MINE, "fill-opacity": .1, class: "rel-band" }, svg);
  rows.forEach(q => dot(svg, PX(q.v[0]) + few * jit(q.t.id), PY(q.v[1]), q, P, `${title(q.t)}<br>${esc(X.name)}: ${esc(val(X, q.v[0]))}<br>${esc(Y.name)}: ${esc(val(Y, q.v[1]))}`, q.v[0] !== cl(q.v[0], ax) || q.v[1] !== cl(q.v[1], ay)));
  if (B.length) { svgEl("path", { d: "M" + B.map(q => `${PX(q.x).toFixed(1)},${PY(q.y).toFixed(1)}`).join("L"), fill: "none", stroke: MINE, "stroke-width": 2.4, "pointer-events": "none", class: "rel-line" }, svg);
    B.forEach(q => svgEl("circle", { cx: PX(q.x), cy: PY(q.y), r: 4.5, fill: MINE, stroke: "#fff", "stroke-width": 1.5, "pointer-events": "none" }, svg)); }
  if (!S) return ["<b>Souvislost nejde určit,</b> jeden z údajů má u všech stromů stejnou hodnotu."];
  const num = `Korelace ${cz(S.r)}, spolehlivě mezi ${cz(S.lo)} a ${cz(S.hi)} (−1 až 1, 0 = nesouvisí).`;
  return S.sure ? [`<b>Souvislost je ${strength(S.r)}:</b> čím vyšší ${esc(X.name.toLowerCase())}, tím ${S.r > 0 ? "vyšší" : "nižší"} ${esc(Y.name.toLowerCase())}.`, num] : [`<b>Souvislost se neprokázala,</b> může jít o náhodu.`, num];
}

/* ---------- skupiny × číslo ---------- */
function strips(el, rows, C, N, ci) {
  const G = groups(C, rows, ci, 12), ni = 1 - ci, sum = G.list.map(g => { const v = rows.filter(r => G.of(r).includes(g.k)).map(r => r.v[ni]); return { ...g, n: v.length, m: quant(v, .5), lo: quant(v, .25), hi: quant(v, .75) }; });
  if (!C.order) sum.sort((a, b) => !!a.rest - !!b.rest || b.m - a.m);
  const T = groupTest(rows.map(r => G.of(r)), rows.map(r => r.v[ni])), W = wide(el), slim = W < 600, a = axis(rows.map(r => r.v[ni]), slim ? 4 : 7), rowH = 46, l = slim ? 165 : 210, r = 16, t = 6, H = t + sum.length * rowH + 44, P = palette(), cl = v => Math.max(a.lo, Math.min(a.hi, v)), PX = v => l + (cl(v) - a.lo) / (a.hi - a.lo) * (W - l - r);
  const svg = frame(el, `Každá tečka je strom, kliknutím otevřete detail. Čárka = medián, pruh = prostřední polovina hodnot (od 5 stromů).${C.order ? "" : " Skupiny jsou seřazené podle mediánu."}${outNote(rows.filter(q => q.v[ni] !== cl(q.v[ni])).length)}`, P, rows, W, H);
  svg.setAttribute("aria-label", `${full(N)} podle skupin: ${C.name}`);
  a.ticks.forEach(v => { svgEl("line", { x1: PX(v), x2: PX(v), y1: t, y2: H - 44, stroke: GRID }, svg); text(svg, PX(v), H - 28, N.fmt(v)); }); text(svg, (l + W - r) / 2, H - 6, full(N), { "font-size": 12.5, fill: INK });
  sum.forEach((g, i) => { const y = t + i * rowH + rowH / 2, most = slim ? 24 : 32, s = g.name.length > most ? g.name.slice(0, most - 1) + "…" : g.name;
    const L = text(svg, l - 10, y - 1, s, { "text-anchor": "end", fill: INK, class: "rel-g", "data-tip": esc(g.name) }); L.setAttribute("font-size", 12); text(svg, l - 10, y + 13, `${plural(g.n, "strom", "stromy", "stromů")} · medián ${N.fmt(g.m)}`, { "text-anchor": "end", "font-size": 10.5 });
    if (g.n >= 5) svgEl("rect", { x: PX(g.lo), y: y - 17, width: Math.max(2, PX(g.hi) - PX(g.lo)), height: 34, rx: 4, fill: MINE, "fill-opacity": .12 }, svg);
    rows.filter(q => G.of(q).includes(g.k)).forEach(q => dot(svg, PX(q.v[ni]), y + 13 * jit(q.t.id), q, P, `${title(q.t)}<br>${esc(C.name)}: ${esc(g.name)}<br>${esc(N.name)}: ${esc(val(N, q.v[ni]))}`, q.v[ni] !== cl(q.v[ni])));
    if (g.n >= 5) svgEl("line", { x1: PX(g.m), x2: PX(g.m), y1: y - 18, y2: y + 18, stroke: MINE, "stroke-width": 3, "pointer-events": "none", class: "rel-med" }, svg); });
  if (!T) return ["<b>Skupiny nejde porovnat,</b> aspoň tři stromy má jen jedna."];
  const big = sum.filter(g => g.n >= 5 && !g.rest).sort((p, q) => q.m - p.m), top = big[0], low = big[big.length - 1];
  return [T.sure ? "<b>Skupiny se liší.</b>" : "<b>Rozdíly mezi skupinami se neprokázaly,</b> mohou být náhoda.", T.sure && big.length > 1 && top.m > low.m ? `Nejvyšší medián má „${esc(top.name)}“ (${esc(val(N, top.m))}), nejnižší „${esc(low.name)}“ (${esc(val(N, low.m))}).` : ""].filter(Boolean);
}

/* ---------- skupiny × skupiny ---------- */
function shares(el, rows, X, Y) {
  const GX = groups(X, rows, 0, 12), GY = groups(Y, rows, 1, 8), T = tableTest(rows.map(r => GX.of(r)), rows.map(r => GY.of(r)));
  const body = GX.list.map(g => { const q = rows.filter(r => GX.of(r).includes(g.k)); return `<tr${q.length < 5 ? ' class="ins-dim"' : ""}><td>${esc(g.name)}</td><td class="num">${q.length}</td>${GY.list.map(h => { const n = q.filter(r => GY.of(r).includes(h.k)).length, p = n / q.length;
    return `<td class="rel-c" style="background:rgba(138,59,31,${(p * .75).toFixed(2)});color:${p > .85 ? "#fff" : INK}" data-tip="<b>${esc(esc(g.name))} × ${esc(esc(h.name))}</b><br>${n} z ${q.length} stromů (${Math.round(p * 100)} %)">${n ? Math.round(p * 100) + " %" : "–"}</td>`; }).join("")}</tr>`; }).join("");
  el.innerHTML = `<div class="rel-wrap"><table class="tbl ins-tbl rel-t"><tr><th>${esc(X.name)}</th><th class="num">Stromů</th>${GY.list.map(h => `<th>${esc(h.name)}</th>`).join("")}</tr>${body}</table></div><p class="note">Sloupce = ${esc(Y.name.toLowerCase())}. Kolik procent stromů z řádku do sloupce patří; tmavší = víc. Strom může být ve více skupinách, součet pak přesáhne 100 %. Šedé řádky mají méně než 5 stromů.</p>`;
  return !T ? ["<b>Souvislost nejde určit,</b> všechny stromy jsou v jedné skupině."] : [T.sure ? "<b>Údaje spolu souvisejí:</b> podíly se mezi řádky liší víc, než by odpovídalo náhodě." : "<b>Souvislost se neprokázala,</b> rozdíly mohou být náhoda."];
}

/* ---------- síť souvislostí ---------- */
// číselné údaje v kruhu po skupinách (stálá místa, ať se při změně filtru nepřeskupují), spojnice = korelace nad hranicí
let pin = null; // údaj vybraný kliknutím: jeho spojnice zůstanou zvýrazněné a mají u sebe hodnotu
const POS = "#3060c8", FAM = "#b9b2a2";
function netHtml(T, D) {
  const cols = Object.values(D).filter(m => m.num && m.k !== "acc").map(m => ({ k: m.k, m, v: T.map(t => m.get(t)) })), E = network(cols), W = 660, H = 440, cx = W / 2, cy = H / 2, rad = 172;
  const gs = [...new Set(cols.map(c => c.m.group))], step = 2 * Math.PI / (cols.length + gs.length * .6), at = {}; let u = step * .5;
  gs.forEach(g => { cols.filter(c => c.m.group === g).forEach(c => { at[c.k] = { x: cx + rad * Math.sin(u), y: cy - rad * Math.cos(u), right: Math.sin(u) >= 0, n: c.v.filter(v => v != null).length, deg: 0 }; u += step; }); u += step * .6; });
  // popisky nahoře a dole jsou blízko sebe: od středu výšky se odsouvají ven, aby mezi nimi zůstal řádek
  for (const s of [true, false]) { const L = Object.values(at).filter(a => a.right === s).sort((a, b) => a.y - b.y); L.forEach(a => { a.ly = a.y; }); const m = L.length >> 1;
    for (let i = m - 1; i >= 0; i--) L[i].ly = Math.min(L[i].ly, L[i + 1].ly - 17); for (let i = m + 1; i < L.length; i++) L[i].ly = Math.max(L[i].ly, L[i - 1].ly + 17); }
  if (!at[pin] || (pin !== R.x && pin !== R.y)) pin = null;
  const fam = e => same(e.a, e.b), cur = e => (e.a === R.x && e.b === R.y) || (e.a === R.y && e.b === R.x), real = E.filter(e => !fam(e)), p = v => v.toFixed(1); E.forEach(e => { at[e.a].deg++; at[e.b].deg++; });
  const mid = (a, b) => ({ x: cx + ((a.x + b.x) / 2 - cx) * .45, y: cy + ((a.y + b.y) / 2 - cy) * .45 }), mine = e => pin && (e.a === pin || e.b === pin);
  const line = e => { const a = at[e.a], b = at[e.b], m = mid(a, b), q = `M${p(a.x)},${p(a.y)}Q${p(m.x)},${p(m.y)} ${p(b.x)},${p(b.y)}`, f = fam(e), c = f ? FAM : e.r > 0 ? POS : MINE;
    return `<g class="net-e${cur(e) ? " cur" : ""}${mine(e) ? " pin" : ""}" data-a="${e.a}" data-b="${e.b}" data-fam="${+f}" data-tip="${esc(`<b>${esc(D[e.a].name)} × ${esc(D[e.b].name)}</b><br>korelace ${cz(e.r)} (${strength(e.r)}), ${plural(e.n, "strom", "stromy", "stromů")}${f ? "<br>popisují totéž nebo se jeden z druhého počítá" : ""}`)}"><path d="${q}" stroke="transparent" stroke-width="11"/><path class="l" d="${q}" stroke="${c}" stroke-width="${f ? 1.2 : (1 + (Math.abs(e.r) - NET_MIN) * 9).toFixed(1)}"${e.r < 0 && !f ? ' stroke-dasharray="7 4"' : ""}/></g>`; };
  // hodnota leží na čáře blíž k druhému údaji, kde jsou čáry od sebe nejdál
  const value = (e, i) => { const o = e.a === pin ? e.b : e.a, a = at[pin], b = at[o], m = mid(a, b), t = i % 2 ? .7 : .82, u = 1 - t; return `<text class="net-v" data-v="${o}" x="${p(u * u * a.x + 2 * u * t * m.x + t * t * b.x)}" y="${p(u * u * a.y + 2 * u * t * m.y + t * t * b.y + 4)}">${e.r.toFixed(2).replace("-", "−").replace(".", ",")}</text>`; };
  const node = c => { const a = at[c.k], on = c.k === R.x || c.k === R.y; return `<g class="net-n${on ? " cur" : ""}${c.k === pin ? " pin" : ""}${a.deg ? "" : " none"}" data-k="${c.k}" data-tip="${esc(`<b>${esc(c.m.name)}</b><br>${plural(a.n, "strom", "stromy", "stromů")} s údajem${a.n < NET_N ? ", na souvislosti málo" : ""}`)}"><circle cx="${p(a.x)}" cy="${p(a.y)}" r="${on ? 6.5 : 5}"/><text x="${p(a.x + (a.right ? 11 : -11))}" y="${p(a.ly + 4)}" text-anchor="${a.right ? "start" : "end"}">${esc(c.m.name)}</text></g>`; };
  return `<h4>Síť souvislostí mezi údaji</h4>${E.length ? "" : `<p class="muted">U vybraných stromů se žádná dost silná souvislost neprokázala.</p>`}
    <svg class="net${pin ? " fix" : ""}" id="relNet" viewBox="0 0 ${W} ${H}" role="img" aria-label="Síť souvislostí mezi číselnými údaji: ${real.length} spojnic">${E.filter(fam).map(line).join("")}${real.map(line).join("")}${cols.map(node).join("")}${E.filter(mine).sort((e, f) => { const x = q => at[q.a === pin ? q.b : q.a]; return x(e).x - x(f).x; }).map(value).join("")}</svg>
    <div class="ins-lg net-lg"><span><i style="background:${POS}"></i>rostou spolu</span><span><i style="background:repeating-linear-gradient(90deg,${MINE} 0 6px,transparent 6px 9px)"></i>jeden roste, druhý klesá</span><span><i style="background:${FAM};height:1px"></i>popisují totéž</span></div>
    <p class="note">Spojnice = korelace aspoň ${cz(NET_MIN)} (nebo −${cz(NET_MIN)}), která není náhoda, u ${NET_N} a více stromů; silnější čára = silnější souvislost. Kliknutím na čáru dvojici zobrazíte v grafu níže, kliknutím na údaj ho dáte na svislou osu a u jeho čar zůstanou zobrazené hodnoty (dalším kliknutím nebo kliknutím vedle je skryjete). Jen číselné údaje; chybějící čára může znamenat i málo dat.</p>`;
}
function bindNet(side, pick) {
  const N = side.querySelector("#relNet"), hl = k => { N.classList.toggle("hov", !!k); N.querySelectorAll(".net-e").forEach(e => e.classList.toggle("on", e.dataset.a === k || e.dataset.b === k)); };
  N.addEventListener("mouseover", e => hl(e.target.closest(".net-n")?.dataset.k)); N.addEventListener("mouseleave", () => hl(null));
  N.addEventListener("click", e => { const l = e.target.closest(".net-e"), n = e.target.closest(".net-n"); if (l) pick(l.dataset.a, l.dataset.b); else if (n && n.dataset.k !== pin) { pin = n.dataset.k; pick(pin); } else if (pin) { pin = null; app.hooks.renderRelate(); } });
}

/* ---------- kam dál ---------- */
// čísla nejsilněji související s vybraným údajem; zkouší se jich hodně najednou, proto přísnější hranice než u jedné dvojice
function suggest(T, X, Y, D) {
  const base = Y.num ? Y : X.num ? X : null; if (!base) return ""; const ax = base === Y ? "x" : "y", v = T.map(t => base.get(t)), out = [];
  for (const m of Object.values(D)) { if (!m.num || m === base || same(m.k, base.k)) continue; const a = [], b = []; T.forEach((t, i) => { if (v[i] == null) return; const w = m.get(t); if (w != null) { a.push(w); b.push(v[i]); } });
    const S = a.length >= NET_N ? spearman(a, b, MANY_Z) : null; if (S?.sure) out.push({ m, S }); }
  out.sort((a, b) => Math.abs(b.S.r) - Math.abs(a.S.r));
  return `<h4>S čím nejvíc souvisí ${esc(base.name.toLowerCase())}</h4>${out.length ? `<table class="tbl ins-tbl" id="relTop"><tr><th>Údaj</th><th class="num">Korelace</th><th class="num">Stromů</th></tr>${out.slice(0, 10).map(({ m, S }) => `<tr${m.k === R[ax] ? ' class="on"' : ""}><td><button class="rel-b" data-rel="${m.k}" data-ax="${ax}">${esc(m.name)}</button></td><td class="num">${cz(S.r)}</td><td class="num">${S.n}</td></tr>`).join("")}</table>` : `<p class="muted">U žádného dalšího číselného údaje se souvislost neprokázala.</p>`}
    <p class="note">Kliknutím údaj zobrazíte v grafu. Bez údajů, které se jeden z druhého počítají. Souvislost ještě neznamená příčinu: obojí může záviset třeba na místě nebo na roce.</p>`;
}
