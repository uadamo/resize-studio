import type { Anchor, LineKey, Measurements, Piece, Project } from './types';
import { newId, rangeLength } from '../engine/outline';
import type { Vec } from '../engine/geom';

export function defaultMeasurements(nPieces = 6): Measurements {
  const mi = () => ({ target: null, ease: 0 });
  return {
    circ: { underbust: mi(), waist: mi(), upperHip: mi(), hip: mi() },
    vert: { waistToUnderbust: mi(), waistToUpperHip: mi(), waistToHip: mi() },
    bodyBust: null,
    bodyUnderbust: null,
    apexSpan: null,
    neckToBust: null,
    upperHipOffset: 8,
    seamWeights: new Array(Math.max(0, nPieces - 1)).fill(1),
    cupMode: 'cupDrives',
    cupOriginal: { band: 70, cup: 2 },
    sizeSystem: 'EU',
    smoothGradedStraights: false,
    trueSeams: true,
  };
}

export function emptyProject(): Project {
  return {
    version: 1,
    name: 'New corset',
    pieces: [],
    cupPieces: [],
    enabledLines: { underbust: true, waist: true, upperHip: true, hip: true },
    m: defaultMeasurements(0),
  };
}

/** Default reference line positions for a new piece, from its bounding box. */
export function defaultLines(o: Anchor[], upperHipOffset: number): Piece['lines'] {
  if (!o.length) return {};
  const ys = o.map((a) => a.y);
  const top = Math.min(...ys),
    bot = Math.max(...ys);
  const h = bot - top;
  const waist = top + h * 0.5;
  const L = (y: number) => ({ yL: y, yR: y });
  return {
    underbust: L(top + h * 0.2),
    waist: L(waist),
    upperHip: L(waist + upperHipOffset),
    hip: L(Math.min(bot - 0.5, waist + upperHipOffset * 2)),
  };
}

// ---------------------------------------------------------------------------------------------
// Demo pattern: an overbust corset with cup bed, 6 pieces per half, plus a 2-piece cup.

/** Catmull-Rom through points → smooth anchors (handles 1/6 of neighbour chord). */
function smoothRun(pts: Vec[], ids: string[], cornerEnds = true): Anchor[] {
  return pts.map((p, i) => {
    const prev = pts[i - 1] ?? p,
      next = pts[i + 1] ?? p;
    const t = { x: (next.x - prev.x) / 6, y: (next.y - prev.y) / 6 };
    const isEnd = i === 0 || i === pts.length - 1;
    return {
      id: ids[i],
      x: p.x,
      y: p.y,
      hin: isEnd && cornerEnds ? { x: 0, y: 0 } : { x: -t.x, y: -t.y },
      hout: isEnd && cornerEnds ? { x: 0, y: 0 } : t,
      smooth: !(isEnd && cornerEnds),
    };
  });
}

interface DemoSpec {
  name: string;
  topL: number;
  topR: number;
  botL: number;
  botR: number;
  wWaist: number;
  addUb: number;
  addHip: number;
  cf?: boolean;
  topMid?: Vec[]; // interior points of the top edge (relative x 0..1, absolute y)
  cupFromMidIdx?: number; // cup line ends at this top-mid index (else at TR)
  cupLine?: 'all' | 'toMid' | 'none';
}

function width(spec: DemoSpec, y: number) {
  // y<0 above waist; quadratic flare toward underbust (y=-13) and hip (y=+18)
  return spec.wWaist + (y < 0 ? (spec.addUb * y * y) / 169 : (spec.addHip * y * y) / 324);
}

