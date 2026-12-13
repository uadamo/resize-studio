import type { Piece } from '../model/types';
import { forwardIds, guessCorners, indexOfId, seamsOf } from './outline';

/**
 * Waist → underbust (cup start) no longer stretches the corset pieces above the waist. It only moves the cup:
 * the cup line and the underbust line are moved toward / away from the waist by factor `f` (y' = waist + f·(y − waist)).
 * Everything else above the waist keeps its height. A seam that runs up to the cup line is stretched to meet it, from
 * the waist up to its highest point on the cup line; above that point it is left alone.
 */
export function moveCupHeight(piece: Piece, f: number): Piece {
  if (Math.abs(f - 1) < 1e-9) return piece;
  const w = piece.lines.waist ? (piece.lines.waist.yL + piece.lines.waist.yR) / 2 : piece.waistY;
  if (w == null) return piece;
  const map = (y: number) => w + f * (y - w);
  const lines = { ...piece.lines };
  if (lines.underbust) lines.underbust = { yL: map(lines.underbust.yL), yR: map(lines.underbust.yR) };
  const o = piece.outline;
  if (!piece.cupLine || indexOfId(o, piece.cupLine.from) < 0 || indexOfId(o, piece.cupLine.to) < 0) return { ...piece, lines };
  const cup = new Set(forwardIds(o, piece.cupLine.from, piece.cupLine.to));
  const moved = new Set<string>();
  for (const id of cup) if (o[indexOfId(o, id)].y < w) moved.add(id);
  const corners = piece.corners ?? guessCorners(o);
  if (corners) {
    const s = seamsOf(o, corners);
    for (const seam of [s.left, s.right]) {
      // seam ids run top → bottom; find the highest point of this seam that lies on the cup line
      const top = seam.findIndex((id) => cup.has(id));
      if (top < 0) continue;
      for (let k = top; k < seam.length; k++) {
        const a = o[indexOfId(o, seam[k])];
        if (a.y < w) moved.add(seam[k]);
      }
    }
  }
  const outline = o.map((a) =>
    moved.has(a.id) ? { ...a, y: map(a.y), hin: { x: a.hin.x, y: a.hin.y * f }, hout: { x: a.hout.x, y: a.hout.y * f } } : a,
  );
  return { ...piece, outline, lines, corners: corners ?? piece.corners };
}
