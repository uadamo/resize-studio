import type { SolveResult } from '../engine/solve';
import { bbox, cubicBetween, rimRanges, seamsOf } from '../engine/outline';
import { evalC, type Vec } from '../engine/geom';
import { inside } from '../engine/eyelets';
import { cutLine } from './seamAllowance';
import { rangePolyline } from './layout';
import { DEFAULT_EXPORT, type Anchor, type ExportOpts, type LineKey } from '../model/types';

/** Everything drawn for one printable piece, in the piece's own coordinates (cm). */
export interface PieceGeo {
  id: string;
  name: string;
  note: string;
  seam: Vec[]; // seam line
  cut: Vec[]; // cutting line
  lines: { key: LineKey; a: Vec; b: Vec; ghost: boolean }[];
  marks: Vec[][]; // cup line / rim
  eyelets: { c: Vec; r: number; R: number }[];
  label: Vec;
  /** grainline (double-headed arrow) */
  grain: [Vec, Vec];
  /** "place on fold" bracket (polyline from the fold edge, inward, along, back to the edge) and the fold edge itself */
  fold?: { bracket: Vec[]; edge: [Vec, Vec] };
  /** notch marks, each a short segment */
  notches: [Vec, Vec][];
}

const idsPolyline = (o: Anchor[], ids: string[], k = 16): Vec[] => {
  const pts: Vec[] = [];
  for (let i = 0; i < ids.length - 1; i++) {
    const c = cubicBetween(o, ids[i], ids[i + 1]);
    for (let j = i ? 1 : 0; j <= k; j++) pts.push(evalC(c, j / k));
  }
  return pts;
};

const sub = (a: Vec, b: Vec) => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec, b: Vec) => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec, s: number) => ({ x: a.x * s, y: a.y * s });
const unit = (a: Vec) => {
  const l = Math.hypot(a.x, a.y) || 1;
  return { x: a.x / l, y: a.y / l };
};

/** unit normal of a polyline at its point closest to p, pointing out of polygon `poly` */
function outwardNormal(pl: Vec[], p: Vec, poly: Vec[]): Vec {
  let best = 0,
    bd = Infinity;
  for (let i = 0; i < pl.length - 1; i++) {
    const a = pl[i],
      b = pl[i + 1];
    const ab = sub(b, a);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / (ab.x * ab.x + ab.y * ab.y || 1)));
    const q = add(a, mul(ab, t));
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  const t = unit(sub(pl[best + 1], pl[best]));
  const n = { x: -t.y, y: t.x };
  return inside(poly, add(p, mul(n, 0.05))) ? mul(n, -1) : n;
}

export function grainLine(o: Anchor[], deg: number, frac: number): [Vec, Vec] {
  const b = bbox(o);
  const c = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  const th = (deg * Math.PI) / 180;
  const d = { x: -Math.sin(th), y: Math.cos(th) };
  const L = frac * (b.maxY - b.minY);
  return [add(c, mul(d, -L / 2)), add(c, mul(d, L / 2))];
}

