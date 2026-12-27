// Poznatky → Na čem závisí objem plodu? Souvislosti objemu s ostatními údaji a jednoduchý model (sezóna a nadmořská výška), počítá se živě z katalogu (core/volume-model.js).
import { $, esc, fmt1, svgEl } from "./util.js";
import { obsVolume } from "../core/fruit.js";
import { siteKey, soilRank } from "../core/site.js";
import { volumeModel, MIN_ROWS, MIN_PLACES } from "../core/volume-model.js";
import { colourVal, lentVal } from "./fruitcat.js";
const AX = "#6f6a5e", GRID = "#eee6d6", INK = "#2b2a25", MINE = "#d9481c";
const ok = v => v && !v.err && !v.none ? v : null, site = t => { const s = t.rec.site; return s && t.has && s.key === siteKey(t) ? s : null; };
// údaje, které se s objemem porovnávají (bez šířky, délky a hmotnosti: z těch se objem počítá, nebo říkají totéž)
const KEYS = {
  alt: ["nadmořská výška", t => t.alt], obv: ["obvod kmene", t => t.obv], h: ["výška stromu", t => t.h], kor: ["nasazení koruny", t => t.kor], growth: ["přírůstek obvodu", t => t.growth],
  poly: ["vícekmen", t => t.poly == null ? null : +t.poly], dmg: ["poškozený strom", t => +t.st.includes("poškozená")],
  soilq: ["kvalita půdy", t => soilRank(ok(site(t)?.soil)?.typ)], slope: ["sklon", t => ok(site(t)?.terr)?.slope], tpi: ["poloha nad / pod okolím", t => ok(site(t)?.terr)?.tpi], sun: ["oslunění", t => ok(site(t)?.terr)?.sun],
  frost: ["mrazy po 20. 4.", t => ok(site(t)?.clim)?.prob], last: ["datum posledního mrazu", t => ok(site(t)?.clim)?.last], precip: ["roční srážky", t => ok(site(t)?.clim)?.precip],
  ripe: ["doba zrání", t => t.ripe?.from != null ? (t.ripe.from + (t.ripe.to ?? t.ripe.from)) / 2 : null], elong: ["protažení plodu", t => t.fruitElong], taper: ["zúžení plodu", t => t.fruitTaper], sugar: ["cukernatost", t => t.fruitSugar],
  col: ["vybarvení", t => colourVal(t)?.m], len: ["lenticely", t => lentVal(t)?.m],
};
const EXTRA = ["soilq", "obv", "sun", "tpi", "frost"]; // co se zkouší do modelu přidat (údaje, které má skoro každý strom)
const cz = (v, d = 1) => v.toFixed(d).replace("-", "−").replace(".", ","), pc = v => `${Math.round(v * 100)} %`, off = x => `${Math.round(Math.abs(1 - x) * 100)} %`;
export function volumeRows(T) {
  return T.flatMap(t => { const x = Object.fromEntries(Object.entries(KEYS).map(([k, [, g]]) => { const v = g(t); return [k, v == null || !isFinite(v) ? null : v]; }));
    return t.fobs.flatMap(o => { const v = obsVolume(o), year = +String(o.date || "").slice(0, 4); return v && year ? [{ id: t.id, vol: v.m, n: v.n, year, date: String(o.date).slice(0, 10), alt: t.alt, lat: t.has ? t.lat : null, lon: t.has ? t.lon : null, x }] : []; }); });
}
const G_LIMS = [0, 80, 120, 160, 200, 250, Infinity];
// ageOf = hrubý odhad stáří (roky) podle obvodu z přírůstků v katalogu, nebo null
export function renderVolume(T, ageOf = null) {
  const el = $("insVol"), M = volumeModel(volumeRows(T), Object.keys(KEYS), EXTRA), by = Object.fromEntries(T.map(t => [t.id, t]));
  if (M.few) { el.innerHTML = `<p class="muted">Na model je potřeba aspoň ${MIN_ROWS} datovaných pozorování s objemem plodů z ${MIN_PLACES} lokalit. Zatím jich je ${M.n} z ${M.places}.</p>`; return; }
  const cmp = Object.fromEntries(M.compare.map(c => [c.k, c])), down = M.alt.x < 1, altSure = M.alt.ci[1] < 1 || M.alt.ci[0] > 1, S = M.season, seaSure = S && S.ci[0] > 1, sure = M.rel.filter(r => r.sure && r.k !== "alt"), gone = M.rel.filter(r => r.p != null && !r.sure && r.k !== "alt" && Math.abs(r.raw) >= .2);
  const best = Math.max(...EXTRA.map(k => cmp[k].r2)), one = M.seasons.filter(s => s.places < 3), name = k => KEYS[k][0], useful = M.r2 >= .1;
  const N = { season: "jen sezóna", alt: "jen nadmořská výška", main: "sezóna + nadmořská výška", all: "sezóna + výška + všech pět výše uvedených" }, label = k => N[k] || `… + ${name(k)}`;
  const res = M.trees.filter(t => t.n >= 5).sort((a, b) => b.out - a.out).slice(0, 10);
  el.innerHTML = `<div class="kpis">${[[pc(Math.max(0, M.r2)), "rozdílů v objemu model vysvětlí na lokalitách, které neviděl"], [`± ${Math.round((M.err - 1) * 100)} %`, `obvyklá chyba odhadu (bez modelu ± ${Math.round((M.base - 1) * 100)} %)`], [M.trees.length, `stromů, ${M.n} pozorování, ${M.places} lokalit`]].map(([v, l]) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`).join("")}</div>
  <ul class="ins-find">${[
    S ? `<b>Sezóna:</b> největší plody byly v roce ${S.hi.year}, ve stejné výšce o ${Math.round((S.x - 1) * 100)} % větší než v roce ${S.lo.year} (spolehlivě o ${Math.round((S.ci[0] - 1) * 100)} až ${Math.round((S.ci[1] - 1) * 100)} %)${seaSure ? "" : " – rozdíl zatím není průkazný"}.` : "",
    `<b>Nadmořská výška:</b> na každých 100 m výš jsou plody o ${off(M.alt.x)} ${down ? "menší" : "větší"}${altSure ? ` (spolehlivě o ${down ? `${off(M.alt.ci[1])} až ${off(M.alt.ci[0])}` : `${off(M.alt.ci[0])} až ${off(M.alt.ci[1])}`})` : " – zatím neprůkazné"}. V průměrné sezóně to dává ≈ ${cz(M.predict(200))} cm³ ve 200 m a ≈ ${cz(M.predict(400))} cm³ ve 400 m.`,
    sure.length ? `<b>I po odečtení sezóny a výšky</b> s objemem souvisí: ${sure.map(r => name(r.k)).join(", ")}.` : `<b>Nic dalšího se neprokázalo.</b> Po odečtení sezóny a výšky s objemem průkazně nesouvisí žádný jiný údaj.`,
    gone.length ? `Zdánlivě souvisí i ${gone.map(r => name(r.k)).join(", ")}, ale vliv sezóny a výšky tu souvislost vysvětlí nebo ji zatím nejde prokázat.` : "",
    best - M.r2 < .02 ? "Přidání půdy, obvodu, oslunění, polohy ani mrazů odhad znatelně nezlepší, proto v modelu nejsou." : "",
    useful ? "" : "<b>Model zatím neodhaduje lépe než prostý průměr</b>, berte ho jen jako popis dat.",
  ].filter(Boolean).map(s => `<li>${s}</li>`).join("")}</ul>
  <div class="charts"><figure><h4>Objem podle nadmořské výšky</h4><p class="note">Každá tečka je strom, objem je přepočtený na průměrnou sezónu. Čára = odhad modelu. Kliknutím otevřete detail.</p><svg id="insVolA"></svg></figure>
    <figure><h4>Objem podle sezóny</h4><p class="note">Odhad pro stejnou (průměrnou) nadmořskou výšku. Jen roky s aspoň 10 pozorováními.</p>
      <table class="tbl ins-tbl"><tr><th>Rok</th><th></th><th class="num">Objem</th><th class="num">Pozorování</th><th class="num">Lokalit</th></tr>${M.seasons.map(s => `<tr${s.places < 3 ? ' class="ins-dim"' : ""}><td>${s.year}</td><td><span class="vol-bar" style="width:${Math.round(s.vol / S.hi.vol * 110)}px"></span></td><td class="num">≈ ${cz(s.vol)} cm³</td><td class="num">${s.n}</td><td class="num">${s.places}</td></tr>`).join("")}</table>
      ${one.length ? `<p class="note">${one.map(s => s.year).join(", ")}: jen z ${one.length === 1 && one[0].places === 1 ? "jedné lokality" : "jedné až dvou lokalit"}, vliv roku a místa tu nejde oddělit.</p>` : ""}</figure>
    <figure><h4>S čím objem souvisí</h4><p class="note">Pořadová korelace (Spearman) od −1 do 1: záporná = čím víc, tím menší plody; blízko 0 = nesouvisí. „Očištěno“ = bez vlivu sezóny a výšky (u výšky bez vlivu sezóny).</p>
      <table class="tbl ins-tbl" id="insVolR"><tr><th>Údaj</th><th class="num">Stromů</th><th class="num">Souvislost</th><th class="num">Očištěno</th><th>Závěr</th></tr>${M.rel.slice().sort((a, b) => (a.p == null) - (b.p == null) || Math.abs(b.adj) - Math.abs(a.adj)).map(r => `<tr${r.sure ? "" : ' class="ins-dim"'}><td>${esc(name(r.k))}</td><td class="num">${r.n}</td><td class="num">${r.p == null ? "" : cz(r.raw, 2)}</td><td class="num">${r.p == null ? "" : r.sure ? `<b>${cz(r.adj, 2)}</b>` : cz(r.adj, 2)}</td><td>${r.p == null ? "málo dat" : r.sure ? "souvisí" : "neprokázáno"}</td></tr>`).join("")}</table></figure>
    <figure><h4>Co modelu pomáhá</h4><p class="note">Kolik rozdílů vysvětlí na lokalitách, které při učení neviděl. Víc údajů neznamená lepší odhad.</p>
      <table class="tbl ins-tbl"><tr><th>Model používá</th><th class="num">Vysvětlí</th><th class="num">Obvyklá chyba</th></tr>${M.compare.map(c => `<tr${c.k === "main" ? "" : ' class="ins-dim"'}><td>${c.k === "main" ? `<b>${label(c.k)}</b>` : esc(label(c.k))}</td><td class="num">${pc(Math.max(0, c.r2))}</td><td class="num">± ${Math.round((c.err - 1) * 100)} %</td></tr>`).join("")}</table></figure></div>
  ${girthHtml(M, ageOf)}
  ${oldHtml(M, T, ageOf)}
  <h4>Větší plody, než odpovídá sezóně a výšce</h4><p class="note">Stromy s aspoň 5 změřenými plody, které model nejvíc podcenil. Rozdíl může být dědičný, proto stojí za opakované měření; z jednoho roku to ale jisté není.</p>
  <table class="tbl ins-tbl" id="insVolT"><tr><th>Strom</th><th class="num">Objem</th><th class="num">Čekali bychom</th><th class="num">Rozdíl</th><th class="num">Plodů</th><th>Roky</th></tr>${res.map(r => { const t = by[r.id]; return `<tr data-sel="${r.id}"><td>${esc(t.invLbl)} · ${esc(t.short)}</td><td class="num">≈ ${cz(r.vol)} cm³</td><td class="num">≈ ${cz(r.vol / Math.exp(r.out))} cm³</td><td class="num">${r.out >= 0 ? "+" : "−"}${Math.round(Math.abs(Math.exp(r.out) - 1) * 100)} %</td><td class="num">${r.n}</td><td>${r.years.join(", ")}</td></tr>`; }).join("")}</table>
  <h4>Jak to číst</h4><ul class="ins-find">
    <li>Souvislost není příčina. Sezóna v sobě má počasí, úrodu i to, které stromy se ten rok fotily; výška zase teplotu a s ní zčásti i půdu a mrazy.</li>
    <li>Objem je odhad z fotky.${M.repeat.n >= 5 ? ` Tentýž strom focený v jiný den (${M.repeat.n} stromů) se obvykle liší o ${Math.round((M.repeat.x - 1) * 100)} %, takže přesnější odhad ani čekat nejde.` : ""}</li>
    <li>Šířka, délka a hmotnost v modelu nejsou: objem se z nich počítá, nebo říkají totéž, a model by jen opsal výsledek.</li>
    <li>Pro budoucí sezónu model objem nepředpoví, protože její vliv nezná předem. Umí porovnat stromy mezi sebou.</li>
    <li>Metoda: lineární model logaritmu objemu. Zkouší se vždy na celé vynechané lokalitě (stromy spojené do 1 km), rozpětí jsou 95% z opakovaného losování lokalit.</li></ul>`;
  chart($("insVolA"), M, by);
  if ($("insVolG")) girthChart($("insVolG"), M, by, ageOf);
}
// stáří stromu (obvod kmene) a objem plodu
const age10 = a => Math.max(10, Math.round(a / 10) * 10), pm = x => `${x >= 1 ? "+" : "−"}${Math.round(Math.abs(x - 1) * 100)} %`;
function girthHtml(M, ageOf) {
  const G = M.effect("obv", 50, G_LIMS); if (!G) return ""; const flat = G.ci[0] <= 1 && G.ci[1] >= 1, tight = flat && G.ci[0] > .9 && G.ci[1] < 1.1, ref = M.predict(M.alt0), big = G.cls.filter(c => c.n >= 5), lo = big.reduce((a, c) => c.med < a.med ? c : a, big[0]), hi = big.reduce((a, c) => c.med > a.med ? c : a, big[0]), rng = c => c.hi === Infinity ? `nad ${c.lo} cm` : c.lo ? `${c.lo}–${c.hi} cm` : `do ${c.hi} cm`;
  return `<h4>Mají starší stromy větší plody?</h4><p class="note">Stáří se u stromů nezná, zastupuje ho obvod kmene. Objem je přepočtený na stejnou sezónu a nadmořskou výšku, aby se porovnával jen vliv stromu.</p>
  <ul class="ins-find">
    <li>${tight ? "<b>Ne, na velikosti stromu objem plodů prakticky nezávisí.</b>" : flat ? "<b>Zatím to nejde říct.</b>" : `<b>Ano, mohutnější stromy mají plody ${G.x > 1 ? "větší" : "menší"}.</b>`} Na každých 50 cm obvodu navíc se objem mění o ${pm(G.x)} (spolehlivě mezi ${pm(G.ci[0])} a ${pm(G.ci[1])}, ${G.n} stromů).${tight ? " Rozpětí je úzké, takže větší vliv by se v datech už ukázal." : ""}</li>
    ${G.inside ? `<li>${Math.abs(G.inside.r) < .2 ? "Neukazuje se to ani" : "Souvislost je vidět i"} mezi stromy na téže lokalitě, kde mají podobné podmínky (korelace ${cz(G.inside.r, 2)}, ${G.inside.n} stromů).</li>` : ""}
    <li>${lo !== hi ? `Nejmenší plody mají stromy s obvodem ${rng(lo)} (≈ ${cz(lo.med)} cm³), největší ${rng(hi)} (≈ ${cz(hi.med)} cm³). ${G.p < .05 ? "Rozdíl mezi velikostmi stromů je průkazný." : "Rozdíly mezi skupinami ale mohou být náhoda."}` : ""}</li>
    <li>Uvnitř každé skupiny se stromy liší mnohem víc než skupiny mezi sebou: velké i malé plody mají mladé i staré stromy. Při výběru stromů k množení proto obvod o velikosti plodů nic nenapoví.</li>
    <li>Obvod je jen hrubá náhrada stáří: na dobré půdě roste strom rychleji.${ageOf ? " Roky nahoře v grafu jsou odhad z přírůstků změřených v katalogu." : ""} Hodně mladé stromy tu chybí, protože ještě neplodí.</li></ul>
  <div class="charts"><figure><h4>Obvod kmene a objem plodu</h4><p class="note">Každá tečka je strom, tmavě pětina s největšími plody. Čára spojuje mediány skupin podle obvodu, čárkovaně průměrný strom (≈ ${cz(ref)} cm³). Kliknutím otevřete detail.</p><svg id="insVolG"></svg></figure>
    <figure><h4>Skupiny podle obvodu</h4><p class="note">Medián a rozpětí prostřední poloviny stromů, stejná sezóna a výška.</p><table class="tbl ins-tbl" id="insVolGT"><tr><th>Obvod</th>${ageOf ? "<th>Odhad stáří</th>" : ""}<th class="num">Stromů</th><th class="num">Medián</th><th class="num">Polovina stromů</th></tr>${G.cls.map(c => `<tr${c.n < 5 ? ' class="ins-dim"' : ""}><td>${rng(c)}</td>${ageOf ? `<td>≈ ${age10(ageOf(c.x))} let</td>` : ""}<td class="num">${c.n}</td><td class="num">≈ ${cz(c.med)} cm³</td><td class="num">${cz(c.q1)}–${cz(c.q3)}</td></tr>`).join("")}</table></figure></div>`;
}
// domněnka: mezi starými stromy jsou velkoplodé odrůdy a v dalších generacích se ta vlastnost ztrácí
const OLD = 200, YOUNG = 150;
function oldHtml(M, T, ageOf) {
  const B = M.bigShare("obv", [150, OLD, 250]); if (!B) return ""; const c = B.cuts[1], H = M.heirs("obv", OLD, YOUNG, .5), sh = (a, n) => n ? a / n : 0, yes = c.p < .05, less = sh(c.old, c.nOld) <= sh(c.young, c.nYoung), age = g => ageOf ? ` (zhruba od ${age10(ageOf(g))} let)` : "";
  const have = new Set(M.trees.map(t => t.id)), todo = T.filter(t => t.obv >= OLD && !have.has(t.id) && !t.st.includes("zaniklá") && !t.st.includes("nenalezena")).sort((a, b) => b.obv - a.obv);
  return `<h4>Jsou mezi starými stromy velkoplodé odrůdy, které se v dalších generacích ztrácejí?</h4><p class="note">Velkoplodý = pětina stromů s největšími plody při stejné sezóně a nadmořské výšce. Starý = obvod od ${OLD} cm${age(OLD)}.</p>
  <ul class="ins-find">
    <li>${yes ? "<b>Data domněnku podporují.</b>" : "<b>V dosavadních datech se to nepotvrzuje.</b>"} Velkoplodých je ${c.old} z ${c.nOld} starých stromů (${pc(sh(c.old, c.nOld))}) a ${c.young} z ${c.nYoung} ostatních (${pc(sh(c.young, c.nYoung))}).${yes ? " Rozdíl by náhodou vyšel jen zřídka, i když se srovnávají jen stromy z téže lokality." : less ? " Kdyby domněnka platila, měl by být podíl u starých stromů vyšší." : " Podíl u starých je sice vyšší, ale tak velký rozdíl může být náhoda."}</li>
    <li>${H.r == null ? `Dědičnost posoudit nejde: jen ${H.n} menších stromů s plody má do 500 m starý strom s plody.` : `Menší stromy (do ${YOUNG} cm) poblíž velkoplodých starých (do 500 m, ${H.n} stromů): ${H.p < .05 && H.r > 0 ? "mají také větší plody, což mluví spíš pro přenos vlastnosti než pro její ztrátu" : "nejde říct, jestli mají také větší plody"} (korelace ${cz(H.r, 2)}). Kdo je čí potomek, se ale neví.`}</li>
    <li><b>Co to nevyvrací:</b> pár výjimečných starých odrůd se mohlo ztratit dřív, než se začalo měřit. Velmi starý strom může mít plody menší i kvůli stáří. A velké plody mladších stromů mohou pocházet z roubování starých odrůd, které katalog nezachycuje.</li>
    ${todo.length ? `<li><b>Co by pomohlo:</b> změřit plody u ${todo.length} starých stromů, které je v modelu ještě nemají, nejlépe ve stejné sezóně jako mladší stromy poblíž. Nejsilnější důkaz by dalo porovnání DNA starých velkoplodých stromů s okolními.</li>` : ""}</ul>
  <div class="charts"><figure><p class="note">Kolik stromů je velkoplodých, i při jiné hranici pro starý strom.</p><table class="tbl ins-tbl" id="insVolO"><tr><th>Starý</th><th class="num">Staré</th><th class="num">Ostatní</th><th>Závěr</th></tr>${B.cuts.map(c => `<tr${c.cut === OLD ? "" : ' class="ins-dim"'}><td>od ${c.cut} cm</td><td class="num">${c.old} z ${c.nOld} (${pc(sh(c.old, c.nOld))})</td><td class="num">${c.young} z ${c.nYoung} (${pc(sh(c.young, c.nYoung))})</td><td>${c.p < .05 ? "častější u starých" : "neprokázáno"}</td></tr>`).join("")}</table></figure>
  ${todo.length ? `<figure><details id="insVolTodo"><summary>Staré stromy bez změřených plodů (${todo.length})</summary><p class="vol-todo">${todo.map(t => `<a href="#" data-sel="${t.id}">${esc(t.invLbl)} · ${esc(t.short)}</a> <span class="muted">${Math.round(t.obv)} cm</span>`).join("<br>")}</p></details></figure>` : ""}</div>`;
}
function girthChart(svg, M, by, ageOf) {
  const big = M.bigShare("obv", [OLD])?.big || new Set();
  const G = M.effect("obv", 50, G_LIMS), T = M.trees.filter(t => t.x.obv != null), W = 520, H = 310, l = 48, r = 12, tp = ageOf ? 40 : 12, b = 40, g1 = Math.ceil(Math.max(...T.map(t => t.x.obv)) / 50) * 50, vm = Math.ceil(Math.max(...T.map(t => t.same)) / 5) * 5;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.setAttribute("width", "100%"); svg.innerHTML = "";
  const X = v => l + v / g1 * (W - l - r), Y = v => tp + (1 - v / vm) * (H - tp - b), tx = (x, y, s, o = {}) => { svgEl("text", { x, y, "font-size": 11, fill: AX, "text-anchor": "middle", ...o }, svg).textContent = s; };
  for (let v = 0; v <= vm; v += 5) { svgEl("line", { x1: l, x2: W - r, y1: Y(v), y2: Y(v), stroke: v ? GRID : "#cfc6b0" }, svg); tx(l - 6, Y(v) + 4, v, { "text-anchor": "end" }); }
  for (let g = 0; g <= g1; g += 50) { tx(X(g), H - b + 15, g); if (ageOf && g && g % 100 === 0) { svgEl("line", { x1: X(g), x2: X(g), y1: tp - 5, y2: tp, stroke: AX }, svg); tx(X(g), tp - 9, `≈ ${age10(ageOf(g))} let`); } }
  if (ageOf) tx(l, tp - 26, "odhad stáří", { "text-anchor": "start" });
  tx((l + W - r) / 2, H - 4, "obvod kmene (cm)", { "font-size": 11.5, fill: INK }); tx(12, (tp + H - b) / 2, "objem plodu (cm³)", { "font-size": 11.5, fill: INK, transform: `rotate(-90 12 ${(tp + H - b) / 2})` });
  const ref = M.predict(M.alt0); svgEl("line", { x1: l, x2: W - r, y1: Y(ref), y2: Y(ref), stroke: AX, "stroke-dasharray": "4 3" }, svg);
  T.forEach(t => { const x = by[t.id]; svgEl("circle", { cx: X(t.x.obv), cy: Y(t.same), r: 4.5, fill: big.has(t.id) ? "#8a3b1f" : "#8a7f5c", "fill-opacity": big.has(t.id) ? .8 : .55, stroke: "#fff", style: "cursor:pointer", "data-sel": t.id, "data-tip": `<b>${esc(x.invLbl)} · ${esc(x.short)}</b><br>obvod ${Math.round(t.x.obv)} cm${ageOf ? `, zhruba ${age10(ageOf(t.x.obv))} let` : ""}<br>objem ≈ ${fmt1(t.vol)} cm³ (${t.years.join(", ")}, plodů: ${t.n})<br>při stejné sezóně a výšce ≈ ${fmt1(t.same)} cm³` }, svg); });
  const C = G.cls.filter(c => c.n >= 5); svgEl("path", { d: "M" + C.map(c => `${X(c.x).toFixed(1)},${Y(c.med).toFixed(1)}`).join("L"), fill: "none", stroke: MINE, "stroke-width": 2.4, "pointer-events": "none" }, svg);
  C.forEach(c => svgEl("circle", { cx: X(c.x), cy: Y(c.med), r: 4, fill: MINE, stroke: "#fff", "stroke-width": 1.5, "pointer-events": "none", class: "vg-m" }, svg));
}
function chart(svg, M, by) {
  const W = 520, H = 280, l = 48, r = 12, tp = 12, b = 40, T = M.trees, a0 = Math.floor(Math.min(...T.map(t => t.alt)) / 50) * 50, a1 = Math.ceil(Math.max(...T.map(t => t.alt)) / 50) * 50, vm = Math.ceil(Math.max(...T.map(t => t.adj)) / 5) * 5;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.setAttribute("width", "100%"); svg.innerHTML = "";
  const X = v => l + (v - a0) / (a1 - a0) * (W - l - r), Y = v => tp + (1 - v / vm) * (H - tp - b), tx = (x, y, s, o = {}) => { svgEl("text", { x, y, "font-size": 11, fill: AX, "text-anchor": "middle", ...o }, svg).textContent = s; };
  for (let v = 0; v <= vm; v += 5) { svgEl("line", { x1: l, x2: W - r, y1: Y(v), y2: Y(v), stroke: v ? GRID : "#cfc6b0" }, svg); tx(l - 6, Y(v) + 4, v, { "text-anchor": "end" }); }
  for (let a = Math.ceil(a0 / 100) * 100; a <= a1; a += 100) tx(X(a), H - b + 15, a);
  tx((l + W - r) / 2, H - 4, "nadmořská výška (m)", { "font-size": 11.5, fill: INK }); tx(12, (tp + H - b) / 2, "objem plodu (cm³)", { "font-size": 11.5, fill: INK, transform: `rotate(-90 12 ${(tp + H - b) / 2})` });
  T.forEach(t => { const x = by[t.id]; svgEl("circle", { cx: X(t.alt), cy: Y(t.adj), r: 4.5, fill: "#8a7f5c", "fill-opacity": .55, stroke: "#fff", style: "cursor:pointer", "data-sel": t.id, "data-tip": `<b>${esc(x.invLbl)} · ${esc(x.short)}</b><br>objem ≈ ${fmt1(t.vol)} cm³ (${t.years.join(", ")})<br>v průměrné sezóně ≈ ${fmt1(t.adj)} cm³<br>${t.alt} m n. m.` }, svg); });
  const P = []; for (let a = a0; a <= a1; a += 10) P.push(`${X(a).toFixed(1)},${Y(M.predict(a)).toFixed(1)}`); svgEl("path", { d: "M" + P.join("L"), fill: "none", stroke: MINE, "stroke-width": 2.4, "pointer-events": "none" }, svg);
}
