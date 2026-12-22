/* WebAssembly SIMD kernels for the neural code in libopus 1.5.2, which ships
   them only for x86 and ARM. Adapted from dnn/vec.h (BSD-3-Clause, see
   COPYING.opus). Each gives the same bits as the plain C version there: float
   sums keep their order, and the 8-bit kernels sum integers. The plain C sums
   those integers in floats, so it can round differently only when a sum passes
   2^24, which takes more than 1032 inputs, all close to full scale. */
#ifndef VEC_WASM_H
#define VEC_WASM_H

#include <wasm_simd128.h>
#include "os_support.h"

#define MAX_INPUTS (2048)

static inline v128_t wasm_madd(v128_t sum, v128_t a, v128_t b)
{
   return wasm_f32x4_add(sum, wasm_f32x4_mul(a, b));
}

static inline void sgemv16x1(float *out, const float *weights, int rows, int cols, int col_stride, const float *x)
{
   int i, j;
   for (i=0;i<rows;i+=16)
   {
      const float *w = &weights[i];
      v128_t y0, y1, y2, y3;
      y0 = y1 = y2 = y3 = wasm_f32x4_const_splat(0.f);
      for (j=0;j<cols;j++)
      {
         v128_t xj = wasm_v128_load32_splat(&x[j]);
         y0 = wasm_madd(y0, wasm_v128_load(w), xj);
         y1 = wasm_madd(y1, wasm_v128_load(w+4), xj);
         y2 = wasm_madd(y2, wasm_v128_load(w+8), xj);
         y3 = wasm_madd(y3, wasm_v128_load(w+12), xj);
         w += col_stride;
      }
      wasm_v128_store(&out[i], y0);
      wasm_v128_store(&out[i+4], y1);
      wasm_v128_store(&out[i+8], y2);
      wasm_v128_store(&out[i+12], y3);
   }
}

static inline void sgemv8x1(float *out, const float *weights, int rows, int cols, int col_stride, const float *x)
{
   int i, j;
   for (i=0;i<rows;i+=8)
   {
      const float *w = &weights[i];
      v128_t y0, y1;
      y0 = y1 = wasm_f32x4_const_splat(0.f);
      for (j=0;j<cols;j++)
      {
         v128_t xj = wasm_v128_load32_splat(&x[j]);
         y0 = wasm_madd(y0, wasm_v128_load(w), xj);
         y1 = wasm_madd(y1, wasm_v128_load(w+4), xj);
         w += col_stride;
      }
      wasm_v128_store(&out[i], y0);
      wasm_v128_store(&out[i+4], y1);
   }
}

static inline void sgemv(float *out, const float *weights, int rows, int cols, int col_stride, const float *x)
{
   if ((rows&0xf) == 0) sgemv16x1(out, weights, rows, cols, col_stride, x);
   else if ((rows&0x7) == 0) sgemv8x1(out, weights, rows, cols, col_stride, x);
   else {
      int i, j;
      for (i=0;i<rows;i++)
      {
         out[i] = 0;
         for (j=0;j<cols;j++) out[i] += weights[j*col_stride + i]*x[j];
      }
   }
}

static inline void sparse_sgemv8x4(float *out, const float *w, const int *idx, int rows, const float *x)
{
   int i, j, k;
   for (i=0;i<rows;i+=8)
   {
      int cols = *idx++;
      v128_t y0, y1;
      y0 = y1 = wasm_f32x4_const_splat(0.f);
      for (j=0;j<cols;j++)
      {
         const float *xp = &x[*idx++];
         for (k=0;k<4;k++)
         {
            v128_t xj = wasm_v128_load32_splat(&xp[k]);
            y0 = wasm_madd(y0, wasm_v128_load(w), xj);
            y1 = wasm_madd(y1, wasm_v128_load(w+4), xj);
            w += 8;
         }
      }
      wasm_v128_store(&out[i], y0);
      wasm_v128_store(&out[i+4], y1);
   }
}

/* x[i] = (opus_int8)floor(.5 + 127*_x[i]), rounding halves up exactly. cols is
   a multiple of 4. */
static inline void wasm_quantize(opus_int16 *x, const float *_x, int cols)
{
   int i;
   for (i=0;i<cols;i+=4)
   {
      v128_t v = wasm_f32x4_mul(wasm_v128_load(&_x[i]), wasm_f32x4_const_splat(127.f));
      v128_t f = wasm_f32x4_floor(v);
      v128_t up = wasm_f32x4_ge(wasm_f32x4_sub(v, f), wasm_f32x4_const_splat(.5f));
      v128_t n = wasm_i32x4_sub(wasm_i32x4_trunc_sat_f32x4(f), up);
      n = wasm_i32x4_shr(wasm_i32x4_shl(n, 24), 24);
      wasm_v128_store64_lane(&x[i], wasm_i16x8_narrow_i32x4(n, n), 0);
   }
}

/* Add one 8x4 block of weights times four inputs. Each sum holds two rows, as
   two partial sums per row. */
