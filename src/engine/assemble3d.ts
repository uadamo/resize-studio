import ClipperLib from 'clipper-lib';
import type { SolveResult } from './solve';
import type { Anchor, LineKey } from '../model/types';
import { cubicBetween, flattenOutline, forwardIds, indexOfId, rimRanges, signedArea } from './outline';
import { evalC, type Vec } from './geom';
import { inside } from './eyelets';
import { breastModel } from './sizing';
import { commonEdges } from '../model/commonLines';

/**
 * Builds an approximate 3D picture of the sewn corset (one half; the viewer mirrors it).
 *
 * At every height the pieces are laid side by side, centre front to centre back, around an elliptical cross-section
 * whose half-perimeter is the sum of the piece widths at that height plus half the lacing gap. So each piece keeps its
 * width along the body and its length up the body (seams that slope in or out shorten the height a little). The cup is
 * a dome closed over the corset's cup line, raised until its surface area equals the area of the cup pieces.
 */

export interface V3 {
  x: number;
  y: number;
  z: number;
}
export interface Mesh3 {
  positions: number[];
  indices: number[];
}
export interface AssembledPiece {
  id: string;
  name: string;
  mesh: Mesh3;
  outline: V3[];
}
export interface Assembly {
  pieces: AssembledPiece[];
  lines: { key: LineKey; pts: V3[] }[];
  cupLine: V3[];
  /** the cup: `height` is the breast projection used, `edge` its top edge, `full` when the cup pieces cover more than the whole modelled breast */
  cup?: Mesh3 & { height: number; edge: V3[]; full: boolean; breast: Mesh3 };
  /** the cup pieces placed on the breast: lower pieces along the cup line, upper pieces on the middle seam */
  cupPieces: CupPiece3[];
  /** common lines between cup pieces, on the breast */
  commonLines: { label: string; pts: V3[] }[];
  /** the lower cup piece at centre front */
  cfPiece?: string;
  eyelets: { c: V3; n: V3; R: number }[];
  /** full circumference (both halves + lacing gap) at each reference line, measured on the model */
  girth: { key: LineKey; cm: number }[];
  bounds: { min: V3; max: V3 };
}

export interface CupPiece3 {
  id: string;
  name: string;
  role: 'lower' | 'upper';
  mesh: Mesh3;
  outline: V3[];
}

export interface AssembleOpts {
  /** lower cup pieces from the side to centre front instead of the cup tab's order */
  cupSwap?: boolean;
  /** front-to-back depth of the body as a fraction of its side-to-side width */
  depthRatio: number;
  /** total opening at the back */
  gap: number;
  /** mesh cell size, cm */
  cell?: number;
}

const idsPolyline = (o: Anchor[], ids: string[], k = 12): Vec[] => {
  const pts: Vec[] = [];
  for (let i = 0; i < ids.length - 1; i++) {
    const c = cubicBetween(o, ids[i], ids[i + 1]);
    for (let j = i ? 1 : 0; j <= k; j++) pts.push(evalC(c, j / k));
  }
  return pts;
};

/** x of a polyline (running roughly top → bottom) at height y; clamped to its ends */
function seamX(pl: Vec[], y: number): number {
  let top = pl[0],
    bot = pl[0];
  for (const p of pl) {
    if (p.y < top.y) top = p;
    if (p.y > bot.y) bot = p;
  }
  if (y <= top.y) return top.x;
  if (y >= bot.y) return bot.x;
  for (let i = 0; i < pl.length - 1; i++) {
    const a = pl[i],
      b = pl[i + 1];
    if ((a.y <= y && y <= b.y) || (b.y <= y && y <= a.y)) {
      const t = b.y === a.y ? 0 : (y - a.y) / (b.y - a.y);
      return a.x + (b.x - a.x) * t;
    }
  }
  return top.x;
}

/** closed polyline with no segment longer than `max` (so it follows the curved surface once mapped) */
export function densify(poly: Vec[], max = 0.5): Vec[] {
  const out: Vec[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / max));
    for (let k = 0; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  out.push(poly[0]);
  return out;
}

// ---------------------------------------------------------------- triangulation

/** ear clipping for a small simple polygon; returns index triples */
export function earclip(poly: Vec[]): number[] {
  const n = poly.length;
  if (n < 3) return [];
  let idx = [...Array(n).keys()];
  if (signedArea(poly) < 0) idx.reverse();
  const tri: number[] = [];
  const cr = (a: Vec, b: Vec, c: Vec) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let found = false;
    for (let i = 0; i < idx.length; i++) {
      const ia = idx[(i - 1 + idx.length) % idx.length],
        ib = idx[i],
        ic = idx[(i + 1) % idx.length];
      const a = poly[ia],
        b = poly[ib],
        c = poly[ic];
      if (cr(a, b, c) <= 1e-12) continue;
      let ok = true;
      for (const j of idx) {
        if (j === ia || j === ib || j === ic) continue;
        const p = poly[j];
        if (cr(a, b, p) >= 0 && cr(b, c, p) >= 0 && cr(c, a, p) >= 0) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      tri.push(ia, ib, ic);
      idx.splice(i, 1);
      found = true;
      break;
    }
    if (!found) break;
  }
  if (idx.length === 3) tri.push(idx[0], idx[1], idx[2]);
  else for (let i = 1; i < idx.length - 1; i++) tri.push(idx[0], idx[i], idx[i + 1]); // degenerate leftovers: fan
  return tri;
}

