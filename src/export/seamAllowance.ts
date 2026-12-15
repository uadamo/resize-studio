import ClipperLib from 'clipper-lib';
import type { Vec } from '../engine/geom';
import { offsetPolygon } from './offset';

const S = 1000;
type IP = { X: number; Y: number };
const toI = (p: Vec): IP => ({ X: Math.round(p.x * S), Y: Math.round(p.y * S) });
const area = (r: IP[]) => Math.abs(r.reduce((a, p, i) => a + p.X * r[(i + 1) % r.length].Y - r[(i + 1) % r.length].X * p.Y, 0));
const signedArea = (r: Vec[]) => r.reduce((a, p, i) => a + p.x * r[(i + 1) % r.length].y - r[(i + 1) % r.length].x * p.y, 0) / 2;

/** consecutive points closer than this are merged before offsetting (their direction is noise) */
const TINY = 1e-3;
/** distance over which an edge's direction at its end is judged, for carrying its cutting line on */
const RUN = 0.3;
/** edge points closer together than this are thinned before offsetting */
const STEP = 0.05;

/**
 * The edge's line moved out by `d`, keeping its shape: every segment moves out along its normal and neighbouring
 * segments meet where their moved lines cross (a mitre, limited at very sharp turns). `side` is +1 or -1 so that
 * (−dy, dx)·side points out of the piece.
 */
function offsetOpen(pts: Vec[], d: number, side: number): Vec[] {
  // points closer than STEP give a direction that is mostly noise: drop them (always keeping both ends)
  const p: Vec[] = [];
  for (const q of pts) if (!p.length || Math.hypot(q.x - p[p.length - 1].x, q.y - p[p.length - 1].y) > STEP) p.push(q);
  const last = pts[pts.length - 1];
  if (p.length > 1 && p[p.length - 1] !== last) p[p.length - 1] = last;
  else if (p.length === 1 && pts.length > 1 && Math.hypot(last.x - p[0].x, last.y - p[0].y) > TINY) p.push(last);
  if (p.length < 2 || d === 0) return p.map((q) => ({ ...q }));
  const nrm = (a: Vec, b: Vec) => {
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (-(b.y - a.y) / l) * side, y: ((b.x - a.x) / l) * side };
  };
  const N = p.slice(1).map((q, i) => nrm(p[i], q));
  return p.map((q, i) => {
    if (i === 0) return { x: q.x + N[0].x * d, y: q.y + N[0].y * d };
    if (i === p.length - 1) return { x: q.x + N[i - 1].x * d, y: q.y + N[i - 1].y * d };
    const a = N[i - 1],
      b = N[i];
    const m = { x: a.x + b.x, y: a.y + b.y };
    const ml = Math.hypot(m.x, m.y);
    if (ml < 1e-6) return { x: q.x + b.x * d, y: q.y + b.y * d };
    const cos = (m.x * a.x + m.y * a.y) / ml; // cos of half the turn
    const k = d / Math.max(cos, 0.33);
    return { x: q.x + (m.x / ml) * k, y: q.y + (m.y / ml) * k };
  });
}

/** where the line through a0→a1 meets the line through b0→b1, as the parameters along each (null if parallel) */
function cross(a0: Vec, a1: Vec, b0: Vec, b1: Vec): { t: number; u: number; p: Vec } | null {
  const rx = a1.x - a0.x,
    ry = a1.y - a0.y,
    sx = b1.x - b0.x,
    sy = b1.y - b0.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((b0.x - a0.x) * sy - (b0.y - a0.y) * sx) / den,
    u = ((b0.x - a0.x) * ry - (b0.y - a0.y) * rx) / den;
  return { t, u, p: { x: a0.x + rx * t, y: a0.y + ry * t } };
}

/**
 * Cutting line for a piece whose edges have different seam allowances. `edges` are the piece's edges in order around
 * the outline (each a polyline, consecutive edges sharing their end points), with the allowance for each. An edge with
 * allowance 0 (a bound edge, a fold) is cut on the seam line.
 *
 * Each edge's cutting line runs parallel to the edge at its own allowance, following its curves; at each corner the
 * two neighbouring cutting lines are carried on until they meet, as a pattern is drafted by hand — so the cutting line
 * stays smooth, with no steps where the allowance changes.
 */
