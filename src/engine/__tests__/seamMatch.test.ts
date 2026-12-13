import { describe, expect, it } from 'vitest';
import { demoProject } from '../../model/defaults';
import { compareSeam, matchSeam } from '../../model/seams';
import { solve } from '../solve';
import { compareEdges } from '../seamMatch';

describe('seam matching', () => {
  const p0 = demoProject();
  it('demo seams differ before matching', () => {
    const c = compareSeam(p0, 1)!;
    expect(c.maxDev).toBeGreaterThan(0.05);
  });
  for (const mode of ['average', 'left', 'right'] as const)
    it(`${mode}: edges become mirror images and equally long`, () => {
      let p = p0;
      for (let i = 0; i < p.pieces.length - 1; i++) p = matchSeam(p, i, mode);
      for (let i = 0; i < p.pieces.length - 1; i++) {
        const c = compareSeam(p, i)!;
        expect(c.maxDev).toBeLessThan(0.02);
        expect(Math.abs(c.lenA - c.lenB)).toBeLessThan(0.01);
        const before = compareSeam(p0, i)!;
        if (mode === 'left') expect(c.lenA).toBeCloseTo(before.lenA, 3);
        if (mode === 'right') expect(c.lenB).toBeCloseTo(before.lenB, 3);
        if (mode === 'average') expect(Math.abs(c.lenA - (before.lenA + before.lenB) / 2)).toBeLessThan(0.1);
      }
      expect(p.seamLocks!.length).toBe(p.pieces.length - 1);
    });
  it('locked seams stay mirror images after resizing, and targets are still met', () => {
    let p = p0;
    for (let i = 0; i < p.pieces.length - 1; i++) p = matchSeam(p, i, 'average');
    const r = solve(p);
    for (const l of r.lines) expect(Math.abs(l.achieved - l.target)).toBeLessThan(0.02);
    for (const s of r.seams) {
      expect(Math.abs(s.totalA - s.totalB)).toBeLessThan(0.01);
      for (const sec of s.sections) expect(Math.abs(sec.newA - sec.newB)).toBeLessThan(0.01);
    }
    for (let i = 0; i < r.corset.length - 1; i++) {
      const A = r.corset[i],
        B = r.corset[i + 1];
      const e = (pc: typeof A, side: 'L' | 'R') => ({
        o: pc.out,
        ids: side === 'R' ? pc.seams.right : pc.seams.left,
        levels: pc.lines.map((l) => l[side].y),
        waistY: pc.lines.find((l) => l.key === 'waist')![side].y,
      });
      expect(compareEdges(e(A, 'R'), e(B, 'L')).maxDev).toBeLessThan(0.02);
    }
    console.log(r.seams.map((s) => `${s.between.join('/')} ${s.totalA.toFixed(3)} ${s.totalB.toFixed(3)}`).join('\n'));
  });
});
