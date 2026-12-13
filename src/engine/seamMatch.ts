import type { Anchor } from '../model/types';
import { add, dist, evalC, lengthC, mul, norm, solveY, sub, type Cubic, type Vec } from './geom';
import { cubicBetween, indexOfId, seamPointAtY, splitSegment } from './outline';

/**
 * Seam matching. The right edge of one corset piece and the left edge of the next one are sewn together, so they
 * should be mirror images of each other: mirrored left↔right, with the same heights measured from the waist. Then
 * they are equally long and every reference line meets at the same point on both.
 *
 * An edge is given by its anchor ids from top to bottom. Edges are compared section by section, the sections being
 * the parts between the reference lines, so that matching never slides one line past another.
 */
export interface Edge {
  o: Anchor[];
  ids: string[]; // top → bottom
  /** heights (absolute y on this piece) of the reference lines, waist included */
  levels: number[];
  /** height of the waist on this piece */
  waistY: number;
}

const cubicsOf = (e: { o: Anchor[]; ids: string[] }): Cubic[] => {
  const cs: Cubic[] = [];
  for (let k = 0; k < e.ids.length - 1; k++) cs.push(cubicBetween(e.o, e.ids[k], e.ids[k + 1]));
  return cs;
};

function cumLengths(cs: Cubic[]) {
  const cum = [0];
  for (const c of cs) cum.push(cum[cum.length - 1] + lengthC(c));
  return cum;
}

/** Arc position along the edge where it crosses height y (null if it does not). */
function arcAtY(cs: Cubic[], cum: number[], y: number): number | null {
  for (let k = 0; k < cs.length; k++) {
    const ts = solveY(cs[k], y);
    if (ts.length) return cum[k] + lengthC(cs[k], 0, ts[0]);
  }
  return null;
}

/** t on cubic c at which the length from 0 is `l`. */
function tAtLength(c: Cubic, l: number) {
  const L = lengthC(c);
  if (l <= 0) return 0;
  if (l >= L) return 1;
  let a = 0,
    b = 1;
  for (let i = 0; i < 40; i++) {
    const m = (a + b) / 2;
    if (lengthC(c, 0, m) < l) a = m;
    else b = m;
  }
  return (a + b) / 2;
}

function pointAtArc(cs: Cubic[], cum: number[], arc: number): Vec {
  let k = 0;
  while (k < cs.length - 1 && cum[k + 1] < arc) k++;
  return evalC(cs[k], tAtLength(cs[k], arc - cum[k]));
}

interface Param {
  cs: Cubic[];
  cum: number[];
  /** arc positions of section boundaries: 0, line crossings…, total length */
  bounds: number[];
}

/** Section boundaries shared by two edges: the reference lines that cross both. */
function params(A: Edge, B: Edge): [Param, Param] {
  const csA = cubicsOf(A),
    csB = cubicsOf(B);
  const cumA = cumLengths(csA),
    cumB = cumLengths(csB);
  const offs = A.levels.map((y) => y - A.waistY);
  const pairs: [number, number][] = [];
  for (const off of offs) {
    const a = arcAtY(csA, cumA, A.waistY + off),
      b = arcAtY(csB, cumB, B.waistY + off);
    if (a != null && b != null && a > 1e-6 && b > 1e-6 && a < cumA[cumA.length - 1] - 1e-6 && b < cumB[cumB.length - 1] - 1e-6) pairs.push([a, b]);
  }
  pairs.sort((p, q) => p[0] - q[0]);
  // keep them in the same order on both edges
  const kept: [number, number][] = [];
  for (const p of pairs) if (!kept.length || (p[0] > kept[kept.length - 1][0] + 1e-6 && p[1] > kept[kept.length - 1][1] + 1e-6)) kept.push(p);
  const LA = cumA[cumA.length - 1],
    LB = cumB[cumB.length - 1];
  return [
    { cs: csA, cum: cumA, bounds: [0, ...kept.map((p) => p[0]), LA] },
    { cs: csB, cum: cumB, bounds: [0, ...kept.map((p) => p[1]), LB] },
  ];
}

