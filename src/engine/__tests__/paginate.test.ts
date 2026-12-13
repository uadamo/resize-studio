import { describe, expect, it } from 'vitest';
import { demoProject } from '../../model/defaults';
import { solve } from '../solve';
import { layoutForPrint, type LaidPiece } from '../../export/layout';
import { makeItems, packPages, paginate, placementTransform } from '../../export/paginate';

const W = 19,
  H = 27.7;
const rectPiece = (name: string, w: number, h: number): LaidPiece => {
  const cut = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];
  return { id: name, name, note: '', seam: cut, cut, lines: [], marks: [], eyelets: [], label: { x: w / 2, y: h / 2 }, grain: [cut[0], cut[3]], notches: [] };
};

describe('print pagination', () => {
  it('keeps pieces that fit whole, turning them if needed', () => {
    const items = makeItems([rectPiece('a', 25, 15), rectPiece('b', 28, 4)], W, H);
    expect(items.every((i) => !i.part)).toBe(true); // 25×15 turned; 28×4 tilted to fit the diagonal
  });
  it('splits only pieces that cannot fit at any angle, into as few parts as possible', () => {
    const items = makeItems([rectPiece('long', 10, 45)], W, H);
    expect(items.length).toBe(2);
    expect(items.every((i) => i.w <= W + 1e-9 && i.h <= H + 1e-9)).toBe(true);
  });
  it('every placed item lies inside its page and items do not overlap', () => {
    const p = demoProject();
    const L = layoutForPrint(solve(p), { sa: 1 });
    const pages = paginate(L.pieces, W, H);
    for (const pg of pages) {
      const boxes = pg.map((pl) => {
        const T = placementTransform(pl);
        void T;
        const w = pl.turned ? pl.item.h : pl.item.w,
          h = pl.turned ? pl.item.w : pl.item.h;
        expect(pl.x).toBeGreaterThanOrEqual(-1e-9);
        expect(pl.y).toBeGreaterThanOrEqual(-1e-9);
        expect(pl.x + w).toBeLessThanOrEqual(W + 1e-6);
        expect(pl.y + h).toBeLessThanOrEqual(H + 1e-6);
        return { x0: pl.x, y0: pl.y, x1: pl.x + w, y1: pl.y + h };
      });
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i],
            b = boxes[j];
          expect(a.x1 <= b.x0 + 1e-6 || b.x1 <= a.x0 + 1e-6 || a.y1 <= b.y0 + 1e-6 || b.y1 <= a.y0 + 1e-6).toBe(true);
        }
    }
    // cups are small: never split
    const cupNames = p.cupPieces.map((c) => c.name);
    const items = pages.flat().map((pl) => pl.item);
    for (const n of cupNames) expect(items.filter((i) => i.piece.name === n).length).toBe(1);
    // the cut outline of a placed whole piece lands inside its box
    for (const pl of pages.flat().filter((x) => !x.item.part)) {
      const T = placementTransform(pl);
      for (const q of pl.item.piece.cut.map(T)) {
        expect(q.x).toBeGreaterThan(pl.x - 1e-6);
        expect(q.y).toBeGreaterThan(pl.y - 1e-6);
      }
    }
    console.log('pages', pages.length, pages.map((pg) => pg.map((pl) => pl.item.piece.name + (pl.item.part ? `#${pl.item.part.index + 1}` : '')).join(', ')));
  });
  it('packs several small pieces on one page', () => {
    const pages = packPages(makeItems([1, 2, 3, 4].map((i) => rectPiece(`s${i}`, 8, 12)), W, H), W, H);
    expect(pages.length).toBe(1);
  });
});
