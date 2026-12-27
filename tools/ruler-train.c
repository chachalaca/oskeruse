// Učení modelu, který na fotce najde milimetrové rysky (malá konvoluční síť nad šedými výřezy 96 × 96). Bez knihoven; volá ho tools/ruler-train.mjs.
//   <cil> data.bin <vynechaný díl | -2> <výřezů v tisících> <seed> vahy.bin     nebo   <cil> data.bin grad   nebo   <cil> data.bin ukazka vystup.pgm
// data.bin: počet fotek; pro každou díl, w, h, počet míst, místa (x, y, směr, půl délky, půl šířky, nejistý okraj, bodů na mm) jako float a w × h bajtů šedé. Čte se přes mmap, takže ji souběžná učení sdílejí.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <fcntl.h>
#define NL 6
#define T 96
#define Q (T / 16)
#define MIDP 5.3f
typedef struct { int ci, co, k, s, hi, ho; } Lay;
static const Lay L[NL] = { {1,12,5,2,T,T/2}, {12,24,3,2,T/2,T/4}, {24,32,3,2,T/4,T/8}, {32,48,3,2,T/8,Q}, {48,48,3,1,Q,Q}, {48,4,1,1,Q,Q} };
static int off[NL + 1], NP; static float *P, *G, *M, *V;
static float A[NL + 1][12 * T * T / 4 + T * T], D[NL + 1][12 * T * T / 4 + T * T];
static unsigned long long rs = 1; static float rnd(void) { rs ^= rs << 13; rs ^= rs >> 7; rs ^= rs << 17; return (rs >> 40) / 16777216.f; }
static float gauss(void) { return sqrtf(-2 * logf(rnd() + 1e-9f)) * cosf(6.2831853f * rnd()); } static float uni(float a, float b) { return a + (b - a) * rnd(); }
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
typedef struct { float x, y, a, hl, hw, ig, per; } Box; typedef struct { int fold, w, h, n; const Box *b; const unsigned char *px; } Pic; static Pic *I; static int N;
static float yp[Q * Q], ya[Q * Q], yl[Q * Q], ww[Q * Q]; // cíl: rysky ano/ne, směr, log rozteče, váha
static float pix(const Pic *p, float X, float Y) { int i = floorf(X), j = floorf(Y); if (i < 0) i = 0, X = 0; if (j < 0) j = 0, Y = 0; if (i > p->w - 2) i = p->w - 2, X = i + 1; if (j > p->h - 2) j = p->h - 2, Y = j + 1; float a = X - i, b = Y - j; const unsigned char *z = p->px + (long)j * p->w + i; return (z[0] * (1 - a) + z[1] * a) * (1 - b) + (z[p->w] * (1 - a) + z[p->w + 1] * a) * b; }
// nakreslené pravítko přes výřez: náhodný směr, rozteč, délky rysek, barvy, průhlednost, číslice jako změť čar
static void draw(void) { float th = uni(-1.5708f, 1.5708f), per = MIDP * expf(uni(-.46f, .46f)), u0 = cosf(th), u1 = sinf(th), cx = uni(8, T - 8), cy = uni(8, T - 8), ph = rnd() * 10, l1 = uni(2.2f, 5), l5 = l1 * uni(1.05f, 1.6f), l10 = l5 * uni(1.05f, 1.7f), tw = uni(.1f, .32f), bg = uni(60, 250), fg = rnd() < .85f ? bg * uni(.05f, .65f) : bg + (255 - bg) * uni(.5f, 1), al = rnd() < .4f ? uni(.1f, .7f) : 1, body = uni(8, 40), gap = rnd() < .5f ? 0 : uni(0, 2), sg = rnd() < .5f ? 1 : -1, bend = rnd() < .3f ? uni(-.004f, .004f) : 0, both = rnd() < .3f ? uni(13, 30) : 1e9f; int half = rnd() < .15f;
  float dg[8][5]; for (int i = 0; i < 8; i++) { dg[i][0] = uni(-1.6f, 1.6f); dg[i][1] = uni(0, 4); dg[i][2] = uni(-1, 1); dg[i][3] = uni(-1, 1); dg[i][4] = uni(.15f, .45f); } float dv = l10 + uni(.3f, 2);
  for (int y = 0; y < T; y++) for (int x = 0; x < T; x++) { float cov = 0, ink = 0; for (int q = 0; q < 9; q++) { float X = (x + (q % 3 + .5f) / 3 - cx) / per, Y = (y + (q / 3 + .5f) / 3 - cy) / per, u = X * u0 + Y * u1 + ph, v = sg * (-X * u1 + Y * u0) + bend * (u - ph) * (u - ph) * per + l1 / 2 + gap; if (v < 0 || v > body) continue; cov += 1 / 9.f; float t = v - gap; if (both < 100 && t > both / 2) t = both - 2 * gap - t; if (t < 0) continue;
      int k = (int)floorf(u + .5f); float e = fabsf(u - k), len = k % 10 == 0 ? l10 : k % 5 == 0 ? l5 : l1; if (e < tw / 2 && t < len) { ink += 1 / 9.f; continue; } if (half) { int k2 = (int)floorf(2 * u + .5f); if ((k2 & 1) && fabsf(u - k2 / 2.f) < tw / 2 && t < l1 * .6f) { ink += 1 / 9.f; continue; } }
      float w = u - 10 * floorf(u / 10 + .5f), z = v - gap - dv; if (fabsf(w) < 2.2f && z > -.5f && z < 4.5f) for (int i = 0; i < 8; i++) { float a = w - dg[i][0], b = z - dg[i][1], n = sqrtf(dg[i][2] * dg[i][2] + dg[i][3] * dg[i][3]) + 1e-6f, s = (a * dg[i][2] + b * dg[i][3]) / n; if (s > 0 && s < 2 && fabsf(a * dg[i][3] - b * dg[i][2]) / n < dg[i][4]) { ink += 1 / 9.f; break; } } }
    float *z = A[0] + y * T + x; *z = *z * (1 - al * cov) + bg * al * cov; *z = *z * (1 - ink) + fg * ink; }
  for (int j = 0; j < Q; j++) for (int i = 0; i < Q; i++) { int o = j * Q + i; float X = (i * 16 + 8 - cx) / per, Y = (j * 16 + 8 - cy) / per, u = X * u0 + Y * u1, v = sg * (-X * u1 + Y * u0) + bend * u * u * per; yp[o] = fabsf(v) < l1 / 2 + 1; ya[o] = th; yl[o] = logf(per / MIDP); ww[o] = yp[o] || fabsf(v) > 14 ? 1 : 0; } }
