import type { Vec } from '../engine/geom';
import type { LaidPiece } from './layout';

/** Axis-aligned rectangle in a piece's rotated frame (cm). */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A join between two parts of a piece that had to be split over several pages. */
export interface Join {
  /** the join line, in the piece's rotated frame */
  a: Vec;
  b: Vec;
  /** number shown at the join ("join 1") */
  no: number;
  /** side of the line on which this part continues past the join as overlap ('none' = part ends at the line) */
  overlapRect?: Rect;
  /** the other part */
  other: number;
}

/** One printable item: a whole piece, or one part of a piece that is too large for a page. */
export interface PrintItem {
  piece: LaidPiece;
  /** rotation (radians) applied to the piece before anything else */
  angle: number;
  /** region of the rotated piece shown by this item */
  clip: Rect;
  part?: { index: number; count: number };
  joins: Join[];
  w: number;
  h: number;
}

export interface Placement {
  item: PrintItem;
  /** top-left corner of the item on the page's printable area (cm) */
  x: number;
  y: number;
  /** item turned a further 90° to fit */
  turned: boolean;
}

export const rotate = (p: Vec, a: number): Vec => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) });

function frame(pts: Vec[], a: number): Rect {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const p of pts) {
    const q = rotate(p, a);
    x0 = Math.min(x0, q.x);
    y0 = Math.min(y0, q.y);
    x1 = Math.max(x1, q.x);
    y1 = Math.max(y1, q.y);
  }
  return { x0, y0, x1, y1 };
}

const DEG = Math.PI / 180;
/** how far an angle (degrees) is from the nearest multiple of 90° */
const offAxis = (d: number) => Math.min(d % 90, 90 - (d % 90));

/**
 * Split the pieces into printable items. A piece that fits a page (turned if needed, at any angle) stays whole;
 * only a piece that cannot fit at any angle is cut into as few parts as possible.
 */
