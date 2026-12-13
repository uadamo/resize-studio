import { it, expect } from 'vitest';
import { demoProject } from '../../model/defaults';
import { solve } from '../solve';
import { runsOf } from '../curveEdits';

it('editing every curve, with reference lines through existing points, does not throw', () => {
  const p = demoProject();
  // put lines exactly through traced corner points (line end points then reuse those points)
  p.pieces = p.pieces.map((pc) => {
    const tr = pc.outline.find((a) => a.id === pc.corners!.tr)!;
    const tl = pc.outline.find((a) => a.id === pc.corners!.tl)!;
    const bl = pc.outline.find((a) => a.id === pc.corners!.bl)!;
    const br = pc.outline.find((a) => a.id === pc.corners!.br)!;
    return { ...pc, lines: { ...pc.lines, underbust: { yL: tl.y + 0.0000001, yR: tr.y }, hip: { yL: bl.y, yR: br.y - 0.0000001 } } };
  });
  const base = solve(p);
  p.pieces = p.pieces.map((pc, i) => ({
    ...pc,
    curveEdits: Object.fromEntries(runsOf(base.corset[i].out).map((r) => [r.key, { a: [0.3, 0.1], b: [-0.3, 0.1] }])),
  }));
  expect(() => solve(p)).not.toThrow();
});
