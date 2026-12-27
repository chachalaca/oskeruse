// Měření plodů z fotky krok za krokem: 1 měřítko → 2 plody → 3 obrysy → 4 osy → 5 výsledek. V každém kroku program navrhne řešení
// a člověk ho v obrázku opraví; hodnoty se vždy dopočítají, nikde se nepíšou. K pozorování jdou jen rozměry jednotlivých
// plodů (auto, viz fruitObs v model.js) s příznakem man = prošlo ruční kontrolou; úplná oprava (měřítko, plody i vynechané, obrysy, osy) se
// ukládá zvlášť jako trénovací data do mereni/ (core/fruit-training.js) a při dalším otevření fotky se z nich pokračuje.
import { app, esc, toast, confirmBox } from "./util.js";
import { live, fruitObsFrom } from "../core/model.js";
import { derivedId } from "../core/field.js";
import { autoSummary } from "../core/fruit.js";
import { findScale, ratioAt, prepare, detect, trace, outlineSize, pullTo, orient, judge, axisAt, profile, autoOf, VERSION } from "../core/fruit-measure.js";
import { findCoin, COINS } from "../core/coin-model.js";
import { trainingDoc, fromTraining, trainFile, TRAIN_DIR, WHY } from "../core/fruit-training.js";
import { photoURL } from "./photos.js";
import { rgbOf, sha1Of, dimsOf, arrow, axisOf, axisNote } from "./measure.js";

const STEPS = ["Měřítko", "Plody", "Obrysy", "Osy", "Výsledek"], n1 = v => v.toFixed(1).replace(".", ","), n2 = v => v.toFixed(2).replace(".", ",");
const HELP = [
  "Modrá úsečka má ležet na pravítku a její dílky mají sedět na ryskách. Přetáhněte konce na dvě značky a napište, jak daleko jsou od sebe. Když na fotce místo pravítka leží česká mince, vyberte její hodnotu.",
  "Každý měřený plod má mít kroužek vepsaný: celý uvnitř plodu, co největší, u protáhlého plodu přes jeho užší rozměr a uprostřed. Nemá přesahovat na pozadí ani na sousední plod; konce protáhlého plodu si obkreslení najde samo. Kliknutím do fotky plod přidáte, ✕ ho vynechá a zeptá se na důvod. Kroužek jde posunout a tečkou na kraji zvětšit.",
  "Čára má vést po okraji plodu, bez stopky a stínu. Kde nesedí, klikněte na správné místo okraje a čára se k němu přitáhne; bod, na který jste klikli, už další kliknutí neposune. Čáru jde také chytit a přetáhnout.",
  "Osa vede od stopky ke kalichu. Přetažením konce ji otočíte. Plná modrá tečka patří ke stopce, druhá ke kalichu; když jsou naopak, přetáhněte je nebo použijte Prohodit konce.",
  "Zkontrolujte výsledek a uložte ho. Když některý plod nesedí, klikněte na něj a opravte ho."];

