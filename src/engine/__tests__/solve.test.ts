import { describe, expect, it } from 'vitest';
import { demoProject } from '../../model/defaults';
import { solve } from '../solve';
import { cubicBetween } from '../outline';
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
    const p = demoProject();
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
    // the cup line sits lower (closer to the waist): its highest point moved down
    const top = (r: typeof r0) =>
      Math.min(...r.corset.filter((c) => c.cupLine).map((c) => Math.min(...c.out.filter((x) => x.id === c.cupLine!.from || x.id === c.cupLine!.to).map((x) => x.y - c.lines.find((q) => q.key === 'waist')!.L.y))));
    expect(top(r1)).toBeGreaterThan(top(r0) + 1);
    for (const lr of r1.lines) expect(Math.abs(lr.achieved - lr.target)).toBeLessThan(0.02);
  });
});