export function pieceGeometry(r: SolveResult, opts0: ExportOpts | undefined, lacingGap = 0): PieceGeo[] {
  const opts = { ...DEFAULT_EXPORT, ...opts0 };
  const sa = Math.max(0, opts.sa);
  const saEdge = Math.max(0, opts.saEdges ?? sa);
  const saCB = Math.max(0, opts.saCB ?? sa);
  const out: PieceGeo[] = [];
  const n = r.corset.length;
  r.corset.forEach((c, i) => {
    const o = c.out;
    const s = seamsOf(o, c.corners);
    const fold = i === 0 && !!c.piece.cutOnFold;
    const left = idsPolyline(o, s.left),
      right = idsPolyline(o, s.right),
      top = idsPolyline(o, s.top),
      bottom = idsPolyline(o, s.bottom);
    // around the outline: top (tl→tr), right (tr→br), bottom (br→bl), left (bl→tl)
    const edges = [
      { pts: top, sa: saEdge },
      { pts: right, sa: i === n - 1 ? saCB : sa },
      { pts: bottom.slice().reverse(), sa: saEdge },
      { pts: left.slice().reverse(), sa: fold ? 0 : sa },
    ];
    const seam = [...top.slice(0, -1), ...right.slice(0, -1), ...edges[2].pts.slice(0, -1), ...edges[3].pts.slice(0, -1)];
    const cut = cutLine(seam, edges);
    const e = r.eyelets?.pieceId === c.piece.id ? r.eyelets : undefined;
    const b = bbox(o);
    // notches where the reference lines cross the seams, from the cutting line 6 mm in (or into the piece if no allowance)
    const notches: [Vec, Vec][] = [];
    if (opts.notches)
      for (const l of c.lines)
        for (const [pt, ghost, pl, edgeSa, skip] of [
          [l.L, l.ghostL, left, edges[3].sa, fold],
          [l.R, l.ghostR, right, edges[1].sa, false],
        ] as [Vec, boolean, Vec[], number, boolean][]) {
          if (ghost || skip) continue;
          const nv = outwardNormal(pl, pt, seam);
          notches.push(edgeSa > 0 ? [add(pt, mul(nv, edgeSa)), add(pt, mul(nv, Math.max(0, edgeSa - 0.6)))] : [pt, add(pt, mul(nv, -0.5))]);
        }
    let foldGeo: PieceGeo['fold'];
    if (fold) {
      const A = left[0],
        B = left[left.length - 1];
      const along = sub(B, A);
      const p1 = add(A, mul(along, 0.2)),
        p2 = add(A, mul(along, 0.8));
      let nv = unit({ x: -along.y, y: along.x });
      if (!inside(seam, add(p1, mul(nv, 0.5)))) nv = mul(nv, -1);
      foldGeo = { bracket: [p1, add(p1, mul(nv, 1.5)), add(p2, mul(nv, 1.5)), p2], edge: [A, B] };
    }
    const cutNote = fold ? 'Cut 1 on the fold' : 'Cut 2 (mirror)';
    out.push({
      id: c.piece.id,
      name: c.piece.name,
      note: e ? `${cutNote} · ${e.centers.length} eyelets, ${e.pitch.toFixed(2)} cm apart` : cutNote,
      seam,
      cut,
      lines: c.lines.map((l) => ({ key: l.key, a: l.L, b: l.R, ghost: l.ghostL || l.ghostR })),
      marks: c.cupLine ? [rangePolyline(o, c.cupLine.from, c.cupLine.to)] : [],
      eyelets: e ? e.centers.map((p) => ({ c: p, r: e.holeR, R: e.outerR })) : [],
      label: { x: (b.minX + b.maxX) / 2, y: b.minY + (b.maxY - b.minY) * 0.42 },
      grain: grainLine(o, c.piece.grain ?? 0, 0.55),
      fold: foldGeo,
      notches,
    });
  });
  for (const c of r.cups) {
    const o = c.out;
    const b = bbox(o);
    const seam = idsPolyline(o, [...o.map((a) => a.id), o[0].id], 12);
    seam.pop();
    out.push({
      id: c.piece.id,
      name: c.piece.name,
      note: 'Cut 2 (mirror)',
      seam,
      cut: cutLine(seam, [{ pts: [...seam, seam[0]], sa }]),
      lines: [],
      marks: rimRanges(c.piece).map((rr) => rangePolyline(o, rr.from, rr.to, rr.back)),
      eyelets: [],
      label: { x: (b.minX + b.maxX) / 2, y: b.minY + (b.maxY - b.minY) * 0.42 },
      grain: grainLine(o, c.piece.grain ?? 0, 0.5),
      notches: [],
    });
  }
  // modesty panel: behind the lacing, as long as the centre back and wider than the gap by 4 cm on each side
  const cb = r.corset[n - 1];
  if (opts.modesty && cb) {
    const s = seamsOf(cb.out, cb.corners);
    const pl = idsPolyline(cb.out, s.right);
    let len = 0;
    for (let i = 1; i < pl.length; i++) len += Math.hypot(pl[i].x - pl[i - 1].x, pl[i].y - pl[i - 1].y);
    const w = lacingGap + 8;
    const rect = [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: len },
      { x: 0, y: len },
    ];
    const ring = [...rect, rect[0]];
    out.push({
      id: 'modesty',
      name: 'Modesty panel',
      note: `Cut 1 (+1 lining) · ${w.toFixed(1)} × ${len.toFixed(1)} cm`,
      seam: rect,
      cut: cutLine(rect, [
        { pts: [ring[0], ring[1]], sa: saEdge },
        { pts: [ring[1], ring[2]], sa },
        { pts: [ring[2], ring[3]], sa: saEdge },
        { pts: [ring[3], ring[4]], sa },
      ]),
      lines: [],
      marks: [],
      eyelets: [],
      label: { x: w / 2, y: len * 0.42 },
      grain: [
        { x: w / 2, y: len * 0.15 },
        { x: w / 2, y: len * 0.85 },
      ],
      notches: [],
    });
  }
  return out;
}

/** Arrow head at `to`, pointing away from `from`: a polyline [wing, tip, wing]. */
export function arrowHead(from: Vec, to: Vec, size = 0.6): Vec[] {
  const d = unit(sub(to, from));
  const nrm = { x: -d.y, y: d.x };
  const base = sub(to, mul(d, size));
  return [add(base, mul(nrm, size * 0.45)), to, sub(base, mul(nrm, size * 0.45))];
}

/** Polylines drawing a piece's grainline (double-headed arrow) and fold bracket. */
export function markPolylines(g: PieceGeo): Vec[][] {
  const [a, b] = g.grain;
  const out: Vec[][] = [[a, b], arrowHead(b, a), arrowHead(a, b)];
  if (g.fold) {
    const br = g.fold.bracket;
    out.push(br, arrowHead(br[1], br[0], 0.5), arrowHead(br[2], br[3], 0.5));
  }
  return out;
}