static void sample(const Pic *p, int syn) { float th = 6.2831853f * rnd(), f, cx, cy; if (rnd() < .5f) th = 1.5707963f * (int)(4 * rnd()) + .04f * gauss(); int mir = rnd() < .5f;
  if (p->n) { const Box *b = p->b + (int)(rnd() * p->n); f = b->per / (MIDP * expf(uni(-.46f, .46f))); if (f < .6f) f = .6f; if (rnd() < .8f) { float t = uni(-b->hl, b->hl); cx = b->x + t * cosf(b->a) + 20 * f * gauss(); cy = b->y + t * sinf(b->a) + 20 * f * gauss(); } else { cx = rnd() * p->w; cy = rnd() * p->h; } } else { f = expf(uni(-.5f, 1)); cx = rnd() * p->w; cy = rnd() * p->h; }
  float c = cosf(th) * f, s = sinf(th) * f, m = mir ? -1 : 1; int q = f > 1.4f ? 3 : 2;
  for (int y = 0; y < T; y++) for (int x = 0; x < T; x++) { float t = 0; for (int k = 0; k < q * q; k++) { float u = m * (x + (k % q + .5f) / q - T / 2), v = y + (k / q + .5f) / q - T / 2; t += pix(p, cx + u * c - v * s - .5f, cy + u * s + v * c - .5f); } A[0][y * T + x] = t / (q * q); }
  for (int j = 0; j < Q; j++) for (int i = 0; i < Q; i++) { int o = j * Q + i; float u = m * (i * 16 + 8 - T / 2), v = j * 16 + 8 - T / 2, X = cx + u * c - v * s, Y = cy + u * s + v * c; yp[o] = 0; ww[o] = 1; ya[o] = yl[o] = 0;
    for (int k = 0; k < p->n; k++) { const Box *b = p->b + k; float dx = X - b->x, dy = Y - b->y, U = fabsf(dx * cosf(b->a) + dy * sinf(b->a)), W = fabsf(-dx * sinf(b->a) + dy * cosf(b->a)); if (U < b->hl && W < b->hw) { yp[o] = 1; ww[o] = 1; float a = b->a - th; ya[o] = mir ? -a : a; yl[o] = logf(b->per / f / MIDP); break; } if (U < b->hl + b->ig && W < b->hw + b->ig) ww[o] = 0; } }
  if (syn) draw();
  float g = expf(.35f * gauss()), of = 25 * gauss(), ns = rnd() < .4f ? 6 * rnd() : 0; if (rnd() < .25f) { static float B[T * T]; memcpy(B, A[0], sizeof B); float w = uni(.1f, .25f); for (int y = 1; y < T - 1; y++) for (int x = 1; x < T - 1; x++) { int o = y * T + x; A[0][o] = B[o] * (1 - 4 * w * .8f) + .8f * w * (B[o - 1] + B[o + 1] + B[o - T] + B[o + T]); } }
  for (int i = 0; i < T * T; i++) { float v = (A[0][i] - 128) * g + 128 + of + ns * gauss(); A[0][i] = ((v < 0 ? 0 : v > 255 ? 255 : v) - 128) / 64; } }
