import type { Anchor, Piece, Range } from './types';
import { rangeLength, rimRanges } from '../engine/outline';
import { commonEdges, sidesOf } from './commonLines';

/**
 * How the cup pieces go together, worked out from their common lines and rims, using where each edge starts and ends.
 *
 * - A line with two edges joins them start to start and end to end.
 * - A line with more edges has two sides; on each side the edges follow one another, each starting where the previous
 *   one ends (those points are joined first by other lines, e.g. two lower pieces' top edges meet where their side
 *   seam ends). The two sides are then joined start to start and end to end, so the middle points disappear into one
 *   line.
 * - The rims follow one another the same way (each starting where the previous one ends) and make one rim, which is
 *   sewn to the corset's cup line from its centre front end.
 */

export interface EdgeRef {
  pi: number; // piece index
  label: string;
  range: Range;
  len: number;
}
export interface CupJoin {
  label: string;
  /** the two sides, each an ordered chain of edges; joined start to start */
  sides: [EdgeRef[], EdgeRef[]];
  /** false when the order or the sides had to be guessed */
  resolved: boolean;
}
export interface CupTopology {
  lines: CupJoin[];
  /** all rim edges in order, from the start of the cup's rim */
  rim: { pi: number; range: Range; len: number }[];
  rimResolved: boolean;
  /** canonical key of a piece's anchor: equal keys are joined points */
  pointKey: (pi: number, anchorId: string) => string;
  notes: string[];
}

export function cupTopology(pieces: { piece: Piece; o: Anchor[] }[]): CupTopology {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    let c = k;
    while (parent.has(c) && parent.get(c) !== r) {
      const n = parent.get(c)!;
      parent.set(c, r);
      c = n;
    }
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a),
      rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const key = (pi: number, id: string) => `${pi}:${id}`;
  const same = (pi: number, a: string, pj: number, b: string) => find(key(pi, a)) === find(key(pj, b));
  const notes: string[] = [];
  const has = (o: Anchor[], r: Range) => o.some((a) => a.id === r.from) && o.some((a) => a.id === r.to);

  // points of one piece at the same place count as one point
  pieces.forEach(({ piece, o }, pi) => {
    const ends = new Set<string>();
    for (const r of [...rimRanges(piece), ...commonEdges(piece).map((e) => e.range)]) ends.add(r.from), ends.add(r.to);
    const pts = o.filter((a) => ends.has(a.id));
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++) if (Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) < 0.05) union(key(pi, pts[i].id), key(pi, pts[j].id));
  });

  // edges by line
  const byLabel = new Map<string, EdgeRef[]>();
  pieces.forEach(({ piece, o }, pi) => {
    for (const e of commonEdges(piece)) {
      if (!has(o, e.range)) continue;
      byLabel.set(e.label, [...(byLabel.get(e.label) ?? []), { pi, label: e.label, range: e.range, len: rangeLength(o, e.range) }]);
    }
  });

  const lines = new Map<string, CupJoin>();
  const join = (a: EdgeRef[], b: EdgeRef[]) => {
    union(key(a[0].pi, a[0].range.from), key(b[0].pi, b[0].range.from));
    union(key(a[a.length - 1].pi, a[a.length - 1].range.to), key(b[b.length - 1].pi, b[b.length - 1].range.to));
  };
  // two-edge lines first
  for (const [label, es] of byLabel) {
    if (es.length === 1) {
      lines.set(label, { label, sides: [es, []], resolved: false });
      notes.push(`"${label}" is marked on one edge only (${pieces[es[0].pi].piece.name}).`);
    } else if (es.length === 2) {
      join([es[0]], [es[1]]);
      lines.set(label, { label, sides: [[es[0]], [es[1]]], resolved: true });
    }
  }
  // chains: edges that follow one another (one ends where the next starts)
  const chainsOf = (es: EdgeRef[]): EdgeRef[][] => {
    const next = new Map<EdgeRef, EdgeRef>(),
      prev = new Map<EdgeRef, EdgeRef>();
    for (const a of es)
      for (const b of es)
        if (a !== b && !next.has(a) && !prev.has(b) && same(a.pi, a.range.to, b.pi, b.range.from)) {
          next.set(a, b);
          prev.set(b, a);
        }
    const out: EdgeRef[][] = [];
    for (const a of es)
      if (!prev.has(a)) {
        const c = [a];
        let x = a;
        while (next.has(x) && c.length <= es.length) c.push((x = next.get(x)!));
        out.push(c);
      }
    return out.length ? out : [es];
  };
  // longer lines: resolve when their edges make exactly two chains; joining them may resolve others
  const multi = [...byLabel.entries()].filter(([, es]) => es.length > 2);
  for (let round = 0; round < multi.length + 1; round++) {
    let progress = false;
    for (const [label, es] of multi) {
      if (lines.has(label)) continue;
      const ch = chainsOf(es);
      if (ch.length === 2) {
        join(ch[0], ch[1]);
        lines.set(label, { label, sides: [ch[0], ch[1]], resolved: true });
        progress = true;
      }
    }
    if (!progress) break;
  }
  for (const [label, es] of multi) {
    if (lines.has(label)) continue;
    // fall back: the split that balances the lengths, in the order of the pieces
    const side = sidesOf(
      es.map((e) => e.len),
      es.map(() => false),
    );
    const sides: [EdgeRef[], EdgeRef[]] = [es.filter((_, i) => side[i] === 0), es.filter((_, i) => side[i] === 1)];
    join(sides[0], sides[1]);
    lines.set(label, { label, sides, resolved: false });
    notes.push(
      `Couldn't tell from their start and end points how the edges of "${label}" follow one another; each edge on a side should start where the one before it ends.`,
    );
  }

  // rims: one chain, each rim starting where the previous one ends
  const rimEdges: EdgeRef[] = [];
  pieces.forEach(({ piece, o }, pi) => {
    for (const r of rimRanges(piece)) if (has(o, r)) rimEdges.push({ pi, label: 'rim', range: r, len: rangeLength(o, r) });
  });
  const rc = rimEdges.length ? chainsOf(rimEdges) : [];
  const rimResolved = rc.length <= 1;
  if (!rimResolved)
    notes.push(
      `Couldn't join the rims into one line (${rc.map((c) => c.map((e) => pieces[e.pi].piece.name).join(' → ')).join(' | ')}): each rim should start where the previous one ends. Using them in this order.`,
    );
  const rim = rc.flat().map((e) => ({ pi: e.pi, range: e.range, len: e.len }));

  return { lines: [...lines.values()], rim, rimResolved, pointKey: (pi, id) => find(key(pi, id)), notes };
}
