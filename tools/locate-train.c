// Učení modelu, který na fotce najde plody (obyčejná malá konvoluční síť nad výřezy 96 × 96 mm). Bez knihoven, jen překladač; volá ho tools/locate-train.mjs.
//   <cil> data.bin <vynechaný díl | -2 = všechno> <výřezů v tisících> <seed> vahy.bin [rozptyl měřítka 0.12]     nebo   <cil> data.bin grad
// data.bin: počet fotek; pak pro každou díl, w, h, počet kroužků, kroužky (x, y, r v mm, 1 = nevíme) a barvy 3 × h × w (float, 2 body na mm)
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#define NL 6
#define T 96
#define Q (T / 4)
typedef struct { int ci, co, k, s, hi, ho; } Lay;
static const Lay L[NL] = { {3,16,5,2,T,T/2}, {16,32,3,2,T/2,Q}, {32,32,3,1,Q,Q}, {32,32,3,1,Q,Q}, {32,48,3,1,Q,Q}, {48,4,1,1,Q,Q} };
static int off[NL + 1], NP; static float *P, *G, *M, *V, *E1;
static float A[NL + 1][48 * T * T / 2], D[NL + 1][48 * T * T / 2];
static unsigned long long rs = 1; static float rnd(void) { rs ^= rs << 13; rs ^= rs >> 7; rs ^= rs << 17; return (rs >> 40) / 16777216.f; }
static float gauss(void) { return sqrtf(-2 * logf(rnd() + 1e-9f)) * cosf(6.2831853f * rnd()); }
static void fwd(int l) { const Lay *a = &L[l]; int n = a->hi, m = a->ho, k = a->k, p = k / 2, s = a->s; const float *w = P + off[l], *b = w + a->ci * a->co * k * k;
  for (int o = 0; o < a->co; o++) for (int y = 0; y < m; y++) { float *r = A[l + 1] + (o * m + y) * m; for (int x = 0; x < m; x++) r[x] = b[o];
    for (int c = 0; c < a->ci; c++) for (int j = 0; j < k; j++) { int yy = y * s - p + j; if (yy < 0 || yy >= n) continue; const float *q = A[l] + (c * n + yy) * n;
      for (int i = 0; i < k; i++) { float v = w[((o * a->ci + c) * k + j) * k + i]; int d = i - p, x0 = d < 0 ? (-d + s - 1) / s : 0, x1 = (n - 1 - d) / s + 1; if (x1 > m) x1 = m; if (s == 1) for (int x = x0; x < x1; x++) r[x] += v * q[x + d]; else for (int x = x0; x < x1; x++) r[x] += v * q[x * 2 + d]; } }
    if (l < NL - 1) for (int x = 0; x < m; x++) r[x] = r[x] > 0 ? r[x] : .05f * r[x]; } }
static void bwd(int l) { const Lay *a = &L[l]; int n = a->hi, m = a->ho, k = a->k, p = k / 2, s = a->s; const float *w = P + off[l]; float *g = G + off[l], *gb = g + a->ci * a->co * k * k; if (l) memset(D[l], 0, a->ci * n * n * sizeof(float));
  for (int o = 0; o < a->co; o++) for (int y = 0; y < m; y++) { float *r = A[l + 1] + (o * m + y) * m, *e = D[l + 1] + (o * m + y) * m; if (l < NL - 1) for (int x = 0; x < m; x++) e[x] *= r[x] > 0 ? 1 : .05f; for (int x = 0; x < m; x++) gb[o] += e[x];
    for (int c = 0; c < a->ci; c++) for (int j = 0; j < k; j++) { int yy = y * s - p + j; if (yy < 0 || yy >= n) continue; const float *q = A[l] + (c * n + yy) * n; float *f = D[l] + (c * n + yy) * n;
      for (int i = 0; i < k; i++) { int z = ((o * a->ci + c) * k + j) * k + i, d = i - p, x0 = d < 0 ? (-d + s - 1) / s : 0, x1 = (n - 1 - d) / s + 1; if (x1 > m) x1 = m; float v = w[z], t = 0;
        if (s == 1) { for (int x = x0; x < x1; x++) t += e[x] * q[x + d]; if (l) for (int x = x0; x < x1; x++) f[x + d] += v * e[x]; } else { for (int x = x0; x < x1; x++) t += e[x] * q[x * 2 + d]; if (l) for (int x = x0; x < x1; x++) f[x * 2 + d] += v * e[x]; } g[z] += t; } } } }
