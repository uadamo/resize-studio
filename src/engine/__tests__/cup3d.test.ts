import { describe, expect, it } from 'vitest';
import { demoProject } from '../../model/defaults';
import { solve } from '../solve';
import { assemble, type V3 } from '../assemble3d';
import type { Anchor, Piece } from '../../model/types';

const poly = (pfx: string, pts: [number, number][]): Anchor[] =>
  pts.map(([x, y], i) => ({ id: `${pfx}${i}`, x, y, hin: { x: 0, y: 0 }, hout: { x: 0, y: 0 }, smooth: false }));

function threePieceCup(): Piece[] {
  // two lower pieces (rim at the bottom, middle seam on top) and an upper piece whose bottom edge is the middle seam
  const lower = (id: string, name: string): Piece => ({
    id,
    name,
    lines: {},
    outline: poly(id, [[0, -1], [4.5, 0], [9, -1], [8, -6], [1, -6]]),
    rim: { from: `${id}0`, to: `${id}2` },
    middleSeam: { from: `${id}3`, to: `${id}4` },
  });
  const upper: Piece = { id: 'u', name: 'Upper', lines: {}, outline: poly('u', [[0, 0], [14, 0], [11, -6], [3, -6]]), middleSeam: { from: 'u0', to: 'u1' } };
  return [lower('i', 'Cup inner'), lower('o', 'Cup outer'), upper];
}

const minDist = (p: V3, pl: V3[]) => Math.min(...pl.map((q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z)));
const verts = (m: { positions: number[] }) => Array.from({ length: m.positions.length / 3 }, (_, k) => ({ x: m.positions[3 * k], y: m.positions[3 * k + 1], z: m.positions[3 * k + 2] }));

describe('3D cup pieces', () => {
  const p = { ...demoProject(), cupPieces: threePieceCup() };
  const r = solve(p);
  it('reports the middle seam and finds it equal', () => {
    const ms = r.cup!.middleSeam!;
    expect(ms.lower.length).toBe(2);
    expect(ms.upper.length).toBe(1);
    const lo = ms.lower.reduce((t, x) => t + x.now, 0),
      hi = ms.upper[0].now;
    expect(Math.abs(lo - hi)).toBeLessThan(0.05);
    expect(r.warnings.some((w) => w.startsWith('Middle seam'))).toBe(false);
  });
  it('lower pieces meet the upper piece along one middle seam', () => {
    const a = assemble(r, { depthRatio: 0.78, gap: 0 });
    expect(a.cupPieces.map((c) => c.role)).toEqual(['lower', 'lower', 'upper']);
    expect(a.middleSeam.length).toBeGreaterThan(4);
    // every piece's outline touches the middle seam somewhere, and the seam's two ends are covered by the outlines
    for (const c of a.cupPieces) expect(Math.min(...c.outline.map((q) => minDist(q, a.middleSeam)))).toBeLessThan(0.3);
    // the upper piece's bottom edge lies on the middle seam
    const up = a.cupPieces[2];
    const onSeam = up.outline.filter((q) => minDist(q, a.middleSeam) < 0.3).length;
    expect(onSeam).toBeGreaterThan(5);
    // the two lower pieces share their side seam (no gap): their outlines come within a few mm all along
    const [A, B] = a.cupPieces;
    const close = A.outline.filter((q) => minDist(q, B.outline) < 0.4).length;
    expect(close).toBeGreaterThan(5);
    for (const c of a.cupPieces) for (const v of verts(c.mesh)) expect(Number.isFinite(v.x + v.y + v.z)).toBe(true);
  });
  it('switching puts the other lower piece at centre front', () => {
    const a = assemble(r, { depthRatio: 0.78, gap: 0, cupSwap: false });
    const b = assemble(r, { depthRatio: 0.78, gap: 0, cupSwap: true });
    const cx = (m: { mesh: { positions: number[] } }) => verts(m.mesh).reduce((s, v) => s + v.x, 0) / verts(m.mesh).length;
    const inner = (x: typeof a) => x.cupPieces.find((c) => c.name === 'Cup inner')!;
    const outer = (x: typeof a) => x.cupPieces.find((c) => c.name === 'Cup outer')!;
    expect(cx(inner(a))).toBeLessThan(cx(outer(a)));
    expect(cx(inner(b))).toBeGreaterThan(cx(outer(b)));
  });
});
