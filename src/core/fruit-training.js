// Trénovací data z ručních oprav měření plodů (ui/measure-tool.js): úplný stav každé opravené fotky v mereni/<id fotky>.json ve složce
// katalogu. Záznam stromu drží dál jen rozměry. Soubor slouží k budoucímu doladění nebo učení rozpoznávání a načte se při dalším otevření fotky.
// Souřadnice jsou v bodech fotky (W × H). U každého plodu je i to, co navrhl program, a co člověk opravdu zkontroloval:
//   { app, v, photo: { id, file, w, h, sha1 }, tree, by, at, detector (VERSION),
//     scale: { px (bodů na mm), mm, ends: [[x, y], [x, y]], src: "auto" | "user" | "saved" | "coin", auto (návrh programu nebo null),
//       ruler: { px, a, b, c, u, slope, bent } (nalezené pravítko, podle kterého se měřítko mění po fotce; jen u auto), coin: { x, y, a, b, t, line, tilted, kc } (jen u coin) },
//     complete: na fotce jsou označené všechny plody (true), jinak null = neví se, neoznačená místa nejsou jistě pozadí,
//     fruits: [{ x, y, r (kroužek vepsaný do plodu, ne opsaný), use (měřený), why (důvod vynechání, klíč z WHY; u měřených null), whyNote (vlastní slova u „other“), whyAuto (důvod, proč ho navrhl vynechat program), src: "auto" | "user",
//       proposed: { x, y, r } | null, line: [[x, y], …] | null, lineBy: "auto" | "user", lineSeen, linePins (pořadí bodů obrysu, které člověk určil kliknutím; jen když nějaké jsou), lineAuto (návrh před opravou, jen když se změnil),
//       axis (stupně od středu ke stopce) | null, axisBy: "auto" | "user", axisSeen, axisConf (jistota programu 0–1, jen u osy od programu) }] }
import { narrowDeg } from "./fruit-measure.js";
import { SURE } from "./stalk-model.js";
// Důvody vynechání. Jen notfruit znamená, že na místě plod není; ostatní jsou plody, které se nehodí k měření.
export const WHY = { notfruit: "není to plod", covered: "zakrytý nebo uříznutý", position: "špatná poloha", condition: "špatný stav", other: "jiný důvod" };
export const TRAIN_DIR = "mereni", TRAIN_APP = "oskeruse-mereni", TRAIN_V = 1;
export const trainFile = photoId => `${photoId}.json`;
const r1 = v => Math.round(v * 10) / 10, pts = L => L ? L.map(q => q.map(r1)) : null;

export function trainingDoc(S, { photo, w, h, sha1 = null, tree, by, at, detector }) {
  const px = Math.hypot(S.seg[1][0] - S.seg[0][0], S.seg[1][1] - S.seg[0][1]) / S.mm;
  return { app: TRAIN_APP, v: TRAIN_V, photo: { id: photo.id, file: photo.file, w, h, sha1 }, tree, by: by || null, at, detector,
    scale: { px: Math.round(px * 1000) / 1000, mm: S.mm, ends: S.seg.map(q => q.map(v => Math.round(v * 100) / 100)), src: S.scaleSrc, auto: S.autoPx ?? null, ...(S.scaleSrc === "auto" && S.sc ? { ruler: S.sc } : {}), ...(S.scaleSrc === "coin" ? { coin: { ...S.coin, line: pts(S.coin.line) } } : {}) }, complete: S.complete || null,
    fruits: S.F.map(f => ({ x: r1(f.x), y: r1(f.y), r: r1(f.r), use: !f.off, why: f.off ? f.why || null : null, ...(f.off && f.whyNote ? { whyNote: f.whyNote } : {}), ...(f.skip ? { whyAuto: f.skip } : {}), src: f.own ? "user" : "auto", proposed: f.p0 || null,
      line: pts(f.line), lineBy: f.lineEd ? "user" : "auto", lineSeen: !!f.sawL, ...(f.pins?.length ? { linePins: f.pins } : {}), ...(f.lineEd && f.line0 ? { lineAuto: pts(f.line0) } : {}),
      axis: f.deg == null ? null : r1(f.deg), axisBy: f.degEd ? "user" : "auto", axisSeen: !!f.sawA, ...(f.conf != null && !f.degEd ? { axisConf: f.conf } : {}) })) };
}
// soubor → stav nástroje; null = jiný formát nebo jiná fotka. keep = uložený obrys a osa platí, dokud člověk nezmění přímo tenhle plod
export function fromTraining(d, photoId, w, h) {
  if (d?.app !== TRAIN_APP || d.v !== TRAIN_V || d.photo?.id !== photoId || d.photo.w !== w || d.photo.h !== h || !d.scale?.ends || !Array.isArray(d.fruits)) return null;
  const deg = f => f.line && d.detector < 5 ? narrowDeg(f.line, f.axis) : f.axis; // do verze 4 se ukládal směr před otočením na užší konec
  return { seg: d.scale.ends, mm: d.scale.mm, scaleSrc: d.scale.src, autoPx: d.scale.auto, sc: d.scale.ruler || null, coin: d.scale.coin || null, complete: !!d.complete, fEd: true,
    F: d.fruits.map((f, i) => ({ id: i + 1, x: f.x, y: f.y, r: f.r, ...(f.use ? {} : { off: true, why: f.why, ...(f.whyNote ? { whyNote: f.whyNote } : {}) }), ...(f.whyAuto ? { skip: f.whyAuto } : {}), ...(f.src === "user" ? { own: true } : {}), ...(f.proposed ? { p0: f.proposed } : {}),
      line: f.line, keep: !!f.line, lineEd: f.lineBy === "user", sawL: f.lineSeen, ...(f.linePins ? { pins: f.linePins } : {}), ...(f.lineAuto ? { line0: f.lineAuto } : {}), ...(f.axis == null ? {} : { deg: deg(f) }), ...(f.axisConf != null ? { conf: f.axisConf, unsure: f.axisConf < SURE } : {}), degEd: f.axisBy === "user", sawA: f.axisSeen })) };
}
