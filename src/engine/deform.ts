import type { Anchor, Corners, LineKey, Piece } from '../model/types';
import { dist, isStraightC, lengthC, mul, norm, sub, type Vec } from './geom';
import { clampedSpline } from './interp';
import {
  straightenNearlyStraight,
  cubicBetween,
  guessCorners,
  indexOfId,
  seamPointAtY,
  seamsOf,
  segment,
  segStraight,
  splitSegment,
  type Seams,
} from './outline';

export interface LineGeo {
  key: LineKey;
  L: Vec;
  R: Vec;
  ghostL: boolean;
  ghostR: boolean;
  idL?: string; // anchor id in the refined outline when the endpoint lies on the outline
  idR?: string;
}

export interface Prepared {
  piece: Piece;
  outline: Anchor[]; // refined copy: anchors inserted at line crossings, long curves subdivided
  corners: Corners;
  seams: Seams;
  lines: LineGeo[];
  waistY: number;
}

export interface PrepareOpts {
  keys: LineKey[];
  isFirst: boolean; // left seam is centre front (no change, kept straight)
  isLast: boolean; // right seam is centre back
  smoothGradedStraights: boolean;
  maxSeg?: number;
}

export const lineIdL = (k: LineKey) => `L:${k}`;
export const lineIdR = (k: LineKey) => `R:${k}`;

export function prepare(piece: Piece, opts: PrepareOpts): Prepared {
  let o = straightenNearlyStraight(piece.outline);
  const alias: Record<string, string> = {};
  const corners = piece.corners ?? guessCorners(o);
  if (!corners) throw new Error(`${piece.name}: outline needs at least 4 points`);
  for (const id of [corners.tl, corners.tr, corners.bl, corners.br])
    if (indexOfId(o, id) < 0) throw new Error(`${piece.name}: corner points are missing — set them again`);

  // 1. insert anchors where reference lines cross the seams
  for (const key of opts.keys) {
    const rl = piece.lines[key];
    if (!rl) throw new Error(`${piece.name}: the ${key} line has not been placed`);
    for (const side of ['L', 'R'] as const) {
      const seams = seamsOf(o, corners);
      const ids = side === 'L' ? seams.left : seams.right;
      const y = side === 'L' ? rl.yL : rl.yR;
      const hit = seamPointAtY(o, ids, y);
      if (hit.ghost || hit.k === undefined || hit.t === undefined) continue;
      const a = ids[hit.k],
        b = ids[hit.k + 1];
      const ia = indexOfId(o, a),
        ib = indexOfId(o, b);
      const n = o.length;
      const fwd = (ia + 1) % n === ib;
      const segIdx = fwd ? ia : ib;
      const t = fwd ? hit.t : 1 - hit.t;
      const id = side === 'L' ? lineIdL(key) : lineIdR(key);
      const straight = segStraight(o, segIdx);
      const isFixedEdge = (side === 'L' && opts.isFirst) || (side === 'R' && opts.isLast);
      if (straight && isFixedEdge) continue; // keep centre front / back perfectly straight
      if (t < 1e-4 || t > 1 - 1e-4) {
        // coincides with an existing anchor: rename-by-alias is not possible, so nudge to keep distinct ids
        const existing = t < 1e-4 ? o[segIdx] : o[(segIdx + 1) % n];
        alias[id] = existing.id;
        continue;
      }
      o = splitSegment(o, segIdx, t, id, true);
      if (straight && opts.smoothGradedStraights) {
        const i = indexOfId(o, id);
        const prev = o[(i - 1 + o.length) % o.length],
          next = o[(i + 1) % o.length];
        const dir = norm(sub(next, prev));
        o[i] = {
          ...o[i],
          smooth: true,
          hin: mul(dir, -dist(prev, o[i]) / 3),
          hout: mul(dir, dist(o[i], next) / 3),
        };
      }
    }
  }

  // 2. subdivide long curved segments so the field is sampled densely enough
  const maxSeg = opts.maxSeg ?? 5;
  for (let guard = 0; guard < 400; guard++) {
    let did = false;
    for (let i = 0; i < o.length; i++) {
      if (segStraight(o, i)) continue;
      const c = segment(o, i);
      if (isStraightC(c)) continue;
      if (lengthC(c, 0, 1, 4) > maxSeg) {
        o = splitSegment(o, i, 0.5, `sub${i}_${guard}_${o.length}`, true);
        did = true;
        break;
      }
    }
    if (!did) break;
  }

  const seams = seamsOf(o, corners);
  const lines: LineGeo[] = opts.keys.map((key) => {
    const rl = piece.lines[key]!;
    const hl = seamPointAtY(o, seams.left, rl.yL);
    const hr = seamPointAtY(o, seams.right, rl.yR);
    const idL = resolveId(o, alias, lineIdL(key));
    const idR = resolveId(o, alias, lineIdR(key));
    const pL = idL ? pos(o, idL) : hl.pt;
    const pR = idR ? pos(o, idR) : hr.pt;
    return { key, L: pL, R: pR, ghostL: hl.ghost, ghostR: hr.ghost, idL, idR };
  });
  const waist = lines.find((l) => l.key === 'waist');
  if (!waist) throw new Error('The waist line is required');
  return { piece, outline: o, corners, seams, lines, waistY: (waist.L.y + waist.R.y) / 2 };
}

