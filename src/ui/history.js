// Historie celého katalogu (otevírá se z Nastavení, vlastní záložku nemá): kdo, kdy a co v katalogu změnil (z historie jednotlivých záznamů, viz changeLog v core/changes.js).
import { app, $, esc, plural } from "./util.js";
import { changeLog, changeDetails, authorOf, AUTO, SENT } from "../core/changes.js";
import { kv } from "../core/idb.js";

/* ---------- deník balíčků odeslaných do telefonů ---------- */
// balicky/<měsíc>-<počítač>.json: [{ at, by, text (zpráva ve skupině), changes: [[id stromu, čas změny v jeho historii]] }]
// Každý počítač zapisuje jen do svého souboru, takže při synchronizaci nevznikají konflikty.
const SEND_DIR = "balicky"; let device = null;
const readSends = async name => { try { const d = JSON.parse(await (await app.repo.readFile(SEND_DIR, name)).text()); return Array.isArray(d) ? d : []; } catch (e) { return []; } };
export async function logSend(entry) {
  device ||= await kv.get("device"); if (!device) { device = Math.random().toString(36).slice(2, 8); await kv.set("device", device); }
  const name = `${entry.at.slice(0, 7)}-${device}.json`;
  await app.repo.writeFile(SEND_DIR, name, new Blob([JSON.stringify([...await readSends(name), entry], null, 1) + "\n"]));
  if (app.tab === "vHist") await loadSends();
}
let sends = [], sentAt = new Map(); // „strom|čas změny“ → kdy odešla do telefonů
async function loadSends() {
  const repo = app.repo, all = (await Promise.all((await repo.listDir(SEND_DIR)).filter(n => n.endsWith(".json")).map(readSends))).flat().filter(s => s?.at);
  if (repo !== app.repo || all.length === sends.length && all.every((s, i) => s.at === sends[i].at)) return;
  sends = all; sentAt = new Map(all.flatMap(s => (s.changes || []).map(([id, at]) => [id + "|" + at, s.at]))); if (app.tab === "vHist") renderHistory();
}

