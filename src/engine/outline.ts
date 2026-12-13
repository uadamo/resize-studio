import type { Anchor, Corners, Piece, Range } from '../model/types';
import {
  add,
  closestT,
  dist,
  evalC,
  isZero,
  lengthC,
  mul,
  solveY,
  splitC,
  sub,
  tangentC,
  type Cubic,
  type Vec,
} from './geom';

let idCounter = 0;
export const newId = (p = 'a') => `${p}${Date.now().toString(36)}${(idCounter++).toString(36)}`;

export function segment(o: Anchor[], i: number): Cubic {
  const a = o[i],
    b = o[(i + 1) % o.length];
  return [
    { x: a.x, y: a.y },
    { x: a.x + a.hout.x, y: a.y + a.hout.y },
    { x: b.x + b.hin.x, y: b.y + b.hin.y },
    { x: b.x, y: b.y },
  ];
}

export function segStraight(o: Anchor[], i: number) {
  return isZero(o[i].hout) && isZero(o[(i + 1) % o.length].hin);
}

export function indexOfId(o: Anchor[], id: string) {
  return o.findIndex((a) => a.id === id);
}

/** Segment indices walking forward from anchor `from` to anchor `to`. */
export function forwardSegs(o: Anchor[], from: string, to: string): number[] {
  const n = o.length;
  let i = indexOfId(o, from);
  const j = indexOfId(o, to);
  if (i < 0 || j < 0 || i === j) return [];
  const out: number[] = [];
  while (i !== j && out.length <= n) {
    out.push(i);
    i = (i + 1) % n;
  }
  return out;
}

/** Anchor ids visited walking forward from `from` to `to` (inclusive). */
export function forwardIds(o: Anchor[], from: string, to: string): string[] {
  const segs = forwardSegs(o, from, to);
  if (!segs.length) return [];
  return [...segs.map((s) => o[s].id), to];
}

export function rangeLength(o: Anchor[], r: Range | undefined): number {
  if (!r) return 0;
  return (r.back ? forwardSegs(o, r.to, r.from) : forwardSegs(o, r.from, r.to)).reduce((s, i) => s + lengthC(segment(o, i)), 0);
}

/** Anchor ids of a range, in its own direction (from its start to its end). */
export function rangeIds(o: Anchor[], r: Range): string[] {
  return r.back ? forwardIds(o, r.to, r.from).reverse() : forwardIds(o, r.from, r.to);
}

/** The range from `from` to `to` going the shorter way round the outline. */
export function shortRange(o: Anchor[], from: string, to: string): Range {
  const f = rangeLength(o, { from, to }),
    b = rangeLength(o, { from: to, to: from });
  return b < f ? { from, to, back: true } : { from, to };
}

/** The same edge, the other way round. */
export const reverseRange = (r: Range): Range => ({ from: r.to, to: r.from, ...(r.back ? {} : { back: true }) });

/** All rim edges of a cup piece: the main rim plus any extra rim parts. */
export function rimRanges(p: Piece): Range[] {
  return [...(p.rim ? [p.rim] : []), ...(p.rimParts ?? [])];
}

/** Total rim length of a cup piece measured on outline `o` (the piece's own or its resized outline). */
export function rimLength(o: Anchor[], p: Piece): number {
  return rimRanges(p).reduce((s, r) => s + rangeLength(o, r), 0);
}

export function outlineLength(o: Anchor[]) {
  let s = 0;
  for (let i = 0; i < o.length; i++) s += lengthC(segment(o, i));
  return s;
}

/** Split segment i at t, inserting a new anchor. Shape is preserved exactly. */
export function splitSegment(o: Anchor[], i: number, t: number, id: string, smooth = true): Anchor[] {
  const n = o.length;
  const c = segment(o, i);
  const straight = segStraight(o, i);
  const [l, r] = splitC(c, t);
  const a = { ...o[i] },
    b = { ...o[(i + 1) % n] };
  const m: Anchor = { id, x: l[3].x, y: l[3].y, hin: { x: 0, y: 0 }, hout: { x: 0, y: 0 }, smooth: straight ? false : smooth };
  if (!straight) {
    a.hout = sub(l[1], l[0]);
    m.hin = sub(l[2], l[3]);
    m.hout = sub(r[1], r[0]);
    b.hin = sub(r[2], r[3]);
  }
  const out = o.slice();
  out[i] = a;
  out[(i + 1) % n] = b;
  out.splice(i + 1, 0, m);
  return out;
}