// pending = fotka z telefonu, která v katalogu ještě není: { id, file, blob, title, train (dřívější oprava), save(auto, trénovací data) → true, když se uložilo }
// fresh = právě nahraná fotka: { label, onClose(uloženo) }; otevře se na výsledku, nebo na prvním kroku, kde program potřebuje pomoct
export async function openMeasureTool(treeId, photoId, onDone, pending = null, fresh = null) {
  const t = app.byId[treeId], p = pending ? { id: pending.id, file: pending.file } : live(t?.rec.photos).find(x => x.id === photoId); if (!p || app.readOnly) return;
  let img, url, sha1 = null, saved = null; try { [img, url] = pending ? [await rgbOf(pending.blob), URL.createObjectURL(pending.blob)] : await Promise.all([app.repo.photoFile(p.file).then(rgbOf), photoURL(p.file)]); } catch (e) { toast("Fotku se nepodařilo načíst.", "err"); return fresh?.onClose(false); }
  sha1 = await sha1Of(pending ? pending.blob : await app.repo.photoFile(p.file)); // jen pro pozdější dohledání fotky
  const old = pending ? null : live(t.rec.fruitObs).find(o => o.photo === p.id && (o.auto || o.width != null || o.length != null)), { W, H } = img;
  try { saved = fromTraining(JSON.parse(pending ? pending.train : await (await app.repo.readFile(TRAIN_DIR, trainFile(p.id))).text()), p.id, W, H); } catch (e) {} // předchozí ruční oprava
  // stav: px = bodů fotky na mm; F = plody { id, x, y, r (body; kroužek vepsaný do plodu), off (vynechaný), own (přidaný ručně), line, stalk, lineEd, deg, degEd,
  // pro trénovací data: why = proč je vynechaný, p0 = návrh programu, line0 = obrys před opravou, pins = body obrysu určené kliknutím, sawL / sawA = obrys / osu člověk viděl nebo potvrdil }
  // sc = nalezené pravítko (měřítko se podél něj může měnit), coin = nalezená mince { x, y, a, b, line, tilted, kc (hodnota, kterou vybral člověk) }
  let S = { seg: null, mm: 50, scaleSrc: null, sc: null, coin: null, F: [], fEd: false, autoPx: null, complete: false }, step = 0, cur = 0, seq = 1, dirty = false, prep = null, fine = false, known = null; // known = měřítko, pro které platí nalezené plody
  const undo = [], px = () => Math.hypot(S.seg[1][0] - S.seg[0][0], S.seg[1][1] - S.seg[0][1]) / S.mm;
  const snap = () => { undo.push(JSON.stringify({ S, cur, step, known })); if (undo.length > 60) undo.shift(); dirty = true; };
  const kAt = f => ratioAt(S.sc, f.x, f.y); // na šikmé fotce má každý plod trochu jiné měřítko
  const act = () => S.F.filter(f => !f.off), P = () => prep || (prep = prepare(img, px() < 4 ? 1 : px() < 6 ? 2 : 3));

  /* ---------- okno ---------- */
  const wrap = document.createElement("div"); wrap.className = "modal-bg mt-bg"; if (document.querySelector(".lb.on")) wrap.style.zIndex = 4600;
  wrap.innerHTML = `<div class="modal mt" role="dialog" aria-modal="true" aria-label="Měření plodů z fotky">
    <div class="mhead"><h3>Měření plodů · ${esc(pending ? pending.title : `${t.invLbl} ${t.short}`)}${fresh?.label ? ` <span class="muted">(${esc(fresh.label)})</span>` : ""}</h3><button class="btn" data-mt="close" title="Zavřít (Esc)">✕</button></div>
    <div class="mt-steps">${STEPS.map((s, i) => `<button data-step="${i}"><i>${i + 1}</i>${s}</button>`).join("")}</div>
    <div class="mt-body"><div class="mt-stage"><svg id="mtSvg" preserveAspectRatio="xMidYMid meet"><image href="${url}" width="${W}" height="${H}"/><g id="mtG"></g></svg>
      <div class="mt-zoom"><button class="btn sm" data-mt="in" title="Přiblížit (kolečko myši)">+</button><button class="btn sm" data-mt="out" title="Oddálit">−</button><button class="btn sm" data-mt="fit">celá fotka</button></div></div>
      <div class="mt-side" id="mtSide"></div></div>
    <div class="mfoot"><button class="btn left" data-mt="undo" title="Ctrl/Cmd + Z">↶ Zpět o změnu</button><button class="btn" data-mt="prev">‹ Předchozí</button><button class="btn" data-mt="rest" hidden></button><button class="btn primary" data-mt="next"></button></div></div>`;
  document.body.appendChild(wrap);
  const $q = s => wrap.querySelector(s), svg = $q("#mtSvg"), G = $q("#mtG"), side = $q("#mtSide"), bt = k => $q(`[data-mt="${k}"]`);
  const close = (ok = false) => { wrap.remove(); fresh?.onClose(ok); if (pending) URL.revokeObjectURL(url); document.removeEventListener("keydown", key, true); window.removeEventListener("resize", draw); };
  const askClose = async () => { if (!dirty || await confirmBox("Zavřít měření bez uložení? Opravy se ztratí.", "Zavřít", true)) close(); };

  /* ---------- pohled ---------- */
  let vb = { x: 0, y: 0, w: W, h: H };
  const unit = () => 1 / (svg.getScreenCTM()?.a || 1), pt = e => { const m = svg.getScreenCTM().inverse(); return [e.clientX * m.a + m.e, e.clientY * m.d + m.f]; };
  const setVb = () => svg.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
  const fit = (x = 0, y = 0, w = W, h = H) => { vb = { x, y, w, h }; setVb(); draw(); };
  const zoom = (k, c = [vb.x + vb.w / 2, vb.y + vb.h / 2]) => { const w = Math.max(60, Math.min(W * 1.5, vb.w * k)), q = w / vb.w; vb = { x: c[0] - (c[0] - vb.x) * q, y: c[1] - (c[1] - vb.y) * q, w, h: vb.h * q }; setVb(); draw(); };
  const focus = f => { const r = f.r * 1.75; fit(f.x - r, f.y - r, 2 * r, 2 * r); };

  /* ---------- návrhy programu ---------- */
  function guessScale() {
    const s = findScale(img); S.sc = S.coin = null;
    if (s) { const D = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]), L = Math.max(10, Math.min(100, Math.floor(D / s.px / 10) * 10)), q = t => [s.c[0] + s.u[0] * t * s.px, s.c[1] + s.u[1] * t * s.px];
      S.seg = [q(-L / 2), q(L / 2)]; if (S.seg[0][0] > S.seg[1][0] + 1) S.seg.reverse(); S.mm = L; S.scaleSrc = "auto"; S.autoPx = Math.round(s.px * 1000) / 1000; S.sc = { px: s.px, a: s.a, b: s.b, c: s.c, u: s.u, slope: s.slope, bent: s.bent }; return; }
    S.seg = [[W * .3, H * .7], [W * .7, H * .7]]; S.mm = 50; S.scaleSrc = null;
    const c = findCoin(img, prepare(img, 3).wb); if (c) { S.coin = { x: c.x, y: c.y, a: c.a, b: c.b, t: c.t, line: c.line, tilted: c.tilted, kc: null }; coinSeg(); }
  }
  // úsečka přes největší průměr mince; platí, až když člověk vybere hodnotu
  const coinSeg = () => { const { x, y, a, t } = S.coin, c = Math.cos(t) * a, s = Math.sin(t) * a; S.seg = [[x - c, y - s], [x + c, y + s]]; S.sc = null; };
  function guessFruits() { // jen dokud do plodů nikdo nezasáhl
    if (S.fEd || known === px()) return; known = px();
    let F = detect(img, px(), P().k, P()).fruits; if (S.coin) F = F.filter(f => Math.hypot(f.x - S.coin.x, f.y - S.coin.y) > S.coin.b); if (F.length <= 24) judge(img, F); // u velké hromady by posuzování trvalo dlouho
    S.F = F.map(f => { const c = { x: f.x, y: f.y, r: Math.round(f.r * px() * 10) / 10 }; return { id: seq++, ...c, p0: c, ...(f.skip ? { off: true, why: f.skip, skip: f.skip } : {}) }; });
  }
  function guessLines() { // i vynechané plody se obkreslí, aby je šlo vrátit; ručně upravený obrys zůstává
    if (!act().some(f => !f.line)) return;
    const T = trace(P(), px(), S.F); S.F.forEach((f, i) => { if (f.line) return; f.line = T[i].P.map(q => q.map(v => v * P().k)); f.stalk = T[i].st && T[i].st.map(v => v * P().k); });
  }
  const guessAxis = f => { orient(img, [f]); f.deg = f.dir; f.degEd = f.sawA = false; }, unsure = f => !!f.unsure && !f.degEd && !f.sawA;
  const prepAxes = () => act().forEach(f => { if (f.deg == null || !f.degEd && !f.sawA && !f.keep) guessAxis(f); });
  const stale = f => { f.line = null; f.deg = null; f.keep = f.lineEd = f.degEd = f.sawL = f.sawA = false; delete f.line0; delete f.pins; };
  const fruitsChanged = () => S.F.forEach(f => { if (!f.lineEd && !f.keep) { f.line = null; f.sawL = f.sawA = false; } });
  const result = () => { const F = act().map(f => { const z = outlineSize(f.line), k = kAt(z), q = px() * k; return { line: f.line, k, axis: axisAt(f.line, f.deg), min: z.min / q, max: z.max / q, x: Math.round(z.x), y: Math.round(z.y) }; });
    return { ...autoOf({ px: px(), fruits: F }), man: true }; };

  /* ---------- kreslení ---------- */
  const pts = P => P.map(q => q[0].toFixed(1) + "," + q[1].toFixed(1)).join(" "), dot = (x, y, h, c = "") => { const u = unit(); return `<circle class="mt-h ${c}" data-h="${h}" cx="${x}" cy="${y}" r="${7 * u}"/>`; };
  const lineEl = (a, b, c, w = 2) => `<line class="${c}" x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" style="stroke-width:${w}px"/>`;
  function ruler() {
    const [a, b] = S.seg, u = unit(), L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n = [d[1], -d[0]], g = px() / u; let o = "";
    for (let m = 0; m <= S.mm; m++) { const l = m % 10 === 0 ? 16 : m % 5 === 0 ? 11 : 7; if (g * (m % 10 === 0 ? 10 : m % 5 === 0 ? 5 : 1) < 4) continue; const q = [a[0] + d[0] * m * px(), a[1] + d[1] * m * px()]; o += lineEl(q, [q[0] + n[0] * l * u, q[1] + n[1] * l * u], "mt-tick", m % 10 ? 1 : 1.6); }
    return `${lineEl(a, b, "mt-grab", 18).replace("<line", '<line data-h="seg"')}${lineEl(a, b, "mt-seg", 2.5)}${o}${dot(...a, "a0")}${dot(...b, "a1")}`;
  }
  // příčky osy: největší šířka a šířky ve čtvrtinách délky
  function axisEl(f) {
    const A = axisAt(f.line, f.deg), m = profile(f.line, A), [s, k] = [A.stalk, A.calyx], L = m.length, d = [(k[0] - s[0]) / L, (k[1] - s[1]) / L], at = (x, y) => [s[0] + d[0] * y * L - d[1] * -x * L, s[1] + d[1] * y * L + d[0] * -x * L];
    const bar = (y, c) => { const [a, b] = m.chord(y); return lineEl(at(a, y), at(b, y), c, 1.6); }; let wide = .5, w = 0; for (let y = .05; y < .96; y += .01) { const [a, b] = m.chord(y); if (b - a > w) { w = b - a; wide = y; } }
    return `${lineEl(s, k, "mt-axis", 2.5)}${bar(.25, "mt-q") + bar(.75, "mt-q") + bar(wide, "mt-wide") + dot(...s, "ax0", "top") + dot(...k, "ax1")}`;
  }
  function draw() {
    if (!wrap.isConnected || !S.seg) return; const u = unit(), F = S.F, f = act()[cur]; let o = "";
    if (step === 0) o = (S.coin ? `<polygon class="mt-l on" points="${pts(S.coin.line)}"/>` : "") + (S.coin && !S.scaleSrc ? "" : ruler());
    if (step === 1) o = F.map(f => `<circle class="mt-c${f.off ? " off" : ""}" data-h="m${f.id}" cx="${f.x}" cy="${f.y}" r="${f.r}"/>${f.off ? "" : dot(f.x + f.r, f.y, "s" + f.id)}
      <g class="mt-x${f.off ? " add" : ""}" data-h="x${f.id}" transform="translate(${f.x + f.r * .72},${f.y - f.r * .72}) scale(${u})"><circle r="10"/><text y="4.5">${f.off ? "+" : "✕"}</text></g>${f.off ? `<text class="mt-n" x="${f.x}" y="${f.y + 5 * u}" style="font-size:${14 * u}px">${F.filter(g => g.off).indexOf(f) + 1}</text>` : ""}`).join("");
    if (step === 2) o = act().map((g, i) => `<polygon class="mt-l${g === f ? " on" : ""}" ${g === f ? "" : `data-h="g${i}"`} points="${pts(g.line)}"/>`).join("") + (f ? `<polygon class="mt-grab" data-h="o" style="stroke-width:16px" points="${pts(f.line)}"/>${f.line.filter((_, i) => i % 9 === 0).map(q => `<circle class="mt-d" cx="${q[0]}" cy="${q[1]}" r="${3 * u}"/>`).join("")}${(f.pins || []).map(i => `<circle class="mt-p" cx="${f.line[i][0]}" cy="${f.line[i][1]}" r="${5 * u}"/>`).join("")}` : "");
    if (step === 3) o = act().map((g, i) => `<polygon class="mt-l${g === f ? " on" : ""}" ${g === f ? "" : `data-h="g${i}"`} points="${pts(g.line)}"/>`).join("") + (f ? axisEl(f) : "");
    if (step === 4) o = act().map((g, i) => { const z = outlineSize(g.line); return `<polygon class="mt-l on fill" data-h="g${i}" points="${pts(g.line)}"/>${arrow(axisOf(g.line, g.deg, unsure(g)))}<text class="mt-n" x="${z.x}" y="${z.y}" style="font-size:${16 * u}px">${i + 1}</text>`; }).join("");
    G.innerHTML = o; svg.classList.toggle("pull", step === 2);
    if (step === 3 && f) live4(f);
  }
  const fruitDims = f => { const m = profile(f.line, axisAt(f.line, f.deg)), q = v => v / px() / kAt(outlineSize(f.line)) / 10; return { len: q(m.length), w: q(m.width), taper: m.wStalk / m.wCalyx }; };
  const live4 = f => { const e = side.querySelector("#mtLive"); if (e) { const d = fruitDims(f); e.innerHTML = `délka <b>${n2(d.len)} cm</b><br>šířka <b>${n2(d.w)} cm</b><br>protažení <b>${n2(d.len / d.w)}</b> · zúžení <b>${n2(d.taper)}</b>`; } };
  // seznam plodů s náhledy (kroky Obrysy a Osy): výřez fotky se počítá jednou, obrys a osa se kreslí přes něj
  const thumbs = new Map(), cut = f => { const R = f.r * 1.7; return [f.x - R, f.y - R, 2 * R]; };
  function thumb(f) {
    const k = [f.x, f.y, f.r].map(Math.round).join(), N = 96; if (thumbs.has(k)) return thumbs.get(k);
    const c = document.createElement("canvas"), g = c.getContext("2d"), D = g.createImageData(c.width = N, c.height = N), [x0, y0, w] = cut(f), q = w / N, m = Math.max(1, Math.min(4, Math.round(q)));
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let r = 0, gr = 0, b = 0, n = 0;
      for (let v = 0; v < m; v++) for (let u = 0; u < m; u++) { const X = Math.floor(x0 + (x + (u + .5) / m) * q), Y = Math.floor(y0 + (y + (v + .5) / m) * q); if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const i = (Y * W + X) * 3; r += img.d[i]; gr += img.d[i + 1]; b += img.d[i + 2]; n++; }
      if (n) { const o = (y * N + x) * 4; D.data[o] = r / n; D.data[o + 1] = gr / n; D.data[o + 2] = b / n; D.data[o + 3] = 255; } }
    g.putImageData(D, 0, 0); const s = c.toDataURL("image/jpeg", .85); thumbs.set(k, s); return s;
  }
  const listEl = A => `<div class="mt-list" role="group" aria-label="Plody">${A.map((f, i) => { const [x, y, w] = cut(f), ed = step === 2 ? f.lineEd : f.degEd, seen = step === 2 ? f.sawL : f.sawA, a = step === 3 && f.deg != null ? axisAt(f.line, f.deg) : null, un = step === 3 && unsure(f), st = ed ? "upraveno" : seen ? "prohlédnuto" : un ? "nejistý směr" : "ještě neprohlédnuto";
    return `<button data-pick="${i}" class="${i === cur ? "on" : ""}" aria-pressed="${i === cur}" title="Plod ${i + 1}: ${st}"><svg viewBox="${x} ${y} ${w} ${w}"><image href="${thumb(f)}" x="${x}" y="${y}" width="${w}" height="${w}"/><polygon points="${pts(f.line)}"/>${a ? `<line x1="${a.stalk[0]}" y1="${a.stalk[1]}" x2="${a.calyx[0]}" y2="${a.calyx[1]}"/><circle cx="${a.stalk[0]}" cy="${a.stalk[1]}" r="${w * .045}"/>` : ""}</svg><b>${i + 1}</b>${ed || seen || un ? `<i>${ed ? "✎" : seen ? "✓" : "?"}</i>` : ""}</button>`; }).join("")}</div>
    <p class="muted mt-key">✓ prohlédnuto · ✎ upraveno${step === 3 ? " · ? nejistý směr" : ""}</p>`;
  function panel() {
    const A = act(), f = A[cur], who = `<div class="mt-who"><b>Plod ${cur + 1} z ${A.length}</b>${(step === 2 ? f?.lineEd : f?.degEd) ? ` <span class="muted">upraveno</span>` : ""}</div>`;
    let h = `<p>${HELP[step]}</p>`;
    if (step === 0) h += `${S.scaleSrc === null ? `<p class="mt-warn">${S.coin ? "Pravítko jsem nenašel, ale na fotce je mince. Která to je?" : "Pravítko jsem nenašel. Přetáhněte konce úsečky na dvě značky se známou vzdáleností."}</p>` : S.scaleSrc === "auto" ? `<p class="ok">✓ Měřítko nalezené podle rysek.</p>${S.sc?.bent > .02 ? `<p class="mt-warn">Metr není rovný, měřítko se po jeho délce mění. Přetáhněte úsečku na rovný úsek co nejblíž u plodů.</p>` : ""}` : S.scaleSrc === "coin" ? `<p class="ok">✓ Měřítko podle mince ${S.coin.kc} Kč.</p>` : S.scaleSrc === "saved" ? `<p class="ok">✓ Měřítko z uloženého měření.</p><p class="muted">Úsečka proto neleží na pravítku. Pro kontrolu ji na něj přetáhněte za čáru.</p>` : ""}
      ${S.coin ? `<div class="mt-b" role="group" aria-label="Hodnota mince">${Object.keys(COINS).map(k => `<button class="btn sm${S.coin.kc === +k ? " primary" : ""}" data-coin="${k}" aria-pressed="${S.coin.kc === +k}">${k} Kč</button>`).join("")}</div>${S.coin.tilted ? `<p class="mt-warn">Mince neleží k fotoaparátu rovně, výsledek může být méně přesný.</p>` : ""}` : ""}${S.coin && !S.scaleSrc ? `<div class="mt-b" style="margin-top:8px"><button class="btn sm" data-do="nocoin">Není to mince</button></div>` : `<label style="margin-top:8px">Vzdálenost konců <span><input id="mtMm" inputmode="decimal" value="${String(S.mm).replace(".", ",")}"> mm</span></label>`}`;
    if (step === 1) h += `<p><b>${A.length}</b> ${A.length === 1 ? "plod" : A.length > 1 && A.length < 5 ? "plody" : "plodů"} k měření${S.F.length > A.length ? ` · ${S.F.length - A.length} vynecháno` : ""}</p>${!S.F.length ? `<p class="mt-warn">Žádný plod jsem nenašel, přidejte je kliknutím.</p>` : ""}${S.F.some(f => f.off && f.skip) ? `<p class="muted">Některé plody vynechal program sám. Zpátky je vrátíte značkou +.</p>` : ""}${S.F.filter(f => f.off).map((f, i) => `<label>Vynechaný ${i + 1} <select data-why="${f.id}">${Object.entries(WHY).map(([v, l]) => `<option value="${v}"${f.why === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>${f.why === "other" ? `<label><input class="mt-note" data-whynote="${f.id}" maxlength="120" placeholder="jaký důvod? (nepovinné)" value="${esc(f.whyNote || "")}"></label>` : ""}`).join("")}
      <label class="of-chk" title="Pomůže při budoucím učení rozpoznávání: neoznačená místa se pak berou jako pozadí"><input type="checkbox" id="mtAll"${S.complete ? " checked" : ""}> označené jsou všechny plody na fotce (i vynechané)</label><button class="btn sm" data-do="refind">Najít znovu</button>`;
    if (step === 2) h += `${who}<label class="of-chk"><input type="checkbox" id="mtFine"${fine ? " checked" : ""}> jemná úprava (kratší úsek)</label><div class="mt-b"><button class="btn sm" data-do="reline">Obkreslit znovu</button><button class="btn sm" data-do="drop">Vynechat plod</button></div>${listEl(A)}`;
    if (step === 3) h += `${who}${f?.unsure && !f.degEd ? `<p class="mt-warn">Směr ke stopce je tady nejistý. Je plná tečka opravdu u stopky?</p>` : ""}<p id="mtLive"></p><div class="mt-b"><button class="btn sm" data-do="flip">Prohodit konce</button><button class="btn sm" data-do="turn">Otočit o 90°</button><button class="btn sm" data-do="reaxis">Odhadnout znovu</button><button class="btn sm" data-do="drop">Vynechat plod</button></div>${listEl(A)}`;
    if (step === 4 && saved) h += `<p class="ok">✓ Načtena předchozí ruční oprava. Změní se jen to, co upravíte; ostatní plody zůstanou, jak jsou.</p>`;
    if (step === 4 && fresh && !dirty) h += `<p class="ok">✓ Plody jsou změřené. Když obrysy a osy sedí, stačí rozměry uložit.</p>`;
    if (step === 4) { const s = autoSummary(result()), sd = x => x.sd != null ? ` <span class="muted">± ${n2(x.sd)}</span>` : "", o = old && autoSummary(old.auto), ow = o ? o.w.m : old?.width, ol = o ? o.len.m : old?.length;
      h += `<p class="mt-sum"><b>${n1(s.w.m)} × ${n1(s.len.m)} cm</b><br>tvar ${s.shape}</p><table class="mt-t"><tr><th></th><th>délka</th><th>šířka</th><th>protaž.</th><th>zúžení</th></tr>
        ${s.fruits.map((f, i) => `<tr data-go="${i}"><td>${i + 1}</td><td>${n2(f.len / 10)}</td><td>${n2(f.w / 10)}</td><td>${n2(f.len / f.w)}</td><td>${n2(f.ws / f.wc)}</td></tr>`).join("")}
        <tr class="avg"><td>⌀</td><td>${n2(s.len.m)}${sd(s.len)}</td><td>${n2(s.w.m)}${sd(s.w)}</td><td>${n2(s.elong.m)}</td><td>${n2(s.taper.m)}</td></tr></table>${axisNote(A.map(f => axisOf(f.line, f.deg, unsure(f))))}
        ${old ? `<p class="mt-warn">Nahradí dosavadní rozměry z této fotky: ${ow != null ? n1(ow) : "?"} × ${ol != null ? n1(ol) : "?"} cm (${o ? o.n : old.sizeN || 1} pl.).</p>` : ""}`; }
    const top = side.scrollTop; side.innerHTML = h; side.scrollTop = top;
    const on = side.querySelector(".mt-list .on"); if (on) { const a = on.getBoundingClientRect(), b = side.getBoundingClientRect(); if (a.bottom > b.bottom) side.scrollTop += a.bottom - b.bottom + 8; else if (a.top < b.top) side.scrollTop -= b.top - a.top + 8; }
    wrap.querySelectorAll("[data-step]").forEach((b, i) => { b.classList.toggle("on", i === step); b.disabled = (i > step + 1 && !A.every(f => f.line && f.deg != null)) || (i > 0 && !S.scaleSrc) || (i > 1 && !A.length); });
    bt("undo").disabled = !undo.length; bt("prev").disabled = step === 0;
    const one = step === 2 || step === 3, lastF = cur >= A.length - 1;
    bt("next").textContent = step === 4 ? "Uložit rozměry" : one && !lastF ? "Další plod ›" : "Pokračovat ›"; bt("next").disabled = (step === 0 && !S.scaleSrc) || (step > 0 && !A.length);
    bt("rest").hidden = !one || lastF; bt("rest").textContent = step === 2 ? "Ostatní obrysy sedí" : "Ostatní osy sedí";
  }
  const show = () => { cur = Math.max(0, Math.min(cur, act().length - 1)); panel(); draw(); };
  const view = () => { cur = Math.max(0, Math.min(cur, act().length - 1)); const f = act()[cur], one = (step === 2 || step === 3) && f; if (one) f[step === 2 ? "sawL" : "sawA"] = true; show(); if (one) focus(f); else fit(); };
  function go(n, at = 0) {
    if (n > 0 && !S.scaleSrc) return; if (n >= 1) guessFruits(); if (n > 1 && !act().length) n = 1; if (n >= 2) guessLines(); if (n >= 3) prepAxes();
    step = n; cur = at; view();
  }

  /* ---------- vynechání plodu: vždy s důvodem ---------- */
  let menu = null; const closeMenu = () => { menu?.remove(); menu = null; };
  function askWhy(f, x, y) {
    closeMenu(); menu = document.createElement("div"); menu.className = "mt-menu"; menu.setAttribute("role", "menu");
    menu.innerHTML = `<b>Proč plod vynechat?</b>${Object.entries(WHY).map(([k, l]) => `<button role="menuitem" data-w="${k}">${l}</button>`).join("")}${f.own ? `<button role="menuitem" class="own" data-w="">jen smazat přidaný kroužek</button>` : ""}`;
    const box = wrap.firstElementChild, b = box.getBoundingClientRect(); box.appendChild(menu);
    menu.style.left = Math.max(8, Math.min(b.width - menu.offsetWidth - 8, x - b.left + 6)) + "px"; menu.style.top = Math.max(8, Math.min(b.height - menu.offsetHeight - 8, y - b.top + 6)) + "px";
    menu.addEventListener("click", e => { const w = e.target.closest("[data-w]")?.dataset.w; if (w == null) return; closeMenu(); snap(); S.fEd = true;
      if (w) { f.off = true; f.why = w; f.whyNote = null; } else S.F.splice(S.F.indexOf(f), 1);
      fruitsChanged(); if (step === 1) { show(); if (w === "other") side.querySelector(`[data-whynote="${f.id}"]`)?.focus(); return; }
      if (!act().length) return go(1); guessLines(); if (step === 3) prepAxes(); cur = Math.min(cur, act().length - 1); view(); });
    menu.querySelector("button").focus();
  }
  wrap.addEventListener("pointerdown", e => { if (menu && !menu.contains(e.target)) closeMenu(); }, true);

  /* ---------- myš a dotyk ---------- */
  let D = null; const byId = id => S.F.find(f => f.id === id);
  svg.addEventListener("pointerdown", e => {
    if (e.button) return; e.preventDefault(); wrap.querySelector("input:focus")?.blur(); svg.setPointerCapture(e.pointerId);
    const h = e.target.closest("[data-h]")?.dataset.h || "", a = pt(e); D = { h, a, sx: e.clientX, sy: e.clientY, moved: false, vb: { ...vb }, base: JSON.parse(JSON.stringify(S)) };
    if (h === "o") { const L = act()[cur].line; let i = 0, m = 1e9; L.forEach((q, j) => { const d = Math.hypot(q[0] - a[0], q[1] - a[1]); if (d < m) { m = d; i = j; } }); D.i = i; }
  });
  svg.addEventListener("pointermove", e => {
    if (!D) return; if (!D.moved) { if (Math.hypot(e.clientX - D.sx, e.clientY - D.sy) < 4) return; D.moved = true; if (D.h && !/^[xg]/.test(D.h)) snap(); }
    const h = D.h;
    if (!h || /^[xg]/.test(h)) { const u = unit(); vb = { ...D.vb, x: D.vb.x - (e.clientX - D.sx) * u, y: D.vb.y - (e.clientY - D.sy) * u }; setVb(); return; }
    const q = pt(e), dx = q[0] - D.a[0], dy = q[1] - D.a[1];
    if (h === "a0" || h === "a1") { const i = +h[1], o = S.seg[1 - i], c = [Math.max(0, Math.min(W, D.base.seg[i][0] + dx)), Math.max(0, Math.min(H, D.base.seg[i][1] + dy))]; if (Math.hypot(c[0] - o[0], c[1] - o[1]) > 20) { S.seg[i] = c; byHand(); } }
    else if (h === "seg") S.seg = D.base.seg.map(c => [c[0] + dx, c[1] + dy]);
    else if (h[0] === "m" || h[0] === "s") { const f = byId(+h.slice(1)), b = D.base.F.find(x => x.id === f.id); if (h[0] === "m") { f.x = b.x + dx; f.y = b.y + dy; } else f.r = Math.max(8, Math.hypot(q[0] - f.x, q[1] - f.y)); }
    else if (h === "o") { const f = act()[cur], L = D.base.F.find(x => x.id === f.id).line, n = L.length, s = (fine ? 3 : 8) * n / 180; f.line = L.map((c, j) => { let k = Math.abs(j - D.i); k = Math.min(k, n - k); const w = Math.exp(-((k / s) ** 2)); return [c[0] + dx * w, c[1] + dy * w]; }); if (f.pins) f.pins = f.pins.filter(i => { const k = Math.abs(i - D.i); return Math.min(k, n - k) > 2 * s; }); f.line0 ||= L; f.lineEd = f.sawL = true; } // tažením posunuté body už neplatí
    else if (h === "ax0" || h === "ax1") { const f = act()[cur], z = outlineSize(f.line); f.deg = Math.atan2(q[1] - z.y, q[0] - z.x) * 180 / Math.PI + (h === "ax1" ? 180 : 0); f.degEd = f.sawA = true; }
    draw();
  });
  const up = e => {
    if (!D) return; const { h, moved } = D; D = null;
    if (!moved) {
      if (step === 2 && (!h || h === "o" || h[0] === "g") && e.type === "pointerup" && act()[cur]) { // klik na správné místo okraje; dál od obrysu platí výběr jiného plodu
        const f = act()[cur], r = pullTo(f.line, f.pins || [], [f.x, f.y], f.r, pt(e), fine); if (r) { snap(); f.line0 ||= f.line; f.line = r.line; f.pins = r.pins; f.lineEd = f.sawL = true; return show(); }
      }
      if (h[0] === "x") { const f = byId(+h.slice(1)); if (f.off) { snap(); S.fEd = true; f.off = false; f.why = f.whyNote = null; fruitsChanged(); show(); } else askWhy(f, e.clientX, e.clientY); }
      else if (h[0] === "g") { const i = +h.slice(1); if (step === 4) go(2, i); else { cur = i; view(); } }
      else if (!h && step === 1 && e.type === "pointerup") { const [x, y] = pt(e); if (x > 0 && y > 0 && x < W && y < H) { const R = act().map(f => f.r).sort((a, b) => a - b); snap(); S.fEd = true; S.F.push({ id: seq++, x, y, r: R[R.length >> 1] || 12 * px(), own: true }); fruitsChanged(); show(); } }
      return;
    }
    if (h === "a0" || h === "a1") scaleSet();
    if (h[0] === "m" || h[0] === "s") { S.fEd = true; stale(byId(+h.slice(1))); fruitsChanged(); }
    if (h) show();
  };
  svg.addEventListener("pointerup", up); svg.addEventListener("pointercancel", up);
  svg.addEventListener("wheel", e => { e.preventDefault(); zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * .004), pt(e)); }, { passive: false });
  function byHand() { S.scaleSrc = "user"; S.sc = null; if (S.coin) S.coin.kc = null; }
  function scaleSet() { prep = null; fruitsChanged(); } // jiné měřítko = nové hledání plodů a obrysů; co člověk upravil, zůstane

  /* ---------- tlačítka ---------- */
  side.addEventListener("change", e => {
    if (e.target.id === "mtFine") fine = e.target.checked;
    if (e.target.id === "mtAll") { snap(); S.complete = e.target.checked; panel(); }
    if (e.target.dataset.why) { snap(); byId(+e.target.dataset.why).why = e.target.value; panel(); }
    if (e.target.dataset.whynote) { snap(); byId(+e.target.dataset.whynote).whyNote = e.target.value.trim() || null; panel(); }
    if (e.target.id === "mtMm") { const v = +e.target.value.replace(",", "."); if (v > 0 && v <= 1000 && v !== S.mm) { snap(); S.mm = v; byHand(); scaleSet(); } show(); }
  });
  side.addEventListener("click", e => {
    const kc = +e.target.closest("[data-coin]")?.dataset.coin; if (kc) { snap(); S.coin.kc = kc; coinSeg(); S.mm = COINS[kc]; S.scaleSrc = "coin"; scaleSet(); return show(); }
    const k = e.target.closest("[data-do]")?.dataset.do, row = e.target.closest("[data-go]"), pick = e.target.closest("[data-pick]"), f = act()[cur]; if (pick) { cur = +pick.dataset.pick; return view(); } if (row) return go(2, +row.dataset.go); if (!k) return; if (k === "drop") return askWhy(f, e.clientX, e.clientY); snap();
    if (k === "refind") { S.fEd = false; known = null; guessFruits(); }
    if (k === "reline") { stale(f); guessLines(); }
    if (k === "nocoin") { S.coin = null; S.seg = [[W * .3, H * .7], [W * .7, H * .7]]; S.mm = 50; }
    if (k === "flip") { f.deg = (f.deg + 180) % 360; f.degEd = f.sawA = true; }
    if (k === "turn") { f.deg = (f.deg + 90) % 360; f.degEd = f.sawA = true; }
    if (k === "reaxis") guessAxis(f);
    show();
  });
  const back = () => { const u = undo.pop(); if (!u) return; const o = JSON.parse(u), same = o.step === step && o.cur === cur; S = o.S; known = o.known; prep = null; step = o.step; cur = o.cur; if (step >= 2) guessLines(); if (step >= 2) prep = null; if (step >= 3) act().forEach(f => { if (f.deg == null) guessAxis(f); }); same ? show() : view(); };
  const next = () => { if (bt("next").disabled) return; if (step === 4) return save(); if ((step === 2 || step === 3) && cur < act().length - 1) { cur++; return view(); } go(step + 1); };
  const prev = () => { if ((step === 2 || step === 3) && cur > 0) { cur--; return view(); } if (step) go(step - 1, step === 3 ? act().length - 1 : 0); };
  wrap.addEventListener("click", e => {
    const s = e.target.closest("[data-step]"), k = e.target.closest("[data-mt]")?.dataset.mt; if (s && !s.disabled) return go(+s.dataset.step);
    ({ close: askClose, in: () => zoom(.7), out: () => zoom(1.43), fit: () => fit(), undo: back, next, prev, rest: () => { act().forEach(f => { f[step === 2 ? "sawL" : "sawA"] = true; }); go(step + 1); } })[k]?.();
  });
  function key(e) {
    if (document.body.lastElementChild !== wrap) return; const inp = e.target.closest?.("input:not([type=checkbox])");
    if (menu) { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenu(); } return; }
    if (e.key === "Escape") { e.preventDefault(); askClose(); } else if (inp) { if (e.key === "Enter") inp.blur(); }
    else if (e.key.toLowerCase() === "z" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); back(); }
    else if (e.key === "ArrowRight" && step < 4) next(); else if (e.key === "ArrowLeft") prev(); else return;
    e.stopPropagation();
  }
  async function save() {
    const b = bt("next"); b.disabled = true; const auto = result(), doc = () => { guessLines(); return trainingDoc(S, { photo: p, w: W, h: H, sha1, tree: treeId, by: app.user, at: new Date().toISOString(), detector: VERSION }); };
    if (pending) { if (!await pending.save(auto, doc())) { b.disabled = false; return; } close(); return onDone?.(); }
    const ok = await app.hooks.saveTree(treeId, r => {
      const o = live(r.fruitObs).find(x => x.id === old?.id), base = o || { date: p.date ? String(p.date).slice(0, 10) : null, author: p.author };
      const n = fruitObsFrom({ ...base, ...dimsOf(auto), photo: p.id }, o?.id || derivedId(p.id, "fm"));
      return { photos: live(r.photos).map(x => x.id === p.id ? { ...x, fm: { v: VERSION, st: "done" } } : x), fruitObs: [...live(r.fruitObs).filter(x => x.id !== n.id), n] };
    }, "Rozměry plodů uloženy.");
    if (!ok) { b.disabled = false; return; }
    try { await app.repo.writeFile(TRAIN_DIR, trainFile(p.id), new Blob([JSON.stringify(doc()) + "\n"])); }
    catch (e) { console.error(e); toast("Rozměry jsou uložené, ale podrobnosti opravy (obrysy) se uložit nepodařilo.", "err"); }
    close(true); onDone?.(); app.hooks.updateBadge?.();
  }
  document.addEventListener("keydown", key, true); window.addEventListener("resize", draw);
  side.innerHTML = `<p>Hledám pravítko nebo minci…</p>`; fit(); await new Promise(r => setTimeout(r, 30));
  if (saved) { S = saved; seq = S.F.length + 1; } else guessScale();
  const oa = !saved && old?.auto; // starší uložené měření bez podrobností: stejné plody a měřítko, obrysy se obkreslí znovu
  if (oa?.fruits?.length && oa.px) { if (S.scaleSrc !== "auto" || Math.abs(px() / oa.px - 1) > .005) { const L = Math.max(10, Math.min(100, Math.floor(W * .6 / oa.px / 10) * 10)), y = S.scaleSrc === "auto" ? S.seg[0][1] : H * .8, x = (W - L * oa.px) / 2; S.seg = [[x, y], [x + L * oa.px, y]]; S.mm = L; S.scaleSrc = "saved"; S.sc = S.coin = null; }
    S.F = oa.fruits.map(f => ({ id: seq++, x: f.x, y: f.y, r: f.min / 2 * oa.px * .95 })); S.fEd = true; }
  go(saved && act().length ? 4 : 0); // hotová oprava se otevře rovnou na výsledku
  if (fresh && !saved) { if (fresh.ok) go(4); else if (S.scaleSrc) go(1); }
}
app.hooks.measureFruits = openMeasureTool;
