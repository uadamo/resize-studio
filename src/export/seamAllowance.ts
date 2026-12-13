import ClipperLib from 'clipper-lib';
import type { Vec } from '../engine/geom';

const S = 1000;
type IP = { X: number; Y: number };
const toI = (p: Vec): IP => ({ X: Math.round(p.x * S), Y: Math.round(p.y * S) });
const area = (r: IP[]) => Math.abs(r.reduce((a, p, i) => a + p.X * r[(i + 1) % r.length].Y - r[(i + 1) % r.length].X * p.Y, 0));

/**
 * Cutting line for a piece whose edges have different seam allowances. `edges` are the piece's edges in order around
 * the outline (each a polyline, consecutive edges sharing their end points), with the allowance for each. An edge with
 * allowance 0 (a bound edge, a fold) is cut on the seam line. Corners are squared off.
 */
export function cutLine(seam: Vec[], edges: { pts: Vec[]; sa: number }[]): Vec[] {
  if (!edges.length || edges.every((e) => e.sa <= 0)) return seam;
  const n = edges.length;
  const paths: IP[][] = [seam.map(toI)];
  edges.forEach((e, i) => {
    if (e.sa <= 0 || e.pts.length < 2) return;
    const prev = edges[(i - 1 + n) % n].sa,
      next = edges[(i + 1) % n].sa;
    const p = e.pts.slice();
    // extend each end along the edge by the neighbouring edge's allowance, so corners are filled squarely
    const dir = (a: Vec, b: Vec) => {
      const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
    };
    const d0 = dir(p[1], p[0]),
      d1 = dir(p[p.length - 2], p[p.length - 1]);
    p.unshift({ x: p[0].x + d0.x * Math.max(0, prev), y: p[0].y + d0.y * Math.max(0, prev) });
    p.push({ x: p[p.length - 1].x + d1.x * Math.max(0, next), y: p[p.length - 1].y + d1.y * Math.max(0, next) });
    const co = new ClipperLib.ClipperOffset(3, 0.005 * S);
    co.AddPath(p.map(toI), ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etOpenButt);
    const sol: IP[][] = [];
    co.Execute(sol, e.sa * S);
    paths.push(...sol);
  });
  const c = new ClipperLib.Clipper();
  // orient every ring the same way so the union treats them all as filled
  for (const ring of paths) {
    const r = ClipperLib.Clipper.Orientation(ring) ? ring : ring.slice().reverse();
    c.AddPath(r, ClipperLib.PolyType.ptSubject, true);
  }
  const out: IP[][] = [];
  c.Execute(ClipperLib.ClipType.ctUnion, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  if (!out.length) return seam;
  const best = out.reduce((a, b) => (area(b) > area(a) ? b : a));
  return ClipperLib.Clipper.CleanPolygon(best, 0.002 * S).map((q: IP) => ({ x: q.X / S, y: q.Y / S }));
}
