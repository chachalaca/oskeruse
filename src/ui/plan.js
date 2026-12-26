// Záložka K návštěvě: trasy, které za jednu návštěvu nejvíc zvednou úplnost údajů a posoudí staré a ohrožené stromy
// (výpočet v core/visits.js). Vždy z celého katalogu a k dnešnímu dni, jediné nastavení je délka návštěvy; trasy
// nepřecházejí velké řeky (core/rivers.js). Trasa, časy a vzdálenosti slouží jen výběru stromů, ukazuje se plocha
// návštěvy a její stromy. Do katalogu nic nezapisuje; délka se pamatuje v prohlížeči.
import L from "leaflet";
import { app, $, esc, plural } from "./util.js";
import { TASKS, taskText, PLAN, tripOf, visitGain, medianGirth, inOrder, remoteOf, REMOTE, planVisits, refillRoute, visitArea, visitGpx, kuOf, kuCounts, shortKu, tripNames } from "../core/visits.js";
import { RIVERS } from "../core/rivers.js";
import { prioText } from "../core/threat.js";

const KEY = "osk-plan";
// dvě sady návrhů: nejvíc bodů odkudkoli a jen z odlehlých stromů (ty by jinak husté oblasti skoro vždy přebily)
const SETS = [
  { remote: false, name: "Návrh", title: "Největší přínos", cols: ["#b5341c", "#7a4fc0", "#b07a0c", "#d6457f", "#4a4a4a", "#7b4a2a"], info: "" },
  { remote: true, name: "Mimo lokality", title: "Mimo hlavní lokality", cols: ["#1f7f6b", "#2f62b5", "#5b7d1f", "#1795b8", "#8c1d5b", "#1d3557"], info: `Místa s menším počtem stromů, na která by se jinak nedostalo. Do ${REMOTE.km} km je tu méně než ${REMOTE.n} dalších stromů k návštěvě.` },
];
const setOf = p => SETS[+p.remote], nth = p => plans.filter(q => q.remote === p.remote).indexOf(p);
// barva jen rozlišuje návrhy (karta, pruhy, plocha a stromy na mapě); části pruhu rozlišuje výplň: plná = úplnost, šrafovaná = stáří a ohrožení (prio)
// prvních 6 návrhů každé sady má vybrané barvy, další dostávají odstíny rozložené po barevném kruhu, takže se žádná neopakuje
const colOf = p => { const n = nth(p), m = (n - 6) * 2 + (p.remote ? 1 : 0); return setOf(p).cols[n] || `hsl(${Math.round(m * 137.5 + 20) % 360}, ${m % 4 < 2 ? 75 : 45}%, ${m % 4 < 2 ? 38 : 50}%)`; };
const nameOf = p => names[plans.indexOf(p)] || `${setOf(p).name} ${nth(p) + 1}`;
// názvy podle katastrálních území stromů návrhu; přepočítají se při každém překreslení
let names = [];
const kusOf = p => p.route.map(i => kuOf(items[i].t));
const nameAll = () => { names = tripNames(plans.map(kusOf), shortKu(pool().map(kuOf))); };
const kuTitle = p => { const c = kuCounts(kusOf(p)); return c.length ? `Katastrální území: ${c.map(([k, n]) => `${k} (${n})`).join(", ")}` : ""; };
const LINES = Object.values(RIVERS).flat();
let len = PLAN.len, map = null, base = null, layer = null;
let items = [], plans = [], cur = 0, skip = new Set(), end = [false, false], run = 0, doneKey = "", fitted = false, timer = 0;

const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const opts = () => ({ ...tripOf(len), rivers: LINES });
const pool = () => app.trees.filter(t => t.has && !t.archived);

// zisk stromu závisí jen na jeho datech a dnešku → pamatuje se, dokud se strom nezmění (při změně dat vzniká znovu);
// počítá se po dávkách, aby se stránka nezasekla. stop() = true → null
let gains = new WeakMap(), gainsKey = "";
async function candidates(stop) {
  // poledne dneška: výsledek se během dne nemění
  const date = new Date(today() + "T12:00"), girth = medianGirth(pool()), key = today() + girth, out = [];
  if (key !== gainsKey) { gains = new WeakMap(); gainsKey = key; }
  let t0 = performance.now();
  for (const t of pool()) {
    if (skip.has(t.id)) continue;
    if (!gains.has(t)) gains.set(t, visitGain(t, { date, girth }));
    const g = gains.get(t); if (g) out.push({ id: t.id, t, lat: t.lat, lon: t.lon, alt: t.alt, ...g });
    if (performance.now() - t0 > 25) { await new Promise(r => setTimeout(r, 0)); if (stop()) return null; t0 = performance.now(); }
  }
  return inOrder(out);
}

