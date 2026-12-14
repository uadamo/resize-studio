import type { Anchor, Piece, Range } from './types';
import { flattenOutline, rangeLength, reverseRange, rimRanges, signedArea } from '../engine/outline';
import { commonEdges, sidesOf } from './commonLines';

/**
 * How the cup pieces go together, worked out from their common lines and rims and from which side of each edge its
 * piece lies on — as in garment software, where a seam that would put both pieces on the same side is "twisted".
 *
 * All pieces are drawn the same way up (right side of the fabric facing), so along any edge its piece lies on a known
 * side. Two pieces sewn together lie on opposite sides of their seam, and all the cup pieces lie on the same side of the
 * rim. This decides which ends of the edges meet, so the direction an edge was marked in doesn't matter:
 *
 * - A line with two edges joins them so their pieces end up on opposite sides.
 * - A line with more edges has two sides; on each side the edges follow one another (those points are joined first by
 *   other lines, e.g. two lower pieces' top edges meet where their side seam ends), with their pieces on the same side.
 *   The two sides are then joined so their pieces are on opposite sides, and the middle points disappear into one line.
 * - The rims follow one another the same way into one rim, which is sewn to the corset's cup line (the cup on the other
 *   side of it from the corset), starting at its centre front end.
 */

export interface EdgeRef {
  pi: number; // piece index
  label: string;
  range: Range;
  len: number;
}
export interface CupJoin {
  label: string;
  /** the two sides, each an ordered chain of edges; joined start to start (the sides' pieces on opposite sides) */
  sides: [EdgeRef[], EdgeRef[]];
  /** false when the order or the sides had to be guessed */
  resolved: boolean;
}
export interface CupTopology {
  lines: CupJoin[];
  /** all rim edges in order, from the centre front end of the cup line (when the cup line is given) */
  rim: { pi: number; range: Range; len: number }[];
  rimResolved: boolean;
  /** canonical key of a piece's anchor: equal keys are joined points */
  pointKey: (pi: number, anchorId: string) => string;
  notes: string[];
}

/** which side of its edges a piece lies on: 1 when walking the outline forward keeps the piece on one side */
const windingOf = (o: Anchor[]) => (signedArea(flattenOutline(o, 0.2)) >= 0 ? 1 : -1);

/**
 * Whether the corset's cup line, walked with the corset on the same side as the cup pieces are on their rims' canonical
 * direction, runs from centre front (pattern x grows away from centre front on every corset piece).
 */
export function bedRunsFromCF(bed: { o: Anchor[]; range: Range }[]): boolean | undefined {
  let vote = 0;
  for (const { o, range } of bed) {
    const a = o.find((q) => q.id === range.from),
      b = o.find((q) => q.id === range.to);
    if (!a || !b) continue;
    const fwd = range.back ? -1 : 1; // +1 when the range follows the outline forward
    const towardSide = b.x - a.x; // the range runs away from centre front when > 0
    vote += Math.sign(towardSide) * fwd * windingOf(o) * rangeLength(o, range);
  }
  return vote ? vote > 0 : undefined;
}

export function cupTopology(pieces: { piece: Piece; o: Anchor[] }[], bed?: { o: Anchor[]; range: Range }[]): CupTopology {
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
  // every edge turned to run with its piece on the same side (the canonical direction)
  const wind = pieces.map(({ o }) => windingOf(o));
  const canon = (pi: number, r: Range): Range => ((r.back ? -1 : 1) * wind[pi] > 0 ? r : reverseRange(r));
  const flip = (c: EdgeRef[]) => [...c].reverse().map((e) => ({ ...e, range: reverseRange(e.range) }));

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
      byLabel.set(e.label, [...(byLabel.get(e.label) ?? []), { pi, label: e.label, range: canon(pi, e.range), len: rangeLength(o, e.range) }]);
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
      const b = flip([es[1]]);
      join([es[0]], b);
      lines.set(label, { label, sides: [[es[0]], b], resolved: true });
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
        const b = flip(ch[1]);
        join(ch[0], b);
        lines.set(label, { label, sides: [ch[0], b], resolved: true });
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
    const sides: [EdgeRef[], EdgeRef[]] = [es.filter((_, i) => side[i] === 0), flip(es.filter((_, i) => side[i] === 1))];
    join(sides[0], sides[1]);
    lines.set(label, { label, sides, resolved: false });
    notes.push(
      `Couldn't tell from their start and end points how the edges of "${label}" follow one another; each edge on a side should start where the one before it ends.`,
    );
  }

  // rims: one chain, each rim starting where the previous one ends, all with the cup on the same side
  const rimEdges: EdgeRef[] = [];
  pieces.forEach(({ piece, o }, pi) => {
    for (const r of rimRanges(piece)) if (has(o, r)) rimEdges.push({ pi, label: 'rim', range: canon(pi, r), len: rangeLength(o, r) });
  });
  let rc = rimEdges.length ? chainsOf(rimEdges) : [];
  // chains that meet end to start once other lines have joined more points
  for (let merged = true; merged && rc.length > 1; ) {
    merged = false;
    for (let i = 0; i < rc.length && !merged; i++)
      for (let j = 0; j < rc.length && !merged; j++) {
        const A = rc[i],
          B = rc[j];
        if (i === j || !same(A[A.length - 1].pi, A[A.length - 1].range.to, B[0].pi, B[0].range.from)) continue;
        rc = rc.filter((_, k) => k !== i && k !== j);
        rc.push([...A, ...B]);
        merged = true;
      }
  }
  const rimResolved = rc.length <= 1;
  if (!rimResolved)
    notes.push(
      `Couldn't join the rims into one line (${rc.map((c) => c.map((e) => pieces[e.pi].piece.name).join(' → ')).join(' | ')}): the rims should meet end to end where the pieces' seams meet. Using them in this order.`,
    );
  // the cup lies on the other side of the cup line from the corset, so its rim runs the other way to the cup line
  if (bed && bedRunsFromCF(bed)) rc = rc.reverse().map(flip);
  const rim = rc.flat().map((e) => ({ pi: e.pi, range: e.range, len: e.len }));

  return { lines: [...lines.values()], rim, rimResolved, pointKey: (pi, id) => find(key(pi, id)), notes };
}