export function makeItems(pieces: LaidPiece[], W: number, H: number, overlap = 1, split: 'even' | 'fill' = 'even'): PrintItem[] {
  const items: PrintItem[] = [];
  for (const piece of pieces) {
    const pts = piece.cut;
    // 1) whole: prefer an upright / sideways piece, then the smallest tilt that fits
    let whole: { d: number; r: Rect } | null = null;
    for (let d = 0; d < 180; d++) {
      const r = frame(pts, d * DEG);
      const w = r.x1 - r.x0,
        h = r.y1 - r.y0;
      const fits = (w <= W && h <= H) || (w <= H && h <= W);
      if (!fits) continue;
      if (!whole || offAxis(d) < offAxis(whole.d)) whole = { d, r };
      if (offAxis(d) === 0) break;
    }
    if (whole) {
      items.push({ piece, angle: whole.d * DEG, clip: whole.r, joins: [], w: whole.r.x1 - whole.r.x0, h: whole.r.y1 - whole.r.y0 });
      continue;
    }
    // 2) split: the angle needing the fewest parts (ties: closest to upright / sideways)
    let best: { d: number; r: Rect; cols: number; rows: number } | null = null;
    for (let d = 0; d < 180; d++) {
      const r = frame(pts, d * DEG);
      const w = r.x1 - r.x0,
        h = r.y1 - r.y0;
      const n = (len: number, page: number) => (len <= page ? 1 : Math.ceil((len - overlap) / (page - overlap)));
      // parts as tall as the page; the long side of the piece runs along the long side of the page
      const cols = n(w, W),
        rows = n(h, H);
      const cnt = cols * rows;
      const bcnt = best ? best.cols * best.rows : Infinity;
      if (cnt < bcnt || (cnt === bcnt && offAxis(d) < offAxis(best!.d))) best = { d, r, cols, rows };
    }
    const { d, r, cols, rows } = best!;
    // cut positions: 'even' spreads them so the parts are of similar size; 'fill' makes every part but the last
    // as large as the page, leaving a small last part that packs well with other pieces
    const cuts = (a: number, b: number, k: number, page: number) =>
      Array.from({ length: k + 1 }, (_, i) => (i === k ? b : split === 'even' ? a + ((b - a) * i) / k : a + i * (page - overlap)));
    const xs = cuts(r.x0, r.x1, cols, W),
      ys = cuts(r.y0, r.y1, rows, H);
    const count = cols * rows;
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < cols; j++) {
        const index = i * cols + j;
        const clip: Rect = {
          x0: xs[j],
          y0: ys[i],
          x1: j < cols - 1 ? xs[j + 1] + overlap : xs[j + 1],
          y1: i < rows - 1 ? ys[i + 1] + overlap : ys[i + 1],
        };
        const joins: Join[] = [];
        // join below / right: this part carries the overlap strip
        if (i < rows - 1)
          joins.push({
            a: { x: clip.x0, y: ys[i + 1] },
            b: { x: clip.x1, y: ys[i + 1] },
            no: 0,
            other: index + cols,
            overlapRect: { x0: clip.x0, y0: ys[i + 1], x1: clip.x1, y1: clip.y1 },
          });
        if (j < cols - 1)
          joins.push({
            a: { x: xs[j + 1], y: clip.y0 },
            b: { x: xs[j + 1], y: clip.y1 },
            no: 0,
            other: index + 1,
            overlapRect: { x0: xs[j + 1], y0: clip.y0, x1: clip.x1, y1: clip.y1 },
          });
        // join above / left: this part starts at the line
        if (i > 0) joins.push({ a: { x: clip.x0, y: ys[i] }, b: { x: clip.x1, y: ys[i] }, no: 0, other: index - cols });
        if (j > 0) joins.push({ a: { x: xs[j], y: clip.y0 }, b: { x: xs[j], y: clip.y1 }, no: 0, other: index - 1 });
        items.push({ piece, angle: d * DEG, clip, part: { index, count }, joins, w: clip.x1 - clip.x0, h: clip.y1 - clip.y0 });
      }
    // number the joins: one number per pair of parts
    const partItems = items.slice(-count);
    let no = 0;
    const key = (a: number, b: number) => `${Math.min(a, b)}-${Math.max(a, b)}`;
    const nums = new Map<string, number>();
    partItems.forEach((it) =>
      it.joins.forEach((jn) => {
        const k = key(it.part!.index, jn.other);
        if (!nums.has(k)) nums.set(k, ++no);
        jn.no = nums.get(k)!;
      }),
    );
  }
  return items;
}

