// Výpočet malých konvolučních sítí nad obrazem v kruhových souřadnicích (řádky = vzdálenost, sloupce = směr, po obvodu cyklicky).
// Vrstva = [vstupy, výstupy, jádro r, jádro úhel, krok r, okraj r, výška vstupu, výška výstupu]; stejně počítá učení v tools/*-train.c
export const W = 72; // směrů po 5°
// váhy: pro každý model, vrstvu a výstup měřítko a posun (float32) a váhy po jednom bajtu
export function unpack(b64, layers) {
  const s = atob(b64), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); const v = new DataView(b.buffer), out = []; let p = 0;
  while (p < b.length) out.push(layers.map(([ci, co, kh, kw]) => { const n = ci * kh * kw, w = new Float32Array(n * co), bias = new Float32Array(co); for (let o = 0; o < co; o++) { const q = v.getFloat32(p, true); bias[o] = v.getFloat32(p + 4, true); p += 8; for (let i = 0; i < n; i++) w[o * n + i] = v.getInt8(p++) * q; } return { w, bias }; }));
  return out;
}
// w = váhy z učení (float32, po vrstvách váhy a pak posuny) → bajty pro unpack; jen pro nástroje v Node
export function pack(w, layers) {
  const out = []; let p = 0;
  for (const [ci, co, kh, kw] of layers) { const n = ci * kh * kw; for (let o = 0; o < co; o++) { const v = w.subarray(p + o * n, p + o * n + n), q = v.reduce((m, x) => Math.max(m, Math.abs(x)), 0) / 127 || 1, h = new Uint8Array(8 + n), d = new DataView(h.buffer); d.setFloat32(0, q, true); d.setFloat32(4, w[p + n * co + o], true); v.forEach((x, i) => d.setInt8(8 + i, Math.round(x / q))); out.push(h); } p += (n + 1) * co; }
  return out;
}
export function forward(net, layers, A) {
  layers.forEach(([ci, co, kh, kw, sh, ph, hi, ho], l) => { const { w, bias } = net[l], pw = kw >> 1, B = W + 2 * pw, X = new Float32Array(ci * hi * B), O = new Float32Array(co * ho * W);
    for (let i = 0; i < ci * hi; i++) for (let x = 0; x < B; x++) X[i * B + x] = A[i * W + (x - pw + W) % W];
    for (let o = 0; o < co; o++) for (let y = 0; y < ho; y++) { const r = (o * ho + y) * W; for (let x = 0; x < W; x++) O[r + x] = bias[o];
      for (let c = 0; c < ci; c++) for (let j = 0; j < kh; j++) { const yy = y * sh - ph + j; if (yy < 0 || yy >= hi) continue; const s = (c * hi + yy) * B, k = ((o * ci + c) * kh + j) * kw; for (let i = 0; i < kw; i++) { const v = w[k + i], q = s + i; for (let x = 0; x < W; x++) O[r + x] += v * X[q + x]; } }
      if (l < layers.length - 1) for (let x = 0; x < W; x++) if (O[r + x] < 0) O[r + x] *= .05; }
    A = O; });
  return A;
}
// Obyčejná síť nad obrazem { w, h, A: [kanál][řádek][sloupec] }; vrstva = [vstupy, výstupy, jádro, jádro, krok], okraj je půlka jádra
export function forwardMap(net, layers, { w, h, A }) {
  layers.forEach(([ci, co, k, , s], l) => { const { w: V, bias } = net[l], p = k >> 1, W = Math.ceil(w / s), H = Math.ceil(h / s), O = new Float32Array(co * W * H);
    for (let o = 0; o < co; o++) for (let y = 0; y < H; y++) { const r = (o * H + y) * W; for (let x = 0; x < W; x++) O[r + x] = bias[o];
      for (let c = 0; c < ci; c++) for (let j = 0; j < k; j++) { const yy = y * s - p + j; if (yy < 0 || yy >= h) continue; const q = (c * h + yy) * w;
        const g = ((o * ci + c) * k + j) * k, x0 = Math.min(W, Math.ceil(p / s)), x1 = Math.max(x0, Math.min(W, Math.floor((w - 1 - p) / s) + 1)); // od x0 do x1 je celé jádro uvnitř obrazu
        const edge = (a, b) => { for (let x = a; x < b; x++) { let t = 0; for (let i = 0; i < k; i++) { const u = x * s - p + i; if (u >= 0 && u < w) t += V[g + i] * A[q + u]; } O[r + x] += t; } };
        edge(0, x0); edge(x1, W); // celý řádek jádra najednou, je to několikrát rychlejší než po jedné váze
        if (k === 3) { const a = V[g], b = V[g + 1], e = V[g + 2]; for (let x = x0, z = q + x0 * s; x < x1; x++, z += s) O[r + x] += a * A[z - 1] + b * A[z] + e * A[z + 1]; }
        else if (k === 5) { const a = V[g], b = V[g + 1], e = V[g + 2], f = V[g + 3], n = V[g + 4]; for (let x = x0, z = q + x0 * s; x < x1; x++, z += s) O[r + x] += a * A[z - 2] + b * A[z - 1] + e * A[z] + f * A[z + 1] + n * A[z + 2]; }
        else edge(x0, x1); }
      if (l < layers.length - 1) for (let x = 0; x < W; x++) if (O[r + x] < 0) O[r + x] *= .05; }
    A = O; w = W; h = H; });
  return { w, h, A };
}
// barvy (první 3 kanály po n bodech) na průměr 0 a společnou velikost, ať nezáleží na světle
export function normalize(A, n) {
  let sd = 0; const mu = [0, 1, 2].map(c => { let s = 0; for (let k = 0; k < n; k++) s += A[c * n + k]; return s / n; });
  for (let c = 0; c < 3; c++) for (let k = 0; k < n; k++) sd += (A[c * n + k] - mu[c]) ** 2 / (3 * n); sd = 1 / (Math.sqrt(sd) + 8);
  for (let c = 0; c < 3; c++) for (let k = 0; k < n; k++) A[c * n + k] = (A[c * n + k] - mu[c]) * sd;
  return A;
}
