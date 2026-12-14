import ClipperLib from 'clipper-lib';
import type { SolveResult } from './solve';
import type { Anchor, LineKey, Range } from '../model/types';
import { cubicBetween, flattenOutline, forwardIds, indexOfId, rangeIds, rimRanges, signedArea } from './outline';
import { evalC, type Vec } from './geom';
import { inside } from './eyelets';
import { breastVolume } from './sizing';
import { cupTopology } from '../model/cupTopology';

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
  /**
   * the cup: `height` is the breast's projection and `volume` its volume (ml, measured averages for the bra size),
   * `edge` the cup's top edge (without cup pieces), `full` when the cup pieces cover more than the whole modelled breast
   */
  cup?: Mesh3 & { height: number; volume: number; edge: V3[]; full: boolean; breast: Mesh3 };
  /** the cup pieces placed on the breast: lower pieces along the cup line, upper pieces on the middle seam */
  cupPieces: CupPiece3[];
  /** common lines between cup pieces, on the breast */
  commonLines: { label: string; pts: V3[] }[];
  /** how the cup was put together, for display */
  cupInfo?: CupInfo;
  eyelets: { c: V3; n: V3; R: number }[];
  /** full circumference (both halves + lacing gap) at each reference line, measured on the model */
  girth: { key: LineKey; cm: number }[];
  bounds: { min: V3; max: V3 };
}

export interface CupInfo {
  /** rims in order from the centre front end of the cup line */
  rimOrder: string[];
  lines: { label: string; a: string[]; b: string[]; resolved: boolean }[];
  notes: string[];
  /** how the cup rim lies along the cup line, when their lengths differ */
  fit?: string;
}

export interface CupPiece3 {
  id: string;
  name: string;
  role: 'lower' | 'upper';
  mesh: Mesh3;
  outline: V3[];
}

export interface AssembleOpts {
  /** front-to-back depth of the body as a fraction of its side-to-side width */
  depthRatio: number;
  /** total opening at the back */
  gap: number;
  /** mesh cell size, cm */
  cell?: number;
  /** the cup rests on the breast (it can't sink into it); off: the cup stands on its own, shaped only by its pieces */
  breast?: boolean;
  /** where the cup rim is laid along the cup line, at its own length: from the centre front end ('start', default)
   * or ending at the side end ('end'); whatever is longer than the cup line runs on past its other end */
  rimAnchor?: RimAnchor;
}
export type RimAnchor = 'start' | 'end';

const idsPolyline = (o: Anchor[], ids: string[], k = 12): Vec[] => {
  const pts: Vec[] = [];
  for (let i = 0; i < ids.length - 1; i++) {
    const c = cubicBetween(o, ids[i], ids[i + 1]);
    for (let j = i ? 1 : 0; j <= k; j++) pts.push(evalC(c, j / k));
  }
  return pts;
};

/**
 * A side seam without the level bits at its ends: when a corner is marked a little way along the top or bottom edge
 * (e.g. where the cup line starts), the side "seam" also takes in that short stretch of the top or bottom edge, which
 * would otherwise be squeezed to nothing on the body and pull the next edge (the cup line) onto the seam.
 */
function sideOnly(pl: Vec[]): Vec[] {
  const level = (a: Vec, b: Vec) => Math.abs(b.y - a.y) < 0.3 * Math.abs(b.x - a.x);
  let i = 0,
    j = pl.length - 1;
  while (j - i > 1 && level(pl[i], pl[i + 1])) i++;
  while (j - i > 1 && level(pl[j - 1], pl[j])) j--;
  return pl.slice(i, j + 1);
}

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

/**
 * The mesh with its slivers taken out: where the grid is cut by the outline, it leaves points a hair apart and
 * triangles a hair wide, which crumple in a cloth simulation. Points closer than `min` are merged (an outline point
 * keeps its place over an inside one, a corner of the outline over any other), and triangles that collapse or flip go.
 */
