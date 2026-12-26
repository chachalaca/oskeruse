// Formulář ohrožení (zdravotní stav + vnější rizika) – stejný v detailu stromu, v telefonu i při kontrole v Z terénu.
import { esc } from "./util.js";
import { PARTS, CAUSES, LEVELS } from "../core/threat.js";
export function threatFields(v) {
  // nové hodnocení: rizika předvyplněná na „nic nezpozorováno“, mění se, jen když je něco vidět; zdravotní stav se vybírá vždy
  const o = v && (v.health != null || v.ext != null) ? v : { ext: 0 }, cs = o.causes || [];
  return Object.entries(PARTS).map(([p, d]) => `<fieldset class="th-f"><legend>${esc(d.label)}</legend>
    <label class="th-l"><input type="radio" name="${p}" value=""${o[p] == null ? " checked" : ""}><span class="muted">neposouzeno</span></label>
    ${d.levels.map((l, i) => `<label class="th-l"><input type="radio" name="${p}" value="${i}"${o[p] === i ? " checked" : ""}><i style="background:${LEVELS[i][1]}"></i><span><b>${i}</b> ${esc(l)}</span></label>`).join("")}
    <div class="th-c"><span class="muted">Příčiny:</span>${Object.entries(CAUSES).filter(([, c]) => c[0] === p).map(([k, c]) => `<label><input type="checkbox" name="causes" value="${k}"${cs.includes(k) ? " checked" : ""}>${esc(c[1])}</label>`).join("")}</div></fieldset>`).join("");
}
export function readThreat(form) {
  const fd = new FormData(form), n = k => { const v = fd.get(k); return v == null || v === "" ? null : +v; };
  const health = n("health"), ext = n("ext");
  return { health, ext: health == null && ext === 0 ? null : ext, // samotné předvyplněné „nic nezpozorováno“ není hodnocení
    causes: fd.getAll("causes").map(String) };
}