/** section coordinate (k + fraction within section k) ↔ arc position */
const toS = (p: Param, arc: number) => {
  const b = p.bounds;
  let k = 0;
  while (k < b.length - 2 && b[k + 1] <= arc) k++;
  return k + (arc - b[k]) / (b[k + 1] - b[k] || 1);
};
const toArc = (p: Param, s: number) => {
  const b = p.bounds;
  const k = Math.min(b.length - 2, Math.max(0, Math.floor(s)));
  return b[k] + (s - k) * (b[k + 1] - b[k]);
};

/** local frame of an edge: origin at its waist point; the partner is mirrored (x → −x) */
const waistPoint = (e: Edge) => seamPointAtY(e.o, e.ids, e.waistY).pt;

export interface SeamCompare {
  lenA: number;
  lenB: number;
  /** largest distance between edge A and the mirrored edge B, compared section by section (cm) */
  maxDev: number;
  /** edge B mirrored onto piece A's coordinates, and edge A mirrored onto piece B's, as polylines */
  bOnA: Vec[];
  aOnB: Vec[];
}

export function compareEdges(A: Edge, B: Edge, samples = 80): SeamCompare {
  const [pa, pb] = params(A, B);
  const wa = waistPoint(A),
    wb = waistPoint(B);
  const K = pa.bounds.length - 1;
  let maxDev = 0;
  const bOnA: Vec[] = [],
    aOnB: Vec[] = [];
  for (let i = 0; i <= samples; i++) {
    const s = (K * i) / samples;
    const qa = pointAtArc(pa.cs, pa.cum, toArc(pa, s));
    const qb = pointAtArc(pb.cs, pb.cum, toArc(pb, s));
    const la = sub(qa, wa),
      lb = sub(qb, wb);
    const mb = { x: -lb.x, y: lb.y };
    maxDev = Math.max(maxDev, dist(la, mb));
    bOnA.push(add(wa, mb));
    aOnB.push(add(wb, { x: -la.x, y: la.y }));
  }
  return { lenA: pa.cum[pa.cum.length - 1], lenB: pb.cum[pb.cum.length - 1], maxDev, bOnA, aOnB };
}

let counter = 0;

/** Split an edge at an arc position (shape unchanged); returns the new outline and edge ids. */
function splitAt(o: Anchor[], ids: string[], arc: number, idPrefix: string): { o: Anchor[]; ids: string[] } {
  const cs = cubicsOf({ o, ids });
  const cum = cumLengths(cs);
  let k = 0;
  while (k < cs.length - 1 && cum[k + 1] < arc) k++;
  const t = tAtLength(cs[k], arc - cum[k]);
  if (t < 1e-6 || t > 1 - 1e-6) return { o, ids };
  const i = indexOfId(o, ids[k]),
    j = indexOfId(o, ids[k + 1]);
  const n = o.length;
  const forward = (i + 1) % n === j;
  const id = `${idPrefix}${(counter++).toString(36)}${Date.now().toString(36).slice(-3)}`;
  const o2 = forward ? splitSegment(o, i, t, id) : splitSegment(o, j, 1 - t, id);
  return { o: o2, ids: [...ids.slice(0, k + 1), id, ...ids.slice(k + 1)] };
}

/** Give both edges the same number of points at corresponding places (shapes unchanged). */
function commonize(A: Edge, B: Edge, idPrefix: string): [Edge, Edge] {
  const [pa, pb] = params(A, B);
  const sOf = (e: Edge, p: Param) => {
    const cum = p.cum;
    return e.ids.map((_, k) => toS(p, cum[k]));
  };
  // the reference-line crossings become points on both edges, so lines stay exactly where they cross
  const lines = Array.from({ length: pa.bounds.length - 2 }, (_, i) => i + 1);
  const sA = sOf(A, pa),
    sB = sOf(B, pb);
  const tA = [...sB, ...lines],
    tB = [...sA, ...lines];
  const near = (s: number, list: number[]) => list.some((x) => Math.abs(x - s) < 2e-3);
  let a = { o: A.o, ids: A.ids },
    b = { o: B.o, ids: B.ids };
  const doneA = sA.slice(),
    doneB = sB.slice();
  for (const s of tA)
    if (!near(s, doneA)) {
      a = splitAt(a.o, a.ids, toArc(pa, s), idPrefix);
      doneA.push(s);
    }
  for (const s of tB)
    if (!near(s, doneB)) {
      b = splitAt(b.o, b.ids, toArc(pb, s), idPrefix);
      doneB.push(s);
    }
  return [
    { ...A, o: a.o, ids: a.ids },
    { ...B, o: b.o, ids: b.ids },
  ];
}