export function cleanMesh(g: { pts: Vec[]; tri: number[] }, poly: Vec[], min: number): { pts: Vec[]; tri: number[] } {
  const n = g.pts.length;
  const uses = new Map<string, number>();
  const ek = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (let k = 0; k < g.tri.length; k += 3)
    for (let j = 0; j < 3; j++) {
      const key = ek(g.tri[k + j], g.tri[k + ((j + 1) % 3)]);
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  const rank = new Uint8Array(n); // 0 inside, 1 on the outline, 2 a corner of the outline
  for (const [key, u] of uses) if (u === 1) for (const v of key.split(',')) rank[+v] = Math.max(rank[+v], 1);
  const corner = new Set<string>();
  poly.forEach((p, i) => {
    const a = poly[(i + poly.length - 1) % poly.length],
      b = poly[(i + 1) % poly.length];
    const ux = p.x - a.x,
      uy = p.y - a.y,
      wx = b.x - p.x,
      wy = b.y - p.y;
    if ((ux * wx + uy * wy) / (Math.hypot(ux, uy) * Math.hypot(wx, wy) || 1) < Math.cos((25 * Math.PI) / 180)) corner.add(`${p.x},${p.y}`);
  });
  g.pts.forEach((q, i) => {
    if (rank[i] && corner.has(`${q.x},${q.y}`)) rank[i] = 2;
  });
  const to = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => (to[i] === i ? i : (to[i] = find(to[i])));
  const edges = [...uses.keys()].map((key) => key.split(',').map(Number) as [number, number]);
  const len = (a: number, b: number) => Math.hypot(g.pts[a].x - g.pts[b].x, g.pts[a].y - g.pts[b].y);
  edges.sort((e, f) => len(e[0], e[1]) - len(f[0], f[1]));
  for (const [a0, b0] of edges) {
    const a = find(a0),
      b = find(b0);
    if (a === b || len(a, b) >= min) continue;
    if (rank[a] === 2 && rank[b] === 2) continue;
    // an inside point never pulls an outline point in; two outline points merge only along the outline
    if (rank[a] && rank[b] && uses.get(ek(a0, b0)) !== 1) continue;
    if (rank[a] >= rank[b]) to[b] = a;
    else to[a] = b;
  }
  const area = (a: Vec, b: Vec, c: Vec) => (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
  const keep: number[] = [];
  for (let k = 0; k < g.tri.length; k += 3) {
    const [a, b, c] = [find(g.tri[k]), find(g.tri[k + 1]), find(g.tri[k + 2])];
    if (a === b || b === c || a === c) continue;
    const before = area(g.pts[g.tri[k]], g.pts[g.tri[k + 1]], g.pts[g.tri[k + 2]]),
      after = area(g.pts[a], g.pts[b], g.pts[c]);
    if (Math.sign(after) !== Math.sign(before) || Math.abs(after) < min * min * 0.05) continue;
    keep.push(a, b, c);
  }
  const id = new Map<number, number>();
  const pts: Vec[] = [];
  const tri = keep.map((i) => {
    let j = id.get(i);
    if (j === undefined) id.set(i, (j = pts.push(g.pts[i]) - 1));
    return j;
  });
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
      L: sideOnly(idsPolyline(c.out, c.seams.left)),
      R: sideOnly(idsPolyline(c.out, c.seams.right)),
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
  for (const [n, seg] of rim2.entries()) {
    let pts = seg.pts.map((q) => sh(seg.i, q));
    if (!rimSH.length && rim2.length > 1) {
      const nx = rim2[n + 1].pts.map((q) => sh(rim2[n + 1].i, q));
      const dTo = (v: Vec) => Math.min(...[nx[0], nx[nx.length - 1]].map((w) => Math.hypot(v.x - w.x, v.y - w.y)));
      if (dTo(pts[0]) < dTo(pts[pts.length - 1])) pts = pts.reverse();
    } else if (rimSH.length) {
      const e = rimSH[rimSH.length - 1];
      const d = (v: Vec) => Math.hypot(v.x - e.x, v.y - e.y);
      if (d(pts[pts.length - 1]) < d(pts[0])) pts = pts.reverse();
    } else if (rim2.length === 1 && pts[0].x > pts[pts.length - 1].x) pts = pts.reverse();
    rimSH.push(...pts);
  }

  const cupArea = r.cups.reduce((s, c) => s + Math.abs(signedArea(flattenOutline(c.out, 0.05))), 0);
  const cr = r.cup;
  // the breast holds the volume measured for the bra size (see breastVolume)
  const volume = cr ? breastVolume(cr.targetSize ?? cr.originalSize) : 500;
  // the breast's root reaches down to the underbust line (where the breast meets the chest), below the cup line
  let hUB: number | undefined;
  r.corset.forEach((c) => {
    const i = ps.findIndex((p) => p.id === c.piece.id);
    const l = c.lines.find((x) => x.key === 'underbust' && !x.ghostL && !x.ghostR);
    if (i >= 0 && l && hUB === undefined) hUB = ps[i].yw - (l.L.y + l.R.y) / 2;
  });
  const dm = rimSH.length > 4 && cupArea > 0 ? dome(rimSH, cupArea, cell, volume, onBody, hUB) : undefined;
  // the corset front lies over the part of the breast below the cup line
  const overBody = (s: number, h: number, lift = 0) => (dm ? dm.under({ x: s, y: h }, lift) : undefined) ?? onBody(s, h, lift);
  const map = (i: number, p: Vec, lift = 0) => {
    const q = sh(i, p);
    return overBody(q.x, q.y, lift);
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


  type Placed = { pieces: CupPiece3[]; lines: { label: string; pts: V3[] }[]; info?: CupInfo };
  let placed: Placed = { pieces: [], lines: [] };
  if (dm)
    try {
      placed = placeCupPieces(r, rimSH, dm.surf, dm.up, cell, opts.breast ?? true, dm.body, opts.rimAnchor ?? 'start');
    } catch (e) {
      // keep the corset visible if the cup cannot be put together
      console.error(e);
      placed = { pieces: [], lines: [], info: { rimOrder: [], lines: [], notes: ['The cup pieces could not be put together in 3D, so only the corset is shown.'] } };
    }
  const cupLine = rimSH.map((q) => overBody(q.x, q.y, 0.06).v);
  const cup = dm && { positions: dm.positions, indices: dm.indices, height: dm.height, volume, edge: dm.edge, full: dm.full, breast: dm.breast };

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
  return { pieces, lines, cupLine, cup, cupPieces: placed.pieces, commonLines: placed.lines, cupInfo: placed.info, eyelets, girth, bounds };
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
 * The breast. Worked out on the body surface (arc length s, height h): the cup line is the lower half of the breast's
 * root and an arc over it closes the root. Over the root the breast is a teardrop: full and round below the apex,
 * a straighter slope above it, the apex a little below the middle of the root. Its height (projection) is whatever
 * holds `volume` ml over that root. Without cup pieces, the cup covers it from the cup line up to a straight top
 * edge, placed so that the covered area equals the area of the cup pieces.
 */
function dome(
  rim: Vec[],
  area: number,
  cell: number,
  volume: number,
  onBody: (s: number, h: number, lift?: number) => { v: V3; n: V3 },
  rootBottom?: number,
): (Mesh3 & { height: number; edge: V3[]; full: boolean; breast: Mesh3; up: Vec; surf: Surf; body: (q: Vec) => V3; under: (q: Vec, lift?: number) => { v: V3; n: V3 } | undefined }) | undefined {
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
  const hUp = Math.max(dip, 0.55 * span);
  const arc: Vec[] = [];
  const N = 24;
  for (let k = 1; k < N; k++) {
    const t = Math.PI * (k / N);
    arc.push({ x: mid.x + ux.x * (span / 2) * Math.cos(t) + up.x * hUp * Math.sin(t), y: mid.y + ux.y * (span / 2) * Math.cos(t) + up.y * hUp * Math.sin(t) });
  }
  /** the cup line closed by the arc: the part of the breast above the cup line */
  const rimLoop = [...rim, ...arc];
  // The root's lower edge: the cup line deepened (its ends kept) until its lowest point is on the underbust line, as
  // the breast meets the chest there even when the cup is sewn on higher up
  let low = rim[0];
  for (const q of rim) if (q.y < low.y) low = q;
  const sLow = side(low);
  // (or made shallower when the cup line dips below the underbust line)
  const deepen = rootBottom !== undefined && Math.abs(rootBottom - low.y) > 0.05 && sLow < -0.1 && up.y > 0.2 ? Math.max(-0.9, (low.y - rootBottom) / (up.y * -sLow)) : 0;
  const root = rim.map((q) => {
    const sd = Math.min(0, side(q)) * deepen;
    return { x: q.x + up.x * sd, y: q.y + up.y * sd };
  });
  const loop = [...root, ...arc];
  const dipRoot = dip * (1 + deepen);
  // the apex, ~45 % of the way up the root
  const apex = { x: mid.x + up.x * (-dipRoot + 0.45 * (dipRoot + hUp)), y: mid.y + up.y * (-dipRoot + 0.45 * (dipRoot + hUp)) };
  const rayDist = (o: Vec, d: Vec) => {
    let best = Infinity;
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i],
        b = loop[(i + 1) % loop.length];
      const ex = b.x - a.x,
        ey = b.y - a.y;
      const den = d.x * ey - d.y * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((a.x - o.x) * ey - (a.y - o.y) * ex) / den;
      const u = ((a.x - o.x) * d.y - (a.y - o.y) * d.x) / den;
      if (t > 0 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.min(best, t);
    }
    return best;
  };
  /** the teardrop's height over the root, 0…1 */
  const shape = (q: Vec) => {
    if (!inside(loop, q)) return 0;
    const dx = q.x - apex.x,
      dy = q.y - apex.y;
    const r = Math.hypot(dx, dy);
    if (r < 1e-9) return 1;
    const d = { x: dx / r, y: dy / r };
    const R = rayDist(apex, d);
    if (!Number.isFinite(R) || R <= 0) return 0;
    const t = Math.min(1, r / R);
    const w = (d.x * up.x + d.y * up.y + 1) / 2;
    const sw = w * w * (3 - 2 * w);
    const lower = 1 - Math.pow(t, 2.4); // full and round, meeting the chest steeply (but not vertically)
    const upper = Math.pow(Math.max(0, 1 - Math.pow(t, 1.5)), 1.6);
    return lower * (1 - sw) + upper * sw;
  };
  // a raster of the shape, for fast lookups (and the volume under it)
  const G = 0.25;
  const xs = loop.map((q) => q.x),
    ys = loop.map((q) => q.y);
  const gx0 = Math.min(...xs) - G,
    gy0 = Math.min(...ys) - G;
  const nx = Math.ceil((Math.max(...xs) + G - gx0) / G) + 1,
    ny = Math.ceil((Math.max(...ys) + G - gy0) / G) + 1;
  const ras = new Float64Array(nx * ny);
  let integral = 0;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const v = shape({ x: gx0 + i * G, y: gy0 + j * G });
      ras[j * nx + i] = v;
      integral += v * G * G;
    }
  const H = Math.min(1.3 * span, Math.max(1, volume / Math.max(1e-6, integral)));
  const shapeAt = (q: Vec) => {
    const fx = (q.x - gx0) / G,
      fy = (q.y - gy0) / G;
    const i = Math.floor(fx),
      j = Math.floor(fy);
    if (i < 0 || j < 0 || i >= nx - 1 || j >= ny - 1) return 0;
    const tx = fx - i,
      ty = fy - j;
    const r0 = ras[j * nx + i] * (1 - tx) + ras[j * nx + i + 1] * tx;
    const r1 = ras[(j + 1) * nx + i] * (1 - tx) + ras[(j + 1) * nx + i + 1] * tx;
    return r0 * (1 - ty) + r1 * ty;
  };
  const lift = (q: Vec, extra = 0.03) => H * shape(q) + extra;
  // the breast stands out along a blend of the body's normal and the normal at its apex, so that near the side of the
  // body it still points forward rather than sideways
  const nA = onBody(apex.x, apex.y).n;
  const out = (q: Vec, l: number): V3 => {
    const b = onBody(q.x, q.y);
    const d = v3.unit({ x: 0.35 * b.n.x + 0.65 * nA.x, y: 0.35 * b.n.y + 0.65 * nA.y, z: 0.35 * b.n.z + 0.65 * nA.z });
    return { x: b.v.x + d.x * l, y: b.v.y + d.y * l, z: b.v.z + d.z * l };
  };
  const make = (c: number, of = rimLoop) => {
    const poly = clipHalf(of, up, c + mid.x * up.x + mid.y * up.y);
    const g = poly.length >= 3 ? gridMesh(poly, cell * 0.8) : { pts: [], tri: [] };
    const V = g.pts.map((q) => out(q, lift(q)));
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
    if (inside(loop, q)) edge.push(out(q, lift(q) + 0.05));
  }
  const positions: number[] = [];
  for (const v of best.V) positions.push(v.x, v.y, v.z);
  const whole = make(hUp + 0.01, loop);
  const breast = { positions: whole.V.flatMap((v) => [v.x, v.y, v.z]), indices: whole.g.tri };
  return {
    positions,
    indices: best.g.tri,
    height: H,
    edge: full ? [] : edge,
    full,
    breast,
    up,
    surf: (q: Vec, extra = 0.03) => out(q, H * shapeAt(q) + extra),
    /** the body beneath the breast */
    body: (q: Vec) => out(q, 0.05),
    /** where the root reaches below the cup line, the corset lies over the breast: its surface there (else undefined) */
    under: (q: Vec, l = 0) => {
      if (!deepen || !inside(loop, q) || inside(rimLoop, q)) return undefined;
      const b = onBody(q.x, q.y);
      const d = v3.unit({ x: 0.35 * b.n.x + 0.65 * nA.x, y: 0.35 * b.n.y + 0.65 * nA.y, z: 0.35 * b.n.z + 0.65 * nA.z });
      const t = H * shapeAt(q) + l;
      return { v: { x: b.v.x + d.x * t, y: b.v.y + d.y * t, z: b.v.z + d.z * t }, n: d };
    },
  };
}

// ---------------------------------------------------------------- cup pieces on the breast

type Surf = (q: Vec, extra?: number) => V3;
const d3 = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** a polyline on the body surface (in s,h coordinates), parameterised by its length in 3D */
export class SurfPath {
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
    if (s < 0 || s > this.total) {
      // past an end: carry on in the direction of the last 1.5 cm or so
      const end = s < 0 ? 0 : this.total,
        inner = s < 0 ? Math.min(this.total, 1.5) : Math.max(0, this.total - 1.5);
      const a = this.at(inner / this.total),
        b = this.at(end / this.total);
      const t = Math.abs(s - end) / (Math.abs(end - inner) || 1e-9);
      return { x: b.x + (b.x - a.x) * t, y: b.y + (b.y - a.y) * t };
    }
    let i = 0;
    if (s >= this.total) i = n - 2;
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
  let step = 0.25;
  let q = q0,
    P = surf(q0),
    acc = 0;
  for (let k = 0; k < 2000; k++) {
    const qn = { x: q.x + dir.x * step, y: q.y + dir.y * step };
    const Pn = surf(qn);
    const l = d3(P, Pn);
    // where the surface is steep, a step covers much more of it: take smaller steps there
    if (l > 0.3 && step > 0.01) {
      step /= 2;
      k--;
      continue;
    }
    if (l < 0.1 && step < 0.25) step = Math.min(0.25, step * 2);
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
function hanger(
  edge: Vec[],
  target: (f: number) => Vec,
  surf: Surf,
  side?: { centroid: Vec; away: Vec },
  forceSx?: number,
): ((p: Vec) => Vec) & { sx: number } {
  // best rotation of the edge (pattern y points down, the body's h up) onto its target; the piece may be used either
  // way up (cups are cut in mirrored pairs), chosen so that the piece lies away from `side.away` — or, once that is
  // known for the cup, the way all its pieces are used (`forceSx`: they are all drawn the same way up)
  const K = 24;
  const B = Array.from({ length: K + 1 }, (_, k) => target(k / K));
  const cb = { x: B.reduce((t, q) => t + q.x, 0) / B.length, y: B.reduce((t, q) => t + q.y, 0) / B.length };
  const fit = (sx: number) => {
    const A = Array.from({ length: K + 1 }, (_, k) => {
      const q = ptAt(edge, k / K);
      return { x: sx * q.x, y: -q.y };
    });
    const ca = { x: A.reduce((t, q) => t + q.x, 0) / A.length, y: A.reduce((t, q) => t + q.y, 0) / A.length };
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
    const rot = (v: Vec): Vec => ({ x: sx * v.x * co - -v.y * si, y: sx * v.x * si + -v.y * co }); // pattern vector → body direction
    const lin = (p: Vec) => {
      const d = rot({ x: p.x - sx * ca.x, y: p.y + ca.y });
      return { x: d.x + cb.x, y: d.y + cb.y };
    };
    let err = 0;
    for (let k = 0; k <= K; k++) {
      const q = lin(ptAt(edge, k / K));
      err += Math.hypot(q.x - B[k].x, q.y - B[k].y);
    }
    return { rot, lin, err };
  };
  const f1 = fit(1),
    f2 = fit(-1);
  let f = f1.err <= f2.err ? f1 : f2;
  if (side) {
    const d = (g: typeof f1) => {
      const c = g.lin(side.centroid);
      return Math.hypot(c.x - side.away.x, c.y - side.away.y);
    };
    f = d(f1) >= d(f2) ? f1 : f2;
  }
  if (forceSx) f = forceSx > 0 ? f1 : f2;
  const sxUsed = f === f1 ? 1 : -1;
  // Each point goes out from the edge's target, from a smoothly blended position along the edge (a plain nearest point
  // jumps on the inside of a curved edge and would fold the piece), towards where the turned piece puts it, for its
  // distance measured on the surface.
  const E = 48;
  const samples = Array.from({ length: E + 1 }, (_, k) => ptAt(edge, k / E));
  const lin = f.lin;
  // a smoothed copy of the target to start from (a kink in it, e.g. where two pieces' edges meet, would otherwise
  // carry across the whole piece); the line itself is matched exactly afterwards (see warp)
  const T = Array.from({ length: E + 1 }, (_, k) => target(k / E));
  const Ts = T.map((_, k) => {
    let sx = 0,
      sy = 0,
      sw = 0;
    for (let j = Math.max(0, k - 5); j <= Math.min(E, k + 5); j++) {
      const w = Math.exp(-((j - k) ** 2) / 8);
      sx += w * T[j].x;
      sy += w * T[j].y;
      sw += w;
    }
    return { x: sx / sw, y: sy / sw };
  });
  const smoothTarget = (f: number) => {
    const x = Math.max(0, Math.min(1, f)) * E,
      k = Math.min(E - 1, Math.floor(x)),
      t = x - k;
    return { x: Ts[k].x + (Ts[k + 1].x - Ts[k].x) * t, y: Ts[k].y + (Ts[k + 1].y - Ts[k].y) * t };
  };
  const fn = (p: Vec) => {
    const c = closest(edge, p);
    if (c.d < 1e-6) return target(c.f);
    let sw = 0,
      sf = 0;
    for (let k = 0; k <= E; k++) {
      const d = Math.hypot(samples[k].x - p.x, samples[k].y - p.y);
      const w = 1 / Math.pow(Math.max(d, 1e-6), 4);
      sw += w;
      sf += (w * k) / E;
    }
    const b = smoothTarget(sf / sw);
    const q = lin(p);
    const dx = q.x - b.x,
      dy = q.y - b.y;
    const L = Math.hypot(dx, dy);
    if (L < 1e-9) return b;
    return march(b, { x: dx / L, y: dy / L }, L, surf);
  };
  return Object.assign(fn, { sx: sxUsed });
}
const plLen = (pl: Vec[]) => pl.reduce((s, p, i) => (i ? s + Math.hypot(p.x - pl[i - 1].x, p.y - pl[i - 1].y) : 0), 0);

/**
 * Lays the cup pieces on the breast. The lower pieces (those with a rim) go along the cup line from centre front, in the
 * cup tab's order (reversed with `swap`); a point of a piece moves up the breast from its rim by its distance from the
 * rim. When the lower pieces have a middle seam, their middle seams make one line on the breast, and each lower piece
 * fills the band between its part of the cup line and its part of that line exactly, so neighbours meet. The upper
 * pieces (a middle seam, no rim) are hung from that line and go up the breast by their distance from it.
 */
/**
 * Lays the cup pieces on the breast, put together as `cupTopology` describes.
 *
 * 1. The rims, in order, make one rim; it is laid along the corset's cup line from its centre front end, and each piece
 *    is first hung from its rim (or, when another of its lines is much longer, from that line once the pieces on its
 *    other side are placed).
 * 2. Every common line is then closed: points at the same place along its two sides, and points that are joined
 *    (start to start, end to end, the middle points of a side), are moved to one position — on the cup line where one
 *    of them is on a rim, else their average — and each piece follows smoothly.
 */
function placeCupPieces(
  r: SolveResult,
  rimSH: Vec[],
  surf: Surf,
  up: Vec,
  cell: number,
  onBreast: boolean,
  body: (q: Vec) => V3,
  anchor: RimAnchor,
): { pieces: CupPiece3[]; lines: { label: string; pts: V3[] }[]; info?: CupInfo } {
  type CR = (typeof r.cups)[number];
  const cups = r.cups;
  const bed = r.corset.filter((c) => c.cupLine && indexOfId(c.out, c.cupLine.from) >= 0 && indexOfId(c.out, c.cupLine.to) >= 0).map((c) => ({ o: c.out, range: c.cupLine! }));
  const topo = cupTopology(
    cups.map((c) => ({ piece: c.piece, o: c.out })),
    bed,
  );
  const plOf = (pi: number, range: Range): Vec[] => {
    const o = cups[pi].out;
    const ids = rangeIds(o, range);
    const pts: Vec[] = [];
    for (let k = 0; k < ids.length - 1; k++) {
      const c = cubicBetween(o, ids[k], ids[k + 1]);
      for (let j = k ? 1 : 0; j <= 10; j++) pts.push(evalC(c, j / 10));
    }
    return pts;
  };
  const name = (pi: number) => cups[pi].piece.name;
  const info: CupInfo = {
    rimOrder: topo.rim.map((s) => name(s.pi)).filter((n, i, a) => i === 0 || a[i - 1] !== n),
    lines: topo.lines.map((l) => ({ label: l.label, a: l.sides[0].map((e) => name(e.pi)), b: l.sides[1].map((e) => name(e.pi)), resolved: l.resolved })),
    notes: topo.notes,
  };
  const rims = topo.rim.map((s) => ({ ...s, pl: plOf(s.pi, s.range) })).filter((s) => s.pl.length > 1);
  if (!rims.length) return { pieces: [], lines: [], info };

  // 1. hang the pieces
  const CL = new SurfPath(rimSH, surf);
  const rLen = rims.map((s) => plLen(s.pl));
  const rTot = rLen.reduce((a, b) => a + b, 0) || 1;
  const rOff = rLen.map((_, k) => rLen.slice(0, k).reduce((a, b) => a + b, 0));
  // The cup line is a path the rim is laid along at its own length (not stretched or squeezed to fit): from the
  // centre front end, or so that it ends at the side end; a rim longer than the cup line runs on past the other end
  // in the same direction, a shorter one leaves part of the cup line bare.
  const s0 = anchor === 'end' ? CL.total - rTot : 0;
  const rimAt = (k: number, f: number) => CL.at((s0 + rOff[k] + f * rLen[k]) / CL.total);
  const over = rTot - CL.total;
  if (Math.abs(over) >= 0.1) {
    const cm = (v: number) => `${Math.abs(v).toFixed(1)} cm`;
    info.fit =
      `Cup rim ${rTot.toFixed(1)} cm, cup line ${CL.total.toFixed(1)} cm: laid from the ${anchor === 'end' ? 'side' : 'centre front'} end; ` +
      (over > 0 ? `${cm(over)} runs on past the ${anchor === 'end' ? 'centre front' : 'side'} end.` : `${cm(over)} of the cup line is left bare at the ${anchor === 'end' ? 'centre front' : 'side'} end.`);
  }
  const mid = rimSH[Math.floor(rimSH.length / 2)];
  const below = { x: mid.x - up.x * 40, y: mid.y - up.y * 40 };
  const centroid = (c: CR) => {
    const pl = flattenOutline(c.out, 0.1);
    return { x: pl.reduce((t, q) => t + q.x, 0) / pl.length, y: pl.reduce((t, q) => t + q.y, 0) / pl.length };
  };
  const base: ((p: Vec) => Vec)[] = [];
  const hungBy: number[] = cups.map(() => 0); // length of the edge the piece hangs from
  const rimOf: (number | undefined)[] = [];
  let sxVote = 0;
  cups.forEach((c, pi) => {
    let best = -1;
    rims.forEach((s, k) => {
      if (s.pi === pi && (best < 0 || rLen[k] > rLen[best])) best = k;
    });
    if (best < 0) return;
    rimOf[pi] = best;
    const h = hanger(rims[best].pl, (f) => rimAt(best, f), surf, { centroid: centroid(c), away: below });
    base[pi] = h;
    hungBy[pi] = rLen[best];
    sxVote += h.sx * rLen[best];
  });
  // all pieces are drawn the same way up, so they are all used the same way up: the way most of the rim hangs
  const cupSx = sxVote >= 0 ? 1 : -1;
  cups.forEach((_, pi) => {
    const k = rimOf[pi];
    if (k != null && (base[pi] as { sx?: number }).sx !== cupSx) base[pi] = hanger(rims[k].pl, (f) => rimAt(k, f), surf, undefined, cupSx);
  });
  type Side = { pi: number; range: Range; pl: Vec[]; len: number }[];
  const sides = topo.lines
    .filter((l) => l.sides[0].length && l.sides[1].length)
    .map((l) => ({ label: l.label, s: l.sides.map((sd) => sd.map((e) => ({ pi: e.pi, range: e.range, pl: plOf(e.pi, e.range), len: 0 })).map((e) => ({ ...e, len: plLen(e.pl) }))) as [Side, Side] }));
  /** the piece and pattern point at fraction F along a side */
  const locate = (sd: Side, F: number) => {
    const tot = sd.reduce((t, e) => t + e.len, 0) || 1;
    let s = F * tot;
    for (let i = 0; i < sd.length; i++) {
      if (s <= sd[i].len + 1e-9 || i === sd.length - 1) {
        const f = sd[i].len ? Math.max(0, Math.min(1, s / sd[i].len)) : 0;
        return { e: sd[i], f, p: ptAt(sd[i].pl, f) };
      }
      s -= sd[i].len;
    }
    return { e: sd[0], f: 0, p: sd[0].pl[0] };
  };
  // Pieces without a rim, or with a line much longer than their rim, hang from that line instead, once, and only from
  // pieces that are already placed well (hung from a good rim or from such pieces), so no piece leans on a badly
  // placed one and no two pieces lean on each other.
  const longestLine = cups.map(() => 0);
  for (const L of sides) for (const sd of L.s) for (const e of sd) longestLine[e.pi] = Math.max(longestLine[e.pi], e.len);
  const good = cups.map((_, pi) => !!base[pi] && !(longestLine[pi] > 1.5 * hungBy[pi]));
  for (let guard = 0; guard < cups.length + 1 && good.some((g) => !g); guard++) {
    let progress = false;
    for (const L of sides)
      for (const si of [0, 1] as const) {
        const other = L.s[1 - si];
        if (other.some((e) => !good[e.pi]) || other.some((e) => L.s[si].some((x) => x.pi === e.pi))) continue;
        const tot = L.s[si].reduce((t, e) => t + e.len, 0) || 1;
        let off = 0;
        for (const e of L.s[si]) {
          const o0 = off;
          off += e.len;
          if (good[e.pi]) continue;
          // fixed now: later changes to base[] must not reach back into this placement
          const snap = base.slice();
          const away = other.map((x) => snap[x.pi](centroid(cups[x.pi])));
          const awayC = { x: away.reduce((t, q) => t + q.x, 0) / away.length, y: away.reduce((t, q) => t + q.y, 0) / away.length };
          base[e.pi] = hanger(
            e.pl,
            (f) => {
              const q = locate(other, (o0 + f * e.len) / tot);
              return snap[q.e.pi](q.p);
            },
            surf,
            { centroid: centroid(cups[e.pi]), away: awayC },
            cupSx,
          );
          hungBy[e.pi] = e.len;
          good[e.pi] = true;
          progress = true;
        }
      }
    if (!progress) {
      // nothing could be hung from a well-placed piece: accept the best-hung remaining piece as it is and go on
      let pick = -1;
      cups.forEach((_, pi) => {
        if (!good[pi] && base[pi] && (pick < 0 || hungBy[pi] / longestLine[pi] > hungBy[pick] / longestLine[pick])) pick = pi;
      });
      if (pick < 0) break;
      good[pick] = true;
    }
  }

  // 2. close the lines: group the points that end up in one place
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    while (parent.has(k) && parent.get(k) !== k) k = parent.get(k)!;
    return k;
  };
  const union = (a: string, b: string) => {
    const ra = find(a),
      rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const members = new Map<string, { pi: number; p: Vec }[]>();
  const fixed = new Map<string, Vec[]>();
  const add = (k: string, pi: number, p: Vec, at?: Vec) => {
    members.set(k, [...(members.get(k) ?? []), { pi, p }]);
    if (at) fixed.set(k, [...(fixed.get(k) ?? []), at]);
  };
  const ptKey = (e: { pi: number; range: Range }, f: number, fallback: string) =>
    f < 1e-6 ? `a:${topo.pointKey(e.pi, e.range.from)}` : f > 1 - 1e-6 ? `a:${topo.pointKey(e.pi, e.range.to)}` : fallback;
  for (const L of sides) {
    const Fs = new Set<number>();
    const K = Math.max(40, Math.ceil(Math.max(...L.s.map((sd) => sd.reduce((t, e) => t + e.len, 0))) / 0.2));
    for (let k = 0; k <= K; k++) Fs.add(k / K);
    for (const sd of L.s) {
      const tot = sd.reduce((t, e) => t + e.len, 0) || 1;
      let acc = 0;
      for (const e of sd.slice(0, -1)) Fs.add((acc += e.len) / tot);
    }
    for (const F of Fs) {
      const keys = L.s.map((sd, si) => {
        const q = locate(sd, F);
        const k = ptKey(q.e, q.f, `l:${L.label}:${si}:${F}`);
        add(k, q.e.pi, q.p);
        return k;
      });
      union(keys[0], keys[1]);
    }
  }
  rims.forEach((s, k) => {
    const n = Math.max(2, Math.ceil(rLen[k] / 0.6));
    for (let j = 0; j <= n; j++) add(ptKey(s, j / n, `r:${k}:${j}`), s.pi, ptAt(s.pl, j / n), rimAt(k, j / n));
  });
  const groups = new Map<string, string[]>();
  for (const k of members.keys()) groups.set(find(k), [...(groups.get(find(k)) ?? []), k]);
  const meshes = cups.map((c) => {
    const poly = flattenOutline(c.out, 0.03);
    const size = Math.min(0.6, cell * 0.7);
    return { poly, g: cleanMesh(gridMesh(poly, size), poly, size * 0.35) };
  });
  // the mesh points on each piece's outline (on an edge of one triangle only): seams and rims hold those
  const boundary = meshes.map(({ g }) => {
    const uses = new Map<string, number>();
    for (let k = 0; k < g.tri.length; k += 3)
      for (let j = 0; j < 3; j++) {
        const a = g.tri[k + j],
          b = g.tri[k + ((j + 1) % 3)];
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        uses.set(key, (uses.get(key) ?? 0) + 1);
      }
    const out = new Set<number>();
    for (const [key, n] of uses) if (n === 1) for (const v of key.split(',')) out.add(+v);
    return [...out];
  });
  const nearestVertex = (pi: number, p: Vec) => {
    const pts = meshes[pi].g.pts;
    let bi = 0,
      bd = Infinity;
    for (const i of boundary[pi]) {
      const d = (pts[i].x - p.x) ** 2 + (pts[i].y - p.y) ** 2;
      if (d < bd) {
        bd = d;
        bi = i;
      }
    }
    return bi;
  };
  const cons: { p: Vec; t: Vec }[][] = cups.map(() => []);
  const welds: Weld[] = [];
  for (const ks of groups.values()) {
    const ms = ks.flatMap((k) => members.get(k)!).filter((m) => base[m.pi]);
    const fx = ks.flatMap((k) => fixed.get(k) ?? []);
    const pts = fx.length ? fx : ms.map((m) => base[m.pi](m.p));
    if (!pts.length) continue;
    const t = { x: pts.reduce((a, q) => a + q.x, 0) / pts.length, y: pts.reduce((a, q) => a + q.y, 0) / pts.length };
    for (const m of ms) cons[m.pi].push({ p: m.p, t });
    const vs = ms.map((m) => ({ pi: m.pi, vi: nearestVertex(m.pi, m.p) }));
    if (vs.length > 1 || fx.length) welds.push({ vs, target: fx.length ? t : undefined });
  }
  // every mesh point on a rim stays on the cup line, at its place along it
  rims.forEach((s, k) => {
    if (!base[s.pi]) return;
    for (const vi of boundary[s.pi]) {
      const c = closest(s.pl, meshes[s.pi].g.pts[vi]);
      if (c.d < 0.06 && c.f > 1e-3 && c.f < 1 - 1e-3) welds.push({ vs: [{ pi: s.pi, vi }], target: rimAt(k, c.f) });
    }
  });
  const shifted = cups.map((_, pi) => (base[pi] ? smoothShift(base[pi], cons[pi], meshes[pi].g) : undefined));
  // then let the sewn cup settle on the breast like fabric
  const maps = relaxCup(
    shifted.map((f, pi) => (f ? { g: meshes[pi].g, f } : undefined)),
    welds,
    surf,
  );

  // last, the sewn cup takes its own shape in space, resting on the breast or standing on its own
  const draped = drape(
    maps.map((f, pi) => (f ? { g: meshes[pi].g, X: meshes[pi].g.pts.map((q) => f(q)) } : undefined)),
    welds,
    surf,
    onBreast,
    body,
  );

  const pieces: CupPiece3[] = [];
  cups.forEach((c, pi) => {
    const d = draped[pi];
    if (!d) {
      info.notes.push(`${c.piece.name} isn't joined to the rim or to a placed piece, so it isn't shown.`);
      return;
    }
    const { poly, g } = meshes[pi];
    const positions: number[] = [];
    g.pts.forEach((q) => {
      const v = d.at(q, 0.04);
      positions.push(v.x, v.y, v.z);
    });
    pieces.push({
      id: c.piece.id,
      name: c.piece.name,
      role: rimRanges(c.piece).length ? 'lower' : 'upper',
      mesh: { positions, indices: g.tri },
      outline: densify(poly, 0.3).map((q) => d.at(q, 0.08)),
    });
  });
  const lines = sides.map((L) => {
    const sd = L.s[0];
    const pts: V3[] = [];
    for (let k = 0; k <= 80; k++) {
      const q = locate(sd, k / 80);
      const d = draped[q.e.pi];
      if (d) pts.push(d.at(q.p, 0.12));
    }
    return { label: L.label, pts };
  });
  return { pieces, lines, info };
}

type Weld = { vs: { pi: number; vi: number }[]; target?: Vec };

/**
 * Lets the sewn cup settle on the breast the way fabric would, as garment software drapes sewn pieces: every edge of
 * each piece's mesh pulls toward its length on the pattern (measured on the breast surface, so the pieces stay on it),
 * the points of each seam are held together, and the rim is held on the cup line. Starting from the placed pieces,
 * this evens out the stretching and closes the seams instead of leaving folds and spikes where pieces meet.
 */
function relaxCup(pieces: ({ g: { pts: Vec[]; tri: number[] }; f: (p: Vec) => Vec } | undefined)[], welds: Weld[], surf: Surf, iterations = 160) {
  const X = pieces.map((pc) => (pc ? pc.g.pts.map((q) => pc.f(q)) : []));
  const edges = pieces.map((pc) => {
    if (!pc) return [] as [number, number, number][];
    const seen = new Set<string>(),
      out: [number, number, number][] = [];
    for (let k = 0; k < pc.g.tri.length; k += 3)
      for (let j = 0; j < 3; j++) {
        const a = pc.g.tri[k + j],
          b = pc.g.tri[k + ((j + 1) % 3)];
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push([a, b, Math.hypot(pc.g.pts[a].x - pc.g.pts[b].x, pc.g.pts[a].y - pc.g.pts[b].y)]);
      }
    return out;
  });
  const fixed = pieces.map((pc) => new Uint8Array(pc ? pc.g.pts.length : 0));
  for (const w of welds) if (w.target) for (const v of w.vs) if (pieces[v.pi]) fixed[v.pi][v.vi] = 1;
  const applyWelds = () => {
    for (const w of welds) {
      const vs = w.vs.filter((v) => pieces[v.pi]);
      if (!vs.length) continue;
      let t = w.target;
      if (!t) {
        const sx = vs.reduce((a, v) => a + X[v.pi][v.vi].x, 0),
          sy = vs.reduce((a, v) => a + X[v.pi][v.vi].y, 0);
        t = { x: sx / vs.length, y: sy / vs.length };
      }
      for (const v of vs) X[v.pi][v.vi] = { ...t };
    }
  };
  applyWelds();
  // which way round the pieces lie in the domain (the same for all: they are used the same way up)
  const triArea = (a: Vec, b: Vec, c: Vec) => (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
  let hand = 0;
  pieces.forEach((pc, pi) => {
    if (!pc) return;
    for (let k = 0; k < pc.g.tri.length; k += 3) {
      const [a, b, c] = [0, 1, 2].map((j) => pc.g.tri[k + j]);
      hand += Math.sign(triArea(X[pi][a], X[pi][b], X[pi][c]) * triArea(pc.g.pts[a], pc.g.pts[b], pc.g.pts[c]));
    }
  });
  hand = hand >= 0 ? 1 : -1;
  /** a folded-over triangle is turned back: its corners pulled to the pattern triangle, turned and sized to fit */
  const unfold = (pi: number, ax: Float64Array, ay: Float64Array, cnt: Float64Array, w: number) => {
    const pc = pieces[pi]!,
      xs = X[pi];
    for (let k = 0; k < pc.g.tri.length; k += 3) {
      const id = [pc.g.tri[k], pc.g.tri[k + 1], pc.g.tri[k + 2]];
      const Q = id.map((i) => xs[i]),
        P = id.map((i) => ({ x: hand > 0 ? pc.g.pts[i].x : -pc.g.pts[i].x, y: pc.g.pts[i].y }));
      const AP = triArea(P[0], P[1], P[2]);
      if (Math.abs(AP) < 1e-8 || triArea(Q[0], Q[1], Q[2]) * AP > 0) continue;
      const cq = { x: (Q[0].x + Q[1].x + Q[2].x) / 3, y: (Q[0].y + Q[1].y + Q[2].y) / 3 },
        cp = { x: (P[0].x + P[1].x + P[2].x) / 3, y: (P[0].y + P[1].y + P[2].y) / 3 };
      let sd = 0,
        sc = 0,
        rq = 0,
        rp = 0;
      for (let j = 0; j < 3; j++) {
        const px = P[j].x - cp.x,
          py = P[j].y - cp.y,
          qx = Q[j].x - cq.x,
          qy = Q[j].y - cq.y;
        sd += px * qx + py * qy;
        sc += px * qy - py * qx;
        rq += qx * qx + qy * qy;
        rp += px * px + py * py;
      }
      const th = Math.atan2(sc, sd),
        co = Math.cos(th),
        si = Math.sin(th),
        sz = Math.sqrt(Math.max(rq, 1e-6) / Math.max(rp, 1e-9));
      for (let j = 0; j < 3; j++) {
        const px = P[j].x - cp.x,
          py = P[j].y - cp.y;
        const gx = cq.x + sz * (co * px - si * py),
          gy = cq.y + sz * (si * px + co * py);
        ax[id[j]] += w * (gx - Q[j].x);
        ay[id[j]] += w * (gy - Q[j].y);
        cnt[id[j]] += w;
      }
    }
  };
  const h = 0.05;
  for (let it = 0; it < iterations; it++) {
    pieces.forEach((pc, pi) => {
      if (!pc) return;
      const xs = X[pi],
        n = xs.length;
      // the surface point and how it moves with the domain coordinates (to turn 3D pulls into domain moves)
      const P = xs.map((q) => surf(q, 0));
      const inv = xs.map((q, i) => {
        const a = surf({ x: q.x + h, y: q.y }, 0),
          b = surf({ x: q.x, y: q.y + h }, 0);
        const u = { x: (a.x - P[i].x) / h, y: (a.y - P[i].y) / h, z: (a.z - P[i].z) / h },
          v = { x: (b.x - P[i].x) / h, y: (b.y - P[i].y) / h, z: (b.z - P[i].z) / h };
        const uu = v3.dot(u, u),
          uv = v3.dot(u, v),
          vv = v3.dot(v, v),
          det = uu * vv - uv * uv || 1e-9;
        // 3D displacement d → domain move ((JᵀJ)⁻¹ Jᵀ d)
        return (d: V3): Vec => {
          const du = v3.dot(u, d),
            dv = v3.dot(v, d);
          return { x: (vv * du - uv * dv) / det, y: (uu * dv - uv * du) / det };
        };
      });
      const ax = new Float64Array(n),
        ay = new Float64Array(n),
        cnt = new Float64Array(n);
      for (const [a, b, L0] of edges[pi]) {
        const d = v3.sub(P[b], P[a]);
        const len = Math.hypot(d.x, d.y, d.z);
        if (len < 1e-9) continue;
        const c = (0.5 * (len - L0)) / len;
        const D = { x: d.x * c, y: d.y * c, z: d.z * c };
        const ma = inv[a](D),
          mb = inv[b]({ x: -D.x, y: -D.y, z: -D.z });
        ax[a] += ma.x;
        ay[a] += ma.y;
        cnt[a]++;
        ax[b] += mb.x;
        ay[b] += mb.y;
        cnt[b]++;
      }
      unfold(pi, ax, ay, cnt, 4);
      for (let i = 0; i < n; i++) {
        if (fixed[pi][i] || !cnt[i]) continue;
        let mx = ax[i] / cnt[i],
          my = ay[i] / cnt[i];
        const m = Math.hypot(mx, my);
        if (m > 0.3) (mx *= 0.3 / m), (my *= 0.3 / m); // small steps only
        xs[i] = { x: xs[i].x + mx, y: xs[i].y + my };
      }
    });
    applyWelds();
  }
  // last, fold back what is still folded over, without the pull of the edges
  for (let it = 0; it < 60; it++) {
    let any = false;
    pieces.forEach((pc, pi) => {
      if (!pc) return;
      const n = X[pi].length;
      const ax = new Float64Array(n),
        ay = new Float64Array(n),
        cnt = new Float64Array(n);
      unfold(pi, ax, ay, cnt, 1);
      for (let i = 0; i < n; i++) {
        if (fixed[pi][i] || !cnt[i]) continue;
        any = true;
        X[pi][i] = { x: X[pi][i].x + ax[i] / cnt[i], y: X[pi][i].y + ay[i] / cnt[i] };
      }
    });
    if (!any) break;
  }
  return pieces.map((pc, pi) => (pc ? meshMap(pc.g, X[pi]) : undefined));
}

/**
 * The sewn cup in space, like fabric in garment software: starting from its pieces laid on the breast, every piece
 * keeps its pattern size (mesh edges hold their lengths) and resists bending like foam-lined fabric, the seams stay closed, the rim
 * stays on the cup line, and a gentle pressure from inside fills the cup out to the shape its pieces and seams make —
 * a round cup stays round, a pointed (bullet) cup comes to a point above the breast. With `onBreast` the cup can't sink
 * into the breast; without it the breast is ignored.
 */
/** how firmly the draped cup resists bending, like foam-lined fabric: across neighbouring triangles, and along
 * straight lines two and four cells long (the long ones keep curves wide and smooth) */
const BEND = 0.9,
  STIFF = 1,
  FOAM = 0.8,
  /** across the seams: a little firmer than the fabric, like seam allowances pressed together */
  SEAM = 0.5,
  /** the foam evening out ripples and dents (per round; under 0.25 to stay stable) */
  FAIR = 0.2,
  /** how firmly a dip in the cup is pushed back out (per round) */
  FILL = 1;
function drape(
  pieces: ({ g: { pts: Vec[]; tri: number[] }; X: Vec[] } | undefined)[],
  welds: Weld[],
  surf: Surf,
  onBreast: boolean,
  body: (q: Vec) => V3,
  iterations = 240,
): ({ at: (p: Vec, lift?: number) => V3 } | undefined)[] {
  type Mesh = { g: { pts: Vec[]; tri: number[] }; X: Vec[]; V: V3[]; q: Vec[]; links: [number, number, number, number][]; side?: number };
  const meshes: (Mesh | undefined)[] = pieces.map((pc) => {
    if (!pc) return undefined;
    const { g } = pc;
    const L = (a: number, b: number) => Math.hypot(g.pts[a].x - g.pts[b].x, g.pts[a].y - g.pts[b].y);
    // stretch: the triangles' edges; bending: across each pair of triangles sharing an edge (flat on the pattern)
    const links: [number, number, number, number][] = [];
    const opposite = new Map<string, number>();
    for (let k = 0; k < g.tri.length; k += 3)
      for (let j = 0; j < 3; j++) {
        const a = g.tri[k + j],
          b = g.tri[k + ((j + 1) % 3)],
          c = g.tri[k + ((j + 2) % 3)];
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        const o = opposite.get(key);
        if (o === undefined) {
          opposite.set(key, c);
          links.push([a, b, L(a, b), 1]);
        } else links.push([o, c, L(o, c), BEND]);
      }
    // stiffening: longer bending links along straight lines through each point (a - b - c nearly in line on the
    // pattern), so the cup bends in smooth, wide curves like stiffened fabric instead of creasing
    const nb = g.pts.map(() => new Set<number>());
    for (let k = 0; k < g.tri.length; k += 3)
      for (let j = 0; j < 3; j++) {
        const a = g.tri[k + j],
          b = g.tri[k + ((j + 1) % 3)];
        nb[a].add(b);
        nb[b].add(a);
      }
    const two: number[][] = [];
    nb.forEach((ns, b) => {
      for (const a of ns)
        for (const c of ns) {
          if (a >= c || nb[a].has(c)) continue;
          const ux = g.pts[a].x - g.pts[b].x,
            uy = g.pts[a].y - g.pts[b].y,
            wx = g.pts[c].x - g.pts[b].x,
            wy = g.pts[c].y - g.pts[b].y;
          if ((ux * wx + uy * wy) / (Math.hypot(ux, uy) * Math.hypot(wx, wy) || 1) < -0.85) {
            links.push([a, c, L(a, c), STIFF]);
            (two[a] ??= []).push(c);
            (two[c] ??= []).push(a);
          }
        }
    });
    // two straight two-cell links end to end make a four-cell one
    two.forEach((ends, b) => {
      for (const a of ends)
        for (const c of ends) {
          if (a >= c) continue;
          const ux = g.pts[a].x - g.pts[b].x,
            uy = g.pts[a].y - g.pts[b].y,
            wx = g.pts[c].x - g.pts[b].x,
            wy = g.pts[c].y - g.pts[b].y;
          if ((ux * wx + uy * wy) / (Math.hypot(ux, uy) * Math.hypot(wx, wy) || 1) < -0.9) links.push([a, c, L(a, c), FOAM]);
        }
    });
    return { g, X: pc.X, V: pc.X.map((q) => surf(q, 0)), q: pc.X.map((q) => ({ ...q })), links };
  });
  const pinned = welds.filter((w) => w.target).map((w) => ({ vs: w.vs, t: surf(w.target!, 0) }));
  const sewn = welds.filter((w) => !w.target);
  const fixed = meshes.map((m) => new Uint8Array(m ? m.V.length : 0));
  for (const w of pinned) for (const v of w.vs) if (meshes[v.pi]) fixed[v.pi][v.vi] = 1;
  // Foam-backed cups have firm seams (the seam allowances stiffen them), so a seam curves smoothly with the cup instead
  // of folding like a hinge: gentle links run across each seam, from a point inside one piece over the seam to a point
  // inside the other (two and four cells in, never on an edge), and only resist getting shorter than laid flat.
  const edgeOf = meshes.map((m) => {
    const out = new Uint8Array(m ? m.g.pts.length : 0);
    if (!m) return out;
    const uses = new Map<string, number>();
    for (let k = 0; k < m.g.tri.length; k += 3)
      for (let j = 0; j < 3; j++) {
        const a = m.g.tri[k + j],
          b = m.g.tri[k + ((j + 1) % 3)];
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        uses.set(key, (uses.get(key) ?? 0) + 1);
      }
    for (const [key, n] of uses) if (n === 1) for (const v of key.split(',')) out[+v] = 1;
    return out;
  });
  const across: [number, number, number, number, number][] = [];
  for (const w of sewn) {
    const vs = w.vs.filter((v) => meshes[v.pi]);
    for (const va of vs)
      for (const vb of vs) {
        if (va.pi >= vb.pi) continue;
        const A = meshes[va.pi]!,
          B = meshes[vb.pi]!;
        const S = v3.mul(v3.add(A.V[va.vi], B.V[vb.vi]), 0.5);
        const ring = (m: Mesh, pi: number, vi: number, D: number) => {
          const o = m.g.pts[vi],
            out: [number, number][] = [];
          m.g.pts.forEach((q, i) => {
            const d = Math.hypot(q.x - o.x, q.y - o.y);
            if (d > D * 0.75 && d < D * 1.25 && !fixed[pi][i] && !edgeOf[pi][i]) out.push([i, d]);
          });
          return out;
        };
        for (const D of [1.2, 2.4]) {
          let best: [number, number, number, number, number] | undefined,
            bc = -0.92;
          const ra = ring(A, va.pi, va.vi, D),
            rb = ring(B, vb.pi, vb.vi, D);
          for (const [a, da] of ra) {
            const u = v3.sub(A.V[a], S),
              lu = Math.hypot(u.x, u.y, u.z) || 1;
            for (const [b, db] of rb) {
              const w2 = v3.sub(B.V[b], S);
              const c = v3.dot(u, w2) / (lu * (Math.hypot(w2.x, w2.y, w2.z) || 1));
              if (c < bc) {
                bc = c;
                best = [va.pi, a, vb.pi, b, da + db];
              }
            }
          }
          if (best) across.push(best);
        }
      }
  }
  const firmSeams = () => {
    for (let rep = 0; rep < 2; rep++)
      for (const [pa, a, pb, b, L0] of across) {
        const A = meshes[pa]!.V[a],
          B = meshes[pb]!.V[b];
        const dx = B.x - A.x,
          dy = B.y - A.y,
          dz = B.z - A.z;
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (len < 1e-9 || len >= L0) continue;
        const c = (SEAM * (len - L0)) / len / 2;
        meshes[pa]!.V[a] = { x: A.x + dx * c, y: A.y + dy * c, z: A.z + dz * c };
        meshes[pb]!.V[b] = { x: B.x - dx * c, y: B.y - dy * c, z: B.z - dz * c };
      }
  };
  const weld = () => {
    for (const w of pinned) for (const v of w.vs) if (meshes[v.pi]) meshes[v.pi]!.V[v.vi] = { ...w.t };
    for (const w of sewn) {
      const vs = w.vs.filter((v) => meshes[v.pi]);
      if (vs.length < 2) continue;
      const c = { x: 0, y: 0, z: 0 };
      for (const v of vs) {
        const p = meshes[v.pi]!.V[v.vi];
        c.x += p.x / vs.length;
        c.y += p.y / vs.length;
        c.z += p.z / vs.length;
      }
      for (const v of vs) if (!fixed[v.pi][v.vi]) meshes[v.pi]!.V[v.vi] = { ...c };
    }
  };
  /** outward (away from the body) at each mesh point, from the breast's lift direction at the point beneath it */
  const outDir = (q: Vec) => v3.sub(surf(q, 1), surf(q, 0));
  const normals = (m: Mesh) => {
    const N = m.V.map(() => ({ x: 0, y: 0, z: 0 }));
    for (let k = 0; k < m.g.tri.length; k += 3) {
      const [a, b, c] = [m.g.tri[k], m.g.tri[k + 1], m.g.tri[k + 2]];
      const n = v3.cross(v3.sub(m.V[b], m.V[a]), v3.sub(m.V[c], m.V[a]));
      for (const i of [a, b, c]) (N[i].x += n.x), (N[i].y += n.y), (N[i].z += n.z);
    }
    // all of a piece's triangles turn the same way; face its normals outward
    if (!m.side) {
      let s = 0;
      m.V.forEach((_, i) => (s += v3.dot(N[i], outDir(m.q[i]))));
      m.side = s >= 0 ? 1 : -1;
    }
    return N.map((n) => {
      const l = Math.hypot(n.x, n.y, n.z) || 1;
      const k = m.side! / l;
      return { x: n.x * k, y: n.y * k, z: n.z * k };
    });
  };
  /** follow each point's place on the breast beneath it; on the breast, push it back out if it went in */
  const h = 0.05;
  const track = (m: Mesh, pi: number, collide: boolean) => {
    m.V.forEach((v, i) => {
      for (let pass = 0; pass < 1; pass++) {
        const q = m.q[i];
        const S = surf(q, 0),
          d = outDir(q),
          a = surf({ x: q.x + h, y: q.y }, 0),
          b = surf({ x: q.x, y: q.y + h }, 0);
        const u = v3.sub(a, S),
          w = v3.sub(b, S);
        const r = v3.sub(v, S);
        const above = v3.dot(r, d);
        const t = { x: r.x - d.x * above, y: r.y - d.y * above, z: r.z - d.z * above };
        const uu = v3.dot(u, u),
          uw = v3.dot(u, w),
          ww = v3.dot(w, w),
          det = uu * ww - uw * uw || 1e-12;
        const tu = v3.dot(u, t),
          tw = v3.dot(w, t);
        m.q[i] = { x: q.x + (h * (ww * tu - uw * tw)) / det, y: q.y + (h * (uu * tw - uw * tu)) / det };
        if (fixed[pi][i]) continue;
        if (collide && above < 0) m.V[i] = { x: v.x - d.x * above, y: v.y - d.y * above, z: v.z - d.z * above };
        else {
          // never through the body itself
          const overBody = v3.dot(v3.sub(v, body(m.q[i])), d);
          if (overBody < 0) m.V[i] = { x: v.x - d.x * overBody, y: v.y - d.y * overBody, z: v.z - d.z * overBody };
        }
      }
    });
  };
  // Foam keeps the fabric from rippling or denting: it evens out changes in curvature (a thin-plate fairing across
  // the surface, moving points only in and out), so the cup stays in smooth rounded curves — it can still be domed
  // or pointed, but small bumps and dents flatten out.
  const ring1 = meshes.map((m) => {
    if (!m) return [];
    const nb = m.V.map(() => new Set<number>());
    for (let k = 0; k < m.g.tri.length; k += 3)
      for (let j = 0; j < 3; j++) {
        const a = m.g.tri[k + j],
          b = m.g.tri[k + ((j + 1) % 3)];
        nb[a].add(b);
        nb[b].add(a);
      }
    return nb.map((x) => [...x]);
  });
  const edge = meshes.map((m) => {
    const out = new Uint8Array(m ? m.V.length : 0);
    if (!m) return out;
    const uses = new Map<string, number>();
    for (let k = 0; k < m.g.tri.length; k += 3)
      for (let j = 0; j < 3; j++) {
        const a = m.g.tri[k + j],
          b = m.g.tri[k + ((j + 1) % 3)];
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        uses.set(key, (uses.get(key) ?? 0) + 1);
      }
    for (const [key, n] of uses) if (n === 1) for (const v of key.split(',')) out[+v] = 1;
    return out;
  });
  // ...and wider dips too: across each point, the points 1.2, 2.4 and 4.8 cm away on either side (in four directions)
  // set the level it is held out to
  const spans = meshes.map((m, pi) => {
    const out: number[] = [];
    if (!m) return out;
    const pts = m.g.pts,
      B = 0.6,
      grid = new Map<string, number[]>();
    pts.forEach((q, i) => {
      const k = `${Math.floor(q.x / B)},${Math.floor(q.y / B)}`;
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
    });
    const near = (x: number, y: number, tol: number) => {
      let best = -1,
        bd = tol * tol;
      const gx = Math.floor(x / B),
        gy = Math.floor(y / B);
      for (let a = gx - 1; a <= gx + 1; a++)
        for (let b = gy - 1; b <= gy + 1; b++)
          for (const i of grid.get(`${a},${b}`) ?? []) {
            const d = (pts[i].x - x) ** 2 + (pts[i].y - y) ** 2;
            if (d < bd) (bd = d), (best = i);
          }
      return best;
    };
    pts.forEach((q, b) => {
      if (fixed[pi][b] || edge[pi][b]) return;
      for (const D of [1.2, 2.4, 4.8])
        for (let k = 0; k < 4; k++) {
          const ux = Math.cos((k * Math.PI) / 4) * D,
            uy = Math.sin((k * Math.PI) / 4) * D;
          const a = near(q.x - ux, q.y - uy, 0.35),
            c = near(q.x + ux, q.y + uy, 0.35);
          if (a >= 0 && c >= 0) out.push(a, b, c);
        }
    });
    return out;
  });
  const fill = () =>
    meshes.forEach((m, pi) => {
      if (!m) return;
      const N = normals(m),
        V = m.V,
        T = spans[pi];
      for (let k = 0; k < T.length; k += 3) {
        const a = V[T[k]],
          b = V[T[k + 1]],
          c = V[T[k + 2]],
          n = N[T[k + 1]];
        const dip = ((a.x + c.x) / 2 - b.x) * n.x + ((a.y + c.y) / 2 - b.y) * n.y + ((a.z + c.z) / 2 - b.z) * n.z;
        if (dip > 0) V[T[k + 1]] = { x: b.x + n.x * dip * FILL, y: b.y + n.y * dip * FILL, z: b.z + n.z * dip * FILL };
      }
    });
  const fair = (strength: number) =>
    meshes.forEach((m, pi) => {
      if (!m) return;
      const nb = ring1[pi],
        V = m.V,
        n = V.length;
      const U = new Float64Array(3 * n);
      for (let i = 0; i < n; i++) {
        const ns = nb[i];
        if (!ns.length) continue;
        let x = 0,
          y = 0,
          z = 0;
        for (const j of ns) (x += V[j].x), (y += V[j].y), (z += V[j].z);
        U[3 * i] = x / ns.length - V[i].x;
        U[3 * i + 1] = y / ns.length - V[i].y;
        U[3 * i + 2] = z / ns.length - V[i].z;
      }
      const N = normals(m);
      for (let i = 0; i < n; i++) {
        if (fixed[pi][i] || edge[pi][i]) continue;
        const ns = nb[i];
        let x = 0,
          y = 0,
          z = 0,
          c = 0;
        for (const j of ns) if (!edge[pi][j]) (x += U[3 * j]), (y += U[3 * j + 1]), (z += U[3 * j + 2]), c++;
        if (!c) continue;
        // the change in curvature here, in and out along the surface's normal
        const bx = x / c - U[3 * i],
          by = y / c - U[3 * i + 1],
          bz = z / c - U[3 * i + 2];
        let d = -strength * (bx * N[i].x + by * N[i].y + bz * N[i].z);
        // and what's behind the cup (the breast, the foam) never lets it dip in: a point sitting below the points
        // around it is pushed back out towards them
        const dip = U[3 * i] * N[i].x + U[3 * i + 1] * N[i].y + U[3 * i + 2] * N[i].z;
        if (dip > 0) d += FILL * dip;
        V[i] = { x: V[i].x + N[i].x * d, y: V[i].y + N[i].y * d, z: V[i].z + N[i].z * d };
      }
    });
  weld();
  for (let it = 0; it < iterations; it++) {
    const pressure = 0.012; // a gentle fill from inside, as foam keeps the cup's shape
    meshes.forEach((m, pi) => {
      if (!m) return;
      {
        const N = normals(m);
        m.V.forEach((v, i) => {
          if (!fixed[pi][i]) m.V[i] = { x: v.x + N[i].x * pressure, y: v.y + N[i].y * pressure, z: v.z + N[i].z * pressure };
        });
      }
      // the cloth itself, on flat arrays (the hot loop)
      const n = m.V.length,
        P = new Float64Array(3 * n),
        F = fixed[pi],
        Ls = m.links;
      for (let i = 0; i < n; i++) (P[3 * i] = m.V[i].x), (P[3 * i + 1] = m.V[i].y), (P[3 * i + 2] = m.V[i].z);
      for (let rep = 0; rep < 6; rep++)
        for (let li = 0; li < Ls.length; li++) {
          const [a, b, L0, k] = Ls[li];
          const ia = 3 * a,
            ib = 3 * b;
          const dx = P[ib] - P[ia],
            dy = P[ib + 1] - P[ia + 1],
            dz = P[ib + 2] - P[ia + 2];
          const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (len < 1e-9) continue;
          // bending links only resist folding (getting shorter than flat), never pull the cloth flat-tight
          if (k < 1 && len > L0) continue;
          const fa = F[a] ? 0 : 1,
            fb = F[b] ? 0 : 1;
          if (!fa && !fb) continue;
          const c = (k * (len - L0)) / len / (fa + fb);
          if (fa) (P[ia] += dx * c), (P[ia + 1] += dy * c), (P[ia + 2] += dz * c);
          if (fb) (P[ib] -= dx * c), (P[ib + 1] -= dy * c), (P[ib + 2] -= dz * c);
        }
      for (let i = 0; i < n; i++) m.V[i] = { x: P[3 * i], y: P[3 * i + 1], z: P[3 * i + 2] };
      // The breast fills the cup out to the end, so the cup never caves in where the breast would hold it out (a cup
      // too small for it is stretched over it). Without the breast the cup only uses it as a start, and then stands
      // on its own.
      if (it % 4 === 3 || it === iterations - 1) track(m, pi, onBreast || it < iterations * 0.4);
    });
    firmSeams();
    for (let r = 0; r < 4; r++) fair(FAIR); // a few gentle rounds: steady, and enough to smooth out ripples
    fill();
    weld();
  }
  // seam points shared by neighbouring stitches: a few more passes so every stitch closes
  for (let r = 0; r < 8; r++) weld();
  return meshes.map((m) => {
    if (!m) return undefined;
    const N = normals(m);
    const bary = baryOf(m.g);
    return {
      at: (p: Vec, lift = 0) => {
        let x = 0,
          y = 0,
          z = 0;
        for (const [i, w] of bary(p)) {
          x += w * (m.V[i].x + N[i].x * lift);
          y += w * (m.V[i].y + N[i].y * lift);
          z += w * (m.V[i].z + N[i].z * lift);
        }
        return { x, y, z };
      },
    };
  });
}

/** barycentric weights of a pattern point over the mesh's vertices (exact at a vertex) */
function baryOf(g: { pts: Vec[]; tri: number[] }): (p: Vec) => [number, number][] {
  const index = new Map(g.pts.map((q, i) => [`${q.x},${q.y}`, i]));
  return (p) => {
    const i = index.get(`${p.x},${p.y}`);
    if (i !== undefined) return [[i, 1]];
    let best = -Infinity,
      res: [number, number][] = [[0, 1]];
    for (let k = 0; k < g.tri.length; k += 3) {
      const [ia, ib, ic] = [g.tri[k], g.tri[k + 1], g.tri[k + 2]];
      const a = g.pts[ia],
        b = g.pts[ib],
        c = g.pts[ic];
      const den = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
      if (Math.abs(den) < 1e-12) continue;
      const u = ((b.y - c.y) * (p.x - c.x) + (c.x - b.x) * (p.y - c.y)) / den;
      const v = ((c.y - a.y) * (p.x - c.x) + (a.x - c.x) * (p.y - c.y)) / den;
      const w = 1 - u - v;
      const m = Math.min(u, v, w);
      if (m > best) {
        best = m;
        const uc = Math.max(0, u),
          vc = Math.max(0, v),
          wc = Math.max(0, w),
          sm = uc + vc + wc || 1;
        res = [
          [ia, uc / sm],
          [ib, vc / sm],
          [ic, wc / sm],
        ];
        if (m >= 0) return res;
      }
    }
    return res;
  };
}

/** a map from pattern points to the positions given for the mesh's vertices (barycentric in between) */
function meshMap(g: { pts: Vec[]; tri: number[] }, X: Vec[]): (p: Vec) => Vec {
  const index = new Map(g.pts.map((q, i) => [`${q.x},${q.y}`, i]));
  return (p) => {
    const i = index.get(`${p.x},${p.y}`);
    if (i !== undefined) return X[i];
    let best = -Infinity,
      res = X[0] ?? p;
    for (let k = 0; k < g.tri.length; k += 3) {
      const [ia, ib, ic] = [g.tri[k], g.tri[k + 1], g.tri[k + 2]];
      const a = g.pts[ia],
        b = g.pts[ib],
        c = g.pts[ic];
      const den = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
      if (Math.abs(den) < 1e-12) continue;
      const u = ((b.y - c.y) * (p.x - c.x) + (c.x - b.x) * (p.y - c.y)) / den;
      const v = ((c.y - a.y) * (p.x - c.x) + (a.x - c.x) * (p.y - c.y)) / den;
      const w = 1 - u - v;
      const m = Math.min(u, v, w);
      if (m > best) {
        best = m;
        const uc = Math.max(0, u),
          vc = Math.max(0, v),
          wc = Math.max(0, w),
          sm = uc + vc + wc || 1;
        res = { x: (uc * X[ia].x + vc * X[ib].x + wc * X[ic].x) / sm, y: (uc * X[ia].y + vc * X[ib].y + wc * X[ic].y) / sm };
        if (m >= 0) return res;
      }
    }
    return res;
  };
}

/**
 * Moves `base` so that each constraint point lands on its target; in between, every point of the piece moves by a
 * smooth blend of the nearby constraints' shifts (a harmonic field over the piece's mesh). Unlike a spline it never
 * moves anything further than the constraints themselves move, so pieces cannot fold away or shoot off.
 */
function smoothShift(base: (p: Vec) => Vec, cons: { p: Vec; t: Vec }[], g: { pts: Vec[]; tri: number[] }): (p: Vec) => Vec {
  const n = g.pts.length;
  if (!cons.length || !n) return base;
  const nb: Set<number>[] = g.pts.map(() => new Set());
  for (let k = 0; k < g.tri.length; k += 3)
    for (let j = 0; j < 3; j++) {
      const a = g.tri[k + j],
        b = g.tri[k + ((j + 1) % 3)];
      nb[a].add(b);
      nb[b].add(a);
    }
  const adj = nb.map((s) => [...s]);
  const B = g.pts.map(base);
  // each constraint pins the mesh vertex nearest to it (averaged when several land on one)
  const acc = new Map<number, { x: number; y: number; n: number }>();
  for (const c of cons) {
    let bi = 0,
      bd = Infinity;
    for (let i = 0; i < n; i++) {
      const d = (g.pts[i].x - c.p.x) ** 2 + (g.pts[i].y - c.p.y) ** 2;
      if (d < bd) {
        bd = d;
        bi = i;
      }
    }
    const b = B[bi];
    const a = acc.get(bi) ?? { x: 0, y: 0, n: 0 };
    acc.set(bi, { x: a.x + c.t.x - b.x, y: a.y + c.t.y - b.y, n: a.n + 1 });
  }
  const dx = new Float64Array(n),
    dy = new Float64Array(n);
  const fixed = new Uint8Array(n);
  for (const [i, a] of acc) {
    dx[i] = a.x / a.n;
    dy[i] = a.y / a.n;
    fixed[i] = 1;
  }
  // start from the nearest pinned shift, then relax (over-relaxed Gauss–Seidel)
  const pinned = [...acc.keys()];
  for (let i = 0; i < n; i++) {
    if (fixed[i]) continue;
    let bj = pinned[0],
      bd = Infinity;
    for (const j of pinned) {
      const d = (g.pts[i].x - g.pts[j].x) ** 2 + (g.pts[i].y - g.pts[j].y) ** 2;
      if (d < bd) {
        bd = d;
        bj = j;
      }
    }
    dx[i] = dx[bj];
    dy[i] = dy[bj];
  }
  for (let it = 0; it < 400; it++) {
    let change = 0;
    for (let i = 0; i < n; i++) {
      if (fixed[i] || !adj[i].length) continue;
      let sx = 0,
        sy = 0;
      for (const j of adj[i]) {
        sx += dx[j];
        sy += dy[j];
      }
      const nx = dx[i] + 1.7 * (sx / adj[i].length - dx[i]),
        ny = dy[i] + 1.7 * (sy / adj[i].length - dy[i]);
      change = Math.max(change, Math.abs(nx - dx[i]) + Math.abs(ny - dy[i]));
      dx[i] = nx;
      dy[i] = ny;
    }
    if (change < 1e-4) break;
  }
  // any point: barycentric in its triangle
  const at = (p: Vec): Vec => {
    // the triangle the point is in (or nearest to being in: outline points can sit a hair outside the mesh)
    let best = -Infinity,
      res = { x: 0, y: 0 };
    for (let k = 0; k < g.tri.length; k += 3) {
      const a = g.pts[g.tri[k]],
        b = g.pts[g.tri[k + 1]],
        c = g.pts[g.tri[k + 2]];
      const den = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
      if (Math.abs(den) < 1e-12) continue;
      const u = ((b.y - c.y) * (p.x - c.x) + (c.x - b.x) * (p.y - c.y)) / den;
      const v = ((c.y - a.y) * (p.x - c.x) + (a.x - c.x) * (p.y - c.y)) / den;
      const w = 1 - u - v;
      const m = Math.min(u, v, w);
      if (m > best) {
        best = m;
        const [i, j, l] = [g.tri[k], g.tri[k + 1], g.tri[k + 2]];
        // clamp to the triangle so a point just outside does not extrapolate
        const uc = Math.max(0, u),
          vc = Math.max(0, v),
          wc = Math.max(0, w),
          sm = uc + vc + wc || 1;
        res = { x: (uc * dx[i] + vc * dx[j] + wc * dx[l]) / sm, y: (uc * dy[i] + vc * dy[j] + wc * dy[l]) / sm };
        if (m >= 0) return res;
      }
    }
    return res;
  };
  const index = new Map(g.pts.map((q, i) => [`${q.x},${q.y}`, i]));
  return (p) => {
    const i = index.get(`${p.x},${p.y}`);
    const b = i !== undefined ? B[i] : base(p);
    const d = i !== undefined ? { x: dx[i], y: dy[i] } : at(p);
    return { x: b.x + d.x, y: b.y + d.y };
  };
}
