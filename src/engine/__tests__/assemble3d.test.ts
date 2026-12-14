import { describe, expect, it } from 'vitest';
import { demoProject } from '../../model/defaults';
import { solve } from '../solve';
import { assemble, cleanMesh, gridMesh } from '../assemble3d';
import { flattenOutline, signedArea } from '../outline';

describe('3D assembly', () => {
  it('grid mesh covers the polygon', () => {
    const poly = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 3 }, { x: 2, y: 1.5 }, { x: 0, y: 3 }];
    const g = gridMesh(poly, 1);
    let A = 0;
    for (let k = 0; k < g.tri.length; k += 3) A += Math.abs(signedArea([g.pts[g.tri[k]], g.pts[g.tri[k + 1]], g.pts[g.tri[k + 2]]]));
    expect(A).toBeCloseTo(Math.abs(signedArea(poly)), 3);
  });
  it('wraps the demo corset: girth = 2 × pattern widths + gap, cup dome raised', () => {
    const r = solve(demoProject());
    const t0 = performance.now();
    const a = assemble(r, { depthRatio: 0.78, gap: 5 });
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(a.pieces.length).toBe(r.corset.length);
    const w = r.lines.find((l) => l.key === 'waist')!;
    const g = a.girth.find((x) => x.key === 'waist')!;
    expect(g.cm).toBeCloseTo(w.achieved + 5, 0);
    expect(a.cup && a.cup.height).toBeGreaterThan(1);
    // the cup covers as much of the modelled breast as the cup pieces' area
    const cupArea = r.cups.reduce((s, c) => s + Math.abs(signedArea(flattenOutline(c.out, 0.05))), 0);
    const P = a.cup!.positions, I = a.cup!.indices;
    let A = 0;
    for (let k = 0; k < I.length; k += 3) {
      const [p, q, w] = [I[k], I[k + 1], I[k + 2]].map((i) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]]);
      const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], v = [w[0] - p[0], w[1] - p[1], w[2] - p[2]];
      A += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    }
    expect(a.cup!.full || Math.abs(A - cupArea) / cupArea < 0.05).toBe(true);
  });
});

describe('original corset in 3D', () => {
  it('assembles the pattern as drawn, with the original girths', async () => {
    const { demoProject } = await import('../../model/defaults');
    const { solve, originalResult } = await import('../solve');
    const { assemble } = await import('../assemble3d');
    const p = demoProject();
    const r = solve(p);
    const o = originalResult(r, p);
    expect(o.corset.every((c, i) => c.out === (r.corset[i].drawn?.outline ?? r.corset[i].orig))).toBe(true);
    const a = assemble(o, { depthRatio: 0.78, gap: 0 });
    // waist → underbust in 3D as in each pattern: as drawn for the original, the target for the resized corset
    const ubH = (x: typeof a) => {
      const u = x.lines.find((l) => l.key === 'underbust')!,
        w = x.lines.find((l) => l.key === 'waist')!;
      return (u.pts[0].y + u.pts[u.pts.length - 1].y) / 2 - (w.pts[0].y + w.pts[w.pts.length - 1].y) / 2;
    };
    const patUb = (c: (typeof o.corset)[number]) => {
      const u = c.lines.find((l) => l.key === 'underbust')!,
        w = c.lines.find((l) => l.key === 'waist')!;
      return (w.L.y + w.R.y) / 2 - (u.L.y + u.R.y) / 2;
    };
    const i = o.corset.findIndex((c) => c.lines.some((l) => l.key === 'underbust' && !l.ghostL && !l.ghostR));
    expect(Math.abs(ubH(a) - patUb(o.corset[i]))).toBeLessThan(0.5);
    expect(Math.abs(ubH(assemble(r, { depthRatio: 0.78, gap: 0 })) - p.m.vert.waistToUnderbust.target!)).toBeLessThan(0.5);
    expect(Math.abs(patUb(o.corset[i]) - p.m.vert.waistToUnderbust.target!)).toBeGreaterThan(0.5);
    const waist = (x: typeof a) => x.girth.find((g) => g.key === 'waist')!.cm;
    const origWaist = r.lines.find((l) => l.key === 'waist')!.original; // full circumference
    expect(Math.abs(waist(a) - origWaist)).toBeLessThan(1);
  });
});

describe('a cup rim laid past the ends of the cup line', () => {
  it('carries on beyond either end, away from the line, in the line\'s direction', async () => {
    const { SurfPath } = await import('../assemble3d');
    // a straight cup line on a flat surface, from (0,0) to (10,0)
    const flat = (q: { x: number; y: number }) => ({ x: q.x, y: q.y, z: 0 });
    const P = new SurfPath(Array.from({ length: 11 }, (_, i) => ({ x: i, y: 0 })), flat);
    const past = (f: number) => P.at(f);
    // 2 cm past the start (centre front) and 2 cm past the end (side)
    expect(past(-0.2).x).toBeCloseTo(-2, 5);
    expect(past(1.2).x).toBeCloseTo(12, 5);
    expect(past(-0.2).y).toBeCloseTo(0, 5);
  });

  it('takes the slivers out of a cup mesh: no edge shorter than asked, same area, outline kept', () => {
    const r = solve(demoProject());
    for (const c of r.cups) {
      const poly = flattenOutline(c.out, 0.03);
      const raw = gridMesh(poly, 0.6);
      const g = cleanMesh(raw, poly, 0.21);
      const area = (m: typeof g) => {
        let a = 0;
        for (let k = 0; k < m.tri.length; k += 3) {
          const [p, q, w] = [m.pts[m.tri[k]], m.pts[m.tri[k + 1]], m.pts[m.tri[k + 2]]];
          a += Math.abs((q.x - p.x) * (w.y - p.y) - (w.x - p.x) * (q.y - p.y)) / 2;
        }
        return a;
      };
      let shortest = Infinity;
      for (let k = 0; k < g.tri.length; k += 3)
        for (let j = 0; j < 3; j++) {
          const a = g.pts[g.tri[k + j]],
            b = g.pts[g.tri[k + ((j + 1) % 3)]];
          shortest = Math.min(shortest, Math.hypot(a.x - b.x, a.y - b.y));
        }
      expect(shortest).toBeGreaterThanOrEqual(0.21);
      expect(Math.abs(area(g) - Math.abs(signedArea(poly)))).toBeLessThan(Math.abs(signedArea(poly)) * 0.01);
      expect(area(raw)).toBeCloseTo(Math.abs(signedArea(poly)), 1);
    }
  });
});
