import type { SolveResult } from '../engine/solve';
import { bbox, cubicBetween, flattenOutline, forwardIds } from '../engine/outline';
import { evalC, type Vec } from '../engine/geom';
import { offsetPolygon } from './offset';
import type { Anchor, LineKey } from '../model/types';

export interface LaidPiece {
  name: string;
  note: string;
  seam: Vec[]; // seam line (flattened), placed
  cut: Vec[]; // cutting line incl. seam allowance, placed
  lines: { key: LineKey; a: Vec; b: Vec; ghost: boolean }[];
  marks: Vec[][]; // highlighted ranges (cup line / rim), placed polylines
  label: Vec;
}

export function rangePolyline(o: Anchor[], from: string, to: string): Vec[] {
  const ids = forwardIds(o, from, to);
  const pts: Vec[] = [];
  for (let k = 0; k < ids.length - 1; k++) {
    const c = cubicBetween(o, ids[k], ids[k + 1]);
    for (let i = k ? 1 : 0; i <= 16; i++) pts.push(evalC(c, i / 16));
  }
  return pts;
}

/** Lay out the resized pieces in rows (corset row, then cup row) for printing. */
export function layoutForPrint(r: SolveResult, sa: number, gap = 3): { pieces: LaidPiece[]; width: number; height: number } {
  const out: LaidPiece[] = [];
  let X = 0,
    rowH = 0;
  let Y = 0;
  const place = (o: Anchor[], name: string, note: string, lines: LaidPiece['lines'], marks: Vec[][]) => {
    const seam = flattenOutline(o, 0.01);
    const cut = offsetPolygon(seam, sa);
    const b = bbox(o);
    const minX = Math.min(...cut.map((p) => p.x)),
      minY = Math.min(...cut.map((p) => p.y));
    const maxX = Math.max(...cut.map((p) => p.x)),
      maxY = Math.max(...cut.map((p) => p.y));
    const dx = X - minX,
      dy = Y - minY;
    const T = (p: Vec) => ({ x: p.x + dx, y: p.y + dy });
    out.push({
      name,
      note,
      seam: seam.map(T),
      cut: cut.map(T),
      lines: lines.map((l) => ({ ...l, a: T(l.a), b: T(l.b) })),
      marks: marks.map((m) => m.map(T)),
      label: T({ x: (b.minX + b.maxX) / 2, y: b.minY + (b.maxY - b.minY) * 0.42 }),
    });
    X += maxX - minX + gap;
    rowH = Math.max(rowH, maxY - minY);
  };
  for (const c of r.corset) {
    place(
      c.out,
      c.piece.name,
      'Cut 2 (mirror)',
      c.lines.map((l) => ({ key: l.key, a: l.L, b: l.R, ghost: l.ghostL || l.ghostR })),
      c.cupLine ? [rangePolyline(c.out, c.cupLine.from, c.cupLine.to)] : [],
    );
  }
  const width1 = X;
  if (r.cups.length) {
    X = 0;
    Y += rowH + gap;
    rowH = 0;
    for (const c of r.cups) place(c.out, c.piece.name, 'Cut 2 (mirror)', [], c.piece.rim ? [rangePolyline(c.out, c.piece.rim.from, c.piece.rim.to)] : []);
  }
  return { pieces: out, width: Math.max(width1, X) - gap, height: Y + rowH };
}
