import { describe, expect, it } from 'vitest';
import { demoProject } from '../../model/defaults';
import { solve } from '../solve';
import { assemble, type V3 } from '../assemble3d';
import { cupTopology } from '../../model/cupTopology';
import { forwardIds, reverseRange, shortRange } from '../outline';
import type { Anchor, Piece } from '../../model/types';

const poly = (pfx: string, pts: [number, number][]): Anchor[] =>
  pts.map(([x, y], i) => ({ id: `${pfx}${i}`, x, y, hin: { x: 0, y: 0 }, hout: { x: 0, y: 0 }, smooth: false }));

/**
 * A three-piece cup as described by its maker:
 * - cup inner and cup outer are joined by "center seam" (each marked bottom → top);
 * - their "middle seam" edges run inner (from its outer corner to the centre seam) then outer (from the centre seam to
 *   its outer corner), and cup piece 3's "middle seam" is joined to that;
 * - the rims run cup piece 3 → cup inner → cup outer.
 */
export function threePieceCup(): Piece[] {
  const inner = poly('i', [[0, -5], [2, -1.5], [6, 0], [7, -6]]); // i0 = middle seam start = rim start, i2 = centre seam bottom, i3 = top
  const outer = poly('o', [[0, 0], [6, -2], [6, -6], [-1, -6]]); // o0 = centre seam bottom, o1 = rim end, o2 = middle seam end, o3 = top
  const p3 = poly('u', [[-1.5, -3.7], [0, 0], [14.07, 0], [11, -6], [2, -7]]); // u0 = rim start (centre front), u1 = rim end = middle seam start
  return [
    {
      id: 'i',
      name: 'Cup inner',
      lines: {},
      outline: inner,
      rim: shortRange(inner, 'i0', 'i2'),
      cupSeams: [
        { label: 'center seam', range: shortRange(inner, 'i2', 'i3') },
        { label: 'middle seam', range: shortRange(inner, 'i0', 'i3') },
      ],
    },
    {
      id: 'o',
      name: 'Cup outer',
      lines: {},
      outline: outer,
      rim: shortRange(outer, 'o0', 'o1'),
      cupSeams: [
        { label: 'center seam', range: shortRange(outer, 'o0', 'o3') },
        { label: 'middle seam', range: shortRange(outer, 'o3', 'o2') },
      ],
    },
    { id: 'u', name: 'Cup piece 3', lines: {}, outline: p3, rim: shortRange(p3, 'u0', 'u1'), cupSeams: [{ label: 'middle seam', range: shortRange(p3, 'u1', 'u2') }] },
  ];
}

const minDist = (p: V3, pl: V3[]) => Math.min(...pl.map((q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z)));

describe('cup assembly', () => {
  const cups = threePieceCup();
  const bed = demoProject()
    .pieces.filter((p) => p.cupLine)
    .map((p) => ({ o: p.outline, range: p.cupLine! }));
  it('works out the joins and the rim order from which side of each edge its piece lies on', () => {
    const t = cupTopology(
      cups.map((piece) => ({ piece, o: piece.outline })),
      bed,
    );
    expect(t.notes).toEqual([]);
    const cs = t.lines.find((l) => l.label === 'center seam')!;
    expect(cs.resolved).toBe(true);
    const ms = t.lines.find((l) => l.label === 'middle seam')!;
    expect(ms.resolved).toBe(true);
    const names = (k: 0 | 1) => ms.sides[k].map((e) => cups[e.pi].name);
    expect([names(0), names(1)].sort()).toEqual([['Cup inner', 'Cup outer'], ['Cup piece 3']].sort());
    expect(t.rim.map((e) => cups[e.pi].name)).toEqual(['Cup piece 3', 'Cup inner', 'Cup outer']);
  });

  const r = solve({ ...demoProject(), cupPieces: cups });
  it('checks the common lines side against side', () => {
    const ms = r.cup!.cupSeams.find((s) => s.label === 'middle seam')!;
    const tot = (k: number) => ms.lengths.filter((l) => l.side === k).reduce((t, l) => t + l.now, 0);
    expect(Math.abs(tot(0) - tot(1))).toBeLessThan(0.05);
    expect(r.warnings.filter((w) => w.startsWith('Common line') || w.startsWith('Cup:'))).toEqual([]);
  });

  it('assembles the cup on the breast: seams closed, rim on the cup line', () => {
    const a = assemble(r, { depthRatio: 0.78, gap: 0 });
    expect(a.cupInfo!.rimOrder).toEqual(['Cup piece 3', 'Cup inner', 'Cup outer']);
    expect(a.cupPieces.length).toBe(3);
    const by = (n: string) => a.cupPieces.find((c) => c.name === n)!;
    const [inner, outer, p3] = ['Cup inner', 'Cup outer', 'Cup piece 3'].map(by);
    // centre seam (~6 cm): inner and outer outlines coincide along it
    expect(inner.outline.filter((q) => minDist(q, outer.outline) < 0.25).length).toBeGreaterThan(15);
    // middle seam (~14 cm): piece 3's edge lies on the lower pieces' top edges (foam-stiff, so within a few mm)
    const lowerOutline = [...inner.outline, ...outer.outline];
    expect(p3.outline.filter((q) => minDist(q, lowerOutline) < 0.7).length).toBeGreaterThan(40);
    // every piece reaches the cup line with its rim (drawn a little above the surface; the cup line on it)
    for (const c of a.cupPieces) expect(c.outline.filter((q) => minDist(q, a.cupLine) < 0.7).length).toBeGreaterThan(8);
    for (const c of a.cupPieces) for (let k = 0; k < c.mesh.positions.length; k++) expect(Number.isFinite(c.mesh.positions[k])).toBe(true);
  });

  it('the breast reaches down to the underbust line, with the corset front over it below the cup line', () => {
    const lowest = (m: { positions: number[] }) => Math.min(...m.positions.filter((_, k) => k % 3 === 1));
    const ubY = (a: ReturnType<typeof assemble>) => {
      const l = a.lines.find((x) => x.key === 'underbust')!;
      return Math.min(...l.pts.map((q) => q.y));
    };
    const a = assemble(r, { depthRatio: 0.78, gap: 0 });
    expect(Math.abs(lowest(a.cup!.breast) - ubY(a))).toBeLessThan(0.6);
    // the cup line raised 4 cm: the breast still starts at the underbust line, and the corset front rides over it
    const high = { ...r, corset: r.corset.map((c) => (c.cupLine ? { ...c, out: c.out.map((q) => (c.cupLine && rangeIdsOf(c).has(q.id) ? { ...q, y: q.y - 4 } : q)) } : c)) };
    const b = assemble(high, { depthRatio: 0.78, gap: 0 });
    expect(Math.abs(lowest(b.cup!.breast) - ubY(b))).toBeLessThan(0.6);
    const front = (x: ReturnType<typeof assemble>) => Math.max(...x.pieces[0].mesh.positions.filter((_, k) => k % 3 === 2));
    expect(front(b)).toBeGreaterThan(front(a) - 0.01);
  });
});