#define WASM_BLOCK_8X4(s, w, xp) do { \
   v128_t xj = wasm_v128_load64_splat(xp); \
   s[0] = wasm_i32x4_add(s[0], wasm_i32x4_dot_i16x8(wasm_i16x8_load8x8(w), xj)); \
   s[1] = wasm_i32x4_add(s[1], wasm_i32x4_dot_i16x8(wasm_i16x8_load8x8((w)+8), xj)); \
   s[2] = wasm_i32x4_add(s[2], wasm_i32x4_dot_i16x8(wasm_i16x8_load8x8((w)+16), xj)); \
   s[3] = wasm_i32x4_add(s[3], wasm_i32x4_dot_i16x8(wasm_i16x8_load8x8((w)+24), xj)); \
} while (0)

static inline void wasm_store_rows(float *out, const float *scale, v128_t a, v128_t b)
{
   v128_t sum = wasm_i32x4_add(wasm_i32x4_shuffle(a, b, 0, 2, 4, 6),
                               wasm_i32x4_shuffle(a, b, 1, 3, 5, 7));
   wasm_v128_store(out, wasm_f32x4_mul(wasm_f32x4_convert_i32x4(sum), wasm_v128_load(scale)));
}

static inline void sparse_cgemv8x4(float *out, const opus_int8 *w, const int *idx, const float *scale, int rows, int cols, const float *_x)
{
   int i, j;
   opus_int16 x[MAX_INPUTS];
   wasm_quantize(x, _x, cols);
   for (i=0;i<rows;i+=8)
   {
      int colblocks = *idx++;
      v128_t s[4];
      s[0] = s[1] = s[2] = s[3] = wasm_i32x4_const_splat(0);
      for (j=0;j<colblocks;j++)
      {
         WASM_BLOCK_8X4(s, w, &x[*idx]);
         idx++;
         w += 32;
      }
      wasm_store_rows(&out[i], &scale[i], s[0], s[1]);
      wasm_store_rows(&out[i+4], &scale[i+4], s[2], s[3]);
   }
}

static inline void cgemv8x4(float *out, const opus_int8 *w, const float *scale, int rows, int cols, const float *_x)
{
   int i, j;
   opus_int16 x[MAX_INPUTS];
   wasm_quantize(x, _x, cols);
   for (i=0;i<rows;i+=8)
   {
      v128_t s[4];
      s[0] = s[1] = s[2] = s[3] = wasm_i32x4_const_splat(0);
      for (j=0;j<cols;j+=4)
      {
         WASM_BLOCK_8X4(s, w, &x[j]);
         w += 32;
      }
      wasm_store_rows(&out[i], &scale[i], s[0], s[1]);
      wasm_store_rows(&out[i+4], &scale[i+4], s[2], s[3]);
   }
}

static inline v128_t exp4_approx(v128_t x)
{
   v128_t whole, frac, y;
   x = wasm_f32x4_mul(x, wasm_f32x4_const_splat(1.44269504f));
   whole = wasm_f32x4_floor(x);
   frac = wasm_f32x4_sub(x, whole);
   y = wasm_madd(wasm_f32x4_const_splat(0.22606716f), wasm_f32x4_const_splat(0.078024523f), frac);
   y = wasm_madd(wasm_f32x4_const_splat(0.69583354f), frac, y);
   y = wasm_madd(wasm_f32x4_const_splat(0.99992522f), frac, y);
   y = wasm_i32x4_add(y, wasm_i32x4_shl(wasm_i32x4_trunc_sat_f32x4(whole), 23));
   y = wasm_v128_and(y, wasm_i32x4_const_splat(0x7fffffff));
   return wasm_v128_and(y, wasm_f32x4_ge(whole, wasm_f32x4_const_splat(-50.f)));
}

static inline float lpcnet_exp(float x)
{
   return wasm_f32x4_extract_lane(exp4_approx(wasm_f32x4_splat(x)), 0);
}

static inline v128_t tanh4_approx(v128_t x)
{
   v128_t x2 = wasm_f32x4_mul(x, x);
   v128_t num = wasm_madd(wasm_f32x4_const_splat(96.39235687f), wasm_f32x4_const_splat(0.60863042f), x2);
   v128_t den = wasm_madd(wasm_f32x4_const_splat(413.36801147f), wasm_f32x4_const_splat(11.88600922f), x2);
   num = wasm_madd(wasm_f32x4_const_splat(952.52801514f), num, x2);
   den = wasm_madd(wasm_f32x4_const_splat(952.72399902f), den, x2);
   num = wasm_f32x4_div(wasm_f32x4_mul(num, x), den);
   return wasm_f32x4_max(wasm_f32x4_const_splat(-1.f), wasm_f32x4_min(wasm_f32x4_const_splat(1.f), num));
}

static inline v128_t sigmoid4_approx(v128_t x)
{
   v128_t half = wasm_f32x4_const_splat(.5f);
   return wasm_madd(half, half, tanh4_approx(wasm_f32x4_mul(half, x)));
}

#define WASM_MAP(name, map) \
static inline void name(float *y, const float *x, int N) \
{ \
   int i; \
   for (i=0;i<N-3;i+=4) wasm_v128_store(&y[i], map(wasm_v128_load(&x[i]))); \
   for (;i<N;i++) y[i] = wasm_f32x4_extract_lane(map(wasm_f32x4_splat(x[i])), 0); \
}
WASM_MAP(softmax, exp4_approx)
WASM_MAP(vec_tanh, tanh4_approx)
WASM_MAP(vec_sigmoid, sigmoid4_approx)
#undef WASM_MAP

#define SCALE (128.f*127.f)
#define SCALE_1 (1.f/128.f/127.f)

#endif
