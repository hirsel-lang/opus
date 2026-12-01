/* Pure-C IEEE-754 double-precision cos() for aarch64-apple-darwin.
 *
 * Hirsel's Darwin libSystem allowlist omits _cos; libopus calls cos() only
 * from celt_cos_norm(x) = cos(0.5 * pi * x) in celt/vq.c. Compiling this
 * translation unit into the Darwin LTO link resolves _cos internally, and
 * foreign-archive.sh localizes it so only _hopus_* symbols are exported.
 */
#include <stdint.h>

double cos(double x)
{
    const double two_over_pi = 0.6366197723675813430755350534900574;
    const double pi_over_2_hi = 1.5707963267948965579989817342720926;
    const double pi_over_2_lo = 6.1232339957367660358688201472919830e-17;

    if (x < 0.0) x = -x;
    if (!(x >= 0.0 && x < 1.0e15)) return x - x;

    int64_t k = (int64_t)(x * two_over_pi + 0.5);
    double kd = (double)k;
    double r = (x - kd * pi_over_2_hi) - kd * pi_over_2_lo;
    double r2 = r * r;

    double res;
    if ((k & 1) == 0) {
        res = 1.0 + r2 * (-0.5
            + r2 * (4.166666666666666435e-2
            + r2 * (-1.388888888888888942e-3
            + r2 * (2.480158730158730159e-5
            + r2 * (-2.755731922398589251e-7
            + r2 * (2.087675698786809898e-9
            + r2 * (-1.147074559772972452e-11)))))));
    } else {
        res = r * (1.0 + r2 * (-1.666666666666666574e-1
            + r2 * (8.333333333333333218e-3
            + r2 * (-1.984126984126984127e-4
            + r2 * (2.755731922398588835e-6
            + r2 * (-2.505210838544172022e-8
            + r2 * (1.605904383682161334e-10
            + r2 * (-7.647163731819816410e-13))))))));
    }

    int quad = (int)(k & 3);
    if (quad == 1 || quad == 2) res = -res;
    return res;
}
