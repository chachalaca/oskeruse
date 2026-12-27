// Nakreslená fotka plodů s pravítkem se známými rozměry (mm): průměry 25 × 27, 5 plodů.
export const PX = 8; // bodů na mm
export function photo({ ruler = true, fruits = [[26, 28], [24, 27], [27, 27], [25, 28], [23, 25]], bg = 235 } = {}) {
  const W = 1400, H = 900, d = new Uint8Array(W * H * 3).fill(bg), dot = (x, y, c) => { if (x >= 0 && y >= 0 && x < W && y < H) for (let i = 0; i < 3; i++) d[(y * W + x) * 3 + i] = c[i]; };
  let cx = 60;
  for (const [mn, mx] of fruits) { const a = mn * PX / 2, b = mx * PX / 2; cx += a; const X = Math.round(cx), Y = 380;
    for (let y = -Math.ceil(b); y <= b; y++) for (let x = -Math.ceil(a); x <= a; x++) if ((x / a) ** 2 + (y / b) ** 2 <= 1) dot(X + x, Y + y, [170, 60, 40]);
    for (let y = 0; y < 60; y++) for (let x = -5; x <= 5; x++) dot(X + x, Math.round(Y - b - y), [90, 60, 30]); // stopka
    cx += a + 6; }
  if (ruler) for (let m = 0; m <= 165; m++) for (let y = 0; y < (m % 10 ? m % 5 ? 30 : 42 : 55); y++) for (let x = 0; x < 2; x++) dot(30 + m * PX + x, 560 + y, [60, 60, 90]);
  return { W, H, d };
}
// totéž otočené o úhel (stupně) kolem středu, pozadí doplněné
export function turned({ W, H, d }, deg, bg = 235) { const o = new Uint8Array(d.length), c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const X = (x - W / 2) * c + (y - H / 2) * s + W / 2, Y = -(x - W / 2) * s + (y - H / 2) * c + H / 2, i = Math.floor(X), j = Math.floor(Y), a = X - i, b = Y - j;
    for (let k = 0; k < 3; k++) { const at = (u, v) => u < 0 || v < 0 || u >= W || v >= H ? bg : d[(v * W + u) * 3 + k]; o[(y * W + x) * 3 + k] = (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b; } }
  return { W, H, d: o }; }
// nakreslená stříbrná mince: průměr mm, střed v bodech; okraj, ražba uprostřed
export function coin({ W, H, d }, mm, cx, cy) { const R = mm * PX / 2;
  for (let y = Math.floor(cy - R); y <= cy + R; y++) for (let x = Math.floor(cx - R); x <= cx + R; x++) { const q = Math.hypot(x - cx, y - cy) / R; if (q > 1) continue; const relief = q < .6 && (Math.floor(x / 7) + Math.floor(y / 11)) % 3 === 0 ? -35 : 0, v = (q > .93 ? 95 : q > .87 ? 190 : 150) + relief + (x - cx) / R * 18; for (let k = 0; k < 3; k++) d[(y * W + x) * 3 + k] = v - k * 3; }
  return { W, H, d }; }
