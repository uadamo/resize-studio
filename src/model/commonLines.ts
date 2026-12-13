import type { Piece, Range } from './types';
import { rimRanges } from '../engine/outline';

/**
 * Common lines: edges of cup pieces that are sewn together. All edges with the same label belong to one line. They
 * fall into two sides that meet; the edges on each side follow one another along the line, so the two sides' total
 * lengths must be equal. Examples: the side seam between two lower cup pieces (one edge each side), or the middle seam
 * (the lower pieces' top edges on one side, the upper piece's bottom edge on the other).
 */
export interface CommonEdge {
  label: string;
  range: Range;
}

/** the piece's common-line edges (an older separate middle seam is included as "middle seam") */
export function commonEdges(p: Piece): CommonEdge[] {
  const list = [...(p.cupSeams ?? [])];
  if (p.middleSeam) list.push({ label: 'middle seam', range: p.middleSeam });
  return list;
}

/**
 * Which side of its line each edge is on. Edges on pieces with a rim (lower pieces) and edges on pieces without one
 * (upper pieces) are opposite sides; otherwise the split that best balances the two sides' lengths is used.
 */
export function sidesOf(lengths: number[], lower: boolean[]): (0 | 1)[] {
  const n = lengths.length;
  if (n < 2) return lengths.map(() => 0);
  if (lower.some((x) => x) && lower.some((x) => !x)) return lower.map((x) => (x ? 0 : 1));
  let best: (0 | 1)[] = lengths.map((_, i) => (i === 0 ? 0 : 1));
  let bd = Infinity;
  for (let m = 0; m < 1 << (n - 1); m++) {
    const s = lengths.map((_, i) => (i === 0 ? 0 : ((m >> (i - 1)) & 1) as 0 | 1));
    if (!s.includes(1)) continue;
    const d = Math.abs(lengths.reduce((t, l, i) => t + (s[i] ? l : -l), 0));
    if (d < bd - 1e-9) {
      bd = d;
      best = s;
    }
  }
  return best;
}

export const hasRim = (p: Piece) => rimRanges(p).length > 0;
