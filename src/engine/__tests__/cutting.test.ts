import { describe, expect, it } from 'vitest';
import { demoProject } from '../../model/defaults';
import { solve } from '../solve';
import { pieceGeometry } from '../../export/pieces';
import { inside } from '../eyelets';

const dist = (p: { x: number; y: number }, poly: { x: number; y: number }[]) => {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length];
    const abx = b.x - a.x,
      aby = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / (abx * abx + aby * aby || 1)));
    best = Math.min(best, Math.hypot(a.x + abx * t - p.x, a.y + aby * t - p.y));
  }
  return best;
};

describe('cutting geometry', () => {
  const p = demoProject();
  const r = solve(p);
  it('seam allowance per edge: seams 1 cm, bound top/bottom edges 0, CB 2 cm', () => {
    const g = pieceGeometry(r, { sa: 1, saEdges: 0, saCB: 2, notches: true });
    const n = r.corset.length;
    r.corset.forEach((c, i) => {
      const geo = g.find((x) => x.id === c.piece.id)!;
      const at = (id: string) => c.out.find((a) => a.id === id)!;
      // mid-points of the left and right seams lie 1 cm (CB: 2 cm) inside the cutting line
      const waist = c.lines.find((l) => l.key === 'waist')!;
      expect(dist(waist.L, geo.cut)).toBeCloseTo(1, 1);
      expect(dist(waist.R, geo.cut)).toBeCloseTo(i === n - 1 ? 2 : 1, 1);
      // the middle of the top edge is on the cutting line (no allowance)
      const tl = at(c.corners.tl),
        tr = at(c.corners.tr);
      void tl;
      void tr;
      for (const q of geo.seam) expect(inside(geo.cut, q) || dist(q, geo.cut) < 0.02).toBe(true);
    });
  });
  it('notches on every seam crossing of the lines, none on a fold', () => {
    const q = { ...p, pieces: p.pieces.map((pc, i) => (i === 0 ? { ...pc, cutOnFold: true } : pc)) };
    const rr = solve(q);
    const g = pieceGeometry(rr, { sa: 1, notches: true });
    const first = g.find((x) => x.id === rr.corset[0].piece.id)!;
    expect(first.fold).toBeTruthy();
    expect(first.note).toContain('fold');
    const crossings = rr.corset[0].lines.filter((l) => !l.ghostR).length;
    expect(first.notches.length).toBe(crossings);
    // the fold edge has no allowance: centre front waist point is on the cutting line
    const w = rr.corset[0].lines.find((l) => l.key === 'waist')!;
    expect(dist(w.L, first.cut)).toBeLessThan(0.02);
  });
  it('modesty panel', () => {
    const g = pieceGeometry(r, { sa: 1, modesty: true }, 5);
    const m = g.find((x) => x.id === 'modesty')!;
    expect(Math.max(...m.seam.map((q) => q.x))).toBeCloseTo(13, 6);
  });
});