function demoPiece(spec: DemoSpec): Piece {
  const xL = (y: number) => (spec.cf ? 0 : -width(spec, y) / 2);
  const xR = (y: number) => (spec.cf ? width(spec, y) : width(spec, y) / 2);
  const seamYs = (top: number, bot: number) => {
    const ys = [top];
    for (const y of [-13, -6, 0, 8, 14]) if (y > top + 1.5 && y < bot - 1.5) ys.push(y);
    ys.push(bot);
    return ys;
  };
  const id = newId('p');
  const tl = 'tl',
    tr = 'tr',
    br = 'br',
    bl = 'bl';
  // top edge TL → TR
  const topPts: Vec[] = [{ x: xL(spec.topL), y: spec.topL }];
  const mids = spec.topMid ?? [];
  const wTop = (yy: number) => xR(yy) - xL(yy);
  for (const m of mids) {
    const yy = m.y;
    topPts.push({ x: xL(yy) + m.x * wTop(yy), y: yy });
  }
  topPts.push({ x: xR(spec.topR), y: spec.topR });
  const topIds = [tl, ...mids.map((_, i) => `top${i}`), tr];
  const top = smoothRun(topPts, topIds);
  // right seam TR → BR
  const rys = seamYs(spec.topR, spec.botR);
  const right = smoothRun(
    rys.map((y) => ({ x: xR(y), y })),
    [tr, ...rys.slice(1, -1).map((_, i) => `r${i}`), br],
  );
  // bottom BR → BL (slight curve)
  const bot = smoothRun(
    [
      { x: xR(spec.botR), y: spec.botR },
      { x: (xR(spec.botR) + xL(spec.botL)) / 2, y: (spec.botR + spec.botL) / 2 + 0.4 },
      { x: xL(spec.botL), y: spec.botL },
    ],
    [br, 'b0', bl],
  );
  // left seam BL → TL
  const lys = seamYs(spec.topL, spec.botL).reverse();
  let left: Anchor[];
  if (spec.cf) {
    left = [
      { id: bl, x: 0, y: spec.botL, hin: { x: 0, y: 0 }, hout: { x: 0, y: 0 }, smooth: false },
      { id: tl, x: 0, y: spec.topL, hin: { x: 0, y: 0 }, hout: { x: 0, y: 0 }, smooth: false },
    ];
  } else {
    left = smoothRun(
      lys.map((y) => ({ x: xL(y), y })),
      [bl, ...lys.slice(1, -1).map((_, i) => `l${i}`), tl],
    );
  }
  // merge runs: corners keep the in/out handles from adjacent runs
  const merge = (runs: Anchor[][]) => {
    const out: Anchor[] = [];
    for (const run of runs) {
      for (let i = 0; i < run.length; i++) {
        const a = run[i];
        const ex = out.find((o) => o.id === a.id);
        if (ex) {
          ex.hout = a.hout;
          continue;
        }
        out.push({ ...a });
      }
    }
    return out;
  };
  const outline = merge([top, right, bot, left]);
  // make every anchor id unique to this piece
  const map = new Map(outline.map((a) => [a.id, `${id}_${a.id}`]));
  outline.forEach((a) => (a.id = map.get(a.id)!));
  const g = (s: string) => map.get(s)!;
  const lines: Piece['lines'] = {
    underbust: { yL: -13, yR: -13 },
    waist: { yL: 0, yR: 0 },
    upperHip: { yL: 8, yR: 8 },
    hip: { yL: 18, yR: 18 },
  };
  let cupLine: Piece['cupLine'];
  if (spec.cupLine === 'all') cupLine = { from: g(tl), to: g(tr) };
  if (spec.cupLine === 'toMid') cupLine = { from: g(tl), to: g(`top${spec.cupFromMidIdx ?? 0}`) };
  return {
    id,
    name: spec.name,
    outline,
    corners: { tl: g(tl), tr: g(tr), bl: g(bl), br: g(br) },
    lines,
    cupLine,
  };
}

