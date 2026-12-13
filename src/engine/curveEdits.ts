import type { Anchor, CurveEdit } from '../model/types';
import { lengthC, mul, norm, sub, tangentC, type Vec } from './geom';
import { cubicBetween, forwardIds, indexOfId } from './outline';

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

/** Replace edited runs by a single cubic with the user's handles; fixed points never move. */
export function applyCurveEdits(o: Anchor[], edits: Record<string, CurveEdit> | undefined): Anchor[] {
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
    if (A.smooth) A.hin = keep(A.hout, A.hin);
    if (B.smooth) B.hout = keep(B.hin, B.hout);
  }
  return out;
}
