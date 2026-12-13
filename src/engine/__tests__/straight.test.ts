import { describe, expect, it } from 'vitest';
import { emptyProject } from '../../model/defaults';
import { solve } from '../solve';
import { segment } from '../outline';
import { isStraightC } from '../geom';
import type { Anchor, Piece } from '../../model/types';

// a straight-sided piece whose edges are stored as cubic curves with handles ON the line
function lineAnchors(pts: [number, number][], prefix: string): Anchor[] {
  const n = pts.length;
  return pts.map(([x, y], i) => {
    const [px, py] = pts[(i - 1 + n) % n];
    const [nx, ny] = pts[(i + 1) % n];
    return { id: `${prefix}${i}`, x, y, hin: { x: (px - x) / 3, y: (py - y) / 3 }, hout: { x: (nx - x) / 3, y: (ny - y) / 3 }, smooth: false };
  });
}
function piece(name: string, pts: [number, number][]): Piece {
  const o = lineAnchors(pts, name);
  return {
    id: name,
    name,
    outline: o,
    corners: { tl: o[0].id, tr: o[1].id, br: o[2].id, bl: o[3].id },
    lines: { underbust: { yL: -12, yR: -12 }, waist: { yL: 0, yR: 0 }, upperHip: { yL: 6, yR: 6 }, hip: { yL: 14, yR: 14 } },
  };
}

describe('straight edges stay straight', () => {
  it('edges drawn as collinear curves are straight after resizing', () => {
    const p = emptyProject();
    p.pieces = [
      piece('A', [[0, -15], [6, -14], [6.5, 16], [0, 16]]),
      piece('B', [[0, -14], [7, -16], [7.5, 15], [-0.5, 15]]),
    ];
    p.m.seamWeights = [1];
    p.m.circ.waist.target = 40;
    p.m.circ.underbust.target = 34;
    p.m.circ.hip.target = 36;
    p.m.vert.waistToUnderbust.target = 10;
    const r = solve(p);
    for (const c of r.corset) {
      for (let i = 0; i < c.out.length; i++) {
        expect(isStraightC(segment(c.out, i), 1e-6)).toBe(true);
      }
    }
    for (const l of r.lines) expect(Math.abs(l.achieved - l.target)).toBeLessThan(0.01);
  });
});
