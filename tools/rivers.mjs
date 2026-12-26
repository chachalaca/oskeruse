// Velké řeky v okolí stromů → src/core/rivers.js (překážky pro záložku K návštěvě). Zdroj: OpenStreetMap (ODbL).
//   node tools/rivers.mjs --dry-run     jen přehled
//   node tools/rivers.mjs               stáhne tvary a přepíše src/core/rivers.js
//   node tools/rivers.mjs --file x.json použije už stažený výstup Overpass API (out tags geom)
// Do dotazu jde jen hrubý obdélník severních Čech a názvy řek, žádná data katalogu.
import fs from "node:fs/promises";
const BOX = [50.15, 13.45, 50.9, 14.9], TOL = 10; // obdélník [jih, západ, sever, východ]; zjednodušení tvaru v metrech
const RIVERS = { Labe: ["Labe", "Elbe", "Labe / Elbe"], Ohře: ["Ohře"], Vltava: ["Vltava"], Bílina: ["Bílina"], Ploučnice: ["Ploučnice"], Jizera: ["Jizera"] };
const arg = k => { const i = process.argv.indexOf(k); return i < 0 ? null : process.argv[i + 1]; };
let raw = arg("--file") && await fs.readFile(arg("--file"), "utf8");
if (!raw) {
  const q = `[out:json][timeout:60];way["waterway"="river"]["name"~"^(${Object.values(RIVERS).flat().join("|")})$"](${BOX});out tags geom;`;
  const r = await fetch("https://overpass-api.de/api/interpreter", { method: "POST", headers: { "user-agent": "river-geometry-script/1.0" }, body: new URLSearchParams({ data: q }) });
  if (!r.ok) throw new Error(`Overpass API: ${r.status}`); raw = await r.text();
}
const KX = 111320 * Math.cos(50.5 * Math.PI / 180), KY = 110540, xy = p => [p[1] * KX, p[0] * KY];
const segD = (p, a, b) => { const [x, y] = xy(p), [ax, ay] = xy(a), [bx, by] = xy(b), dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - ax - t * dx, y - ay - t * dy); };
const thin = L => { if (L.length < 3) return L; let m = 0, k = 0; for (let i = 1; i < L.length - 1; i++) { const d = segD(L[i], L[0], L[L.length - 1]); if (d > m) { m = d; k = i; } } return m <= TOL ? [L[0], L[L.length - 1]] : [...thin(L.slice(0, k + 1)).slice(0, -1), ...thin(L.slice(k))]; };
const out = {};
for (const [name, names] of Object.entries(RIVERS)) {
  let W = JSON.parse(raw).elements.filter(w => names.includes(w.tags?.name)).map(w => w.geometry.map(p => [+p.lat.toFixed(5), +p.lon.toFixed(5)]));
  // navazující úseky spojit; soutoky a ramena zůstanou jako samostatné čáry se společným bodem
  for (let again = true; again;) { again = false;
    for (let i = 0; i < W.length && !again; i++) for (let j = 0; j < W.length; j++) if (i !== j && String(W[i].at(-1)) === String(W[j][0])) { W[i] = [...W[i], ...W[j].slice(1)]; W.splice(j, 1); again = true; break; } }
  out[name] = W.map(thin).sort((a, b) => b.length - a.length);
  const ends = out[name].map(l => [l[0], l.at(-1)].map(p => p.map(v => v.toFixed(3)).join(",")).join(" → "));
  console.log(`${name}: ${W.length} čar, ${out[name].reduce((s, l) => s + l.length, 0)} bodů\n   ${ends.join("\n   ")}`);
}
if (!process.argv.includes("--dry-run")) await fs.writeFile("src/core/rivers.js", `// Vytváří tools/rivers.mjs, neupravovat ručně. Osy velkých řek [šířka, délka], zjednodušené na ${TOL} m.\n// Zdroj: © přispěvatelé OpenStreetMap, licence ODbL.\nexport const RIVERS = {\n${Object.entries(out).map(([n, L]) => `  ${JSON.stringify(n)}: ${JSON.stringify(L)},`).join("\n")}\n};\n`);