/* ---------- výpočet ---------- */
// klíč zadání: přepočítává se, jen když se změnila délka, den nebo data stromů
const inputKey = () => JSON.stringify([len, today(), [...skip], pool().map(t => t.id + (t.rec.updated || ""))]);
async function compute() {
  const key = inputKey(); if (key === doneKey) return draw();
  doneKey = key; const id = ++run; delete $("vPlan").dataset.more;
  const stop = () => id !== run; // mezitím se změnilo zadání
  $("plOut").innerHTML = `<div class="pl-wait" role="status"><i class="pl-spin"></i>Hledám nejlepší návštěvy…</div>`; $("vPlan").dataset.busy = "1";
  if (plans.length) { items = []; plans = []; cur = 0; layer.clearLayers(); }
  const c = await candidates(stop); if (!c || stop()) return;
  const r = [], ends = [false, false];
  for (const { remote } of SETS) { const q = await planVisits(c, { ...opts(), remote }, { stop, taken: r.flatMap(p => p.route) }); if (!q || stop()) return; r.push(...q); ends[+remote] = q.length < PLAN.count; }
  items = c; plans = r; end = ends; cur = 0; delete $("vPlan").dataset.busy; draw(); fit();
}
// další trasy do sady: hotové zůstanou a nové se sestaví ze stromů, které v žádném návrhu nejsou
async function more(remote) {
  const v = $("vPlan"); if (v.dataset.busy || v.dataset.more) return;
  const id = ++run, stop = () => id !== run; v.dataset.more = "1"; drawOut();
  const q = await planVisits(items, { ...opts(), remote }, { stop, taken: plans.flatMap(p => p.route) }); if (!q || stop()) return;
  delete v.dataset.more; end[+remote] = q.length < PLAN.count; plans.push(...q);
  if (q.length) cur = plans.indexOf(q[0]); draw(); if (q.length) fit();
}
function schedule() { clearTimeout(timer); timer = setTimeout(() => { if (app.tab === "vPlan") compute(); }, 250); }

// strom vynechat: ostatní zastávky zůstanou a uvolněný čas se zaplní stromy, které nejsou v jiném návrhu
function dropStop(id) {
  const x = items.findIndex(i => i.id === id), p = plans[cur]; if (x < 0 || !p) return;
  skip.add(id); if ($("vPlan").dataset.more) { run++; delete $("vPlan").dataset.more; } // rozpočítané další trasy by mohly vzít stejné stromy
  const others = new Set(plans.flatMap((q, k) => k === cur ? [] : q.route));
  const far = p.remote ? remoteOf(items) : null; // trasa odlehlých stromů se doplňuje zase jen z nich
  const q = refillRoute(items, opts(), p.route.filter(i => i !== x), i => !others.has(i) && !skip.has(items[i].id) && (!far || far[i]));
  if (q) plans[cur] = { ...q, remote: p.remote }; else { plans.splice(cur, 1); cur = 0; }
  doneKey = inputKey(); draw();
}