const S = 1000;
/** Triangulates polygon `poly` on a square grid of `cell`; vertices on shared cell edges are merged. */
export function gridMesh(poly: Vec[], cell: number): { pts: Vec[]; tri: number[] } {
  const subj = [poly.map((p) => ({ X: Math.round(p.x * S), Y: Math.round(p.y * S) }))];
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const p of poly) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const pts: Vec[] = [];
  const tri: number[] = [];
  const key = new Map<string, number>();
  const vid = (X: number, Y: number) => {
    const k = `${X},${Y}`;
    let i = key.get(k);
    if (i === undefined) {
      i = pts.length;
      key.set(k, i);
      pts.push({ x: X / S, y: Y / S });
    }
    return i;
  };
  const c = new ClipperLib.Clipper();
  for (let y = minY; y < maxY; y += cell)
    for (let x = minX; x < maxX; x += cell) {
      const x1 = Math.min(x + cell, maxX),
        y1 = Math.min(y + cell, maxY);
      const rect = [
        { X: Math.round(x * S), Y: Math.round(y * S) },
        { X: Math.round(x1 * S), Y: Math.round(y * S) },
        { X: Math.round(x1 * S), Y: Math.round(y1 * S) },
        { X: Math.round(x * S), Y: Math.round(y1 * S) },
      ];
      const corners = [
        { x, y },
        { x: x1, y },
        { x: x1, y: y1 },
        { x, y: y1 },
      ];
      let polys: { X: number; Y: number }[][];
      if (corners.every((q) => inside(poly, q)) && !poly.some((p) => p.x > x && p.x < x1 && p.y > y && p.y < y1)) polys = [rect];
      else {
        c.Clear();
        c.AddPaths(subj, ClipperLib.PolyType.ptSubject, true);
        c.AddPath(rect, ClipperLib.PolyType.ptClip, true);
        const sol: { X: number; Y: number }[][] = [];
        c.Execute(ClipperLib.ClipType.ctIntersection, sol, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
        polys = sol;
      }
      for (const pg of polys) {
        const ids = pg.map((q) => vid(q.X, q.Y));
        const t = earclip(ids.map((i) => pts[i]));
        for (const k of t) tri.push(ids[k]);
      }
    }
  return { pts, tri };
}

// ---------------------------------------------------------------- the body form

class Ellipse {
  private th: number[] = [];
  private L: number[] = [];
  half: number;
  r: number;
  constructor(r: number) {
    this.r = r;
    const N = 720;
    let acc = 0;
    let prev = { x: 0, z: r };
    for (let j = 0; j <= N; j++) {
      const t = (Math.PI * j) / N;
      const p = { x: Math.sin(t), z: r * Math.cos(t) };
      acc += Math.hypot(p.x - prev.x, p.z - prev.z);
      prev = p;
      this.th.push(t);
      this.L.push(acc);
    }
    this.half = acc;
  }
  /** angle (0 = centre front, π = centre back) at arc length `s` on the unit ellipse */
  theta(s: number): number {
    if (s <= 0) return (s / this.L[1]) * this.th[1];
    const L = this.L;
    if (s >= L[L.length - 1]) return Math.PI;
    let lo = 0,
      hi = L.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (L[m] < s) lo = m;
      else hi = m;
    }
    const t = (s - L[lo]) / (L[hi] - L[lo] || 1);
    return this.th[lo] + (this.th[hi] - this.th[lo]) * t;
  }
}

