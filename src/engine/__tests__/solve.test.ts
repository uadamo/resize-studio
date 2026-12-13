import { describe, expect, it } from 'vitest';
import { demoProject } from '../../model/defaults';
import { solve } from '../solve';
import { cubicBetween, forwardIds } from '../outline';
import { dot, tangentC } from '../geom';
import { breastModel, formatSize, sizeFromBody, cupScale } from '../sizing';

describe('solve demo', () => {
  const p = demoProject();
  const r = solve(p);
  it('hits circumference targets', () => {
    for (const l of r.lines) expect(Math.abs(l.achieved - l.target)).toBeLessThan(0.01);
    console.log(r.lines.map((l) => `${l.key} ${l.original.toFixed(2)} -> ${l.achieved.toFixed(2)} (t ${l.target})`).join('\n'));
  });
  it('hits vertical targets', () => {
    for (const v of r.verts) expect(Math.abs(v.achieved - v.target)).toBeLessThan(0.01);
    console.log(r.verts.map((l) => `${l.key} ${l.original.toFixed(2)} -> ${l.achieved.toFixed(2)}`).join('\n'));
  });
  it('keeps seams matched', () => {
    for (const s of r.seams) {
      console.log(s.between.join('/'), s.sections.map((x) => `${x.label}: ${x.origA.toFixed(2)}/${x.origB.toFixed(2)} -> ${x.newA.toFixed(2)}/${x.newB.toFixed(2)}`).join(' | '));
      for (const x of s.sections) {
        const od = Math.abs(x.origA - x.origB);
        expect(Math.abs(x.newA - x.newB)).toBeLessThan(od + 0.05);
      }
    }
  });
  it('keeps smooth anchors smooth (no new peaks)', () => {
    for (const c of r.corset) {
      const o = c.out;
      for (let i = 0; i < o.length; i++) {
        const a = o[i];
        if (!a.smooth) continue;
        const prev = o[(i - 1 + o.length) % o.length], next = o[(i + 1) % o.length];
        const t1 = tangentC(cubicBetween(o, prev.id, a.id), 1);
        const t2 = tangentC(cubicBetween(o, a.id, next.id), 0);
        expect(dot(t1, t2)).toBeGreaterThan(0.9999);
      }
    }
  });
  it('cup rim equals cup bed', () => {
    console.log(JSON.stringify({ ...r.cup, scale: undefined }, null, 1));
    console.log(r.warnings);
    expect(Math.abs(r.cup!.rimFinal - r.cup!.bedFinal)).toBeLessThan(0.01);
  });
});

describe('sizing', () => {
  it('computes sizes', () => {
    const s = sizeFromBody(92, 76).size;
    expect(formatSize(s, 'EU')).toBe('75C');
    expect(formatSize(s, 'UK')).toBe('34C');
    expect(formatSize(sizeFromBody(90, 70).size, 'EU')).toBe('70E');
  });
  it('model is monotone', () => {
    let prev = 0;
    for (let c = 0; c < 10; c++) { const v = breastModel({ band: 75, cup: c }).volumeMl; expect(v).toBeGreaterThan(prev); prev = v; }
    const sc = cupScale({ band: 70, cup: 2 }, { band: 75, cup: 1 });
    expect(Math.abs(sc.rim - 1)).toBeLessThan(1e-9);
    console.log(breastModel({ band: 70, cup: 2 }), sc);
  });
});

describe('vertical lengths', () => {
  it('waist stays fixed; below the waist only the upper-hip distance matters', () => {
    for (const t of [6, 8, 10, 14]) {
      const p = demoProject();
      p.m.vert.waistToUpperHip.target = t;
      const r = solve(p);
      const uh = r.verts.find((v) => v.key === 'waistToUpperHip')!;
      const hip = r.verts.find((v) => v.key === 'waistToHip')!;
      expect(uh.achieved).toBeCloseTo(t, 6);
      expect(hip.achieved).toBeCloseTo((hip.original * t) / uh.original, 6);
      for (const c of r.corset) {
        const w = c.lines.find((l) => l.key === 'waist')!;
        const w0 = c.origLines.find((l) => l.key === 'waist')!;
        expect(w.L.y).toBeCloseTo(w0.L.y, 9);
        // every line is horizontal and the same distance from the waist on every piece
        for (const l of c.lines) {
          expect(l.L.y).toBeCloseTo(l.R.y, 6);
          const ref = r.corset[0].lines.find((x) => x.key === l.key)!;
          expect(l.L.y - w.L.y).toBeCloseTo(ref.L.y - r.corset[0].lines.find((x) => x.key === 'waist')!.L.y, 6);
        }
      }
    }
  });
});