function demoCup(name: string, side: 'inner' | 'outer'): Piece {
  // A petal-shaped cup half; rim along the bottom-curved edge.
  const id = newId('c');
  const s = side === 'inner' ? 1 : -1;
  const raw: Anchor[] = [
    { id: 'apex', x: 0, y: -12, hin: { x: 0, y: 0 }, hout: { x: 0, y: 0 }, smooth: false },
    { id: 'top', x: 3.5 * s, y: -11, hin: { x: -1.2 * s, y: -0.4 }, hout: { x: 1.4 * s, y: 0.5 }, smooth: true },
    { id: 'rimA', x: 7.5 * s, y: -7.5, hin: { x: -0.8 * s, y: -1.4 }, hout: { x: 0, y: 0 }, smooth: false },
    { id: 'rimM', x: 6.2 * s, y: -1.5, hin: { x: 1.2 * s, y: -2.2 }, hout: { x: -1.2 * s, y: 2.2 }, smooth: true },
    { id: 'rimB', x: 0.5 * s, y: 0, hin: { x: 2.4 * s, y: 0.3 }, hout: { x: 0, y: 0 }, smooth: false },
    { id: 'seamM', x: 0.3 * s, y: -6, hin: { x: 0.1 * s, y: 2 }, hout: { x: -0.1 * s, y: -2 }, smooth: true },
  ];
  let outline = raw;
  if (side === 'outer') outline = raw.slice(); // mirrored copy keeps order (winding flips, fine)
  const map = new Map(outline.map((a) => [a.id, `${id}_${a.id}`]));
  outline = outline.map((a) => ({ ...a, id: map.get(a.id)! }));
  const g = (k: string) => map.get(k)!;
  return {
    id,
    name,
    outline,
    lines: {},
    rim: { from: g('rimA'), to: g('rimB') },
    cupSeams: [{ label: 'centre seam', range: { from: g('rimB'), to: g('apex') } }],
  };
}

export function demoProject(): Project {
  const specs: DemoSpec[] = [
    { name: 'CF', cf: true, topL: -18, topR: -15, botL: 20, botR: 19.5, wWaist: 5.4, addUb: 1, addHip: 1.6, topMid: [{ x: 0.55, y: -15.6 }], cupLine: 'all' },
    { name: 'Front', topL: -15, topR: -16, botL: 19.5, botR: 19, wWaist: 5.4, addUb: 1.2, addHip: 2, topMid: [{ x: 0.5, y: -13.4 }], cupLine: 'all' },
    { name: 'Side front', topL: -16, topR: -22, botL: 19, botR: 18, wWaist: 5.6, addUb: 1.3, addHip: 2.6, topMid: [{ x: 0.45, y: -18.3 }], cupLine: 'toMid', cupFromMidIdx: 0 },
    { name: 'Side back', topL: -22, topR: -20, botL: 18, botR: 15, wWaist: 5.6, addUb: 1.1, addHip: 3 },
    { name: 'Back', topL: -20, topR: -15, botL: 15, botR: 14, wWaist: 5.5, addUb: 1, addHip: 2.6 },
    { name: 'CB', topL: -15, topR: -10, botL: 14, botR: 13.5, wWaist: 5.5, addUb: 0.8, addHip: 2 },
  ];
  const pieces = specs.map(demoPiece);
  const cupPieces = [demoCup('Cup inner', 'inner'), demoCup('Cup outer', 'outer')];
  // scale the demo cup so its rim equals the demo cup bed
  const bed = pieces.reduce((s, p) => s + rangeLength(p.outline, p.cupLine), 0);
  const rim = cupPieces.reduce((s, p) => s + rangeLength(p.outline, p.rim), 0);
  const k = bed / rim;
  for (const c of cupPieces)
    c.outline = c.outline.map((a) => ({
      ...a,
      x: a.x * k,
      y: a.y * k,
      hin: { x: a.hin.x * k, y: a.hin.y * k },
      hout: { x: a.hout.x * k, y: a.hout.y * k },
    }));
  const m = defaultMeasurements(pieces.length);
  m.circ.waist.target = 72;
  m.circ.underbust.target = 80;
  m.circ.upperHip.target = 84;
  m.circ.hip.target = 98;
  m.vert.waistToUnderbust.target = 14;
  m.vert.waistToHip.target = 19;
  m.bodyBust = 92;
  m.bodyUnderbust = 76;
  m.apexSpan = 18;
  m.neckToBust = 25;
  m.cupOriginal = { band: 70, cup: 2 };
  return {
    version: 1,
    name: 'Demo overbust corset',
    pieces,
    cupPieces,
    enabledLines: { underbust: true, waist: true, upperHip: true, hip: true } as Record<LineKey, boolean>,
    m,
  };
}