function resolveId(o: Anchor[], alias: Record<string, string>, id: string): string | undefined {
  if (indexOfId(o, id) >= 0) return id;
  const al = alias[id];
  if (al && indexOfId(o, al) >= 0) return al;
  return undefined;
}
const pos = (o: Anchor[], id: string): Vec => {
  const a = o[indexOfId(o, id)];
  return { x: a.x, y: a.y };
};

export interface DeformParams {
  add: Partial<Record<LineKey, { aL: number; aR: number }>>; // horizontal cm added at the left / right seam
  /** vertical factors: distances above the waist are multiplied by `above`, below the waist by `below` */
  v: { above: number; below: number };
}

export interface Field {
  map: (p: Vec) => Vec;
  jac: (p: Vec) => [number, number, number, number]; // [dX/dx, dX/dy, dY/dx, dY/dy]
}

export function buildField(prep: Prepared, params: DeformParams): Field {
  const ls = prep.lines
    .map((l) => ({ l, y: (l.L.y + l.R.y) / 2 }))
    .sort((a, b) => a.y - b.y);
  for (let i = 1; i < ls.length; i++) if (ls[i].y - ls[i - 1].y < 1e-3) ls[i].y = ls[i - 1].y + 1e-3;
  const ys = ls.map((e) => e.y);
  const S: number[] = [],
    T: number[] = [];
  const yw = prep.waistY;
  for (const { l } of ls) {
    const a = params.add[l.key] ?? { aL: 0, aR: 0 };
    const w = l.R.x - l.L.x;
    let s: number, t: number;
    if (Math.abs(w) < 0.05) {
      s = 1;
      t = (a.aR - a.aL) / 2;
    } else {
      s = (w + a.aL + a.aR) / w;
      t = l.L.x - a.aL - s * l.L.x;
    }
    S.push(s);
    T.push(t);
  }
  const Si = clampedSpline(ys, S),
    Ti = clampedSpline(ys, T);
  // vertical: y' = waist + above·(y − waist) above the waist and below·(y − waist) below it, blended
  // smoothly (C¹) within ±δ of the waist so curves crossing the waist get no kink.
  const others = ls.filter((e) => e.l.key !== 'waist').map((e) => Math.abs(e.y - yw));
  const delta = Math.max(0.05, Math.min(1, 0.4 * Math.min(...others, 10)));
  const { above: vA, below: vB } = params.v;
  // blend g(u) = δ·G(u/δ) with G(-1)=G'(-1)=0, G(0)=0, G(1)=1, G'(1)=1 → G(s) = s/2 + 3s²/4 − s⁴/4:
  // the waist stays exactly in place and every line beyond ±δ is placed exactly.
  const Yi = {
    f: (y: number) => {
      const u = y - yw;
      if (u <= -delta) return yw + vA * u;
      if (u >= delta) return yw + vB * u;
      const t = u / delta;
      return yw + vA * u + (vB - vA) * delta * (t / 2 + (3 * t * t) / 4 - (t * t * t * t) / 4);
    },
    df: (y: number) => {
      const u = y - yw;
      if (u <= -delta) return vA;
      if (u >= delta) return vB;
      const t = u / delta;
      return vA + (vB - vA) * (0.5 + 1.5 * t - t * t * t);
    },
  };
  return {
    map: (p) => ({ x: Si.f(p.y) * p.x + Ti.f(p.y), y: Yi.f(p.y) }),
    jac: (p) => [Si.f(p.y), Si.df(p.y) * p.x + Ti.df(p.y), 0, Yi.df(p.y)],
  };
}

export interface Deformed {
  outline: Anchor[];
  lines: LineGeo[];
  field: Field;
}

export function deform(prep: Prepared, params: DeformParams): Deformed {
  const field = buildField(prep, params);
  const lin = (p: Vec, h: Vec): Vec => {
    const j = field.jac(p);
    return { x: j[0] * h.x + j[1] * h.y, y: j[2] * h.x + j[3] * h.y };
  };
  const outline = prep.outline.map((a) => {
    const p = field.map(a);
    return { ...a, x: p.x, y: p.y, hin: lin(a, a.hin), hout: lin(a, a.hout) };
  });
  const lines = prep.lines.map((l) => ({
    ...l,
    L: l.idL ? pos(outline, l.idL) : field.map(l.L),
    R: l.idR ? pos(outline, l.idR) : field.map(l.R),
  }));
  return { outline, lines, field };
}

/** Length of the seam between two anchor ids (positions in the seam id list). */
export function seamSectionLength(o: Anchor[], ids: string[], fromId: string, toId: string): number | null {
  const i = ids.indexOf(fromId),
    j = ids.indexOf(toId);
  if (i < 0 || j < 0) return null;
  const [a, b] = i < j ? [i, j] : [j, i];
  let s = 0;
  for (let k = a; k < b; k++) s += lengthC(cubicBetween(o, ids[k], ids[k + 1]));
  return s;
}
