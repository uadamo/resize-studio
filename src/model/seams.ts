import type { Piece, Project } from './types';
import { lineOffsetsOf, waistYOf, withDefaults } from './normalize';
import { seamsOf } from '../engine/outline';
import { compareEdges, mirrorEdges, type Edge, type SeamCompare } from '../engine/seamMatch';

/** Seams of the original pattern: between corset piece i (its right edge) and piece i+1 (its left edge). */
export const seamKey = (a: Piece, b: Piece) => `${a.id}>${b.id}`;
export const seamName = (a: Piece, b: Piece) => `${a.name} / ${b.name}`;

export function isLocked(project: Project, i: number) {
  const a = project.pieces[i],
    b = project.pieces[i + 1];
  return !!(a && b && project.seamLocks?.includes(seamKey(a, b)));
}

function levelsOf(project: Project, pc: Piece) {
  const w = waistYOf(pc) ?? 0;
  const o = lineOffsetsOf(project);
  const ys = [w];
  if (project.enabledLines.underbust) ys.push(w + o.underbust);
  if (project.enabledLines.upperHip) ys.push(w + o.upperHip);
  if (project.enabledLines.hip) ys.push(w + o.hip);
  return { ys: ys.sort((x, y) => x - y), w };
}

/** The two edges of seam i, or null when a piece has no usable outline. */
export function seamEdges(project: Project, i: number): { a: Edge; b: Edge; pa: Piece; pb: Piece } | null {
  const A = project.pieces[i],
    B = project.pieces[i + 1];
  if (!A || !B || A.outline.length < 3 || B.outline.length < 3) return null;
  const pa = withDefaults(A, project),
    pb = withDefaults(B, project);
  if (!pa.corners || !pb.corners) return null;
  const la = levelsOf(project, pa),
    lb = levelsOf(project, pb);
  const ra = seamsOf(pa.outline, pa.corners).right,
    lbIds = seamsOf(pb.outline, pb.corners).left;
  if (ra.length < 2 || lbIds.length < 2) return null;
  return {
    a: { o: pa.outline, ids: ra, levels: la.ys, waistY: la.w },
    b: { o: pb.outline, ids: lbIds, levels: lb.ys, waistY: lb.w },
    pa,
    pb,
  };
}

export function compareSeam(project: Project, i: number): SeamCompare | null {
  try {
    const e = seamEdges(project, i);
    return e ? compareEdges(e.a, e.b) : null;
  } catch {
    return null;
  }
}

/**
 * Make seam i's two edges mirror images: 'average' gives both their average shape; 'left' / 'right' copies the
 * shape of the left / right piece's edge onto the other. Locks the seam unless lock = false.
 */
export function matchSeam(project: Project, i: number, mode: 'average' | 'left' | 'right', lock = true): Project {
  const e = seamEdges(project, i);
  if (!e) return project;
  const w = mode === 'average' ? 0.5 : mode === 'left' ? 1 : 0;
  const r = mirrorEdges(e.a, e.b, w, 'm');
  const key = seamKey(e.pa, e.pb);
  const pieces = project.pieces.map((p, j) =>
    j === i ? { ...p, outline: r.a.o, corners: e.pa.corners } : j === i + 1 ? { ...p, outline: r.b.o, corners: e.pb.corners } : p,
  );
  const locks = new Set(project.seamLocks ?? []);
  if (lock) locks.add(key);
  return { ...project, pieces, seamLocks: [...locks] };
}

export function unlockSeam(project: Project, i: number): Project {
  const a = project.pieces[i],
    b = project.pieces[i + 1];
  if (!a || !b) return project;
  return { ...project, seamLocks: (project.seamLocks ?? []).filter((k) => k !== seamKey(a, b)) };
}

/** After piece `changedId` was edited: copy its locked seam edges onto the neighbouring pieces. */
export function syncLockedSeams(project: Project, changedId: string): Project {
  if (!project.seamLocks?.length) return project;
  const i = project.pieces.findIndex((p) => p.id === changedId);
  if (i < 0) return project;
  let p = project;
  for (const [s, mode] of [
    [i - 1, 'right'],
    [i, 'left'],
  ] as const) {
    if (s < 0 || s >= p.pieces.length - 1 || !isLocked(p, s)) continue;
    const c = compareSeam(p, s);
    if (c && c.maxDev < 1e-4) continue;
    try {
      p = matchSeam(p, s, mode);
    } catch {
      /* leave the partner as it is if the edges cannot be lined up */
    }
  }
  return p;
}
