// Učení modelu obrysu plodu (malá konvoluční síť nad obrazem v kruhových souřadnicích kolem středu plodu, po obvodu cyklická). Bez knihoven, jen překladač:
//   clang -O3 -ffast-math -arch arm64 -o <cíl> tools/outline-train.c        (volá ho tools/outline-train.mjs)
//   <cíl> data.bin <vynechaný díl | 9 = žádný, bez závěrečné zkoušky | -2 = všechno> <epochy> <seed> predikce.bin vahy.bin     nebo   <cíl> data.bin grad
// Plody s nulovou váhou (bez zkontrolovaného obrysu) se neučí, předpověď se spočítá i pro ně.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#define W 72
#define H 40
#define B 48
#define R0 .35f
#define R1 2.2f
#define B0 .5f
#define BST (1.6f / 47)
#define CI 4
#define MC 48
#define NL 6
typedef struct { int ci, co, kh, kw, sh, ph, hi, ho; } Lay;
static const Lay L[NL] = { {CI,16,5,5,2,2,H,20}, {16,24,5,5,2,2,20,10}, {24,32,3,5,2,1,10,5}, {32,MC,5,5,1,0,5,1}, {MC,MC,1,9,1,0,1,1}, {MC,B,1,5,1,0,1,1} };
static int off[NL + 1], NP; static float *P, *G, *M, *V;
static float A[NL + 1][32 * H * W], D[NL + 1][32 * H * W];
static unsigned long long rs = 1; static float rnd(void) { rs ^= rs << 13; rs ^= rs >> 7; rs ^= rs << 17; return (rs >> 40) / 16777216.f; }
static float gauss(void) { return sqrtf(-2 * logf(rnd() + 1e-9f)) * cosf(6.2831853f * rnd()); }
static void fwd(int l) { const Lay *a = &L[l]; const float *w = P + off[l], *b = w + a->ci * a->co * a->kh * a->kw; int pw = a->kw / 2; static float X[32 * H][W + 16];
  for (int i = 0; i < a->ci * a->hi; i++) for (int x = 0; x < W + 2 * pw; x++) X[i][x] = A[l][i * W + (x - pw + W) % W];
  for (int o = 0; o < a->co; o++) for (int y = 0; y < a->ho; y++) { float *r = A[l + 1] + (o * a->ho + y) * W; for (int x = 0; x < W; x++) r[x] = b[o];
    for (int c = 0; c < a->ci; c++) for (int j = 0; j < a->kh; j++) { int yy = y * a->sh - a->ph + j; if (yy < 0 || yy >= a->hi) continue; const float *s = X[c * a->hi + yy], *k = w + ((o * a->ci + c) * a->kh + j) * a->kw;
      for (int i = 0; i < a->kw; i++) { float v = k[i]; const float *q = s + i; for (int x = 0; x < W; x++) r[x] += v * q[x]; } }
    if (l < NL - 1) for (int x = 0; x < W; x++) r[x] = r[x] > 0 ? r[x] : .05f * r[x]; } }
static void bwd(int l) { const Lay *a = &L[l]; float *w = P + off[l], *g = G + off[l], *gb = g + a->ci * a->co * a->kh * a->kw; int pw = a->kw / 2; static float X[32 * H][W + 16], E[32 * H][W + 16];
  for (int i = 0; i < a->ci * a->hi; i++) for (int x = 0; x < W + 2 * pw; x++) X[i][x] = A[l][i * W + (x - pw + W) % W]; memset(E, 0, sizeof E);
  for (int o = 0; o < a->co; o++) for (int y = 0; y < a->ho; y++) { float *d = D[l + 1] + (o * a->ho + y) * W, *r = A[l + 1] + (o * a->ho + y) * W; if (l < NL - 1) for (int x = 0; x < W; x++) d[x] *= r[x] > 0 ? 1 : .05f;
    for (int x = 0; x < W; x++) gb[o] += d[x];
    for (int c = 0; c < a->ci; c++) for (int j = 0; j < a->kh; j++) { int yy = y * a->sh - a->ph + j; if (yy < 0 || yy >= a->hi) continue; float *s = X[c * a->hi + yy], *e = E[c * a->hi + yy]; int k0 = ((o * a->ci + c) * a->kh + j) * a->kw;
      for (int i = 0; i < a->kw; i++) { float t = 0, v = w[k0 + i]; const float *q = s + i; float *f = e + i; for (int x = 0; x < W; x++) { t += d[x] * q[x]; f[x] += v * d[x]; } g[k0 + i] += t; } } }
  if (l) { memset(D[l], 0, a->ci * a->hi * W * sizeof(float)); for (int i = 0; i < a->ci * a->hi; i++) for (int x = 0; x < W + 2 * pw; x++) D[l][i * W + (x - pw + W) % W] += E[i][x]; } }

