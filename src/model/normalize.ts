import { guessCorners, indexOfId } from '../engine/outline';
import { LINE_KEYS, type Mat, type Piece, type Project } from './types';
import { defaultLines } from './defaults';

/** Fill in derived defaults (corners, reference lines, seam weights) so the solver can run. */
export function normalize(p: Project): Project {
  const pieces = p.pieces.map((pc) => withDefaults(pc, p));
  const nSeams = Math.max(0, pieces.length - 1);
  const seamWeights = Array.from({ length: nSeams }, (_, i) => p.m.seamWeights[i] ?? 1);
  return { ...p, pieces, m: { ...p.m, seamWeights } };
}

export function withDefaults(pc: Piece, p: Project): Piece {
  let corners = pc.corners;
  if (!corners || [corners.tl, corners.tr, corners.bl, corners.br].some((id) => indexOfId(pc.outline, id) < 0))
    corners = guessCorners(pc.outline);
  const def = pc.outline.length >= 3 ? defaultLines(pc.outline, p.m.upperHipOffset) : {};
  const lines = { ...pc.lines };
  for (const k of LINE_KEYS) if (p.enabledLines[k] && !lines[k] && def[k]) lines[k] = def[k];
  return { ...pc, corners, lines };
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
