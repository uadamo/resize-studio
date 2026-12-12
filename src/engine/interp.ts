// 1-D C¹ interpolators used to build the smooth deformation field.

export interface Interp {
  f: (x: number) => number;
  df: (x: number) => number;
}

function hermite(xs: number[], ys: number[], ms: number[], extrap: 'const' | 'linear'): Interp {
  const n = xs.length;
  const find = (x: number) => {
    let lo = 0,
      hi = n - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (xs[mid] <= x) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const f = (x: number) => {
    if (n === 1) return ys[0] + (extrap === 'linear' ? ms[0] * (x - xs[0]) : 0);
    if (x <= xs[0]) return ys[0] + (extrap === 'linear' ? ms[0] * (x - xs[0]) : 0);
    if (x >= xs[n - 1]) return ys[n - 1] + (extrap === 'linear' ? ms[n - 1] * (x - xs[n - 1]) : 0);
    const i = find(x);
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t,
      t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * ms[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * ms[i + 1]
    );
  };
  const df = (x: number) => {
    if (n === 1) return extrap === 'linear' ? ms[0] : 0;
    if (x <= xs[0]) return extrap === 'linear' ? ms[0] : 0;
    if (x >= xs[n - 1]) return extrap === 'linear' ? ms[n - 1] : 0;
    const i = find(x);
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    return (
      ((6 * t2 - 6 * t) * ys[i]) / h + (3 * t2 - 4 * t + 1) * ms[i] + ((-6 * t2 + 6 * t) * ys[i + 1]) / h + (3 * t2 - 2 * t) * ms[i + 1]
    );
  };
  return { f, df };
}

/**
 * Cubic Hermite spline that is linear in the data (Catmull-Rom style tangents) with zero slope at
 * both ends and constant extrapolation. Linearity matters: interpolating S and T separately then
 * evaluating S*x+T reproduces any quantity that is constant across knots exactly.
 */
export function clampedSpline(xs: number[], ys: number[]): Interp {
  const n = xs.length;
  const ms = new Array(n).fill(0);
  for (let i = 1; i < n - 1; i++) ms[i] = (ys[i + 1] - ys[i - 1]) / (xs[i + 1] - xs[i - 1]);
  return hermite(xs, ys, ms, 'const');
}

/** Monotone (Fritsch–Carlson PCHIP) interpolation with linear extrapolation using the end secants. */
export function pchip(xs: number[], ys: number[], defaultSlope = 1): Interp {
  const n = xs.length;
  if (n === 1) return hermite(xs, ys, [defaultSlope], 'linear');
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  const ms = new Array(n).fill(0);
  ms[0] = d[0];
  ms[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) ms[i] = 0;
    else {
      const w1 = 2 * (xs[i + 1] - xs[i]) + (xs[i] - xs[i - 1]);
      const w2 = (xs[i + 1] - xs[i]) + 2 * (xs[i] - xs[i - 1]);
      ms[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  return hermite(xs, ys, ms, 'linear');
}
