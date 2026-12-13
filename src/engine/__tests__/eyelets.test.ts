import { describe, expect, it } from 'vitest';
import { demoProject } from '../../model/defaults';
import { solve } from '../solve';
import { closestT, dist } from '../geom';
import { cubicBetween } from '../outline';
import { DEFAULT_EYELETS } from '../../model/types';

describe('eyelets', () => {
  const base = demoProject();
  it('count mode: n eyelets, equal spacing, ends at the end distance', () => {
    const r = solve({ ...base, eyelets: { ...DEFAULT_EYELETS, enabled: true, count: 12, endMargin: 2 } });
    const e = r.eyelets!;
    expect(e.centers.length).toBe(12);
    for (let i = 1; i < e.centers.length; i++) expect(Math.abs(dist(e.centers[i], e.centers[i - 1]) - e.pitch)).toBeLessThan(0.02);
    expect(e.top).toBeCloseTo(2, 3);
    expect(e.bottom).toBeCloseTo(2, 3);
    expect(e.top + e.bottom + 11 * e.pitch).toBeCloseTo(e.length, 3);
    console.log(`length ${e.length.toFixed(2)} pitch ${e.pitch.toFixed(3)}`, e.centers.slice(0, 2));
  });
  it('spacing mode: as many as fit, leftover split between the ends', () => {
    const r = solve({ ...base, eyelets: { ...DEFAULT_EYELETS, enabled: true, mode: 'spacing', spacing: 2.5, endMargin: 1.5 } });
    const e = r.eyelets!;
    expect(e.pitch).toBeCloseTo(2.5, 6);
    expect(e.top).toBeGreaterThanOrEqual(1.5 - 1e-6);
    expect(e.top - 1.5).toBeLessThan(1.25 + 1e-6);
    expect(e.top).toBeCloseTo(e.bottom, 6);
    // one more would not fit
    expect((e.centers.length) * 2.5 + 3).toBeGreaterThan(e.length);
  });
  it('eyelets sit at the given distance from the centre back edge', () => {
    const r = solve({ ...base, eyelets: { ...DEFAULT_EYELETS, enabled: true, fromEdge: 1.2 } });
    const cb = r.corset[r.corset.length - 1];
    const ids = cb.seams.right;
    for (const c of r.eyelets!.centers) {
      let best = Infinity;
      for (let k = 0; k < ids.length - 1; k++) best = Math.min(best, closestT(cubicBetween(cb.out, ids[k], ids[k + 1]), c).d);
      expect(Math.abs(best - 1.2)).toBeLessThan(0.01);
    }
  });
  it('disabled → none', () => {
    expect(solve(base).eyelets).toBeUndefined();
  });
});

import { rimLength, rangeLength } from '../outline';
describe('rim made of several edges', () => {
  it('counts extra rim parts toward the rim length and still matches the cup bed', () => {
    const p = demoProject();
    const cup = p.cupPieces[1];
    const ids = cup.outline.map((a) => a.id);
    // add an extra edge (one segment not in the main rim) as part of the rim
    const extra = { from: ids[0], to: ids[1] };
    const before = rimLength(cup.outline, cup);
    const withPart = { ...p, cupPieces: p.cupPieces.map((c, i) => (i === 1 ? { ...c, rimParts: [extra] } : c)) };
    expect(rimLength(cup.outline, withPart.cupPieces[1])).toBeCloseTo(before + rangeLength(cup.outline, extra), 9);
    const r = solve(withPart);
    expect(Math.abs(r.cup!.rimFinal - r.cup!.bedFinal)).toBeLessThan(0.02);
    expect(r.cup!.rimOriginal).toBeGreaterThan(solve(p).cup!.rimOriginal);
  });
});
