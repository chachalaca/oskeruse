// Hladké křivky hustoty v Přehledu stromu: rozložení hodnot v katalogu a u plodů jednoho stromu
import { esc } from "./util.js";
// šířka vyhlazení podle Silvermana (V seřazené)
export function bandwidth(V) {
  const n = V.length, a = V.reduce((a, b) => a + b, 0) / n, sd = Math.sqrt(V.reduce((s, v) => s + (v - a) ** 2, 0) / (n - 1)), iqr = (V[Math.round(.75 * (n - 1))] - V[Math.round(.25 * (n - 1))]) / 1.34;
  return Math.max(a * .03, .9 * Math.min(sd, iqr || sd) * n ** -.2) || 1;
}
// hustota pravděpodobnosti hodnot V ve 81 bodech od lo do hi (plocha pod křivkou = 1); closed = za lo a hi hodnoty být nemohou (skóre 0–100), co by přesahovalo, se odrazí zpátky
function density(V, lo, hi, closed) {
  const bw = bandwidth(V), U = closed ? V.flatMap(v => [v, 2 * lo - v, 2 * hi - v]) : V, k = 1 / (V.length * bw * Math.sqrt(2 * Math.PI));
  return Array.from({ length: 81 }, (_, i) => { const v = lo + (hi - lo) * i / 80; return [v, k * U.reduce((a, y) => a + Math.exp(-(((v - y) / bw) ** 2) / 2), 0)]; });
}
// nejvyšší místo všech křivek v grafu; společné měřítko, aby plochy pod nimi zůstaly stejně velké
export const densityTop = (lists, lo, hi, closed) => Math.max(...lists.filter(Boolean).flatMap(V => density(V, lo, hi, closed).map(d => d[1])));
// body křivky: patka v y = base, hodnota top o h výš
export const densityPts = (V, lo, hi, X, base, h, top, closed) => density(V, lo, hi, closed).map(([v, d]) => `${X(v).toFixed(1)},${(base - d / top * h).toFixed(2)}`).join(" ");
// křivka katalogu a čárkovaně průměr hodnot; lbl = zápis průměru i s jednotkou
export function densityLine(V, lo, hi, X, base, h, top, lbl, closed) {
  const avg = V.reduce((a, b) => a + b, 0) / V.length, x = X(avg), left = x > 140;
  return `<polyline points="${densityPts(V, lo, hi, X, base, h, top, closed)}"/><line class="fd-avg" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="2" y2="${base}"/><text x="${(x + (left ? -4 : 4)).toFixed(1)}" y="10" style="text-anchor:${left ? "end" : "start"}">průměr katalogu ${lbl(avg)}</text>`;
}
export const AREA_TITLE = "Plochy pod oběma křivkami jsou stejně velké: kde je barevná plocha nad šedou křivkou, má tam strom větší podíl svých plodů, než jaký tam má katalog stromů.";
// čárka pod osou = jeden plod; průhledný obdélník kolem zvětšuje místo pro popisek
export const fruitTick = (x, B, tt, col) => `<g class="fr-t"><title>${esc(tt)}</title><rect x="${(x - 2).toFixed(1)}" y="${B + 1}" width="4" height="12"/><line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${B + 3}" y2="${B + 11}"${col ? ` style="stroke:${col};stroke-opacity:1;stroke-width:1.6"` : ""}/></g>`;
