import { describe, expect, it } from 'vitest';
import { demoProject } from '../../model/defaults';
import { solve } from '../solve';
import { assemble, type V3 } from '../assemble3d';
import type { Anchor, Piece } from '../../model/types';

const poly = (pfx: string, pts: [number, number][]): Anchor[] =>
  pts.map(([x, y], i) => ({ id: `${pfx}${i}`, x, y, hin: { x: 0, y: 0 }, hout: { x: 0, y: 0 }, smooth: false }));

function threePieceCup(): Piece[] {
  // two lower pieces (rim at the bottom, middle seam on top) and an upper piece whose bottom edge is the middle seam
  // the inner piece's right edge is sewn to the outer piece's left edge ("side seam")
  const lower = (id: string, name: string, side: { from: string; to: string }): Piece => ({
    id,
    name,
    lines: {},
    outline: poly(id, [[0, -1], [4.5, 0], [9, -1], [8, -6], [1, -6]]),
    rim: { from: `${id}0`, to: `${id}2` },
    cupSeams: [
      { label: 'middle seam', range: { from: `${id}3`, to: `${id}4` } },
      { label: 'side seam', range: side },
    ],
  });
  const upper: Piece = { id: 'u', name: 'Upper', lines: {}, outline: poly('u', [[0, 0], [14, 0], [11, -6], [3, -6]]), cupSeams: [{ label: 'middle seam', range: { from: 'u0', to: 'u1' } }] };
  return [lower('i', 'Cup inner', { from: 'i2', to: 'i3' }), lower('o', 'Cup outer', { from: 'o4', to: 'o0' }), upper];
}

const minDist = (p: V3, pl: V3[]) => Math.min(...pl.map((q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z)));
const verts = (m: { positions: number[] }) => Array.from({ length: m.positions.length / 3 }, (_, k) => ({ x: m.positions[3 * k], y: m.positions[3 * k + 1], z: m.positions[3 * k + 2] }));

describe('3D cup pieces', () => {
  const p = { ...demoProject(), cupPieces: threePieceCup() };
  const r = solve(p);
  it('reports the common lines, side against side', () => {
    const ms = r.cup!.cupSeams.find((s) => s.label === 'middle seam')!;
    expect(ms.lengths.filter((l) => l.side === 0).map((l) => l.piece)).toEqual(['Cup inner', 'Cup outer']);
    expect(ms.lengths.filter((l) => l.side === 1).map((l) => l.piece)).toEqual(['Upper']);
    const tot = (k: number) => ms.lengths.filter((l) => l.side === k).reduce((t, l) => t + l.now, 0);
    expect(Math.abs(tot(0) - tot(1))).toBeLessThan(0.05);
    const ss = r.cup!.cupSeams.find((s) => s.label === 'side seam')!;
    expect(ss.lengths.map((l) => l.side).sort()).toEqual([0, 1]);
    expect(r.warnings.some((w) => w.startsWith('Common line'))).toBe(false);
  });
  it('lower pieces meet the upper piece along one middle seam', () => {
    const a = assemble(r, { depthRatio: 0.78, gap: 0 });
    expect(a.cupPieces.map((c) => c.role)).toEqual(['lower', 'lower', 'upper']);
    const middle = a.commonLines.filter((l) => l.label === 'middle seam').flatMap((l) => l.pts);
    expect(middle.length).toBeGreaterThan(10);
    expect(a.commonLines.filter((l) => l.label === 'side seam').length).toBe(1);
    // the upper piece's bottom edge lies on the middle seam (14 cm at ~0.3 cm spacing)
    const up = a.cupPieces[2];
    expect(up.outline.filter((q) => minDist(q, middle) < 0.3).length).toBeGreaterThan(30);
    // the two lower pieces are sewn along the side seam: about 5 cm of their outlines coincide
    const [A, B] = a.cupPieces;
    expect(A.outline.filter((q) => minDist(q, B.outline) < 0.15).length).toBeGreaterThan(12);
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
