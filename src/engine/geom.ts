// Basic vector and cubic Bézier utilities. All units are centimetres, y points down.

export interface Vec {
  x: number;
  y: number;
}
export type Cubic = [Vec, Vec, Vec, Vec];

export const vec = (x: number, y: number): Vec => ({ x, y });
export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Vec, s: number): Vec => ({ x: a.x * s, y: a.y * s });
export const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y;
export const cross = (a: Vec, b: Vec) => a.x * b.y - a.y * b.x;
export const len = (a: Vec) => Math.hypot(a.x, a.y);
export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
export const lerp = (a: Vec, b: Vec, t: number): Vec => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const norm = (a: Vec): Vec => {
  const l = len(a);
  return l < 1e-12 ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l };
};
export const isZero = (a: Vec, eps = 1e-9) => Math.abs(a.x) < eps && Math.abs(a.y) < eps;

export function evalC(c: Cubic, t: number): Vec {
  const mt = 1 - t;
  const a = mt * mt * mt,
    b = 3 * mt * mt * t,
    d = 3 * mt * t * t,
    e = t * t * t;
  return {
    x: a * c[0].x + b * c[1].x + d * c[2].x + e * c[3].x,
    y: a * c[0].y + b * c[1].y + d * c[2].y + e * c[3].y,
  };
}

export function derivC(c: Cubic, t: number): Vec {
  const mt = 1 - t;
  const a = 3 * mt * mt,
    b = 6 * mt * t,
    d = 3 * t * t;
  return {
    x: a * (c[1].x - c[0].x) + b * (c[2].x - c[1].x) + d * (c[3].x - c[2].x),
    y: a * (c[1].y - c[0].y) + b * (c[2].y - c[1].y) + d * (c[3].y - c[2].y),
  };
}

/** Tangent direction at t, robust to degenerate (zero-length) handles. */
export function tangentC(c: Cubic, t: number): Vec {
  let d = derivC(c, t);
  if (len(d) < 1e-9) d = derivC(c, Math.min(1, Math.max(0, t + (t < 0.5 ? 1e-3 : -1e-3))));
  if (len(d) < 1e-9) d = sub(c[3], c[0]);
  return norm(d);
}

export function splitC(c: Cubic, t: number): [Cubic, Cubic] {
  const p01 = lerp(c[0], c[1], t),
    p12 = lerp(c[1], c[2], t),
    p23 = lerp(c[2], c[3], t);
  const p012 = lerp(p01, p12, t),
    p123 = lerp(p12, p23, t);
  const m = lerp(p012, p123, t);
  return [
    [c[0], p01, p012, m],
    [m, p123, p23, c[3]],
  ];
}

const GL_X = [-0.906179845938664, -0.538469310105683, 0, 0.538469310105683, 0.906179845938664];
const GL_W = [0.236926885056189, 0.478628670499366, 0.568888888888889, 0.478628670499366, 0.236926885056189];

/** Arc length of a cubic between t0 and t1 (composite Gauss–Legendre). */
export function lengthC(c: Cubic, t0 = 0, t1 = 1, parts = 12): number {
  if (isStraightC(c)) return dist(evalC(c, t0), evalC(c, t1));
  let total = 0;
  const h = (t1 - t0) / parts;
  for (let p = 0; p < parts; p++) {
    const a = t0 + p * h;
    for (let i = 0; i < 5; i++) {
      const t = a + (h * (GL_X[i] + 1)) / 2;
      total += (GL_W[i] * h * len(derivC(c, t))) / 2;
    }
  }
  return total;
}

export function isStraightC(c: Cubic, eps = 1e-6): boolean {
  const ch = sub(c[3], c[0]);
  const l = len(ch);
  if (l < 1e-9) return true;
  const n = { x: -ch.y / l, y: ch.x / l };
  return Math.abs(dot(sub(c[1], c[0]), n)) < eps && Math.abs(dot(sub(c[2], c[0]), n)) < eps;
}

/** Parameters t in [0,1] where the curve's y equals `y` (sorted). */
export function solveY(c: Cubic, y: number): number[] {
  const N = 48;
  const f = (t: number) => evalC(c, t).y - y;
  const roots: number[] = [];
  let ta = 0,
    fa = f(0);
  if (Math.abs(fa) < 1e-10) roots.push(0);
  for (let i = 1; i <= N; i++) {
    const tb = i / N;
    const fb = f(tb);
    if (Math.abs(fb) < 1e-10) {
      roots.push(tb);
    } else if (fa * fb < 0 && Math.abs(fa) >= 1e-10) {
      let lo = ta,
        hi = tb,
        flo = fa;
      for (let k = 0; k < 60; k++) {
        const mid = (lo + hi) / 2;
        const fm = f(mid);
        if (flo * fm <= 0) hi = mid;
        else {
          lo = mid;
          flo = fm;
        }
      }
      roots.push((lo + hi) / 2);
    }
    ta = tb;
    fa = fb;
  }
  const out: number[] = [];
  for (const r of roots) if (!out.some((o) => Math.abs(o - r) < 1e-7)) out.push(r);
  return out.sort((a, b) => a - b);
}

export function flattenC(c: Cubic, tol = 0.02): Vec[] {
  if (isStraightC(c)) return [c[0], c[3]];
  const l = lengthC(c, 0, 1, 4);
  const n = Math.max(4, Math.min(200, Math.ceil(l / Math.max(tol * 10, 0.05))));
  const pts: Vec[] = [];
  for (let i = 0; i <= n; i++) pts.push(evalC(c, i / n));
  return pts;
}

/** Closest parameter on cubic to point p (coarse sampling + refinement). */
export function closestT(c: Cubic, p: Vec): { t: number; d: number } {
  let best = 0,
    bd = Infinity;
  const N = 40;
  for (let i = 0; i <= N; i++) {
    const d = dist(evalC(c, i / N), p);
    if (d < bd) {
      bd = d;
      best = i / N;
    }
  }
  let step = 1 / N;
  for (let k = 0; k < 20; k++) {
    step /= 2;
    for (const cand of [best - step, best + step]) {
      if (cand < 0 || cand > 1) continue;
      const d = dist(evalC(c, cand), p);
      if (d < bd) {
        bd = d;
        best = cand;
      }
    }
  }
  return { t: best, d: bd };
}

export function rotatePt(p: Vec, c: Vec, ang: number): Vec {
  const s = Math.sin(ang),
    co = Math.cos(ang);
  const d = sub(p, c);
  return { x: c.x + d.x * co - d.y * s, y: c.y + d.x * s + d.y * co };
}
