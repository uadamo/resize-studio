import type { Anchor, CurveEdit } from '../model/types';
import { lengthC, mul, norm, sub, tangentC, type Vec } from './geom';
import { cubicBetween, forwardIds, indexOfId, rangeIds, rimRanges } from './outline';
import type { Piece } from '../model/types';

/**
 * Curve edits let the user re-shape the resized outline between two fixed points without moving
 * any point that carries a measurement. Fixed points are every anchor except the helper points
 * inserted only to sample the deformation more densely ("sub…" ids).
 */
export const isFixedId = (id: string) => !id.startsWith('sub');

export interface Run {
  key: string; // "fromId>toId"
  from: string;
  to: string;
  ids: string[]; // from … to, including helper points in between
}

export function runsOf(o: Anchor[]): Run[] {
  const fixed = o.filter((a) => isFixedId(a.id)).map((a) => a.id);
  if (fixed.length < 2) return [];
  return fixed.map((from, i) => {
    const to = fixed[(i + 1) % fixed.length];
    return { key: `${from}>${to}`, from, to, ids: forwardIds(o, from, to) };
  });
}

/** Chord frame of a run: unit vector along the chord, its normal, and the chord length. */
function frame(a: Vec, b: Vec) {
  const ch = sub(b, a);
  const L = Math.hypot(ch.x, ch.y) || 1e-9;
  const u = { x: ch.x / L, y: ch.y / L };
  return { u, n: { x: -u.y, y: u.x }, L };
}
export const toFrame = (h: Vec, a: Vec, b: Vec): [number, number] => {
  const f = frame(a, b);
  return [(h.x * f.u.x + h.y * f.u.y) / f.L, (h.x * f.n.x + h.y * f.n.y) / f.L];
};
export const fromFrame = (v: [number, number], a: Vec, b: Vec): Vec => {
  const f = frame(a, b);
  return { x: (f.u.x * v[0] + f.n.x * v[1]) * f.L, y: (f.u.y * v[0] + f.n.y * v[1]) * f.L };
};

/** Current start/end handles of a run, approximating a multi-segment run by one cubic. */
export function runHandles(o: Anchor[], run: Run): { a: Vec; b: Vec; A: Vec; B: Vec } {
  const A = o[indexOfId(o, run.from)],
    B = o[indexOfId(o, run.to)];
  if (run.ids.length === 2) return { a: { ...A.hout }, b: { ...B.hin }, A, B };
  let total = 0;
  for (let k = 0; k < run.ids.length - 1; k++) total += lengthC(cubicBetween(o, run.ids[k], run.ids[k + 1]));
  const t0 = tangentC(cubicBetween(o, run.ids[0], run.ids[1]), 0);
  const t1 = tangentC(cubicBetween(o, run.ids[run.ids.length - 2], run.ids[run.ids.length - 1]), 1);
  return { a: mul(t0, total / 3), b: mul(t1, -total / 3), A, B };
}

/**
 * Replace edited runs by a single cubic with the user's handles; fixed points never move. At a point in `keepOther`
 * the handle on the other side is left as it is (so the curve beyond, e.g. a cup rim, keeps its shape).
 */
export function applyCurveEdits(o: Anchor[], edits: Record<string, CurveEdit> | undefined, keepOther?: Set<string>): Anchor[] {
  if (!edits || !Object.keys(edits).length) return o;
  let out = o.map((a) => ({ ...a, hin: { ...a.hin }, hout: { ...a.hout } }));
  for (const run of runsOf(out)) {
    const e = edits[run.key];
    if (!e) continue;
    const interior = new Set(run.ids.slice(1, -1));
    out = out.filter((a) => !interior.has(a.id));
    const A = out[indexOfId(out, run.from)],
      B = out[indexOfId(out, run.to)];
    A.hout = fromFrame(e.a, A, B);
    B.hin = fromFrame(e.b, A, B);
    // keep smooth points smooth: turn the neighbouring handle to stay in line
    const keep = (h: Vec, other: Vec) => {
      const l = Math.hypot(other.x, other.y);
      return Math.hypot(h.x, h.y) > 1e-9 && l > 1e-9 ? mul(norm(h), -l) : other;
    };
    if (A.smooth && !keepOther?.has(A.id)) A.hin = keep(A.hout, A.hin);
    if (B.smooth && !keepOther?.has(B.id)) B.hout = keep(B.hin, B.hout);
  }
  return out;
}

/**
 * What may be edited on a cup piece: the rim (its edges and every point on it) stays as it is, since it is fitted to
 * the cup line; every other point can be moved and every other edge reshaped.
 */
export function cupLocks(o: Anchor[], piece: Piece): { points: Set<string>; runs: Set<string> } {
  const points = new Set<string>(),
    runs = new Set<string>();
  for (const r of rimRanges(piece)) {
    const ids = rangeIds(o, r);
    ids.forEach((id) => points.add(id));
    for (let k = 0; k + 1 < ids.length; k++) {
      runs.add(`${ids[k]}>${ids[k + 1]}`);
      runs.add(`${ids[k + 1]}>${ids[k]}`);
    }
  }
  return { points, runs };
}

/** Move the points edited by hand (with their handles); locked points never move. */
export function applyPointEdits(o: Anchor[], edits: Record<string, [number, number]> | undefined, locked: Set<string>): Anchor[] {
  if (!edits || !Object.keys(edits).length) return o;
  return o.map((a) => {
    const e = edits[a.id];
    return e && !locked.has(a.id) ? { ...a, x: a.x + e[0], y: a.y + e[1] } : a;
  });
}

/** A cup piece's hand edits on its resized outline: points first, then curves; the rim is never touched. */
export function applyCupEdits(o: Anchor[], piece: Piece): Anchor[] {
  if (!piece.pointEdits && !piece.curveEdits) return o;
  const lk = cupLocks(o, piece);
  const curves = Object.fromEntries(Object.entries(piece.curveEdits ?? {}).filter(([k]) => !lk.runs.has(k)));
  return applyCurveEdits(applyPointEdits(o, piece.pointEdits, lk.points), curves, lk.points);
}
