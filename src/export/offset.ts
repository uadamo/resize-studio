import ClipperLib from 'clipper-lib';
import type { Vec } from '../engine/geom';

const S = 1000;

/** Offset a closed polygon outward by `d` cm (mitred corners). Returns the largest resulting ring. */
export function offsetPolygon(pts: Vec[], d: number): Vec[] {
  if (d <= 0 || pts.length < 3) return pts;
  const co = new ClipperLib.ClipperOffset(3, 0.005 * S);
  co.AddPath(
    pts.map((p) => ({ X: Math.round(p.x * S), Y: Math.round(p.y * S) })),
    ClipperLib.JoinType.jtMiter,
    ClipperLib.EndType.etClosedPolygon,
  );
  const sol: { X: number; Y: number }[][] = [];
  co.Execute(sol, d * S);
  if (!sol.length) return pts;
  const area = (r: { X: number; Y: number }[]) => Math.abs(r.reduce((a, p, i) => a + p.X * r[(i + 1) % r.length].Y - r[(i + 1) % r.length].X * p.Y, 0));
  const best = sol.reduce((a, b) => (area(b) > area(a) ? b : a));
  return best.map((p) => ({ x: p.X / S, y: p.Y / S }));
}