typedef struct { int fold, w, h, n; float *c, *px; } Pic; static Pic *I; static int N;
typedef struct { float x, y, r, ig; } C; static C cs[400]; static int nc; static float scale = .12f;
static void sample(const Pic *p, int aug) { // výřez: otočení, zrcadlení, měřítko, barvy; mimo fotku barva podložky
  float an = aug ? 6.2831853f * rnd() : 0, sc = aug ? expf(scale * gauss()) : 1, mir = aug && rnd() < .5f ? -1 : 1, gn[3] = {1, 1, 1}, of = 0, cx, cy; if (aug && rnd() < .4f) an = 1.5707963f * (int)(4 * rnd());
  if (p->n && rnd() < .7f) { const float *c = p->c + 4 * (int)(rnd() * p->n); cx = c[0] + 30 * gauss(); cy = c[1] + 30 * gauss(); } else { cx = p->w / 2.f * rnd(); cy = p->h / 2.f * rnd(); }
  if (aug) { float all = expf(.12f * gauss()); for (int c = 0; c < 3; c++) gn[c] = all * expf(.07f * gauss()); of = .08f * gauss(); }
  float ca = cosf(an) * sc, sa = sinf(an) * sc; // posun o 1 mm výřezu = vektor ve fotce (mm)
  for (int y = 0; y < T; y++) for (int x = 0; x < T; x++) { float t[3] = {0, 0, 0}; for (int q = 0; q < 4; q++) { float u = mir * (x + .25f + .5f * (q & 1) - T / 2), v = y + .25f + .5f * (q >> 1) - T / 2, X = (cx + u * ca - v * sa) * 2 - .5f, Y = (cy + u * sa + v * ca) * 2 - .5f; int xi = floorf(X), yi = floorf(Y);
      if (xi < 0 || yi < 0 || xi >= p->w - 1 || yi >= p->h - 1) { for (int c = 0; c < 3; c++) t[c] += .25f; continue; } float a = X - xi, b = Y - yi; for (int c = 0; c < 3; c++) { const float *z = p->px + (c * p->h + yi) * p->w + xi; t[c] += .25f * ((z[0] * (1 - a) + z[1] * a) * (1 - b) + (z[p->w] * (1 - a) + z[p->w + 1] * a) * b); } }
    for (int c = 0; c < 3; c++) A[0][(c * T + y) * T + x] = (t[c] * gn[c] + of - .6f) * 2.5f; }
  nc = 0; for (int i = 0; i < p->n && nc < 400; i++) { const float *c = p->c + 4 * i; float dx = (c[0] - cx) / sc, dy = (c[1] - cy) / sc, co = cosf(an), si = sinf(an); C k = { mir * (dx * co + dy * si) + T / 2, -dx * si + dy * co + T / 2, c[2] / sc, c[3] }; if (k.x > -20 && k.y > -20 && k.x < T + 20 && k.y < T + 20) cs[nc++] = k; } }
static double loss(void) { double tot = 0; float *z = A[NL], *d = D[NL]; int n = Q * Q; memset(d, 0, 4 * n * sizeof(float)); static float t[Q * Q], w[Q * Q]; static int own[Q * Q]; int np = 0;
  for (int i = 0; i < n; i++) { t[i] = 0; w[i] = 1; own[i] = -1; }
  for (int k = 0; k < nc; k++) { C *c = cs + k; int bi = (int)floorf(c->x / 4), bj = (int)floorf(c->y / 4); for (int j = 0; j < Q; j++) for (int i = 0; i < Q; i++) { float ex = i * 4 + 2 - c->x, ey = j * 4 + 2 - c->y, e = sqrtf(ex * ex + ey * ey) / c->r; int o = j * Q + i; if (c->ig > 0) { if (e < 1.2f) w[o] = 0; continue; }
      float v = expf(-e * e / (2 * .3f * .3f)); if (i == bi && j == bj) v = 1; if (v > t[o]) { t[o] = v; if (e < .5f || v == 1) own[o] = k; } } if (c->ig <= 0 && bi >= 0 && bj >= 0 && bi < Q && bj < Q) np++; }
  float nm = 1.f / (np > 2 ? np : 2);
  for (int o = 0; o < n; o++) { if (w[o] <= 0) continue; float q = z[o], p = 1 / (1 + expf(-q)), lp = q > 0 ? -logf(1 + expf(-q)) : q - logf(1 + expf(q)), ln = lp - q; // ohnisková chyba jako CenterNet
    if (t[o] == 1) { float g = (1 - p) * (1 - p); tot -= nm * g * lp; d[o] = nm * (-g * (1 - p) + 2 * (1 - p) * p * (1 - p) * lp); } else { float b = 1 - t[o]; b *= b; b *= b; tot -= nm * b * p * p * ln; d[o] = nm * b * (p * p * p - 2 * p * p * (1 - p) * ln); }
    if (own[o] >= 0) { C *c = cs + own[o]; int i = o % Q, j = o / Q; float g[3] = { c->x / 4 - i - .5f, c->y / 4 - j - .5f, logf(c->r / 11) }, k[3] = { .3f, .3f, 2.f }; for (int m = 0; m < 3; m++) { float e = z[(m + 1) * n + o] - g[m], h = m == 2 ? .05f : .1f; tot += nm * k[m] * (fabsf(e) < h ? e * e / (2 * h) : fabsf(e) - h / 2) * .3f; d[(m + 1) * n + o] = nm * k[m] * .3f * (fabsf(e) < h ? e / h : e > 0 ? 1 : -1); } } }
  return tot; }
