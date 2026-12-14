import { describe, expect, it } from 'vitest';
import { demoProject } from '../../model/defaults';
import { solve } from '../solve';
import { cupLocks } from '../curveEdits';
import { rangeIds, rimRanges } from '../outline';

describe('hand edits on the cups', () => {
  const base = demoProject();
  const r0 = solve(base);
  const cup = r0.cups.find((c) => rimRanges(c.piece).length)!;
  const lk = cupLocks(cup.out, cup.piece);
  const free = cup.out.find((a) => !lk.points.has(a.id))!;
  const rimIds = rimRanges(cup.piece).flatMap((rr) => rangeIds(cup.out, rr));
  const withEdits = (pe: Record<string, [number, number]>, ce?: Record<string, { a: [number, number]; b: [number, number] }>) =>
    solve({ ...base, cupPieces: base.cupPieces.map((p) => (p.id === cup.piece.id ? { ...p, pointEdits: pe, curveEdits: ce } : p)) });

  it('moves a point off the rim, never one on it', () => {
    expect(free).toBeTruthy();
    const r = withEdits({ [free.id]: [1, -0.5], [rimIds[0]]: [3, 3] });
    const out = r.cups.find((c) => c.piece.id === cup.piece.id)!.out;
    const at = (id: string) => out.find((a) => a.id === id)!;
    expect(at(free.id).x).toBeCloseTo(free.x + 1, 6);
    expect(at(free.id).y).toBeCloseTo(free.y - 0.5, 6);
    // the rim, its points and its curve handles as before; the rim length still fits the cup line
    for (const id of rimIds) {
      const a = cup.out.find((x) => x.id === id)!;
      expect(at(id).x).toBeCloseTo(a.x, 9);
      expect(at(id).y).toBeCloseTo(a.y, 9);
    }
    expect(r.cup!.rimFinal).toBeCloseTo(r0.cup!.rimFinal, 6);
  });

  it('reshapes an edge off the rim, never a rim edge', () => {
    const runs = cup.out.map((a, i) => `${a.id}>${cup.out[(i + 1) % cup.out.length].id}`);
    const offRim = runs.find((k) => !lk.runs.has(k))!;
    const onRim = runs.find((k) => lk.runs.has(k))!;
    const r = withEdits({}, { [offRim]: { a: [0.3, 0.4], b: [-0.3, 0.4] }, [onRim]: { a: [0.3, 2], b: [-0.3, 2] } });
    const out = r.cups.find((c) => c.piece.id === cup.piece.id)!.out;
    const [f] = offRim.split('>');
    expect(out.find((a) => a.id === f)!.hout).not.toEqual(cup.out.find((a) => a.id === f)!.hout);
    expect(r.cup!.rimFinal).toBeCloseTo(r0.cup!.rimFinal, 6);
  });
});
