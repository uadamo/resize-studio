import type { SolveResult } from '../engine/solve';
import { cubicBetween, forwardIds } from '../engine/outline';
import { evalC, type Vec } from '../engine/geom';
import { pieceGeometry, type PieceGeo } from './pieces';
import type { Anchor, ExportOpts } from '../model/types';

/** A piece placed for printing: its geometry, already moved to its place. */
export type LaidPiece = PieceGeo;

export function rangePolyline(o: Anchor[], from: string, to: string, back = false): Vec[] {
  const ids = back ? forwardIds(o, to, from).reverse() : forwardIds(o, from, to);
  const pts: Vec[] = [];
  for (let k = 0; k < ids.length - 1; k++) {
    const c = cubicBetween(o, ids[k], ids[k + 1]);
    for (let i = k ? 1 : 0; i <= 16; i++) pts.push(evalC(c, i / 16));
  }
  return pts;
}

/** Lay out the resized pieces in rows (corset row, then cups and extra pieces) for printing. */
export function layoutForPrint(r: SolveResult, opts: ExportOpts | undefined, lacingGap = 0, gap = 3): { pieces: LaidPiece[]; width: number; height: number } {
  const geos = pieceGeometry(r, opts, lacingGap);
  const out: LaidPiece[] = [];
  let X = 0,
    rowH = 0,
    Y = 0,
    width = 0;
  const corsetIds = new Set(r.corset.map((c) => c.piece.id));
  let row = 0;
  for (const g of geos) {
    const thisRow = corsetIds.has(g.id) ? 0 : 1;
    if (thisRow !== row) {
      width = Math.max(width, X - gap);
      X = 0;
      Y += rowH + gap;
      rowH = 0;
      row = thisRow;
    }
    const minX = Math.min(...g.cut.map((p) => p.x)),
      minY = Math.min(...g.cut.map((p) => p.y));
    const maxX = Math.max(...g.cut.map((p) => p.x)),
      maxY = Math.max(...g.cut.map((p) => p.y));
    out.push(movePiece(g, { x: X - minX, y: Y - minY }));
    X += maxX - minX + gap;
    rowH = Math.max(rowH, maxY - minY);
  }
  width = Math.max(width, X - gap);
  return { pieces: out, width, height: Y + rowH };
}

export function movePiece(g: PieceGeo, d: Vec): PieceGeo {
  const T = (p: Vec) => ({ x: p.x + d.x, y: p.y + d.y });
  return {
    ...g,
    seam: g.seam.map(T),
    cut: g.cut.map(T),
    lines: g.lines.map((l) => ({ ...l, a: T(l.a), b: T(l.b) })),
    marks: g.marks.map((m) => m.map(T)),
    eyelets: g.eyelets.map((e) => ({ ...e, c: T(e.c) })),
    label: T(g.label),
    grain: [T(g.grain[0]), T(g.grain[1])],
    fold: g.fold && { bracket: g.fold.bracket.map(T), edge: [T(g.fold.edge[0]), T(g.fold.edge[1])] },
    notches: g.notches.map(([a, b]) => [T(a), T(b)] as [Vec, Vec]),
  };
}
