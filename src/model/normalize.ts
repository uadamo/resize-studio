import { guessCorners, indexOfId } from '../engine/outline';
import { bbox } from '../engine/outline';
import { DEFAULT_OFFSETS, type LineOffsets, type Mat, type Piece, type Project } from './types';

/** Fill in derived defaults (corners, reference lines, seam weights) so the solver can run. */
export function normalize(p0: Project): Project {
  const p = { ...p0, lineOffsets: lineOffsetsOf(p0) };
  const pieces = p.pieces.map((pc) => withDefaults(pc, p));
  const nSeams = Math.max(0, pieces.length - 1);
  const seamWeights = Array.from({ length: nSeams }, (_, i) => p.m.seamWeights[i] ?? 1);
  return { ...p, pieces, m: { ...p.m, seamWeights } };
}

export function withDefaults(pc: Piece, p: Project): Piece {
  let corners = pc.corners;
  if (!corners || [corners.tl, corners.tr, corners.bl, corners.br].some((id) => indexOfId(pc.outline, id) < 0))
    corners = guessCorners(pc.outline);
  return { ...pc, corners, lines: linesOf(pc, p) };
}

/** Reference lines of a piece: horizontal, at the piece's waist + the project's shared offsets. */
export function linesOf(pc: Piece, p: Project): Piece['lines'] {
  const w = waistYOf(pc);
  if (w == null) return {};
  const o = lineOffsetsOf(p);
  const L = (y: number) => ({ yL: y, yR: y });
  const lines: Piece['lines'] = { waist: L(w) };
  if (p.enabledLines.underbust) lines.underbust = L(w + o.underbust);
  if (p.enabledLines.upperHip) lines.upperHip = L(w + o.upperHip);
  if (p.enabledLines.hip) lines.hip = L(w + o.hip);
  return lines;
}

export function waistYOf(pc: Piece): number | undefined {
  if (pc.waistY != null) return pc.waistY;
  if (pc.lines.waist) return (pc.lines.waist.yL + pc.lines.waist.yR) / 2;
  if (pc.outline.length < 3) return undefined;
  const b = bbox(pc.outline);
  return b.minY + 0.5 * (b.maxY - b.minY);
}

/** Shared line offsets; for older projects derive them from the per-piece lines (median over pieces). */
export function lineOffsetsOf(p: Project): LineOffsets {
  if (p.lineOffsets) return p.lineOffsets;
  const out = { ...DEFAULT_OFFSETS };
  for (const k of ['underbust', 'upperHip', 'hip'] as const) {
    const ds = p.pieces
      .filter((pc) => pc.lines[k] && pc.lines.waist)
      .map((pc) => (pc.lines[k]!.yL + pc.lines[k]!.yR) / 2 - (pc.lines.waist!.yL + pc.lines.waist!.yR) / 2)
      .sort((a, b) => a - b);
    if (ds.length) out[k] = ds[Math.floor(ds.length / 2)];
  }
  return out;
}

/** Bring an older project up to date (shared line offsets, per-piece waist height). */
export function migrate(p0: Project): Project {
  // an older separate middle seam becomes a common line called "middle seam"
  const p = p0.cupPieces?.some((c) => c.middleSeam)
    ? { ...p0, cupPieces: p0.cupPieces.map(({ middleSeam, ...c }) => (middleSeam ? { ...c, cupSeams: [...(c.cupSeams ?? []), { label: 'middle seam', range: middleSeam }] } : c)) }
    : p0;
  if (p.lineOffsets) return p;
  return { ...p, lineOffsets: lineOffsetsOf(p), pieces: p.pieces.map((pc) => ({ ...pc, waistY: waistYOf(pc) })) };
}

export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];
/** compose(A, B) = A ∘ B (apply B first) */
export function compose(A: Mat, B: Mat): Mat {
  return [
    A[0] * B[0] + A[2] * B[1],
    A[1] * B[0] + A[3] * B[1],
    A[0] * B[2] + A[2] * B[3],
    A[1] * B[2] + A[3] * B[3],
    A[0] * B[4] + A[2] * B[5] + A[4],
    A[1] * B[4] + A[3] * B[5] + A[5],
  ];
}
export const applyMat = (m: Mat, p: { x: number; y: number }) => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
export const applyLin = (m: Mat, p: { x: number; y: number }) => ({ x: m[0] * p.x + m[2] * p.y, y: m[1] * p.x + m[3] * p.y });

/** Apply an affine transform to a whole piece (outline + scan image). */
export function transformPiece(pc: Piece, m: Mat): Piece {
  return {
    ...pc,
    outline: pc.outline.map((a) => {
      const q = applyMat(m, a);
      return { ...a, x: q.x, y: q.y, hin: applyLin(m, a.hin), hout: applyLin(m, a.hout) };
    }),
    image: pc.image ? { ...pc.image, m: compose(m, pc.image.m) } : undefined,
  };
}

export function rotationAbout(deg: number, c: { x: number; y: number }): Mat {
  const r = (deg * Math.PI) / 180,
    co = Math.cos(r),
    s = Math.sin(r);
  return [co, s, -s, co, c.x - co * c.x + s * c.y, c.y - s * c.x - co * c.y];
}
export function scaleAbout(k: number, c: { x: number; y: number }): Mat {
  return [k, 0, 0, k, c.x - k * c.x, c.y - k * c.y];
}
export function flipXAbout(cx: number): Mat {
  return [-1, 0, 0, 1, 2 * cx, 0];
}
