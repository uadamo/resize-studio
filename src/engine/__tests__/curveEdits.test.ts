import { describe, expect, it } from 'vitest';
import { demoProject } from '../../model/defaults';
import { solve } from '../solve';
import { isFixedId, runsOf } from '../curveEdits';
import { indexOfId } from '../outline';

describe('curve edits', () => {
  it('reshape a curve without moving fixed points or changing line lengths', () => {
    const p = demoProject();
    const base = solve(p);
    const piece = base.corset[1];
    const run = runsOf(piece.out).find((r) => r.ids.length > 2) ?? runsOf(piece.out)[3];
    p.pieces[1] = { ...p.pieces[1], curveEdits: { [run.key]: { a: [0.3, 0.25], b: [-0.3, 0.25] } } };
    const edited = solve(p);
    const out = edited.corset[1].out;
    // the run is now a single, visibly different curve
    expect(indexOfId(out, run.to) - indexOfId(out, run.from)).toBe(1);
    // every fixed point is exactly where it was
    for (const a of piece.out.filter((x) => isFixedId(x.id))) {
      const b = out[indexOfId(out, a.id)];
      expect(b.x).toBeCloseTo(a.x, 9);
      expect(b.y).toBeCloseTo(a.y, 9);
    }
    // measurements are unchanged
    edited.lines.forEach((l, i) => expect(l.achieved).toBeCloseTo(base.lines[i].achieved, 9));
    edited.verts.forEach((v, i) => expect(v.achieved).toBeCloseTo(base.verts[i].achieved, 9));
  });
});