static double loss(void) { double t = 0; float *z = A[NL], *d = D[NL]; int n = Q * Q; memset(d, 0, 4 * n * sizeof(float)); float k = 1.f / 12;
  for (int o = 0; o < n; o++) { if (ww[o] <= 0) continue; float q = z[o], p = 1 / (1 + expf(-q)); t += k * (yp[o] > 0 ? logf(1 + expf(-q)) : logf(1 + expf(q))); d[o] = k * (p - yp[o]); if (yp[o] <= 0) continue; float g[3] = { cosf(2 * ya[o]), sinf(2 * ya[o]), yl[o] }, w[3] = { .5f, .5f, 3 };
    for (int m = 0; m < 3; m++) { float e = z[(m + 1) * n + o] - g[m], h = m == 2 ? .05f : .2f; t += k * w[m] * (fabsf(e) < h ? e * e / (2 * h) : fabsf(e) - h / 2); d[(m + 1) * n + o] = k * w[m] * (fabsf(e) < h ? e / h : e > 0 ? 1 : -1); } }
  return t; }
int main(int c, char **v) { int fd = open(v[1], O_RDONLY); struct stat st; fstat(fd, &st); const char *b = mmap(0, st.st_size, PROT_READ, MAP_SHARED, fd, 0); N = *(int *)b; b += 4; I = calloc(N, sizeof(Pic)); int *rul = malloc(N * 4), *neg = malloc(N * 4), nr = 0, nn = 0, spec = !strcmp(v[2], "grad") || !strcmp(v[2], "ukazka"), hold = spec ? -2 : atoi(v[2]);
  for (int i = 0; i < N; i++) { Pic *p = I + i; memcpy(p, b, 16); b += 16; Box *q = malloc(sizeof(Box) * (p->n + 1)); memcpy(q, b, sizeof(Box) * p->n); p->b = q; b += sizeof(Box) * p->n; p->px = (const unsigned char *)b; b += (long)p->w * p->h; if (p->fold == hold) continue; if (p->n) rul[nr++] = i; else neg[nn++] = i; }
  for (int l = 0; l < NL; l++) { off[l] = NP; NP += L[l].co * (L[l].ci * L[l].k * L[l].k + 1); } off[NL] = NP; P = calloc(NP, 4); G = calloc(NP, 4); M = calloc(NP, 4); V = calloc(NP, 4); rs = 88172645463325252ULL + (spec ? 0 : 7919ULL * atoi(v[4])); for (int i = 0; i < 50; i++) rnd();
  for (int l = 0; l < NL; l++) { int fan = L[l].ci * L[l].k * L[l].k; for (int i = 0; i < fan * L[l].co; i++) P[off[l] + i] = gauss() * sqrtf((l == NL - 1 ? .1f : 2.f) / fan); } P[NP - 4] = -1.5f;
  if (!strcmp(v[2], "ukazka")) { static unsigned char O[8 * T * 14 * T]; for (int k = 0; k < 112; k++) { int syn = k >= 56; sample(I + (syn || k % 4 == 3 ? neg[(int)(rnd() * nn)] : rul[(int)(rnd() * nr)]), syn); for (int y = 0; y < T; y++) for (int x = 0; x < T; x++) { float z = A[0][y * T + x] * 64 + 128; int o = (y / 16) * Q + x / 16; if (yp[o] > 0 && ((x & 15) == 8 && abs((y & 15) - 8) < 3)) z = 255; if (yp[o] > 0) { float U = (x & 15) - 7.5f, W = (y & 15) - 7.5f; if (fabsf(-U * sinf(ya[o]) + W * cosf(ya[o])) < .6f) z = 0; } O[((k / 14) * T + y) * 14 * T + (k % 14) * T + x] = z < 0 ? 0 : z > 255 ? 255 : z; } } FILE *f = fopen(v[3], "wb"); fprintf(f, "P5 %d %d 255\n", 14 * T, 8 * T); fwrite(O, 1, sizeof O, f); fclose(f); return 0; }
  if (spec) { sample(I + rul[3], 0); for (int l = 0; l < NL; l++) fwd(l); loss(); for (int l = NL - 1; l >= 0; l--) bwd(l); for (int l = 0; l < NL; l++) for (int t = 0; t < 3; t++) { int i = off[l] + rnd() * (off[l + 1] - off[l]); float o = P[i], e = 3e-3f; P[i] = o + e; for (int q = 0; q < NL; q++) fwd(q); double a = loss(); P[i] = o - e; for (int q = 0; q < NL; q++) fwd(q); double z = loss(); P[i] = o; printf("vrstva %d  výpočet %.5f  číselně %.5f\n", l, G[i], (a - z) / (2 * e)); } return 0; }
  int tot = atoi(v[3]) * 1000 / 16; double run = 0;
  for (int s = 1; s <= tot; s++) { memset(G, 0, NP * 4); for (int k = 0; k < 16; k++) { int syn = k < 5; sample(I + (syn || k >= 10 ? neg[(int)(rnd() * nn)] : rul[(int)(rnd() * nr)]), syn); for (int l = 0; l < NL; l++) fwd(l); run += loss(); for (int l = NL - 1; l >= 0; l--) bwd(l); }
    float lr = 2.5e-3f * (s < 100 ? s / 100.f : 1) * (.5f + .5f * cosf(3.14159f * s / tot)), c1 = 1 - powf(.9f, s), c2 = 1 - powf(.999f, s); for (int i = 0; i < NP; i++) { float g = G[i] / 16; M[i] = .9f * M[i] + .1f * g; V[i] = .999f * V[i] + .001f * g * g; P[i] -= lr * (M[i] / c1 / (sqrtf(V[i] / c2) + 1e-8f) + .01f * P[i]); }
    if (s % (tot / 4) == 0) { fprintf(stderr, "díl %d: vah %d, krok %d z %d, chyba %.3f\n", hold, NP, s, tot, run / (tot / 4) / 16); run = 0; } }
  FILE *f = fopen(v[5], "wb"); fwrite(P, 4, NP, f); fclose(f); return 0; }