/** handles of edge anchor k toward the previous / next edge anchor, and whether the edge runs forward in the outline */
function edgeHandles(o: Anchor[], ids: string[], k: number) {
  const n = o.length;
  const i = indexOfId(o, ids[k]);
  const fwd = k < ids.length - 1 ? (i + 1) % n === indexOfId(o, ids[k + 1]) : (indexOfId(o, ids[k - 1]) + 1) % n === i;
  return { i, fwd };
}

/** Replace an edge's geometry by cubics (same count as its segments), keeping the corners' other handles. */
function writeEdge(o: Anchor[], ids: string[], cs: Cubic[], smooth: boolean[]): Anchor[] {
  const out = o.map((a) => ({ ...a, hin: { ...a.hin }, hout: { ...a.hout } }));
  const m = ids.length;
  for (let k = 0; k < m; k++) {
    const { i, fwd } = edgeHandles(o, ids, k);
    const a = out[i];
    const p = k < m - 1 ? cs[k][0] : cs[k - 1][3];
    a.x = p.x;
    a.y = p.y;
    const toNext = k < m - 1 ? sub(cs[k][1], cs[k][0]) : null;
    const toPrev = k > 0 ? sub(cs[k - 1][2], cs[k - 1][3]) : null;
    // edge order = outline order: toward next edge anchor is hout
    if (toNext) fwd ? (a.hout = toNext) : (a.hin = toNext);
    if (toPrev) fwd ? (a.hin = toPrev) : (a.hout = toPrev);
    if (k > 0 && k < m - 1) {
      a.smooth = smooth[k];
      if (a.smooth && toNext && toPrev) {
        const ln = Math.hypot(toNext.x, toNext.y),
          lp = Math.hypot(toPrev.x, toPrev.y);
        if (ln > 1e-9 && lp > 1e-9) {
          const d = norm(sub(mul(toNext, 1 / ln), mul(toPrev, 1 / lp)));
          const nn = mul(d, ln),
            pp = mul(d, -lp);
          if (fwd) {
            a.hout = nn;
            a.hin = pp;
          } else {
            a.hin = nn;
            a.hout = pp;
          }
        }
      }
    }
  }
  return out;
}

/**
 * Make two seam edges mirror images of each other. wA = 1 copies A's shape onto B, wA = 0 copies B's onto A,
 * wA = 0.5 gives both the average shape. Both outlines may gain points (on-curve, shape-preserving) so that the
 * edges have matching points. New point ids start with `idPrefix`.
 */
export function mirrorEdges(A0: Edge, B0: Edge, wA: number, idPrefix = 'm'): { a: Edge; b: Edge } {
  const [A, B] = commonize(A0, B0, idPrefix);
  if (A.ids.length !== B.ids.length) throw new Error('could not line up the two seam edges');
  const wa = waistPoint(A),
    wb = waistPoint(B);
  const ca = cubicsOf(A),
    cb = cubicsOf(B);
  const mir = (v: Vec): Vec => ({ x: -v.x, y: v.y });
  const blended: Cubic[] = ca.map((c, k) =>
    c.map((p, j) => {
      const la = sub(p, wa),
        lb = mir(sub(cb[k][j], wb));
      return { x: wA * la.x + (1 - wA) * lb.x, y: wA * la.y + (1 - wA) * lb.y };
    }) as Cubic,
  );
  const sm = A.ids.map((id, k) => {
    const sa = A.o[indexOfId(A.o, id)].smooth,
      sb = B.o[indexOfId(B.o, B.ids[k])].smooth;
    return wA >= 1 ? sa : wA <= 0 ? sb : sa && sb;
  });
  const onA = blended.map((c) => c.map((p) => add(wa, p)) as Cubic);
  const onB = blended.map((c) => c.map((p) => add(wb, mir(p))) as Cubic);
  return { a: { ...A, o: writeEdge(A.o, A.ids, onA, sm) }, b: { ...B, o: writeEdge(B.o, B.ids, onB, sm) } };
}
