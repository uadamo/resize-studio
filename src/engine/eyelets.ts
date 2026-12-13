import type { Anchor, EyeletSettings } from '../model/types';
import { add, dist, evalC, lerp, mul, norm, sub, type Vec } from './geom';
import { cubicBetween, flattenOutline } from './outline';

export interface EyeletLayout {
  centers: Vec[];
  /** centre-to-centre spacing (along the eyelet line) */
  pitch: number;
  /** distance along the eyelet line from the top / bottom edge to the first / last eyelet centre */
  top: number;
  bottom: number;
  /** usable length of the eyelet line inside the piece */
  length: number;
  holeR: number;
  outerR: number;
  /** the eyelet line, for drawing */
  path: Vec[];
  warnings: string[];
}

export function inside(poly: Vec[], p: Vec) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i],
      b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/**
 * Evenly spaced eyelets on a line parallel to the centre back edge (`edgeIds`, top → bottom) at `fromEdge`.
 * The spacing between eyelets is always equal; whatever is left over goes to the two ends.
 */
export function layoutEyelets(o: Anchor[], edgeIds: string[], s: EyeletSettings): EyeletLayout | null {
  if (edgeIds.length < 2) return null;
  const warnings: string[] = [];
  // sample the centre back edge
  const edge: Vec[] = [];
  for (let k = 0; k < edgeIds.length - 1; k++) {
    const c = cubicBetween(o, edgeIds[k], edgeIds[k + 1]);
    for (let i = k ? 1 : 0; i <= 32; i++) edge.push(evalC(c, i / 32));
  }
  const pts = edge.filter((p, i) => i === 0 || dist(p, edge[i - 1]) > 1e-6);
  if (pts.length < 2) return null;
  const poly = flattenOutline(o, 0.01);
  // normals, oriented into the piece
  const tang = pts.map((_, i) => norm(sub(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)])));
  const mid = Math.floor(pts.length / 2);
  let side = 1;
  const nrm = (t: Vec) => ({ x: -t.y * side, y: t.x * side });
  if (!inside(poly, add(pts[mid], mul(nrm(tang[mid]), 0.05)))) side = -1;
  const d = Math.max(0.01, s.fromEdge);
  let line = pts.map((p, i) => add(p, mul(nrm(tang[i]), d)));
  // extend both ends so the line crosses the top and bottom edges, then keep the part inside the piece
  const ext = 50;
  const t0 = norm(sub(line[0], line[1])),
    t1 = norm(sub(line[line.length - 1], line[line.length - 2]));
  line = [add(line[0], mul(t0, ext)), ...line, add(line[line.length - 1], mul(t1, ext))];
  // resample finely
  const fine: Vec[] = [line[0]];
  for (let i = 1; i < line.length; i++) {
    const n = Math.max(1, Math.ceil(dist(line[i - 1], line[i]) / 0.05));
    for (let k = 1; k <= n; k++) fine.push(lerp(line[i - 1], line[i], k / n));
  }
  // start from the sample closest to the middle of the edge
  const pm = add(pts[mid], mul(nrm(tang[mid]), d));
  let im = 0;
  fine.forEach((p, i) => {
    if (dist(p, pm) < dist(fine[im], pm)) im = i;
  });
  if (!inside(poly, fine[im])) {
    warnings.push('Eyelets: the distance from the centre back edge is wider than the piece.');
    return { centers: [], pitch: 0, top: 0, bottom: 0, length: 0, holeR: s.hole / 2, outerR: s.hole / 2 + s.rim, path: [], warnings };
  }
  const boundary = (a: Vec, b: Vec) => {
    // a inside, b outside
    let lo = 0,
      hi = 1;
    for (let k = 0; k < 30; k++) {
      const m = (lo + hi) / 2;
      if (inside(poly, lerp(a, b, m))) lo = m;
      else hi = m;
    }
    return lerp(a, b, lo);
  };
  let i0 = im,
    i1 = im;
  while (i0 > 0 && inside(poly, fine[i0 - 1])) i0--;
  while (i1 < fine.length - 1 && inside(poly, fine[i1 + 1])) i1++;
  const path = [i0 > 0 ? boundary(fine[i0], fine[i0 - 1]) : fine[i0], ...fine.slice(i0, i1 + 1), i1 < fine.length - 1 ? boundary(fine[i1], fine[i1 + 1]) : fine[i1]];
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + dist(path[i - 1], path[i]));
  const L = cum[cum.length - 1];
  const at = (u: number) => {
    let k = 1;
    while (k < cum.length - 1 && cum[k] < u) k++;
    const seg = cum[k] - cum[k - 1] || 1;
    return lerp(path[k - 1], path[k], Math.min(1, Math.max(0, (u - cum[k - 1]) / seg)));
  };

  const holeR = Math.max(0, s.hole / 2),
    outerR = holeR + Math.max(0, s.rim);
  const e = Math.max(0, s.endMargin);
  const avail = L - 2 * e;
  let n: number, pitch: number, top: number;
  if (avail < 0) {
    warnings.push(`Eyelets: the piece is only ${L.toFixed(1)} cm long at the eyelet line, less than twice the end distance.`);
    n = 1;
    pitch = 0;
    top = L / 2;
  } else if (s.mode === 'spacing') {
    const sp = Math.max(0.1, s.spacing);
    n = Math.floor(avail / sp + 1e-9) + 1;
    pitch = n > 1 ? sp : 0;
    top = (L - (n - 1) * pitch) / 2;
  } else {
    n = Math.max(1, Math.round(s.count));
    pitch = n > 1 ? avail / (n - 1) : 0;
    top = n > 1 ? e : L / 2;
  }
  const centers = Array.from({ length: n }, (_, k) => at(top + k * pitch));
  const bottom = L - top - (n - 1) * pitch;
  if (n > 1 && pitch < 2 * outerR) warnings.push(`Eyelets overlap: ${(pitch * 10).toFixed(1)} mm apart but ${(outerR * 20).toFixed(1)} mm wide. Use fewer eyelets.`);
  else if (n > 1 && pitch < 2 * outerR + 0.3) warnings.push(`Eyelets are very close: only ${((pitch - 2 * outerR) * 10).toFixed(1)} mm between their rims.`);
  if (d < outerR + 0.1) warnings.push(`Eyelets: the rim reaches within ${((d - outerR) * 10).toFixed(1)} mm of the centre back edge.`);
  if (Math.min(top, bottom) < outerR + 0.1) warnings.push('Eyelets: the first or last eyelet rim touches the top or bottom edge.');
  return { centers, pitch, top, bottom, length: L, holeR, outerR, path, warnings };
}