export function assemble(r: SolveResult, opts: AssembleOpts): Assembly {
  const cell = opts.cell ?? 1;
  const gapHalf = Math.max(0, opts.gap) / 2;
  const E = new Ellipse(opts.depthRatio);

  type P = { id: string; name: string; out: Anchor[]; yw: number; L: Vec[]; R: Vec[]; poly: Vec[]; hMin: number; hMax: number };
  const ps: P[] = [];
  for (const c of r.corset) {
    const w = c.lines.find((l) => l.key === 'waist') ?? c.lines[0];
    if (!w) continue;
    const poly = flattenOutline(c.out, 0.03);
    const ys = poly.map((p) => p.y);
    const yw = (w.L.y + w.R.y) / 2;
    ps.push({
      id: c.piece.id,
      name: c.piece.name,
      out: c.out,
      yw,
      L: idsPolyline(c.out, c.seams.left),
      R: idsPolyline(c.out, c.seams.right),
      poly,
      hMin: yw - Math.max(...ys),
      hMax: yw - Math.min(...ys),
    });
  }
  const empty: Assembly = { pieces: [], cupPieces: [], commonLines: [], lines: [], cupLine: [], eyelets: [], girth: [], bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } } };
  if (!ps.length) return empty;

  // height grid
  const step = 0.25;
  const h0 = Math.min(...ps.map((p) => p.hMin)) - 1;
  const h1 = Math.max(...ps.map((p) => p.hMax)) + 1;
  const K = Math.ceil((h1 - h0) / step) + 1;
  const hs = Array.from({ length: K }, (_, k) => h0 + k * step);
  const W = ps.map((p) => hs.map((h) => Math.max(0.05, seamX(p.R, p.yw - h) - seamX(p.L, p.yw - h))));
  const cum = ps.map((_, i) => hs.map((_, k) => W.slice(0, i).reduce((s, w) => s + w[k], 0)));
  const C = hs.map((_, k) => W.reduce((s, w) => s + w[k], 0) + gapHalf);
  // smooth the cross-section size a little so ripples in the seams don't make the surface bumpy
  const a = C.map((_, k) => {
    let s = 0,
      n = 0;
    for (let j = Math.max(0, k - 4); j <= Math.min(K - 1, k + 4); j++) {
      s += C[j];
      n++;
    }
    return s / n / E.half;
  });
  // vertical position: the length up the body is kept, so where the body narrows or widens it rises less
  const Z: number[] = [0];
  for (let k = 1; k < K; k++) {
    const dR = ((a[k] - a[k - 1]) * (1 + opts.depthRatio)) / 2;
    Z.push(Z[k - 1] + Math.sqrt(Math.max(step * step - dR * dR, 0.3 * step * step)));
  }
  const kw = Math.round(-h0 / step);
  const zOff = Z[Math.max(0, Math.min(K - 1, kw))];
  for (let k = 0; k < K; k++) Z[k] -= zOff;

  const at = (arr: number[], h: number) => {
    const f = (h - h0) / step;
    if (f <= 0) return arr[0] + (arr.length > 1 ? (arr[1] - arr[0]) * f : 0);
    if (f >= K - 1) return arr[K - 1] + (arr[K - 1] - arr[K - 2]) * (f - (K - 1));
    const k = Math.floor(f);
    return arr[k] + (arr[k + 1] - arr[k]) * (f - k);
  };
  const atC = (arr: number[], h: number) => at(arr, Math.max(h0, Math.min(h1, h)));

  /** a point on the body form at arc length s from centre front and height h; `lift` pushes it out from the surface */
  const onBody = (s: number, h: number, lift = 0): { v: V3; n: V3 } => {
    const A = atC(a, h);
    const th = E.theta(s / A);
    const x = A * Math.sin(th),
      z = A * opts.depthRatio * Math.cos(th);
    const nx = x / (A * A),
      nz = z / (A * A * opts.depthRatio * opts.depthRatio);
    const nl = Math.hypot(nx, nz) || 1;
    const n = { x: nx / nl, y: 0, z: nz / nl };
    return { v: { x: x + n.x * lift, y: at(Z, h), z: z + n.z * lift }, n };
  };
  /** pattern point of piece i → (arc length from centre front, height) */
  const sh = (i: number, p: Vec): Vec => {
    const P = ps[i];
    const h = P.yw - p.y;
    const xl = seamX(P.L, p.y),
      xr = seamX(P.R, p.y);
    const u = (p.x - xl) / Math.max(1e-3, xr - xl);
    return { x: atC(cum[i], h) + u * atC(W[i], h), y: h };
  };
  const map = (i: number, p: Vec, lift = 0) => {
    const q = sh(i, p);
    return onBody(q.x, q.y, lift);
  };

  const pieces: AssembledPiece[] = ps.map((P, i) => {
    const g = gridMesh(P.poly, cell);
    const positions: number[] = [];
    for (const q of g.pts) {
      const v = map(i, q).v;
      positions.push(v.x, v.y, v.z);
    }
    return { id: P.id, name: P.name, mesh: { positions, indices: g.tri }, outline: densify(P.poly).map((q) => map(i, q, 0.04).v) };
  });

  const lines: Assembly['lines'] = [];
  r.corset.forEach((c) => {
    const i = ps.findIndex((p) => p.id === c.piece.id);
    if (i < 0) return;
    for (const l of c.lines) {
      if (l.ghostL || l.ghostR) continue;
      const pts: V3[] = [];
      for (let t = 0; t <= 16; t++) pts.push(map(i, { x: l.L.x + ((l.R.x - l.L.x) * t) / 16, y: l.L.y + ((l.R.y - l.L.y) * t) / 16 }, 0.06).v);
      lines.push({ key: l.key, pts });
    }
  });

  // girth at each reference line, from the centre front piece
  const girth: Assembly['girth'] = [];
  const cf = r.corset.find((c) => c.piece.id === ps[0].id);
  for (const l of cf?.lines ?? []) girth.push({ key: l.key, cm: 2 * atC(C, ps[0].yw - (l.L.y + l.R.y) / 2) });

  // cup line, joined across pieces
  const rim2: { i: number; pts: Vec[] }[] = [];
  r.corset.forEach((c) => {
    const i = ps.findIndex((p) => p.id === c.piece.id);
    if (i < 0 || !c.cupLine || indexOfId(c.out, c.cupLine.from) < 0 || indexOfId(c.out, c.cupLine.to) < 0) return;
    rim2.push({ i, pts: idsPolyline(c.out, forwardIds(c.out, c.cupLine.from, c.cupLine.to)) });
  });
  const rimSH: Vec[] = [];
  for (const seg of rim2) {
    let pts = seg.pts.map((q) => sh(seg.i, q));
    if (rimSH.length) {
      const e = rimSH[rimSH.length - 1];
      const d = (v: Vec) => Math.hypot(v.x - e.x, v.y - e.y);
      if (d(pts[pts.length - 1]) < d(pts[0])) pts = pts.reverse();
    } else if (rim2.length === 1 && pts[0].x > pts[pts.length - 1].x) pts = pts.reverse();
    rimSH.push(...pts);
  }
  const cupLine = rimSH.map((q) => onBody(q.x, q.y, 0.06).v);

  const cupArea = r.cups.reduce((s, c) => s + Math.abs(signedArea(flattenOutline(c.out, 0.05))), 0);
  const cr = r.cup;
  const projection = cr ? (cr.scale?.m1.projection ?? breastModel(cr.originalSize).projection) : undefined;
  const dm = rimSH.length > 4 && cupArea > 0 ? dome(rimSH, cupArea, cell, projection, onBody) : undefined;
  const placed = dm ? placeCupPieces(r, rimSH, dm.surf, !!opts.cupSwap, cell) : { pieces: [], lines: [] as { label: string; pts: V3[] }[], cf: undefined as string | undefined };
  const cup = dm && { positions: dm.positions, indices: dm.indices, height: dm.height, edge: dm.edge, full: dm.full, breast: dm.breast };

  // eyelets
  const eyelets: Assembly['eyelets'] = [];
  if (r.eyelets) {
    const i = ps.findIndex((p) => p.id === r.eyelets!.pieceId);
    if (i >= 0) for (const c of r.eyelets.centers) {
      const m = map(i, c, 0.08);
      eyelets.push({ c: m.v, n: m.n, R: r.eyelets.outerR });
    }
  }

  const all: V3[] = pieces.flatMap((p) => p.outline);
  const bounds = {
    min: { x: -Math.max(...all.map((v) => v.x)), y: Math.min(...all.map((v) => v.y)), z: Math.min(...all.map((v) => v.z)) },
    max: { x: Math.max(...all.map((v) => v.x)), y: Math.max(...all.map((v) => v.y)), z: Math.max(...all.map((v) => v.z)) },
  };
  if (cup) for (let k = 0; k < cup.positions.length; k += 3) bounds.max.z = Math.max(bounds.max.z, cup.positions[k + 2]);
  for (const cp of placed.pieces) for (let k = 0; k < cp.mesh.positions.length; k += 3) bounds.max.z = Math.max(bounds.max.z, cp.mesh.positions[k + 2]);
  return { pieces, lines, cupLine, cup, cupPieces: placed.pieces, commonLines: placed.lines, cfPiece: placed.cf, eyelets, girth, bounds };
}