const rangeIdsOf = (c: { out: Anchor[]; cupLine?: { from: string; to: string } }) => new Set(forwardIds(c.out, c.cupLine!.from, c.cupLine!.to));

describe('cup pieces hung from each other', () => {
  // the upper piece's rim is short, so it is hung from the middle seam; the inner piece's rim is short too, so it is
  // hung back from the upper piece: placements must not call each other forever
  const cups = threePieceCup();
  cups[0] = { ...cups[0], rim: shortRange(cups[0].outline, 'i1', 'i2') };
  it('assembles without recursing forever', () => {
    const r = solve({ ...demoProject(), cupPieces: cups });
    const asm = assemble(r, { depthRatio: 0.78, gap: 0 });
    expect(asm.cupPieces.length).toBe(3);
    for (const c of asm.cupPieces) for (const v of c.mesh.positions) expect(Number.isFinite(v)).toBe(true);
  });
});

describe('edges marked the other way round', () => {
  it('joins the pieces the same way whichever way their edges were marked', () => {
    const bed = demoProject()
      .pieces.filter((p) => p.cupLine)
      .map((p) => ({ o: p.outline, range: p.cupLine! }));
    const summary = (cups: Piece[]) => {
      const t = cupTopology(
        cups.map((piece) => ({ piece, o: piece.outline })),
        bed,
      );
      const key = (pi: number, id: string) => t.pointKey(pi, id);
      return {
        notes: t.notes,
        rim: t.rim.map((e) => cups[e.pi].name),
        // which points end up joined
        joined: cups.flatMap((c, pi) => c.outline.map((a) => [`${c.id}:${a.id}`, key(pi, a.id)])).reduce(
          (m, [id, k]) => ({ ...m, [k]: [...(m[k] ?? []), id].sort() }),
          {} as Record<string, string[]>,
        ),
      };
    };
    const cups = threePieceCup();
    const turned = cups.map((c) => ({ ...c, rim: reverseRange(c.rim!), cupSeams: c.cupSeams!.map((s) => ({ ...s, range: reverseRange(s.range) })) }));
    // and only cup piece 3's middle seam the other way round (a twisted seam in garment software)
    const one = cups.map((c) => (c.id === 'u' ? { ...c, cupSeams: c.cupSeams!.map((s) => ({ ...s, range: reverseRange(s.range) })) } : c));
    const a = summary(cups);
    expect(a.notes).toEqual([]);
    expect(a.rim).toEqual(['Cup piece 3', 'Cup inner', 'Cup outer']);
    const groups = (x: ReturnType<typeof summary>) => Object.values(x.joined).map((g) => g.join(',')).sort();
    for (const b of [summary(turned), summary(one)]) {
      expect(b.notes).toEqual([]);
      expect(b.rim).toEqual(a.rim);
      expect(groups(b)).toEqual(groups(a));
    }
  });
});
