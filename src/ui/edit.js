import { app, $, esc, modal, toast, confirmBox, fmt1 } from "./util.js";
import { emptyTree, parseCoords, validateTree, hav, STATUS, newId, parseHabitat, HABITAT_ABOUT, live, longName, nextFreeName } from "../core/model.js";
import { ripeOptions, parseRipe, FRUIT_PROPS, normFruit } from "../core/fruit.js";
import { readExif, processImage } from "./photos.js";

const HABITATS = ["L", "S", "E", "LV", "SE", "EL"]; // výstavek jen jako lesní (LV)
const num = v => { if (v == null || String(v).trim() === "") return null; const n = +String(v).replace(",", "."); return isNaN(n) ? null : n; };
const str = v => { const s = String(v ?? "").trim(); return s || null; };

function nextInv() {
  const n = app.trees.map(t => t.invNum).filter(v => v != null);
  return String((n.length ? Math.max(...n) : 0) + 1);
}

// focus = název pole, které se má po otevření označit (odkazy „Co doplnit“), jinak první pole
export function openTreeForm(t, preset = {}, focus = null) {
  const isNew = !t;
  const r = t ? t.rec : { ...emptyTree(), inv: nextInv(), ...preset };
  const areas = [...new Set(app.trees.map(x => x.rec.area).filter(Boolean))].sort((a, b) => a.localeCompare(b, "cs"));
  const canGone = !isNew && !(r.status || []).includes("zaniklá");
  const gpsTxt = r.lat != null ? `${r.lat}, ${r.lon}` : "";
  const m = modal(`
    <div class="mhead"><h3>${isNew ? "Nový strom" : "Upravit strom – " + esc(t.short)}</h3><button class="btn icon" data-close title="Zavřít">✕</button></div>
    <div class="mbody">
      <ul class="msgs" id="tfMsgs"></ul>
      <form class="form" id="tf" autocomplete="off">
        <label>Inventární číslo<input name="inv" value="${esc(r.inv ?? "")}"></label>
        <label>Lokalita<input name="area" list="tfAreas" value="${esc(r.area ?? "")}" placeholder="např. Bílinka"><datalist id="tfAreas">${areas.map(a => `<option value="${esc(a)}">`).join("")}</datalist></label>
        <label>Název<input name="short" value="${esc(r.short ?? "")}" placeholder="lokalita a číslo, např. Bílinka VII" required></label>
        <label>Doplňující název <span class="muted">(nepovinný)</span><input name="subname" value="${esc(r.subname || (r.cultivars || []).join(", "))}" placeholder="např. Ohnivka, matka, v zahradě u chaty"></label>
        <label>Místo (upřesnění)<input name="place" value="${esc(r.place ?? "")}"></label>
        <label class="full">GPS souřadnice
          <span class="row2"><input name="gps" value="${esc(gpsTxt)}" placeholder="50.5272475, 14.0108600 nebo odkaz z Mapy.com" style="flex:3">
          <button type="button" class="btn" id="tfPick" title="Vybrat místo v mapě">📍 v mapě</button>
          <label class="btn" title="Převzít polohu z fotky (EXIF)">📷 z fotky<input type="file" id="tfPhoto" accept="image/jpeg" hidden></label></span>
          <span class="hintline" id="tfGpsInfo"></span></label>
        <label>Přesnost GPS (± m)<input name="acc" inputmode="decimal" value="${esc(r.acc ?? "")}"></label>
        <label>Nadmořská výška (m)<input name="alt" inputmode="decimal" value="${esc(r.altText || (r.alt ?? ""))}"></label>
        <label title="${esc(HABITAT_ABOUT)}">Typ stanoviště<input name="habitat" id="tfHabIn" list="tfHab" value="${esc(r.habitat ?? "")}" placeholder="S / L / E / LV"><datalist id="tfHab">${HABITATS.map(h => `<option value="${h}" label="${esc(parseHabitat(h).label)}">`).join("")}</datalist><span class="muted" id="tfHabLbl" style="font-size:11.5px">${esc(parseHabitat(r.habitat)?.label || "S solitéra · L lesní · E ekoton · V výstavek")}</span></label>
        <label class="chk" title="Polykormon (více kmenů z jednoho kořenového systému) nebo vícekmen"><input type="checkbox" name="poly" id="tfPoly"${r.poly ?? parseHabitat(r.habitat)?.poly ? " checked" : ""}> polykormon / vícekmen</label>
        <label title="Začátek a konec zrání po třetinách měsíce (zač. / pol. / kon.)">Zrání od – do<span class="rng"><select name="ripeFrom"><option value="">—</option>${ripeOptions().map(([i, l]) => `<option value="${i}"${r.ripe?.from === i ? " selected" : ""}>${l}</option>`).join("")}</select><select name="ripeTo"><option value="">—</option>${ripeOptions().map(([i, l]) => `<option value="${i}"${(r.ripe?.to ?? r.ripe?.from) === i ? " selected" : ""}>${l}</option>`).join("")}</select></span></label>
        <label>Zrání – poznámka<input name="ripening" value="${esc(r.ripening ?? "")}" placeholder="volný text, např. pozdní, padá dlouho"></label>
        <fieldset class="fprops"><legend>Plody</legend>
          ${["shape", "seeds", "taste"].map(k => `<label>${FRUIT_PROPS[k].label}<select name="fp_${k}"><option value="">—</option>${FRUIT_PROPS[k].opts.map(o => `<option${r.fruit?.[k] === o ? " selected" : ""}>${esc(o)}</option>`).join("")}</select></label>`).join("")}
          <div class="fp-col"><span>${FRUIT_PROPS.colour.label}</span>${FRUIT_PROPS.colour.opts.map(o => `<label class="chk"><input type="checkbox" name="fp_colour" value="${esc(o)}"${(r.fruit?.colour || []).includes(o) ? " checked" : ""}> ${esc(o)}</label>`).join("")}</div>
          <label class="chk"><input type="checkbox" name="fp_nice"${r.fruit?.nice ? " checked" : ""}> ${FRUIT_PROPS.nice.label}</label>
        </fieldset>
        <label class="full">Kategorie<span class="checks">${STATUS.map(([k, l]) => `<label><input type="checkbox" name="status" value="${k}"${(r.status || []).includes(k) ? " checked" : ""}> ${l}</label>`).join("")}</span></label>
        <label class="full">Poznámka<textarea name="note">${esc(r.note ?? "")}</textarea></label>
      </form>
    </div>
    <div class="mfoot">${isNew ? "" : `<button class="btn danger${canGone ? "" : " left"}" id="tfArch">${r.archived ? "Vrátit do evidence" : "Vyřadit z evidence"}</button>${canGone ? `<button class="btn left" id="dGone" title="Označit strom jako zaniklý (s komentářem a fotkou)">🪦 Zaniklý…</button>` : ""}<button class="btn danger" id="tfDel" title="Smazat strom natrvalo i s fotkami">Smazat strom…</button>`}
      <button class="btn" data-close>Zrušit</button><button class="btn primary" id="tfSave">${isNew ? "Založit strom" : "Uložit"}</button></div>`, { wide: true });
  const f = m.el.querySelector("#tf");
  if (focus) setTimeout(() => { // po výchozím označení prvního pole (modal) – pole z odkazu, posunout k němu a krátce zvýraznit
    const el = f.querySelector(`[name="${focus}"]`); if (!el) return;
    el.scrollIntoView({ block: "center" }); el.focus();
    const lab = el.closest("label, fieldset"); if (lab) { lab.classList.add("tf-flash"); setTimeout(() => lab.classList.remove("tf-flash"), 1600); }
  }, 80);
  const read = () => {
    const fd = new FormData(f);
    const g = parseCoords(fd.get("gps"));
    const altRaw = str(fd.get("alt")); const altN = num(altRaw);
    const short = str(fd.get("short"));
    return {
      // dlouhý název se skládá sám (jen pro vyhledávání a export); dřívější „kultivary“ přešly do doplňujícího názvu
      inv: str(fd.get("inv")), short, subname: str(fd.get("subname")), name: short ? longName(short, str(fd.get("subname"))) : null, area: str(fd.get("area")), place: str(fd.get("place")),
      cultivars: [],
      lat: g ? g.lat : null, lon: g ? g.lon : null, acc: num(fd.get("acc")),
      alt: altN != null ? Math.round(altN) : (altRaw && /\d/.test(altRaw) ? parseInt(altRaw) : null), altText: altN == null && altRaw ? altRaw : null,
      habitat: parseHabitat(str(fd.get("habitat")))?.clean ?? null, poly: fd.get("poly") ? true : ((r.poly ?? (parseHabitat(r.habitat)?.poly ? true : null)) === true ? false : (r.poly ?? null)), ripening: str(fd.get("ripening")), ripe: (() => { const a = fd.get("ripeFrom"), b = fd.get("ripeTo"); if (a || b) { const x = +(a || b), y = +(b || a); return { from: Math.min(x, y), to: Math.max(x, y), src: "formulář" }; } const p = parseRipe(str(fd.get("ripening"))); return p ? { ...p, src: "pole zrání" } : null; })(),
      fruit: normFruit({ shape: str(fd.get("fp_shape")), seeds: str(fd.get("fp_seeds")), taste: str(fd.get("fp_taste")), colour: fd.getAll("fp_colour"), nice: !!fd.get("fp_nice") }),
      status: fd.getAll("status"), note: str(fd.get("note")),
      _gpsBad: !!String(fd.get("gps") || "").trim() && !g,
    };
  };
  const check = () => {
    const v = read(); let msgs = validateTree({ ...r, ...v }, app.trees.map(x => x.rec));
    // duplicitní inv. č. nejde uložit – jen když se číslo zadává nebo mění (stávající duplicity zůstávají upozorněním)
    const invChanged = isNew || String(v.inv ?? "") !== String(r.inv ?? "");
    msgs = msgs.map(m => m.f === "inv" && invChanged ? { ...m, lvl: "err" } : m);
    if (v._gpsBad) msgs.unshift({ lvl: "err", msg: "Souřadnice se nepodařilo přečíst." });
    // název musí být jedinečný – s návrhem dalšího volného čísla
    const nameChanged = isNew || String(v.short ?? "") !== String(r.short ?? "");
    const same = nameChanged && v.short && app.trees.find(o => o.id !== r.id && String(o.short || "").trim().toLocaleLowerCase("cs") === v.short.toLocaleLowerCase("cs"));
    if (same) { const sug = nextFreeName(v.short, v.area, app.trees.filter(o => o.id !== r.id).map(o => o.short));
      msgs.unshift({ lvl: "err", msg: `Název „${esc(v.short)}“ už má strom ${esc(same.invLbl)}.${sug ? ` <a href="#" data-sugg="${esc(sug)}" style="color:inherit;font-weight:600">Použít „${esc(sug)}“</a>` : ""}` }); }
    if (v.lat != null) {
      const near = app.trees.filter(o => o.id !== r.id && o.has && !o.archived).map(o => ({ o, d: hav(v, o) })).filter(x => x.d < 0.03).sort((a, b) => a.d - b.d);
      if (near.length) msgs.push({ lvl: "warn", msg: `Do 30 m je už evidovaný strom: ${near.slice(0, 3).map(x => `<a href="#" data-near="${x.o.id}" style="color:inherit">${esc(x.o.invLbl)} ${esc(x.o.short)}</a> (${Math.round(x.d * 1000)} m)`).join(", ")}. Není to tentýž?` });
      $("tfGpsInfo").textContent = `${v.lat.toFixed(7)} N, ${v.lon.toFixed(7)} E`;
    } else $("tfGpsInfo").textContent = "";
    $("tfMsgs").innerHTML = msgs.map(x => `<li class="${x.lvl}">${x.lvl === "err" || x.msg.includes("<a") ? x.msg : esc(x.msg)}</li>`).join("");
    $("tfMsgs").querySelectorAll("[data-sugg]").forEach(a => a.addEventListener("click", e => { e.preventDefault(); f.short.value = a.dataset.sugg; check(); }));
    $("tfMsgs").querySelectorAll("[data-near]").forEach(a => a.addEventListener("click", e => { e.preventDefault(); m.close(); app.hooks.select(a.dataset.near, { fly: true }); }));
    return { v, msgs };
  };
  f.addEventListener("input", check); check();
  $("tfHabIn")?.addEventListener("input", e => { if (/p/i.test(e.target.value)) { $("tfPoly").checked = true; e.target.value = e.target.value.replace(/\s*\(\s*p\s*\)|p/gi, ""); } $("tfHabLbl").textContent = parseHabitat(e.target.value)?.label || "S solitéra · L lesní · E ekoton · V výstavek"; });
  m.el.querySelector("#tfPick").addEventListener("click", async () => {
    m.wrap.style.display = "none";
    const p = await app.hooks.pickOnMap();
    m.wrap.style.display = "";
    if (p) { f.gps.value = `${p.lat}, ${p.lon}`; check(); }
  });
  m.el.querySelector("#tfPhoto").addEventListener("change", async e => {
    const file = e.target.files[0]; if (!file) return;
    const ex = readExif(await file.arrayBuffer());
    if (ex.gps) { f.gps.value = `${ex.gps.lat}, ${ex.gps.lon}`; check(); toast("Poloha převzata z fotky."); }
    else toast("Fotka neobsahuje polohu GPS.", "err");
    e.target.value = "";
  });
  m.el.querySelector("#dGone")?.addEventListener("click", () => { m.close(); markGone(t); });
  m.el.querySelector("#tfArch")?.addEventListener("click", async () => {
    const arch = !r.archived;
    if (arch && !await confirmBox(`Vyřadit strom „${esc(t.short)}“ z evidence? Zůstane uložený a dá se vrátit (filtr „vyřazené“).`, "Vyřadit", true)) return;
    if (await app.hooks.saveTree(t.id, () => ({ archived: arch }), arch ? "Strom vyřazen z evidence." : "Strom vrácen do evidence.")) m.close();
  });
  m.el.querySelector("#tfDel")?.addEventListener("click", async () => {
    const nPh = live(r.photos).length, inOrch = app.orchards.filter(o => o.rows.some(row => row.positions.some(p => p.tree === t.id))).map(o => o.name);
    if (!await confirmBox(`Smazat strom „${esc(t.short)}“ <b>natrvalo</b>? Smaže se jeho záznam${nPh ? ` i ${nPh} fotek` : ""} – na všech počítačích (Syncthing) a nejde to vrátit.${inOrch.length ? `<br><br>Strom je v plánu výsadby: ${esc(inOrch.join(", "))} – pozice zůstanou bez stromu.` : ""}<br><br>Pokud strom jen zanikl nebo nebyl nalezen, použijte raději <b>Vyřadit z evidence</b>.`, "Smazat natrvalo", true)) return;
    try { await app.repo.remove("tree", t.id); m.close(); app.hooks.dataChanged(new Set([t.id])); toast("Strom smazán."); }
    catch (e) { toast("Smazání se nepodařilo: " + esc(e.message), "err"); }
  });
  m.el.querySelector("#tfSave").addEventListener("click", async () => {
    const { v, msgs } = check();
    if (msgs.some(x => x.lvl === "err")) { toast("Opravte prosím chyby ve formuláři.", "err"); return; }
    delete v._gpsBad;
    const btn = m.el.querySelector("#tfSave"); btn.disabled = true;
    try {
      if (isNew) {
        const rec = await app.repo.create("tree", { ...emptyTree(r.id), ...v, measurements: r.measurements || [], photos: [] }, app.user);
        app.hooks.dataChanged(new Set([rec.id]));
        m.close(); app.hooks.select(rec.id, { fly: true }); toast("Strom založen.");
      } else {
        if (await app.hooks.saveTree(t.id, () => v, "Uloženo.")) m.close();
      }
    } catch (e) { toast("Uložení se nepodařilo: " + esc(e.message), "err"); }
    btn.disabled = false;
  });
}