/** Arc of the outline between two corners, oriented from `start` to `end`, avoiding the `avoid` ids. */
export function arcBetween(o: Anchor[], start: string, end: string, avoid: string[]): { ids: string[]; reversed: boolean } {
  const fwd = forwardIds(o, start, end);
  const fwdOk = fwd.length && !fwd.slice(1, -1).some((id) => avoid.includes(id));
  if (fwdOk) return { ids: fwd, reversed: false };
  const back = forwardIds(o, end, start).reverse();
  return { ids: back, reversed: true };
}

/** Cubic connecting two adjacent anchors a→b, oriented a→b. */
export function cubicBetween(o: Anchor[], idA: string, idB: string): Cubic {
  const n = o.length;
  const i = indexOfId(o, idA),
    j = indexOfId(o, idB);
  if ((i + 1) % n === j) return segment(o, i);
  if ((j + 1) % n === i) {
    const c = segment(o, j);
    return [c[3], c[2], c[1], c[0]];
  }
  throw new Error('anchors not adjacent');
}

export function pathLengthIds(o: Anchor[], ids: string[], fromIdx = 0, toIdx = ids.length - 1): number {
  let s = 0;
  for (let k = fromIdx; k < toIdx; k++) s += lengthC(cubicBetween(o, ids[k], ids[k + 1]));
  return s;
}

export interface Seams {
  left: string[]; // anchor ids from top-left corner to bottom-left corner
  right: string[]; // from top-right to bottom-right
  top: string[]; // from top-left to top-right
  bottom: string[]; // from bottom-left to bottom-right
}

export function seamsOf(o: Anchor[], c: Corners): Seams {
  return {
    left: arcBetween(o, c.tl, c.bl, [c.tr, c.br]).ids,
    right: arcBetween(o, c.tr, c.br, [c.tl, c.bl]).ids,
    top: arcBetween(o, c.tl, c.tr, [c.bl, c.br]).ids,
    bottom: arcBetween(o, c.bl, c.br, [c.tl, c.tr]).ids,
  };
}

/** Guess the four corners: the anchors closest to the bounding box corners. */
export function guessCorners(o: Anchor[]): Corners | undefined {
  if (o.length < 4) return undefined;
  const xs = o.map((a) => a.x),
    ys = o.map((a) => a.y);
  const minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  const pick = (cx: number, cy: number, used: string[]) => {
    let best = '',
      bd = Infinity;
    for (const a of o) {
      if (used.includes(a.id)) continue;
      const d = Math.hypot((a.x - cx) / (maxX - minX + 1e-9), (a.y - cy) / (maxY - minY + 1e-9));
      if (d < bd) {
        bd = d;
        best = a.id;
      }
    }
    return best;
  };
  const tl = pick(minX, minY, []);
  const tr = pick(maxX, minY, [tl]);
  const br = pick(maxX, maxY, [tl, tr]);
  const bl = pick(minX, maxY, [tl, tr, br]);
  return { tl, tr, bl, br };
}

export interface SeamHit {
  pt: Vec;
  ghost: boolean;
  /** when not ghost: which seam segment (index within the seam id list) and t along it (seam orientation) */
  k?: number;
  t?: number;
}

/** Find the point on a seam (ids ordered top→bottom) at height y. Beyond the ends, extrapolate along the end tangent (ghost). */
export function seamPointAtY(o: Anchor[], ids: string[], y: number): SeamHit {
  if (ids.length < 2) return { pt: { x: 0, y }, ghost: true };
  const top = o[indexOfId(o, ids[0])];
  const bot = o[indexOfId(o, ids[ids.length - 1])];
  for (let k = 0; k < ids.length - 1; k++) {
    const c = cubicBetween(o, ids[k], ids[k + 1]);
    const ts = solveY(c, y);
    if (ts.length) return { pt: evalC(c, ts[0]), ghost: false, k, t: ts[0] };
  }
  // ghost: extrapolate from the nearer end
  const useTop = Math.abs(y - top.y) < Math.abs(y - bot.y);
  let dir: Vec, base: Vec;
  if (useTop) {
    const c = cubicBetween(o, ids[0], ids[1]);
    dir = mul(tangentC(c, 0), -1);
    base = { x: top.x, y: top.y };
  } else {
    const c = cubicBetween(o, ids[ids.length - 2], ids[ids.length - 1]);
    dir = tangentC(c, 1);
    base = { x: bot.x, y: bot.y };
  }
  if (Math.abs(dir.y) < 0.2) dir = { x: 0, y: y < base.y ? -1 : 1 };
  const s = (y - base.y) / dir.y;
  return { pt: add(base, mul(dir, s)), ghost: true };
}