// ---------------------------------------------------------------- cup dome

const v3 = {
  sub: (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }),
  add: (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }),
  mul: (a: V3, s: number): V3 => ({ x: a.x * s, y: a.y * s, z: a.z * s }),
  dot: (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z,
  cross: (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }),
  unit: (a: V3): V3 => {
    const l = Math.hypot(a.x, a.y, a.z) || 1;
    return { x: a.x / l, y: a.y / l, z: a.z / l };
  },
};

function segDist(p: Vec, a: Vec, b: Vec) {
  const abx = b.x - a.x,
    aby = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / (abx * abx + aby * aby || 1)));
  return Math.hypot(a.x + abx * t - p.x, a.y + aby * t - p.y);
}

function clipHalf(poly: Vec[], n: Vec, c: number): Vec[] {
  // keep the part with p·n <= c
  const out: Vec[] = [];
  const f = (p: Vec) => p.x * n.x + p.y * n.y - c;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length];
    const fa = f(a),
      fb = f(b);
    if (fa <= 0) out.push(a);
    if (fa <= 0 !== fb <= 0) {
      const t = fa / (fa - fb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

/**
 * The cup. Worked out on the body surface (arc length s, height h): the cup line is the lower half of the breast's
 * root and an arc over it closes the root. The breast is a dome over the root, projecting `projection` cm at its
 * middle. The cup covers it from the cup line up to a straight top edge, placed so that the covered area equals the
 * area of the cup pieces.
 */
function dome(rim: Vec[], area: number, cell: number, projection: number | undefined, onBody: (s: number, h: number, lift?: number) => { v: V3; n: V3 }): (Mesh3 & { height: number; edge: V3[]; full: boolean; breast: Mesh3; up: Vec; surf: Surf }) | undefined {
  const p0 = rim[0],
    p1 = rim[rim.length - 1];
  const mid = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
  const span = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  if (span < 1) return undefined;
  const ux = { x: (p1.x - p0.x) / span, y: (p1.y - p0.y) / span };
  let up = { x: -ux.y, y: ux.x };
  const side = (q: Vec) => (q.x - mid.x) * up.x + (q.y - mid.y) * up.y;
  // the cup line dips below its chord; the root's upper half goes the other way
  if (Math.max(...rim.map(side)) > -Math.min(...rim.map(side))) up = { x: -up.x, y: -up.y };
  const dip = -Math.min(...rim.map(side));
  const hUp = Math.max(dip, 0.5 * span);
  const loop = [...rim];
  const N = 24;
  for (let k = 1; k < N; k++) {
    const t = Math.PI * (k / N);
    loop.push({ x: mid.x + ux.x * (span / 2) * Math.cos(t) + up.x * hUp * Math.sin(t), y: mid.y + ux.y * (span / 2) * Math.cos(t) + up.y * hUp * Math.sin(t) });
  }
  const dBound = (q: Vec) => {
    let d = Infinity;
    for (let i = 0; i < loop.length; i++) d = Math.min(d, segDist(q, loop[i], loop[(i + 1) % loop.length]));
    return d;
  };
  const probe = gridMesh(loop, cell);
  const dMax = Math.max(1e-6, ...probe.pts.map(dBound));
  const H = projection ?? 0.45 * span;
  // spherical cap profile over the root (as in the breast model): projection H, base radius dMax
  const R = (dMax * dMax + H * H) / (2 * H);
  const lift = (q: Vec, extra = 0.03) => {
    if (!inside(loop, q)) return extra;
    const rho = Math.max(0, dMax - dBound(q));
    return Math.max(0, Math.sqrt(Math.max(0, R * R - rho * rho)) - (R - H)) + extra;
  };
  const make = (c: number) => {
    const poly = clipHalf(loop, up, c + mid.x * up.x + mid.y * up.y);
    const g = poly.length >= 3 ? gridMesh(poly, cell * 0.8) : { pts: [], tri: [] };
    const V = g.pts.map((q) => onBody(q.x, q.y, lift(q)).v);
    let A = 0;
    for (let k = 0; k < g.tri.length; k += 3) {
      const x = v3.cross(v3.sub(V[g.tri[k + 1]], V[g.tri[k]]), v3.sub(V[g.tri[k + 2]], V[g.tri[k]]));
      A += Math.hypot(x.x, x.y, x.z) / 2;
    }
    return { g, V, A, poly };
  };
  let lo = -dip,
    hi = hUp + 0.01;
  let best = make(hi);
  const full = best.A <= area;
  if (!full) {
    for (let it = 0; it < 24; it++) {
      const m = (lo + hi) / 2;
      if (make(m).A < area) lo = m;
      else hi = m;
    }
    best = make((lo + hi) / 2);
  }
  // the cup's top edge, for drawing
  const cTop = full ? hUp : (lo + hi) / 2;
  const edge: V3[] = [];
  for (let k = 0; k <= 40; k++) {
    const t = -span + (2 * span * k) / 40;
    const q = { x: mid.x + ux.x * t + up.x * cTop, y: mid.y + ux.y * t + up.y * cTop };
    if (inside(loop, q)) edge.push(onBody(q.x, q.y, lift(q) + 0.05).v);
  }
  const positions: number[] = [];
  for (const v of best.V) positions.push(v.x, v.y, v.z);
  const whole = make(hUp + 0.01);
  const breast = { positions: whole.V.flatMap((v) => [v.x, v.y, v.z]), indices: whole.g.tri };
  return { positions, indices: best.g.tri, height: H, edge: full ? [] : edge, full, breast, up, surf: (q: Vec, extra = 0.03) => onBody(q.x, q.y, lift(q, extra)).v };
}

// ---------------------------------------------------------------- cup pieces on the breast

type Surf = (q: Vec, extra?: number) => V3;
const d3 = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** a polyline on the body surface (in s,h coordinates), parameterised by its length in 3D */
class SurfPath {
  L: number[] = [0];
  total: number;
  q: Vec[];
  constructor(q: Vec[], surf: Surf) {
    this.q = q;
    let prev = surf(q[0]);
    for (let i = 1; i < q.length; i++) {
      const v = surf(q[i]);
      this.L.push(this.L[i - 1] + d3(v, prev));
      prev = v;
    }
    this.total = this.L[this.L.length - 1] || 1e-9;
  }
  /** point at fraction f of the length (extrapolated past the ends) */
  at(f: number): Vec {
    const q = this.q,
      L = this.L,
      n = q.length;
    if (n < 2) return q[0];
    const s = f * this.total;
    let i = 0;
    if (s <= 0) i = 0;
    else if (s >= this.total) i = n - 2;
    else while (i < n - 2 && L[i + 1] < s) i++;
    const seg = L[i + 1] - L[i] || 1e-9;
    const t = (s - L[i]) / seg;
    return { x: q[i].x + (q[i + 1].x - q[i].x) * t, y: q[i].y + (q[i + 1].y - q[i].y) * t };
  }
  tangent(f: number): Vec {
    const a = this.at(f - 0.01),
      b = this.at(f + 0.01);
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
  }
}

/** walk from q0 in direction `dir` (s,h coordinates) until `d` cm have been covered on the surface */
function march(q0: Vec, dir: Vec, d: number, surf: Surf): Vec {
  if (d <= 1e-6) return q0;
  const step = 0.25;
  let q = q0,
    P = surf(q0),
    acc = 0;
  for (let k = 0; k < 800; k++) {
    const qn = { x: q.x + dir.x * step, y: q.y + dir.y * step };
    const Pn = surf(qn);
    const l = d3(P, Pn);
    if (acc + l >= d) {
      const t = (d - acc) / (l || 1e-9);
      return { x: q.x + (qn.x - q.x) * t, y: q.y + (qn.y - q.y) * t };
    }
    acc += l;
    q = qn;
    P = Pn;
  }
  return q;
}

/** closest point of a polyline: fraction of its length, and distance */
function closest(pl: Vec[], p: Vec): { f: number; d: number } {
  let acc = 0,
    best = { s: 0, d: Infinity };
  for (let i = 0; i < pl.length - 1; i++) {
    const a = pl[i],
      b = pl[i + 1];
    const abx = b.x - a.x,
      aby = b.y - a.y;
    const l = Math.hypot(abx, aby);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / (l * l || 1)));
    const d = Math.hypot(a.x + abx * t - p.x, a.y + aby * t - p.y);
    if (d < best.d) best = { s: acc + t * l, d };
    acc += l;
  }
  return { f: acc ? best.s / acc : 0, d: best.d };
}
const ptAt = (pl: Vec[], f: number): Vec => {
  const L = plLen(pl);
  let s = Math.max(0, Math.min(1, f)) * L;
  for (let i = 0; i < pl.length - 1; i++) {
    const l = Math.hypot(pl[i + 1].x - pl[i].x, pl[i + 1].y - pl[i].y);
    if (s <= l || i === pl.length - 2) {
      const t = l ? Math.min(1, s / l) : 0;
      return { x: pl[i].x + (pl[i + 1].x - pl[i].x) * t, y: pl[i].y + (pl[i + 1].y - pl[i].y) * t };
    }
    s -= l;
  }
  return pl[pl.length - 1];
};
/**
 * Hangs a pattern piece from one of its edges: the edge is laid along `target` (fraction of the edge → point on the
 * body surface), and every other point goes out from its nearest point on the edge, in the direction the piece has
 * there once the edge is turned to lie along its target, for its distance from the edge (measured on the surface).
 */