export function cutLine(seam: Vec[], edges: { pts: Vec[]; sa: number }[]): Vec[] {
  if (!edges.length || edges.every((e) => e.sa <= 0)) return seam;
  // one edge all the way round: an even offset of the whole outline
  if (edges.length === 1) {
    const e = edges[0].pts;
    if (Math.hypot(e[0].x - e[e.length - 1].x, e[0].y - e[e.length - 1].y) < TINY) return offsetPolygon(seam, edges[0].sa);
  }
  // out of the piece is to the left or right of the direction of travel, depending on which way round the edges go
  const ring = edges.flatMap((e) => e.pts.slice(0, -1));
  const side = signedArea(ring) > 0 ? -1 : 1;
  const lines = edges.map((e) => offsetOpen(e.pts, Math.max(0, e.sa), side));
  const reach = 4 * Math.max(...edges.map((e) => e.sa));
  const n = lines.length;
  // each line carried on past both its ends (along its general direction over the last few mm, not its last tiny
  // segment, which can point anywhere), so that neighbouring lines can be run on until they meet
  const away = (l: Vec[], from: number, step: number): Vec => {
    const e = l[from];
    for (let j = from + step; j >= 0 && j < l.length; j += step) {
      const q = l[j];
      const d = Math.hypot(e.x - q.x, e.y - q.y);
      if (d >= RUN || j === 0 || j === l.length - 1) return d > 1e-9 ? { x: (e.x - q.x) / d, y: (e.y - q.y) / d } : { x: 0, y: 0 };
    }
    return { x: 0, y: 0 };
  };
  const ext = lines.map((l) => {
    if (l.length < 2) return l;
    const a = away(l, 0, 1),
      b = away(l, l.length - 1, -1);
    const L = reach * 2;
    return [{ x: l[0].x + a.x * L, y: l[0].y + a.y * L }, ...l, { x: l[l.length - 1].x + b.x * L, y: l[l.length - 1].y + b.y * L }];
  });
  // at each corner: carry the two cutting lines on to where they meet (or, where they already cross, trim them there);
  // where they cannot meet near the corner, join their ends straight
  const starts = ext.map(() => 1),
    ends = ext.map(() => 1);
  const heads = ext.map((l) => ({ ...l[Math.min(1, l.length - 1)] })),
    tails = ext.map((l) => ({ ...l[Math.max(0, l.length - 2)] }));
  for (let i = 0; i < n; i++) {
    const A = ext[i],
      B = ext[(i + 1) % n];
    if (A.length < 4 || B.length < 4) continue;
    const corner = edges[i].pts[edges[i].pts.length - 1];
    let best: { p: Vec; ka: number; kb: number } | null = null;
    // the last few segments of A against the first few of B: the crossing nearest the corner along both lines wins
    for (let ka = A.length - 2; ka >= Math.max(1, A.length - 14); ka--)
      for (let kb = 0; kb <= Math.min(B.length - 3, 12); kb++) {
        const c = cross(A[ka], A[ka + 1], B[kb], B[kb + 1]);
        if (!c || c.t < 0 || c.t > 1 || c.u < 0 || c.u > 1) continue;
        if (Math.hypot(c.p.x - corner.x, c.p.y - corner.y) > reach + 1e-9) continue;
        if (!best || ka > best.ka || (ka === best.ka && kb < best.kb)) best = { p: c.p, ka, kb };
      }
    if (best) {
      ends[i] = A.length - 2 - best.ka;
      tails[i] = best.p;
      starts[(i + 1) % n] = best.kb;
      heads[(i + 1) % n] = best.p;
    }
  }
  const out: Vec[] = [];
  ext.forEach((l, i) => {
    if (!l.length) return;
    // the line from where it meets the previous edge's to where it meets the next one's
    const body = l.slice(starts[i] + 1, l.length - 1 - ends[i]);
    out.push(heads[i], ...body, tails[i]);
  });
  // tidy: drop repeats, and any small loops where a line folded over itself (tight inward curves)
  const pts = out.filter((q, i) => Math.hypot(q.x - out[(i + out.length - 1) % out.length].x, q.y - out[(i + out.length - 1) % out.length].y) > TINY);
  let r = pts.map(toI);
  if (!ClipperLib.Clipper.Orientation(r)) r = r.reverse();
  const sol: IP[][] = ClipperLib.Clipper.SimplifyPolygon(r, ClipperLib.PolyFillType.pftPositive);
  // never inside the seam line
  const c = new ClipperLib.Clipper();
  for (const s of sol) c.AddPath(s, ClipperLib.PolyType.ptSubject, true);
  const sr = seam.map(toI);
  c.AddPath(ClipperLib.Clipper.Orientation(sr) ? sr : sr.reverse(), ClipperLib.PolyType.ptClip, true);
  const u: IP[][] = [];
  c.Execute(ClipperLib.ClipType.ctUnion, u, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  if (!u.length) return seam;
  const best = u.reduce((a, b) => (area(b) > area(a) ? b : a));
  return ClipperLib.Clipper.CleanPolygon(best, 0.002 * S).map((q: IP) => ({ x: q.X / S, y: q.Y / S }));
}
