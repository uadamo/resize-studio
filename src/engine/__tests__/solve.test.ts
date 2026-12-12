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