function hanger(edge: Vec[], target: (f: number) => Vec, surf: Surf): (p: Vec) => Vec {
  // best rotation of the edge (pattern y points down, the body's h up) onto its target
  const K = 24;
  const A = Array.from({ length: K + 1 }, (_, k) => {
    const q = ptAt(edge, k / K);
    return { x: q.x, y: -q.y };
  });
  const B = Array.from({ length: K + 1 }, (_, k) => target(k / K));
  const ca = { x: A.reduce((t, q) => t + q.x, 0) / A.length, y: A.reduce((t, q) => t + q.y, 0) / A.length };
  const cb = { x: B.reduce((t, q) => t + q.x, 0) / B.length, y: B.reduce((t, q) => t + q.y, 0) / B.length };
  let sc = 0,
    sd = 0;
  A.forEach((a, k) => {
    const ax = a.x - ca.x,
      ay = a.y - ca.y,
      bx = B[k].x - cb.x,
      by = B[k].y - cb.y;
    sd += ax * bx + ay * by;
    sc += ax * by - ay * bx;
  });
  const th = Math.atan2(sc, sd),
    co = Math.cos(th),
    si = Math.sin(th);
  const rot = (v: Vec): Vec => ({ x: v.x * co - -v.y * si, y: v.x * si + -v.y * co }); // pattern vector → body direction
  return (p) => {
    const c = closest(edge, p);
    const base = target(c.f);
    if (c.d < 1e-6) return base;
    const e = ptAt(edge, c.f);
    const v = rot({ x: (p.x - e.x) / c.d, y: (p.y - e.y) / c.d });
    return march(base, v, c.d, surf);
  };
}
const plLen = (pl: Vec[]) => pl.reduce((s, p, i) => (i ? s + Math.hypot(p.x - pl[i - 1].x, p.y - pl[i - 1].y) : 0), 0);
/** cup pieces are drawn with centre front on the left: run edges left → right */
const leftToRight = (pl: Vec[]) => (pl.length > 1 && pl[0].x > pl[pl.length - 1].x ? [...pl].reverse() : pl);