export function pathD(o: Anchor[]): string {
  if (!o.length) return '';
  let d = `M${o[0].x.toFixed(4)},${o[0].y.toFixed(4)}`;
  for (let i = 0; i < o.length; i++) {
    const c = segment(o, i);
    d += ` C${c[1].x.toFixed(4)},${c[1].y.toFixed(4)} ${c[2].x.toFixed(4)},${c[2].y.toFixed(4)} ${c[3].x.toFixed(4)},${c[3].y.toFixed(4)}`;
  }
  return d + ' Z';
}

export function openPathD(o: Anchor[], ids: string[]): string {
  if (ids.length < 2) return '';
  const a = o[indexOfId(o, ids[0])];
  let d = `M${a.x},${a.y}`;
  for (let k = 0; k < ids.length - 1; k++) {
    const c = cubicBetween(o, ids[k], ids[k + 1]);
    d += ` C${c[1].x},${c[1].y} ${c[2].x},${c[2].y} ${c[3].x},${c[3].y}`;
  }
  return d;
}

export function bbox(o: Anchor[]) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (let i = 0; i < o.length; i++) {
    const c = segment(o, i);
    for (let k = 0; k <= 16; k++) {
      const p = evalC(c, k / 16);
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
  }
  if (!o.length) return { minX: 0, minY: 0, maxX: 10, maxY: 10 };
  return { minX, minY, maxX, maxY };
}

export function closestOnOutline(o: Anchor[], p: Vec): { seg: number; t: number; d: number } {
  let best = { seg: -1, t: 0, d: Infinity };
  for (let i = 0; i < o.length; i++) {
    const r = closestT(segment(o, i), p);
    if (r.d < best.d) best = { seg: i, t: r.t, d: r.d };
  }
  return best;
}

export function flattenOutline(o: Anchor[], tol = 0.02): Vec[] {
  const pts: Vec[] = [];
  for (let i = 0; i < o.length; i++) {
    const c = segment(o, i);
    if (segStraight(o, i)) {
      pts.push(c[0]);
      continue;
    }
    const l = lengthC(c, 0, 1, 4);
    const n = Math.max(4, Math.min(200, Math.ceil(l / Math.max(tol * 10, 0.05))));
    for (let k = 0; k < n; k++) pts.push(evalC(c, k / n));
  }
  return pts;
}

export function signedArea(pts: Vec[]) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i],
      q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

export function cloneOutline(o: Anchor[]): Anchor[] {
  return o.map((a) => ({ ...a, hin: { ...a.hin }, hout: { ...a.hout } }));
}

export function transformOutline(o: Anchor[], f: (p: Vec) => Vec, lin: (v: Vec) => Vec): Anchor[] {
  return o.map((a) => {
    const p = f(a);
    return { ...a, x: p.x, y: p.y, hin: lin(a.hin), hout: lin(a.hout) };
  });
}

/** Reverse outline direction (keeps the same anchors). */
export function reverseOutline(o: Anchor[]): Anchor[] {
  return o
    .slice()
    .reverse()
    .map((a) => ({ ...a, hin: { ...a.hout }, hout: { ...a.hin } }));
}

export function pieceHasGeometry(p: Piece) {
  return p.outline.length >= 3;
}

export { dist };

/**
 * Segments whose control handles lie (almost) on the straight line between their end points look
 * straight but are stored as curves (common in SVG exports, or from a slightly dragged pen click).
 * Turn them into true straight segments (zero handles) so resizing keeps them straight.
 */
export function straightenNearlyStraight(o: Anchor[], tol = 0.03): Anchor[] {
  const out = cloneOutline(o);
  const n = out.length;
  for (let i = 0; i < n; i++) {
    if (segStraight(out, i)) continue;
    const c = segment(out, i);
    const ch = sub(c[3], c[0]);
    const L = Math.hypot(ch.x, ch.y);
    if (L < 1e-6) continue;
    const nx = -ch.y / L,
      ny = ch.x / L;
    const off = (p: Vec) => Math.abs((p.x - c[0].x) * nx + (p.y - c[0].y) * ny);
    const along = (p: Vec) => ((p.x - c[0].x) * ch.x + (p.y - c[0].y) * ch.y) / (L * L);
    const ok = (p: Vec) => off(p) <= Math.max(tol, 0.002 * L) && along(p) > -0.05 && along(p) < 1.05;
    if (ok(c[1]) && ok(c[2])) {
      const a = out[i],
        b = out[(i + 1) % n];
      a.hout = { x: 0, y: 0 };
      b.hin = { x: 0, y: 0 };
      a.smooth = false;
      b.smooth = false;
    }
  }
  return out;
}