const F = { who: "", label: "", q: "" }, DAYS = 7, FEW = 8, MORE = 200; // kolik dní a kolik změn v bloku se ukáže najednou
let days = DAYS;
const norm = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
const time = at => new Date(at).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" });
const dayTxt = d => new Date(d + "T12:00").toLocaleDateString("cs-CZ", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const recOf = id => app.byId[id]?.rec || app.byOrch[id];
const link = id => app.byId[id] ? `<a data-id="${id}">${esc(app.byId[id].invLbl)} · ${esc(app.byId[id].short)}</a>` : `<a data-orch="${id}">${esc(app.byOrch[id]?.name || "výsadba")}</a>`;
export const detailsHTML = (r, i, only) => changeDetails(r, i).filter(d => !only || d.label === only).map(d => `<span class="hi-c"><b>${esc(d.label)}</b>${d.text ? ` ${esc(d.text)}` : ""}</span>`).join("");
export const authorHTML = h => { const a = authorOf(h); return esc(a.why ? `${a.who} (${a.why})` : a.by ? `${a.who} (přidal/a ${a.by})` : a.who); };
const sentMark = x => { const s = sentAt.get(x.id + "|" + x.at); return s ? ` <span class="hi-sent" title="Kvůli této změně se ${new Date(s).toLocaleString("cs-CZ")} poslal nový balíček do telefonů">📱 ${time(s)}</span>` : ""; };
const sendItem = x => `<li><span class="muted">${time(x.at)}</span><span class="hi-msg">${esc(x.send.text || SENT)}${x.send.by ? `\n<span class="muted">z počítače: ${esc(x.send.by)}</span>` : ""}</span></li>`;
const item = x => x.send ? sendItem(x) : `<li><span class="muted">${time(x.at)}</span><span>${link(x.id)} ${detailsHTML(recOf(x.id), x.i, F.label) || `<span class="hi-c"><b>${esc(x.labels.join(", "))}</b></span>`}${sentMark(x)}</span></li>`;
let blocks = []; // vypsané bloky (kvůli rozbalení zbytku)
function row(r) {
  const k = blocks.push(r) - 1, rest = r.items.length - (r.items.length > FEW + 3 ? FEW : r.items.length), n = new Set(r.items.map(x => x.id)).size, t1 = time(r.first), t2 = time(r.last);
  const sum = new Map(); if (rest) for (const x of r.items) for (const l of x.labels) sum.set(l, (sum.get(l) || 0) + 1);
  return `<div class="hi-row"><div class="hi-who"><b>${esc(r.who)}</b><span class="muted">${t1}${t2 !== t1 ? "–" + t2 : ""} · ${plural(r.items.length, "změna", "změny", "změn")}${n > 1 && n < r.items.length ? ` u ${n} stromů` : ""}</span>${r.why ? `<span class="muted">${esc(r.why)}</span>` : ""}${r.by ? `<span class="muted">přidal/a ${esc(r.by)}</span>` : ""}</div>
    <div>${rest ? `<div class="muted hi-sum">${[...sum].sort((a, b) => b[1] - a[1]).map(([l, c]) => `${esc(l)} ${c}×`).join(" · ")}</div>` : ""}<ul>${r.items.slice(0, r.items.length - rest).map(item).join("")}</ul>${rest ? `<button class="btn sm" data-more="${k}">dalších ${rest}</button>` : ""}</div></div>`;
}

function renderHistory() {
  loadSends().catch(e => console.warn("deník balíčků", e));
  const recs = [...app.trees.map(t => t.rec), ...app.orchards], who = new Map(), labels = new Set();
  changeLog(recs, (r, c) => { who.set(c.who, 1); labels.add(c.label); return false; }, sends);
  const cs = (a, b) => a.localeCompare(b, "cs"), opts = (a, v) => a.map(x => `<option${x === v ? " selected" : ""}>${esc(x)}</option>`).join("");
  $("histWrap").innerHTML = `<div class="check hist"><div class="hi-top"><h2>Historie katalogu</h2><button class="btn" id="hiClose">✕ Zavřít</button></div>
    <div class="hi-bar"><label>Kdo <select id="hiWho"><option value="">všichni</option>${opts([...who.keys()].sort((a, b) => (a === AUTO) - (b === AUTO) || cs(a, b)), F.who)}</select></label>
      <label>Co <select id="hiLabel"><option value="">všechny změny</option>${opts([...labels].sort(cs), F.label)}</select></label>
      <input id="hiQ" type="search" placeholder="inv. č. nebo název stromu" value="${esc(F.q)}"></div>
    <p class="muted" style="font-size:12.5px;margin:6px 0 0">Změny stromů a výsadeb. Šipka ukazuje původní a novou hodnotu; zapisuje se od verze s touto historií, u starších změn je jen nová hodnota, a pokud se od té doby znovu změnila, jen druh změny. Smazané záznamy tu nejsou, s nimi zmizela i jejich historie. 📱 = změna si vyžádala nový balíček pro telefony, čas je jeho odeslání.</p><div id="hiList"></div></div>`;
  $("hiClose").onclick = () => app.hooks.showTab("vMap");
  const re = () => { days = DAYS; list(recs); };
  $("hiWho").onchange = e => { F.who = e.target.value; re(); }; $("hiLabel").onchange = e => { F.label = e.target.value; re(); };
  $("hiQ").oninput = e => { F.q = e.target.value; re(); };
  list(recs);
}
function list(recs) {
  const q = norm(F.q), num = /^\d+$/.test(q);
  // číslo = přesné inv. č., jinak část názvu
  const hit = q ? new Set(recs.filter(r => num ? String(r.inv ?? "").trim() === q : [r.short, r.subname, r.type === "orchard" ? r.name : ""].some(x => norm(x).includes(q))).map(r => r.id)) : null;
  const D = changeLog(recs, (r, c) => (!hit || hit.has(r.id)) && (!F.who || c.who === F.who) && (!F.label || c.label === F.label), sends), el = $("hiList");
  blocks = [];
  el.innerHTML = (D.slice(0, days).map(d => `<h3>${dayTxt(d.day)}</h3>${d.rows.map(row).join("")}`).join("") || `<p class="muted">Žádné změny neodpovídají výběru.</p>`)
    + (D.length > days ? `<p><button class="btn" id="hiOlder">Starší změny (${plural(D.length - days, "den", "dny", "dnů")})</button></p>` : "");
  $("hiOlder")?.addEventListener("click", () => { days += DAYS; list(recs); });
}
export function initHistory() {
  app.hooks.renderHistory = renderHistory;
  $("histWrap").addEventListener("click", e => {
    const a = e.target.closest("[data-id],[data-orch],[data-more]"); if (!a) return;
    if (a.dataset.id) app.hooks.select(a.dataset.id, { fly: false });
    else if (a.dataset.orch) { app.orch = a.dataset.orch; app.hooks.showTab("vOrch"); }
    else { // další část bloku
      const ul = a.previousElementSibling, items = blocks[+a.dataset.more].items, from = ul.children.length;
      ul.insertAdjacentHTML("beforeend", items.slice(from, from + MORE).map(item).join(""));
      const left = items.length - ul.children.length; if (left) a.textContent = `dalších ${left}`; else a.remove();
    }
  });
}