typedef struct { int n, fold; float w, line[180][2]; } Rec; // line = správný obrys v násobcích poloměru kroužku od středu výřezu, w = váha
static int N, S; static float SPAN = 2.3f; static Rec *R; static unsigned char *PX; static float RHO[W];
static void sample(int i, int aug) { const Rec *r = R + i; const unsigned char *p = PX + (size_t)i * S * S * 3; float mir = 1, sh = 0, jx = 0, jy = 0, sc = 1, gn[3] = {1, 1, 1}, gray = 0, gam = 1, noise = 0;
  if (aug) { mir = rnd() < .5f ? -1 : 1; sh = 6.2831853f * rnd(); float t = 6.2831853f * rnd(), q = .2f * sqrtf(rnd()); jx = q * cosf(t); jy = q * sinf(t); sc = expf(.11f * gauss()); if (sc < .78f) sc = .78f; if (sc > 1.3f) sc = 1.3f; for (int c = 0; c < 3; c++) gn[c] = expf(.12f * gauss()); if (rnd() < .15f) gray = rnd(); gam = expf(.2f * gauss()); noise = rnd() < .3f ? 6 * rnd() : 0; }
  // obrys v posunuté, zmenšené a otočené soustavě → vzdálenost pro každý směr (nejvzdálenější průsečík paprsku)
  float qx[180], qy[180]; for (int k = 0; k < 180; k++) { qx[k] = (r->line[k][0] - jx) / sc; qy[k] = (r->line[k][1] - jy) / sc; }
  for (int x = 0; x < W; x++) { float a = mir * (x * 6.2831853f / W) + sh, ca = cosf(a), sa = sinf(a), best = 0;
    for (int k = 0; k < 180; k++) { int m = (k + 1) % 180; float c0 = qx[k] * sa - qy[k] * ca, c1 = qx[m] * sa - qy[m] * ca; if ((c0 <= 0) == (c1 <= 0)) continue; float t = c0 / (c0 - c1), d = (qx[k] + (qx[m] - qx[k]) * t) * ca + (qy[k] + (qy[m] - qy[k]) * t) * sa; if (d > best) best = d; } RHO[x] = best;
    for (int y = 0; y < H; y++) { float d = R0 + (R1 - R0) * y / (H - 1), X = ((d * ca * sc + jx) / SPAN + 1) * S / 2 - .5f, Y = ((d * sa * sc + jy) / SPAN + 1) * S / 2 - .5f, q[3] = {128, 128, 128};
      if (X >= 0 && Y >= 0 && X < S - 1.001f && Y < S - 1.001f) { int xi = X, yi = Y; float u = X - xi, v = Y - yi; for (int c = 0; c < 3; c++) { const unsigned char *z = p + (yi * S + xi) * 3 + c; q[c] = (z[0] * (1 - u) + z[3] * u) * (1 - v) + (z[S * 3] * (1 - u) + z[S * 3 + 3] * u) * v; } }
      if (aug) for (int c = 0; c < 3; c++) q[c] = gn[c] * 255 * powf(q[c] / 255, gam) + (noise ? noise * gauss() : 0);
      float m = (q[0] + q[1] + q[2]) / 3; for (int c = 0; c < 3; c++) A[0][(c * H + y) * W + x] = q[c] * (1 - gray) + m * gray; A[0][(3 * H + y) * W + x] = d - 1.2f; } }
  float mu[3], sd = 0; for (int c = 0; c < 3; c++) { mu[c] = 0; for (int k = 0; k < H * W; k++) mu[c] += A[0][c * H * W + k] / (H * W); for (int k = 0; k < H * W; k++) { float e = A[0][c * H * W + k] - mu[c]; sd += e * e / (3 * H * W); } }
  sd = 1 / (sqrtf(sd) + 8); for (int c = 0; c < 3; c++) for (int k = 0; k < H * W; k++) A[0][c * H * W + k] = (A[0][c * H * W + k] - mu[c]) * sd; }
static double loss(const Rec *r) { double tot = 0; const float *z = A[NL]; for (int x = 0; x < W; x++) { float mx = -1e9f, s = 0, ts = 0, t[B], c = (RHO[x] - B0) / BST; if (c < 0) c = 0; if (c > B - 1) c = B - 1;
    for (int b = 0; b < B; b++) { if (z[b * W + x] > mx) mx = z[b * W + x]; t[b] = expf(-(b - c) * (b - c) / 1.28f); ts += t[b]; } for (int b = 0; b < B; b++) s += expf(z[b * W + x] - mx);
    for (int b = 0; b < B; b++) { float lp = z[b * W + x] - mx - logf(s), q = t[b] / ts; if (q > 1e-7f) tot -= r->w * q * lp / W; D[NL][b * W + x] = r->w * (expf(lp) - q) / W; } }
  return tot; }