describe('waist → underbust moves only the cup', () => {
  it('keeps piece heights above the waist; moves the cup line and the underbust line', () => {
    const p = demoProject(); // the cup line is never reshaped to fit the cup, in either legacy cup mode
    const r0 = solve({ ...p, m: { ...p.m, vert: { ...p.m.vert, waistToUnderbust: { target: null, ease: 0 } } } });
    const r1 = solve({ ...p, m: { ...p.m, vert: { ...p.m.vert, waistToUnderbust: { target: 10, ease: 0 } } } });
    const ub = (r: typeof r0) => r.verts.find((v) => v.key === 'waistToUnderbust')!;
    expect(ub(r1).achieved).toBeCloseTo(10, 3);
    for (let i = 0; i < r0.corset.length; i++) {
      const a = r0.corset[i],
        b = r1.corset[i];
      const wy = (c: typeof a) => c.lines.find((l) => l.key === 'waist')!.L.y;
      const cupIds = new Set(a.cupLine ? [a.cupLine.from, a.cupLine.to] : []);
      // corners not on the cup line keep their height above the waist
      for (const id of [a.corners.tl, a.corners.tr]) {
        if (cupIds.has(id)) continue;
        const ya = a.out.find((x) => x.id === id)!.y - wy(a),
          yb = b.out.find((x) => x.id === id)!.y - wy(b);
        expect(yb).toBeCloseTo(ya, 3);
      }
      // the underbust line is horizontal and at the new height on every piece
      const l = b.lines.find((x) => x.key === 'underbust')!;
      expect(l.L.y - wy(b)).toBeCloseTo(-10, 3);
      expect(l.R.y - wy(b)).toBeCloseTo(-10, 3);
    }
    // the cup line: its two outer ends keep their height, its lowest point moves as much as the underbust line (3 cm)
    const cupPts = (r: typeof r0) =>
      r.corset
        .filter((c) => c.cupLine)
        .flatMap((c) => {
          const w = c.lines.find((q) => q.key === 'waist')!.L.y;
          return forwardIds(c.out, c.cupLine!.from, c.cupLine!.to).map((id) => {
            const a = c.out.find((x) => x.id === id)!;
            return { key: `${c.piece.id}|${id}`, x: a.x, u: a.y - w };
          });
        });
    const p0 = cupPts(r0),
      p1 = cupPts(r1);
    const ends = (pts: typeof p0) => {
      // the outer ends: first point of the first cup-line piece and last of the last, oriented from centre front
      const first = r0.corset.find((c) => c.cupLine)!,
        last = [...r0.corset].reverse().find((c) => c.cupLine)!;
      const endOf = (c: (typeof r0.corset)[number], pick: 'min' | 'max') => {
        const ids = [c.cupLine!.from, c.cupLine!.to];
        const xs = ids.map((id) => c.out.find((x) => x.id === id)!.x);
        return `${c.piece.id}|${ids[(pick === 'min') === xs[0] < xs[1] ? 0 : 1]}`;
      };
      return [endOf(first, 'min'), endOf(last, 'max')].map((k) => pts.find((q) => q.key === k)!.u);
    };
    const e0 = ends(p0),
      e1 = ends(p1);
    expect(e1[0]).toBeCloseTo(e0[0], 4);
    expect(e1[1]).toBeCloseTo(e0[1], 4);
    const low = (pts: typeof p0) => Math.max(...pts.map((q) => q.u));
    expect(low(p1) - low(p0)).toBeCloseTo(3, 2);
    for (const lr of r1.lines) expect(Math.abs(lr.achieved - lr.target)).toBeLessThan(0.02);
  });
});

describe('cup follows the cup line', () => {
  it('fits the cup rim to the cup line and reports the true-size rim for comparison', () => {
    const r = solve(demoProject());
    expect(Math.abs(r.cup!.rimFinal - r.cup!.bedFinal)).toBeLessThan(0.02);
    expect(r.cup!.bedDepthFactor).toBe(1);
    expect(r.cup!.rimTrueSize).toBeGreaterThan(0);
    expect(r.cups.every((c) => c.trueSize && c.trueSize.length === c.out.length)).toBe(true);
  });
});

describe('lacing gap', () => {
  it('takes the gap off every line that has a measurement', () => {
    const p = demoProject();
    const r = solve({ ...p, m: { ...p.m, lacingGap: 5, lacingGapAt: { hip: 3 } } });
    for (const l of r.lines) {
      const inp = p.m.circ[l.key];
      if (inp.target == null) continue;
      const g = l.key === 'hip' ? 3 : 5;
      expect(l.achieved).toBeCloseTo(inp.target + inp.ease - g, 1);
    }
  });
});