/* ---------- vykreslení ---------- */
// během výpočtu zůstává ukazatel průběhu (jinak by překreslení karty hlásilo, že žádná trasa nevychází)
function draw() { if ($("vPlan").dataset.busy) return; nameAll(); drawOut(); drawMap(); }
const doing = taskText;
// stromy návrhu od největšího přínosu = podle délky pruhu (pořadí trasy se neukazuje); plocha se počítá jednou
const treesOf = p => p.route.map(i => items[i]).sort((a, b) => ptsOf(b).sum - ptsOf(a).sum || b.gain - a.gain);
const areas = new WeakMap(), areaOf = p => { if (!areas.has(p)) areas.set(p, visitArea(p.route.map(i => items[i]), LINES)); return areas.get(p); };
// body stromu (zaokrouhlené) a jejich součet za návrh: na kartě je vždy přesně součet čísel ze seznamu
const ptsOf = s => { const fill = Math.round(s.gain - s.prio), prio = Math.round(s.prio); return { fill, prio, sum: fill + prio }; };
const totalOf = p => p.route.reduce((a, i) => { const x = ptsOf(items[i]); return { fill: a.fill + x.fill, prio: a.prio + x.prio, sum: a.sum + x.sum }; }, { fill: 0, prio: 0, sum: 0 });
function setHTML(set) {
  const Q = plans.filter(q => q.remote === set.remote).sort((a, b) => totalOf(b).sum - totalOf(a).sum), busy = $("vPlan").dataset.more;
  const best = Math.max(...plans.map(q => totalOf(q).sum));
  return `<div class="pl-set"><h4 class="pl-h">${set.title}</h4>${set.info ? `<p class="muted pl-note">${set.info}</p>` : ""}
    ${Q.map(q => { const k = plans.indexOf(q), x = totalOf(q); return `<button class="pl-card${k === cur ? " on" : ""}" data-plan="${k}" style="--pc:${colOf(q)}" title="${esc(kuTitle(q))}">
      <b>${esc(nameOf(q))}</b><span class="muted">${plural(q.route.length, "strom", "stromy", "stromů")}</span>${gainBar(x, best)}</button>`; }).join("")}
    ${end[+set.remote] ? `<p class="muted pl-note">${Q.length ? "Další návrh už nevychází." : "Žádný návrh nevychází."}</p>` : `<button class="btn" data-plmore="${+set.remote}"${busy ? " disabled" : ""}>${busy ? "Hledám…" : "Další návrhy"}</button>`}</div>`;
}
const whyHTML = s => { const w = prioText(s.t, ptsOf(s).prio); return w ? `<div class="pl-why">${esc(w)}</div>` : ""; };
// pruh přínosu: úplnost + stáří a ohrožení, max = nejdelší pruh (návrhy: nejlepší z obou sad, stromy: nejlepší v návrhu);
// seznamy jsou seřazené podle délky pruhu, přesná čísla jsou v popisku
function gainBar(x, max, extra = "") {
  const t = `+${x.sum} bodů: úplnost +${x.fill}, stáří a ohrožení +${x.prio}${extra}`, w = v => v / Math.max(1, max) * 100;
  return `<span class="pl-bar" role="img" aria-label="${t}" title="${t}"><i class="f" style="width:${w(x.fill)}%"></i><i class="p" style="width:${w(x.prio)}%"></i></span>`;
}
const treeBar = (s, max) => `<div class="pl-fill">${gainBar(ptsOf(s), max, s.lost ? " (strom je nenalezený, počítá se jen polovina)" : "")}<span class="pl-ft" title="Úplnost údajů dnes a po návštěvě (ze 100)">úplnost ${s.from} → <b>${Math.round(s.to)}</b></span></div>`;
function drawOut() {
  const nSkip = skip.size ? `<button class="btn" id="plUnskip">Vrátit vynechané stromy (${skip.size})</button>` : "";
  const season = items.some(i => i.tasks.some(k => TASKS[k].s));
  const note = season ? "" : `<p class="muted pl-note">Teď není sezóna plodů, plody se proto nepočítají.</p>`;
  if (!plans.length) {
    $("plOut").innerHTML = note + `<p><b>Žádný návrh nevychází.</b> ${items.length ? "Zkuste delší návštěvu." : "Žádnému stromu návštěva teď nic nedoplní."}</p>${nSkip}`;
  } else {
    const p = plans[cur], st = treesOf(p), top = ptsOf(st[0]).sum;
    $("plOut").innerHTML = note + `<p class="pl-leg"><span><i class="f"></i>úplnost údajů</span><span><i class="p"></i>staré a ohrožené stromy</span></p>` + SETS.map(setHTML).join("") + `
      <h4 class="pl-h" title="${esc(kuTitle(p))}">${esc(nameOf(p))}</h4>
      <div class="pl-sum"><button class="btn" id="plGpx" title="Vybrané stromy jako body pro mapovou aplikaci nebo navigaci">Stáhnout GPX</button>${nSkip}</div>
      <ol class="pl-stops" style="--pc:${colOf(p)}">${st.map(s => `<li data-stop="${s.id}" class="${app.sel === s.id ? "active" : ""}">
        <div><b>${esc(s.t.short)}</b> <span class="muted">${esc(s.t.invLbl)} · ${esc(s.t.area)}</span></div>
        <button class="btn icon" data-drop="${s.id}" title="Vynechat strom a doplnit návrh jinými" aria-label="Vynechat strom ${esc(s.t.short)}">✕</button>
        <div class="pl-more">${treeBar(s, top)}<div class="pl-do">${s.tasks.map(k => `<span>${esc(doing(s, k))}</span>`).join("")}</div>${whyHTML(s)}</div></li>`).join("")}</ol>
      <p class="muted pl-note">Stromy jednoho návrhu leží na stejném břehu velkých řek (${Object.keys(RIVERS).join(", ")}). Plán nezná cesty, potoky, ploty ani srázy, přístup si proto před cestou ověřte v mapě.</p>`;
  }
  $("plUnskip")?.addEventListener("click", () => { skip = new Set(); compute(); });
  $("plGpx")?.addEventListener("click", gpx);
}
function gpx() {
  const st = treesOf(plans[cur]), name = `Oskeruše – návštěva ${today()}, ${nameOf(plans[cur])}`;
  const x = visitGpx(name, st.map(s => ({ lat: s.lat, lon: s.lon, alt: s.alt, name: `${s.t.inv ? s.t.inv + " " : ""}${s.t.short}`, desc: s.tasks.map(k => doing(s, k)).join(", ") })));
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([x], { type: "application/gpx+xml" })); a.download = `navsteva-${today()}-${nameOf(plans[cur]).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.gpx`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function drawMap() {
  if (!map) return; layer.clearLayers();
  plans.forEach((p, k) => { const on = k === cur, col = colOf(p);
    L.polygon(areaOf(p), { color: col, weight: on ? 2.5 : 1.5, opacity: on ? 1 : .7, fillColor: col, fillOpacity: on ? .12 : .06, dashArray: on ? null : "5 4" })
      .bindTooltip(`${esc(nameOf(p))}: +${totalOf(p).sum} bodů`, { sticky: true }).on("click", () => { cur = k; draw(); }).addTo(layer); });
  const p = plans[cur]; if (!p) return;
  treesOf(p).forEach(s => L.circleMarker([s.lat, s.lon], { radius: 6, weight: 1.5, color: "#fff", fillColor: colOf(p), fillOpacity: 1, className: "pl-tree" })
    .bindTooltip(`<b>${esc(s.t.short)}</b><br>+${ptsOf(s).sum} bodů · úplnost ${s.from} → ${Math.round(s.to)}${ptsOf(s).prio ? ` · stáří a ohrožení +${ptsOf(s).prio}` : ""}<br>${s.tasks.map(k => esc(doing(s, k))).join(", ")}`).on("click", () => app.hooks.select(s.t.id)).addTo(layer));
}
function fit() {
  const p = plans[cur], pts = p ? areaOf(p).flat(2) : pool().map(t => [t.lat, t.lon]);
  if (map && pts && pts.length) { map.fitBounds(pts, { padding: [30, 30], maxZoom: 17 }); fitted = true; }
}