int main(int n, char **v) {
  FILE *f = fopen(v[1], "rb"); int hd[2]; fread(hd, 4, 2, f); N = hd[0]; S = hd[1]; R = malloc(N * sizeof(Rec)); PX = malloc((size_t)N * S * S * 3); fread(R, sizeof(Rec), N, f); if (fread(PX, (size_t)S * S * 3, N, f) != (size_t)N) return 1; fclose(f);
  for (int l = 0; l < NL; l++) { off[l] = NP; NP += L[l].co * (L[l].ci * L[l].kh * L[l].kw + 1); } P = calloc(NP, 4); G = calloc(NP, 4); M = calloc(NP, 4); V = calloc(NP, 4);
  int grad = !strcmp(v[2], "grad"), hold = grad ? -1 : atoi(v[2]), ep = grad ? 0 : atoi(v[3]); rs = 88172645463325252ULL + (grad ? 0 : 7919ULL * atoi(v[4])); for (int i = 0; i < 50; i++) rnd();
  for (int l = 0; l < NL; l++) { int fan = L[l].ci * L[l].kh * L[l].kw; for (int i = 0; i < fan * L[l].co; i++) P[off[l] + i] = gauss() * sqrtf((l == NL - 1 ? .1f : 2.f) / fan); }
  if (grad) { sample(3, 0); for (int l = 0; l < NL; l++) fwd(l); loss(R + 3); for (int l = NL - 1; l >= 0; l--) bwd(l);
    for (int l = 0; l < NL; l++) for (int t = 0; t < 3; t++) { int i = off[l] + rnd() * (off[l + 1 < NL ? l + 1 : l] - off[l] > 0 ? off[l + 1] - off[l] : NP - off[l]); float o = P[i], e = 3e-3f; double a, b; P[i] = o + e; for (int q = 0; q < NL; q++) fwd(q); a = loss(R + 3); P[i] = o - e; for (int q = 0; q < NL; q++) fwd(q); b = loss(R + 3); P[i] = o; printf("vrstva %d  výpočet %.5f  číselně %.5f\n", l, G[i], (a - b) / (2 * e)); } return 0; }
  int *id = malloc(N * 4), nt = 0; for (int i = 0; i < N; i++) if (R[i].w > 0 && (hold == -2 || (R[i].fold >= 0 && R[i].fold != hold))) id[nt++] = i; // díl -1 (závěrečná zkouška) se učí jen v konečném modelu
  int BS = 16, step = 0, tot = ep * (nt / BS); double run = 0;
  for (int e = 0; e < ep; e++) { for (int i = nt - 1; i > 0; i--) { int j = rnd() * (i + 1), t = id[i]; id[i] = id[j]; id[j] = t; } run = 0;
    for (int b = 0; b + BS <= nt; b += BS) { memset(G, 0, NP * 4); for (int k = 0; k < BS; k++) { const Rec *r = R + id[b + k]; sample(id[b + k], 1); fwd(0); fwd(1); fwd(2); fwd(3);
          float dm[MC]; for (int c = 0; c < MC; c++) { dm[c] = rnd() < .1f ? 0 : 1 / .9f; for (int x = 0; x < W; x++) A[4][c * W + x] *= dm[c]; } fwd(4); fwd(5); run += loss(r); bwd(5); bwd(4); for (int c = 0; c < MC; c++) for (int x = 0; x < W; x++) D[4][c * W + x] *= dm[c]; bwd(3); bwd(2); bwd(1); bwd(0); }
      step++; float pr = (float)step / tot, lr = 2.5e-3f * (step < 100 ? step / 100.f : 1) * (.5f + .5f * cosf(3.14159f * pr)), c1 = 1 - powf(.9f, step), c2 = 1 - powf(.999f, step);
      for (int i = 0; i < NP; i++) { float g = G[i] / BS; M[i] = .9f * M[i] + .1f * g; V[i] = .999f * V[i] + .001f * g * g; P[i] -= lr * (M[i] / c1 / (sqrtf(V[i] / c2) + 1e-8f) + .02f * P[i]); } } }
  fprintf(stderr, "díl %d: vah %d, plodů %d, chyba %.3f\n", hold, NP, nt, run / nt);
  f = fopen(v[5], "wb"); for (int i = 0; i < N; i++) { sample(i, 0); for (int l = 0; l < NL; l++) fwd(l); fwrite(A[NL], 4, B * W, f); } fclose(f); f = fopen(v[6], "wb"); fwrite(P, 4, NP, f); fclose(f); return 0; }