interface Free {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Heuristic = 'shortSide' | 'longSide' | 'area' | 'bottomLeft';
type Order = 'area' | 'longSide' | 'height';

/**
 * MaxRects bin packing: places items on as few pages as possible, turning them 90° when that fits better.
 * Several placement rules and orders are tried; the result with the fewest pages (then the fullest first pages) wins.
 */
export function packPages(items: PrintItem[], W: number, H: number, gap = 0.6): Placement[][] {
  let best: Placement[][] | null = null;
  let bestKey = Infinity;
  for (const h of ['shortSide', 'longSide', 'area', 'bottomLeft'] as Heuristic[])
    for (const o of ['area', 'longSide', 'height'] as Order[]) {
      const res = packWith(items, W, H, gap, h, o);
      // fewer pages first; then prefer the last page as empty as possible (more room left over)
      const last = res[res.length - 1] ?? [];
      const key = res.length * 1e6 + last.reduce((t, pl) => t + pl.item.w * pl.item.h, 0);
      if (key < bestKey) {
        bestKey = key;
        best = res;
      }
    }
  return best ?? [];
}

function packWith(items: PrintItem[], W: number, H: number, gap: number, heur: Heuristic, ord: Order): Placement[][] {
  const pages: { free: Free[]; placed: Placement[] }[] = [];
  const k = (it: PrintItem) => (ord === 'area' ? it.w * it.h : ord === 'longSide' ? Math.max(it.w, it.h) : it.h);
  const order = items.slice().sort((a, b) => k(b) - k(a) || b.w * b.h - a.w * a.h);
  const BW = W + gap,
    BH = H + gap;
  const newPage = () => {
    const p = { free: [{ x: 0, y: 0, w: BW, h: BH }], placed: [] as Placement[] };
    pages.push(p);
    return p;
  };
  for (const it of order) {
    let best: { page: (typeof pages)[number]; f: Free; turned: boolean; score: number; score2: number } | null = null;
    const tryPage = (page: (typeof pages)[number]) => {
      for (const f of page.free)
        for (const turned of [false, true]) {
          const w = (turned ? it.h : it.w) + gap,
            h = (turned ? it.w : it.h) + gap;
          if (w > f.w + 1e-9 || h > f.h + 1e-9) continue;
          const ss = Math.min(f.w - w, f.h - h),
            ls = Math.max(f.w - w, f.h - h);
          const fit = heur === 'shortSide' ? ss : heur === 'longSide' ? ls : heur === 'area' ? f.w * f.h - w * h : f.y + h + f.x * 1e-3;
          // prefer earlier pages, then the placement rule, prefer not turning
          const score = pages.indexOf(page) * 1e6 + fit + (turned ? 0.001 : 0);
          if (!best || score < best.score || (score === best.score && ls < best.score2)) best = { page, f, turned, score, score2: ls };
        }
    };
    pages.forEach(tryPage);
    if (!best) tryPage(newPage());
    if (!best) throw new Error('item larger than the page');
    const b = best as { page: (typeof pages)[number]; f: Free; turned: boolean };
    const w = (b.turned ? it.h : it.w) + gap,
      h = (b.turned ? it.w : it.h) + gap;
    const used: Free = { x: b.f.x, y: b.f.y, w, h };
    b.page.placed.push({ item: it, x: used.x, y: used.y, turned: b.turned });
    // split every free rectangle that overlaps the used one
    const next: Free[] = [];
    for (const f of b.page.free) {
      if (used.x >= f.x + f.w || used.x + used.w <= f.x || used.y >= f.y + f.h || used.y + used.h <= f.y) {
        next.push(f);
        continue;
      }
      if (used.x > f.x) next.push({ x: f.x, y: f.y, w: used.x - f.x, h: f.h });
      if (used.x + used.w < f.x + f.w) next.push({ x: used.x + used.w, y: f.y, w: f.x + f.w - used.x - used.w, h: f.h });
      if (used.y > f.y) next.push({ x: f.x, y: f.y, w: f.w, h: used.y - f.y });
      if (used.y + used.h < f.y + f.h) next.push({ x: f.x, y: used.y + used.h, w: f.w, h: f.y + f.h - used.y - used.h });
    }
    // drop free rectangles contained in others
    b.page.free = next.filter(
      (f, i) => !next.some((g, j) => j !== i && f.x >= g.x && f.y >= g.y && f.x + f.w <= g.x + g.w && f.y + f.h <= g.y + g.h && (j < i || f.w !== g.w || f.h !== g.h || f.x !== g.x || f.y !== g.y)),
    );
  }
  // pages in reading order: pieces sorted top-left first
  return pages.map((p) => p.placed.sort((a, b) => a.y - b.y || a.x - b.x));
}

/** Map from a piece's own coordinates (cm) to page printable-area coordinates (cm) for a placement. */
export function placementTransform(pl: Placement): (p: Vec) => Vec {
  const { item, x, y, turned } = pl;
  const { clip, angle } = item;
  return (p: Vec) => {
    const q = rotate(p, angle);
    const u = q.x - clip.x0,
      v = q.y - clip.y0;
    // turned 90° clockwise: (u, v) → (h - v, u)
    return turned ? { x: x + (item.h - v), y: y + u } : { x: x + u, y: y + v };
  };
}

/** Map a point given in the item's rotated frame (like clip / join coordinates) to the page. */
export function frameTransform(pl: Placement): (p: Vec) => Vec {
  const T = placementTransform(pl);
  return (q: Vec) => T(rotate(q, -pl.item.angle));
}

/** Pack the pieces on as few pages as possible; of two ways to split oversize pieces, the one using fewer pages wins. */
export function paginate(pieces: LaidPiece[], W: number, H: number, overlap = 1, gap = 0.6) {
  const even = packPages(makeItems(pieces, W, H, overlap, 'even'), W, H, gap);
  const fill = packPages(makeItems(pieces, W, H, overlap, 'fill'), W, H, gap);
  return fill.length < even.length ? fill : even;
}