/**
 * Lays the cup pieces on the breast. The lower pieces (those with a rim) go along the cup line from centre front, in the
 * cup tab's order (reversed with `swap`); a point of a piece moves up the breast from its rim by its distance from the
 * rim. When the lower pieces have a middle seam, their middle seams make one line on the breast, and each lower piece
 * fills the band between its part of the cup line and its part of that line exactly, so neighbours meet. The upper
 * pieces (a middle seam, no rim) are hung from that line and go up the breast by their distance from it.
 */
/**
 * Lays the cup pieces on the breast, joined along their common lines.
 *
 * Lower pieces (those with a rim) go side by side along the cup line. Common lines shared by two lower pieces decide
 * their order and which way round each one goes (the shared edge between them); `swap` mirrors the arrangement, so the
 * other end piece sits at centre front. Each lower piece is first hung from its rim (see `hanger`); then the two edges
 * of each shared line are pulled onto one curve (the average of where they landed) and the rest of the piece follows
 * smoothly, so neighbours meet. Lines shared between lower and upper pieces (e.g. the middle seam) are built from the
 * lower pieces' edges, joined end to end, and the upper pieces are hung from them.
 */
function placeCupPieces(r: SolveResult, rim: Vec[], surf: Surf, swap: boolean, cell: number): { pieces: CupPiece3[]; lines: { label: string; pts: V3[] }[]; cf?: string } {
  type CR = (typeof r.cups)[number];
  type Edge = { label: string; pl: Vec[] }; // pattern polyline in the piece's work coordinates
  const rangePl = (o: Anchor[], from: string, to: string) => (indexOfId(o, from) >= 0 && indexOfId(o, to) >= 0 ? idsPolyline(o, forwardIds(o, from, to), 10) : []);
  const mirrorPl = (pl: Vec[], m: boolean) => (m ? pl.map((q) => ({ x: -q.x, y: q.y })) : pl);
  const centroidX = (pl: Vec[]) => pl.reduce((t, q) => t + q.x, 0) / (pl.length || 1);
  const rimRaw = (c: CR) => rimRanges(c.piece).map((rr) => rangePl(c.out, rr.from, rr.to)).filter((pl) => pl.length > 1);
  const edgesRaw = (c: CR) => commonEdges(c.piece).map((e) => ({ label: e.label, pl: rangePl(c.out, e.range.from, e.range.to) })).filter((e) => e.pl.length > 1);

  // ---- order and orientation of the lower pieces
  const lowerAll = r.cups.filter((c) => rimRaw(c).length);
  if (!lowerAll.length) return { pieces: [], lines: [] };
  const labelsOf = (c: CR) => new Set(edgesRaw(c).map((e) => e.label));
  // a line joins two lower pieces side by side when exactly those two pieces have it (one edge each)
  const link = (a: CR, b: CR) =>
    [...labelsOf(a)].find(
      (l) => labelsOf(b).has(l) && r.cups.filter((x) => labelsOf(x).has(l)).length === 2 && [a, b].every((x) => edgesRaw(x).filter((e) => e.label === l).length === 1),
    );
  const deg = (c: CR) => lowerAll.filter((o) => o !== c && link(c, o)).length;
  const order: CR[] = [];
  const left = new Set(lowerAll);
  while (left.size) {
    let cur: CR | undefined = [...left].find((c) => deg(c) <= 1) ?? [...left][0];
    while (cur) {
      order.push(cur);
      left.delete(cur);
      const c0: CR = cur;
      cur = [...left].find((o) => link(c0, o));
    }
  }
  // natural orientation: the edge shared with the next piece on the right, with the previous piece on the left
  let mir = order.map((c, i) => {
    const rx = centroidX(rimRaw(c).flat());
    const ex = (l?: string) => (l ? centroidX(edgesRaw(c).find((e) => e.label === l)!.pl) : undefined);
    const nx = ex(i + 1 < order.length ? link(c, order[i + 1]) : undefined);
    const px = ex(i > 0 ? link(c, order[i - 1]) : undefined);
    if (nx !== undefined) return nx < rx;
    if (px !== undefined) return px > rx;
    return false;
  });
  if (swap) {
    order.reverse();
    mir = mir.reverse().map((m) => !m);
  }
  const lower = order;
  const upper = r.cups.filter((c) => !rimRaw(c).length && edgesRaw(c).length);

  const CL = new SurfPath(rim, surf);
  const rims = lower.map((c, i) =>
    rimRaw(c)
      .map((pl) => leftToRight(mirrorPl(pl, mir[i])))
      .sort((a, b) => a[0].x - b[0].x)
      .flat(),
  );
  const edges: Edge[][] = lower.map((c, i) => edgesRaw(c).map((e) => ({ label: e.label, pl: mirrorPl(e.pl, mir[i]) })));
  const lens = rims.map(plLen);
  const tot = lens.reduce((a, b) => a + b, 0) || 1;
  const offs = lens.map((_, i) => lens.slice(0, i).reduce((a, b) => a + b, 0));
  const F = (i: number, a: number) => (offs[i] + a * lens[i]) / tot;
  const base = lower.map((_, i) => hanger(rims[i], (f) => CL.at(F(i, f)), surf));

  // ---- pull shared edges between lower pieces together
  const cons: { p: Vec; t: Vec }[][] = lower.map((_, i) => {
    const out: { p: Vec; t: Vec }[] = [];
    const L = plLen(rims[i]);
    const n = Math.max(2, Math.ceil(L / 0.7));
    for (let k = 0; k <= n; k++) {
      const q = ptAt(rims[i], k / n);
      out.push({ p: q, t: base[i](q) });
    }
    return out;
  });
  const fromRimFirst = (i: number, pl: Vec[]) => (closest(rims[i], pl[0]).d <= closest(rims[i], pl[pl.length - 1]).d ? pl : [...pl].reverse());
  for (let i = 0; i < lower.length; i++)
    for (let j = i + 1; j < lower.length; j++) {
      const l = link(lower[i], lower[j]);
      if (!l) continue;
      const ei = fromRimFirst(i, edges[i].find((e) => e.label === l)!.pl),
        ej = fromRimFirst(j, edges[j].find((e) => e.label === l)!.pl);
      const K = 24;
      for (let k = 0; k <= K; k++) {
        const pi = ptAt(ei, k / K),
          pj = ptAt(ej, k / K);
        const a = base[i](pi),
          b = base[j](pj);
        const t = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        cons[i].push({ p: pi, t });
        cons[j].push({ p: pj, t });
      }
    }
  const maps = lower.map((_, i) => warp(base[i], cons[i]));

  const meshOf = (c: CR, m: boolean, f: (p: Vec) => Vec, role: CupPiece3['role']): CupPiece3 => {
    const poly = mirrorPl(flattenOutline(c.out, 0.03), m);
    const g = gridMesh(poly, cell * 0.7);
    const positions: number[] = [];
    for (const q of g.pts) {
      const v = surf(f(q), 0.3);
      positions.push(v.x, v.y, v.z);
    }
    return { id: c.piece.id, name: c.piece.name, role, mesh: { positions, indices: g.tri }, outline: densify(poly, 0.3).map((q) => surf(f(q), 0.36)) };
  };
  const pieces: CupPiece3[] = lower.map((c, i) => meshOf(c, mir[i], maps[i], 'lower'));
  const lines: { label: string; pts: V3[] }[] = [];
  const drawn = new Set<string>();
  lower.forEach((_, i) =>
    edges[i].forEach((e) => {
      const key = e.label;
      // a line between two lower pieces is drawn once (both edges land on the same curve)
      if (lower.some((o, j) => j < i && link(o, lower[i]) === key)) return;
      lines.push({ label: key, pts: densify(e.pl, 0.3).slice(0, -1).map((q) => surf(maps[i](q), 0.42)) });
      drawn.add(key);
    }),
  );

  // ---- upper pieces hang from lines they share with the lower pieces
  upper.forEach((c) => {
    const m = swap;
    const ue = edgesRaw(c).map((e) => ({ label: e.label, pl: leftToRight(mirrorPl(e.pl, m)) }));
    const shared = ue.find((e) => lower.some((_, i) => edges[i].some((x) => x.label === e.label)));
    if (!shared) return;
    // the line on the breast: the lower pieces' edges, in order, each running centre front → side
    const parts = lower.map((_, i) => edges[i].filter((x) => x.label === shared.label).map((x) => leftToRight(x.pl).map((q) => maps[i](q)))).flat();
    if (!parts.length) return;
    const curve: Vec[] = [];
    for (const pt of parts) {
      if (curve.length) {
        const e = curve[curve.length - 1];
        const d0 = Math.hypot(pt[0].x - e.x, pt[0].y - e.y),
          d1 = Math.hypot(pt[pt.length - 1].x - e.x, pt[pt.length - 1].y - e.y);
        const seg = d1 < d0 ? [...pt].reverse() : pt;
        curve.push(...(Math.hypot(seg[0].x - e.x, seg[0].y - e.y) < 0.05 ? seg.slice(1) : seg));
      } else curve.push(...pt);
    }
    if (curve.length < 2) return;
    const P = new SurfPath(curve, surf);
    pieces.push(meshOf(c, m, hanger(shared.pl, (f) => P.at(f), surf), 'upper'));
  });
  return { pieces, lines, cf: lower[0]?.piece.name };
}

/** moves `base` so that each constraint point lands on its target; the shift fades smoothly in between */
function warp(base: (p: Vec) => Vec, cons: { p: Vec; t: Vec }[]): (p: Vec) => Vec {
  const d = cons.map((c) => {
    const b = base(c.p);
    return { p: c.p, dx: c.t.x - b.x, dy: c.t.y - b.y };
  });
  if (d.every((c) => Math.abs(c.dx) + Math.abs(c.dy) < 1e-9)) return base;
  return (p) => {
    const b = base(p);
    let sw = 0,
      sx = 0,
      sy = 0;
    for (const c of d) {
      const r = Math.hypot(p.x - c.p.x, p.y - c.p.y);
      if (r < 1e-6) return { x: b.x + c.dx, y: b.y + c.dy };
      const w = 1 / (r * r * r);
      sw += w;
      sx += w * c.dx;
      sy += w * c.dy;
    }
    return { x: b.x + sx / sw, y: b.y + sy / sw };
  };
}