// strom zanikl: stav „zaniklá“ + nepovinný komentář (do poznámky s datem a autorem) a fotka
export function markGone(t) {
  const m = modal(`<div class="mhead"><h3>Strom zanikl – ${esc(t.short)}</h3><button class="btn icon" data-close title="Zavřít">✕</button></div>
    <div class="mbody"><p class="muted" style="margin-top:0">Strom zůstane v katalogu se stavem <b>zaniklá</b> (na mapě šedě, přerušovaně).</p>
      <form class="form"><label class="full">Komentář (nepovinný)<textarea id="goneNote" rows="3" placeholder="např. pokácen při stavbě silnice, vyvrácen bouří…"></textarea></label>
      <label class="full">Fotka (nepovinná)<input type="file" id="gonePh" accept="image/*"></label></form></div>
    <div class="mfoot"><button class="btn" data-close>Zrušit</button><button class="btn danger" id="goneOk">Označit jako zaniklý</button></div>`);
  m.el.querySelector("#goneOk").addEventListener("click", async e => {
    e.target.disabled = true;
    try {
      const note = m.el.querySelector("#goneNote").value.trim(), f = m.el.querySelector("#gonePh").files[0], date = new Date().toISOString().slice(0, 10);
      let ph = null;
      if (f) {
        const pr = await processImage(f), id = newId(8);
        await app.repo.writePhoto(t.id, `${id}.webp`, pr.display.blob); await app.repo.writePhoto(t.id, `${id}.t.webp`, pr.thumb.blob);
        ph = { id, kind: "tree", file: `foto/${t.id}/${id}.webp`, thumb: `foto/${t.id}/${id}.t.webp`, caption: note ? "zaniklý – " + note : "zaniklý", date: pr.exif.date || date, w: pr.display.w, h: pr.display.h, author: app.user || null, gps: pr.exif.gps || null, original: f.name };
      }
      const ok = await app.hooks.saveTree(t.id, r => {
        const p = { status: [...new Set([...(r.status || []), "zaniklá"])], note: [r.note, `${date}${app.user ? " " + app.user : ""}: zaniklý${note ? " – " + note : ""}`].filter(Boolean).join(" | ") };
        if (ph) p.photos = [...live(r.photos), ph];
        return p;
      }, "Strom označen jako zaniklý.");
      if (ok) m.close(); else e.target.disabled = false;
    } catch (err) { toast("Nepodařilo se: " + esc(err.message), "err"); e.target.disabled = false; }
  });
}