export function renderPlan() {
  if (!map) {
    map = L.map("plMap", { zoomSnap: .5 }).setView([50.55, 14.05], 11); layer = L.layerGroup().addTo(map);
    base = app.hooks.tileLayer($("mapset").value).addTo(map); base.src = $("mapset").value;
  }
  if (base.src !== $("mapset").value) { map.removeLayer(base); base = app.hooks.tileLayer($("mapset").value).addTo(map); base.src = $("mapset").value; }
  setTimeout(() => { map.invalidateSize(); if (!fitted) fit(); }, 50);
  if (inputKey() !== doneKey) schedule(); else draw();
}
export function initPlan() {
  try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); if (v && v.len >= 1 && v.len <= 8) len = +v.len; } catch (e) {}
  $("plLen").value = len;
  $("plLen").addEventListener("input", e => { len = +e.target.value; try { localStorage.setItem(KEY, JSON.stringify({ len })); } catch (x) {} schedule(); });
  $("plOut").addEventListener("click", e => {
    const m = e.target.closest("[data-plmore]"); if (m) return more(m.dataset.plmore === "1");
    const d = e.target.closest("[data-drop]"), c = e.target.closest("[data-plan]"), s = e.target.closest("[data-stop]");
    if (d) dropStop(d.dataset.drop);
    else if (c) { cur = +c.dataset.plan; draw(); fit(); }
    else if (s) { app.hooks.select(s.dataset.stop); drawOut(); }
  });
  document.querySelector(".pl-about details").addEventListener("toggle", () => map?.invalidateSize()); // popis mění výšku mapy
  app.hooks.renderPlan = renderPlan;
}