int main(int n, char **v) { FILE *f = fopen(v[1], "rb"); fread(&N, 4, 1, f); I = calloc(N, sizeof(Pic)); for (int i = 0; i < N; i++) { Pic *p = I + i; fread(p, 4, 4, f); p->c = malloc(16 * p->n + 16); fread(p->c, 16, p->n, f); p->px = malloc(12L * p->w * p->h); if (fread(p->px, 12, (size_t)p->w * p->h, f) != (size_t)p->w * p->h) return 1; } fclose(f);
  for (int l = 0; l < NL; l++) { off[l] = NP; NP += L[l].co * (L[l].ci * L[l].k * L[l].k + 1); } off[NL] = NP; P = calloc(NP, 4); G = calloc(NP, 4); M = calloc(NP, 4); V = calloc(NP, 4); E1 = calloc(NP, 4);
  if (n > 6) scale = atof(v[6]); int grad = !strcmp(v[2], "grad"), hold = grad ? 0 : atoi(v[2]), tot = grad ? 0 : atoi(v[3]) * 1000 / 8; rs = 88172645463325252ULL + (grad ? 0 : 7919ULL * atoi(v[4])); for (int i = 0; i < 50; i++) rnd();
  for (int l = 0; l < NL; l++) { int fan = L[l].ci * L[l].k * L[l].k; for (int i = 0; i < fan * L[l].co; i++) P[off[l] + i] = gauss() * sqrtf((l == NL - 1 ? .1f : 2.f) / fan); } P[NP - 4] = -3;
  if (grad) { sample(I, 1); for (int l = 0; l < NL; l++) fwd(l); loss(); for (int l = NL - 1; l >= 0; l--) bwd(l); for (int l = 0; l < NL; l++) for (int t = 0; t < 3; t++) { int i = off[l] + rnd() * (off[l + 1] - off[l]); float o = P[i], e = 3e-3f; P[i] = o + e; for (int q = 0; q < NL; q++) fwd(q); double a = loss(); P[i] = o - e; for (int q = 0; q < NL; q++) fwd(q); double b = loss(); P[i] = o; printf("vrstva %d  výpočet %.5f  číselně %.5f\n", l, G[i], (a - b) / (2 * e)); } return 0; }
  int *id = malloc(N * 4), nt = 0; for (int i = 0; i < N; i++) if (hold == -2 || I[i].fold != hold) id[nt++] = i; double run = 0;
  for (int s = 1; s <= tot; s++) { memset(G, 0, NP * 4); for (int k = 0; k < 8; k++) { sample(I + id[(int)(rnd() * nt)], 1); for (int l = 0; l < NL; l++) fwd(l); run += loss(); for (int l = NL - 1; l >= 0; l--) bwd(l); }
    float pr = (float)s / tot, lr = 2.5e-3f * (s < 100 ? s / 100.f : 1) * (.5f + .5f * cosf(3.14159f * pr)), c1 = 1 - powf(.9f, s), c2 = 1 - powf(.999f, s); for (int i = 0; i < NP; i++) { float g = G[i] / 8; M[i] = .9f * M[i] + .1f * g; V[i] = .999f * V[i] + .001f * g * g; P[i] -= lr * (M[i] / c1 / (sqrtf(V[i] / c2) + 1e-8f) + .01f * P[i]); }
    if (s % (tot / 4) == 0) { fprintf(stderr, "díl %d: vah %d, krok %d z %d, chyba %.3f\n", hold, NP, s, tot, run / (tot / 4) / 8); run = 0; } }
  f = fopen(v[5], "wb"); fwrite(P, 4, NP, f); fclose(f); return 0; }
