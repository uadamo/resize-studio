import {
  LINE_KEYS,
  VERT_KEYS,
  VERT_LINE,
  type Anchor,
  type Corners,
  type CupSize,
  type LineKey,
  type Piece,
  type Project,
  type Range,
  type VertKey,
} from '../model/types';
import { add, dist, len, mul, norm, sub, dot, type Vec } from './geom';
import { deform, prepare, seamSectionLength, type DeformParams, type LineGeo, type Prepared } from './deform';
import { bbox, cubicBetween, forwardIds, indexOfId, rangeLength, rimLength, seamsOf, type Seams } from './outline';
import { cupScale, sizeFromBody, type BreastModel } from './sizing';
import { tangentC } from './geom';
import { applyCupEdits, applyCurveEdits } from './curveEdits';
import { layoutEyelets, type EyeletLayout } from './eyelets';
import { mirrorEdges, type Edge } from './seamMatch';
import { moveCupHeights } from './cupHeight';
import { DEFAULT_EYELETS } from '../model/types';
import { cupTopology } from '../model/cupTopology';

export interface PieceResult {
  piece: Piece;
  orig: Anchor[]; // refined original outline
  out: Anchor[];
  origLines: LineGeo[];
  lines: LineGeo[];
  seamsOrig: Seams;
  seams: Seams;
  corners: Corners;
  cupLine?: Range;
  /** the piece exactly as drawn: `orig` already has the cup line and underbust line moved to the target
   * waist-to-underbust height (so it shares its points with `out`); this is before that, for showing the original */
  drawn?: { outline: Anchor[]; lines: LineGeo[]; seams: Seams };
}

export interface CupPieceResult {
  piece: Piece;
  orig: Anchor[];
  out: Anchor[];
  /** the cup piece scaled by bra size alone (for comparison); same origin as `out` */
  trueSize?: Anchor[];
}

export interface LineReport {
  key: LineKey;
  original: number;
  target: number;
  achieved: number;
}
export interface VertReport {
  key: VertKey;
  original: number;
  target: number;
  achieved: number;
  factor: number;
}
export interface SeamSection {
  label: string;
  origA: number;
  origB: number;
  newA: number;
  newB: number;
}
export interface SeamReport {
  between: [string, string];
  sections: SeamSection[];
  totalA: number;
  totalB: number;
  origTotalA: number;
  origTotalB: number;
}
export interface CupReport {
  targetSize?: CupSize;
  originalSize: CupSize;
  bustDiff?: number;
  scale?: { rim: number; depth: number; m0: BreastModel; m1: BreastModel };
  bedOriginal: number;
  bedBeforeMatch: number;
  bedFinal: number;
  rimOriginal: number;
  rimFinal: number;
  targetLength: number;
  bedDepthFactor: number;
  cupSx: number;
  cupSy: number;
  /** rim length of the cup scaled by bra size alone */
  rimTrueSize?: number;
  /** common lines; `side` 0/1 are the two sides that are sewn together (their totals should match) */
  cupSeams: { label: string; lengths: { piece: string; orig: number; now: number; side: 0 | 1 }[] }[];
  apexSpanPattern?: number;
}

export interface SolveResult {
  corset: PieceResult[];
  cups: CupPieceResult[];
  lines: LineReport[];
  verts: VertReport[];
  seams: SeamReport[];
  cup?: CupReport;
  /** lacing eyelets on the centre back piece */
  eyelets?: EyeletLayout & { pieceId: string };
  warnings: string[];
}

const lineLen = (l: LineGeo) => dist(l.L, l.R);

/** Lacing gap at a line: the corset is made this much smaller than the body (plus ease) so the back stays open. */
export function gapAt(m: Project['m'], k: LineKey): number {
  const g = m.lacingGapAt?.[k] ?? m.lacingGap ?? 0;
  return Number.isFinite(g) ? Math.max(0, g) : 0;
}

export function solve(project: Project): SolveResult {
  const warnings: string[] = [];
  const { m } = project;
  const keys = LINE_KEYS.filter((k) => project.enabledLines[k] || k === 'waist');
  const pieces0 = project.pieces.filter((p) => p.outline.length >= 3);
  if (!pieces0.length) throw new Error('Add at least one corset piece with an outline.');
  const n = pieces0.length;

  // vertical factors measured at centre front, from the pattern's reference lines:
  //  - waist → underbust (cup start) moves the cup line and the underbust line only; piece heights above the
  //    waist stay as they are (see moveCupHeight)
  //  - waist → upper hip scales everything below the waist; the hip line and the bottom edge follow
  const lineY = (pc: Piece, k: LineKey) => (pc.lines[k] ? (pc.lines[k]!.yL + pc.lines[k]!.yR) / 2 : undefined);
  const vertOrig: Partial<Record<VertKey, number>> = {};
  {
    const yw = lineY(pieces0[0], 'waist');
    for (const vk of VERT_KEYS) {
      const y = lineY(pieces0[0], VERT_LINE[vk]);
      if (yw != null && y != null && keys.includes(VERT_LINE[vk])) vertOrig[vk] = Math.abs(y - yw);
    }
  }
  const offs = project.lineOffsets;
  const patUb = vertOrig.waistToUnderbust ?? Math.abs(offs?.underbust ?? 0);
  const patUh = vertOrig.waistToUpperHip ?? Math.abs(offs?.upperHip ?? 0);
  const factor = (inp: { target: number | null; ease: number }, o: number) =>
    inp.target != null && inp.target > 0 && o > 0.1 ? (inp.target + inp.ease) / o : 1;
  const cupF = factor(m.vert.waistToUnderbust, patUb);
  const v = { above: 1, below: factor(m.vert.waistToUpperHip, patUh) };
  const pieces = moveCupHeights(pieces0, cupF);
  const preps: Prepared[] = pieces.map((p, i) =>
    prepare(p, { keys, isFirst: i === 0, isLast: i === n - 1, smoothGradedStraights: m.smoothGradedStraights }),
  );
  // the pieces as drawn, when the cup height was moved (for showing the original pattern)
  const drawnOf = (i: number, moved: Prepared) => {
    if (pieces[i] === pieces0[i]) return { outline: moved.outline, lines: moved.lines, seams: moved.seams };
    try {
      const d = prepare(pieces0[i], { keys, isFirst: i === 0, isLast: i === n - 1, smoothGradedStraights: m.smoothGradedStraights });
      return { outline: d.outline, lines: d.lines, seams: d.seams };
    } catch {
      return { outline: moved.outline, lines: moved.lines, seams: moved.seams };
    }
  };
  const lineOf = (pr: { lines: LineGeo[] }, k: LineKey) => pr.lines.find((l) => l.key === k)!;

  // ---- original measurements
  const C0: Partial<Record<LineKey, number>> = {};
  const C1: Partial<Record<LineKey, number>> = {};
  for (const k of keys) {
    C0[k] = 2 * preps.reduce((s, p) => s + lineLen(lineOf(p, k)), 0);
    const inp = m.circ[k];
    C1[k] = inp.target != null && inp.target > 0 ? inp.target + inp.ease - gapAt(m, k) : C0[k]!;
  }

  // ---- distribution of additions over seams
  const weights = Array.from({ length: Math.max(0, n - 1) }, (_, s) => Math.max(0, m.seamWeights[s] ?? 1));
  const wsum = weights.reduce((a, b) => a + b, 0) || 1;
  const delta: Partial<Record<LineKey, number>> = {};
  for (const k of keys) delta[k] = C1[k]! - C0[k]!;
  const r: Record<string, number[]> = {};
  for (const k of keys) r[k] = new Array(Math.max(0, n - 1)).fill(0.5);

  const paramsFor = (i: number): DeformParams => {
    const addv: DeformParams['add'] = {};
    for (const k of keys) {
      const half = delta[k]! / 2;
      const seamAdd = (s: number) => (half * weights[s]) / wsum;
      let aL = 0,
        aR = 0;
      if (n === 1) aR = half;
      else {
        if (i > 0) aL = (1 - r[k][i - 1]) * seamAdd(i - 1);
        if (i < n - 1) aR = r[k][i] * seamAdd(i);
      }
      addv[k] = { aL, aR };
    }
    return { add: addv, v };
  };

  const deformAll = () => preps.map((p, i) => deform(p, paramsFor(i)));

  // ---- iterate to hit circumference targets exactly (slanted lines are not exactly linear)
  let defs = deformAll();
  for (let it = 0; it < 4; it++) {
    let maxErr = 0;
    for (const k of keys) {
      const c = 2 * defs.reduce((s, d) => s + lineLen(lineOf(d, k)), 0);
      delta[k]! += C1[k]! - c;
      maxErr = Math.max(maxErr, Math.abs(C1[k]! - c));
    }
    defs = deformAll();
    if (maxErr < 1e-4) break;
  }

  // ---- seam truing: choose how each seam's addition is split between its two pieces so that
  // the seam sections between reference lines come out equally long on both pieces.
  const sectionPairs = (s: number) => {
    const A = preps[s],
      B = preps[s + 1];
    const levels = keys
      .map((k) => ({ k, a: lineOf(A, k), b: lineOf(B, k) }))
      .filter((e) => e.a.idR && e.b.idL)
      .sort((x, y) => x.a.R.y - y.a.R.y);
    return levels;
  };
  // seams locked as mirror images on the pattern: split their additions evenly; they are re-mirrored below
  const locked = (s: number) => !!project.seamLocks?.includes(`${pieces[s].id}>${pieces[s + 1].id}`);
  if (m.trueSeams && n > 1) {
    for (let s = 0; s < n - 1; s++) {
      if (locked(s)) continue;
      const levels = sectionPairs(s);
      const wi = levels.findIndex((e) => e.k === 'waist');
      if (wi < 0 || levels.length < 2) continue;
      const mismatch = (lo: number, hi: number) => {
        const dA = deform(preps[s], paramsFor(s));
        const dB = deform(preps[s + 1], paramsFor(s + 1));
        const sA = seamsOf(dA.outline, preps[s].corners).right;
        const sB = seamsOf(dB.outline, preps[s + 1].corners).left;
        const la = seamSectionLength(dA.outline, sA, levels[lo].a.idR!, levels[hi].a.idR!) ?? 0;
        const lb = seamSectionLength(dB.outline, sB, levels[lo].b.idL!, levels[hi].b.idL!) ?? 0;
        return la - lb;
      };
      const order: [number, number][] = []; // [level to solve, neighbour toward waist]
      for (let j = wi - 1; j >= 0; j--) order.push([j, j + 1]);
      for (let j = wi + 1; j < levels.length; j++) order.push([j, j - 1]);
      for (let sweep = 0; sweep < 3; sweep++) {
        for (const [j, nb] of order) {
          const k = levels[j].k;
          if (Math.abs(delta[k]!) < 1e-6) continue;
          const lo = Math.min(j, nb),
            hi = Math.max(j, nb);
          const f = (val: number) => {
            r[k][s] = val;
            return mismatch(lo, hi);
          };
          let a = 0,
            b = 1;
          let fa = f(a),
            fb = f(b);
          if (fa * fb > 0) {
            r[k][s] = Math.abs(fa) < Math.abs(fb) ? 0 : 1;
            continue;
          }
          for (let it = 0; it < 30; it++) {
            const mid = (a + b) / 2;
            const fm = f(mid);
            if (fa * fm <= 0) {
              b = mid;
              fb = fm;
            } else {
              a = mid;
              fa = fm;
            }
          }
          r[k][s] = (a + b) / 2;
        }
      }
    }
    defs = deformAll();
  }

  // ---- locked seams: give both edges their average resized shape, mirrored. Each point on the two edges
  // moves by the same amount in the same direction, so circumferences at the lines are unchanged.
  const edgeOf = (o: Anchor[], ids: string[], lines: LineGeo[], side: 'L' | 'R'): Edge => ({
    o,
    ids,
    levels: lines.map((l) => l[side].y),
    waistY: lines.find((l) => l.key === 'waist')![side].y,
  });
  const lockedSeams: number[] = [];
  for (let s = 0; s < n - 1; s++) {
    if (!locked(s)) continue;
    try {
      const A = defs[s],
        B = defs[s + 1];
      const res = mirrorEdges(
        edgeOf(A.outline, seamsOf(A.outline, preps[s].corners).right, A.lines, 'R'),
        edgeOf(B.outline, seamsOf(B.outline, preps[s + 1].corners).left, B.lines, 'L'),
        0.5,
        'subm',
      );
      const fix = (o: Anchor[], lines: LineGeo[]) =>
        lines.map((l) => {
          const pL = l.idL ? o.find((a) => a.id === l.idL) : undefined,
            pR = l.idR ? o.find((a) => a.id === l.idR) : undefined;
          return { ...l, L: pL ? { x: pL.x, y: pL.y } : l.L, R: pR ? { x: pR.x, y: pR.y } : l.R };
        });
      defs[s] = { ...A, outline: res.a.o, lines: fix(res.a.o, A.lines) };
      defs[s + 1] = { ...B, outline: res.b.o, lines: fix(res.b.o, B.lines) };
      lockedSeams.push(s);
    } catch (e) {
      warnings.push(`Seam ${pieces[s].name} / ${pieces[s + 1].name}: could not keep it mirrored (${(e as Error).message}).`);
    }
  }

  // ---- assemble corset results
  let corset: PieceResult[] = preps.map((p, i) => ({
    piece: pieces0[i], // as drawn (before the cup line was moved)
    orig: p.outline,
    out: applyCurveEdits(defs[i].outline, p.piece.curveEdits),
    origLines: p.lines,
    lines: defs[i].lines,
    seamsOrig: p.seams,
    seams: seamsOf(applyCurveEdits(defs[i].outline, p.piece.curveEdits), p.corners),
    corners: p.corners,
    cupLine: p.piece.cupLine,
    drawn: drawnOf(i, p),
  }));

  // hand-shaped curves on a locked seam are copied to the partner edge
  for (const s of lockedSeams) {
    const A = corset[s],
      B = corset[s + 1];
    const touches = (pc: PieceResult, ids: string[]) =>
      Object.keys(pc.piece.curveEdits ?? {}).some((k) => {
        const [f, t] = k.split('>');
        return ids.includes(f) && ids.includes(t);
      });
    const fromA = touches(A, A.seams.right),
      fromB = touches(B, B.seams.left);
    if (!fromA && !fromB) continue;
    try {
      const res = mirrorEdges(
        edgeOf(A.out, A.seams.right, A.lines, 'R'),
        edgeOf(B.out, B.seams.left, B.lines, 'L'),
        fromA && fromB ? 0.5 : fromA ? 1 : 0,
        'subm',
      );
      corset[s] = { ...A, out: res.a.o, seams: seamsOf(res.a.o, A.corners) };
      corset[s + 1] = { ...B, out: res.b.o, seams: seamsOf(res.b.o, B.corners) };
    } catch {
      /* keep the edited curves as they are */
    }
  }

  // ---- reports
  const lines: LineReport[] = keys.map((k) => ({
    key: k,
    original: C0[k]!,
    target: C1[k]!,
    achieved: 2 * corset.reduce((s, c) => s + lineLen(lineOf(c, k)), 0),
  }));
  const verts: VertReport[] = [];
  for (const vk of VERT_KEYS) {
    const lk = VERT_LINE[vk];
    if (vertOrig[vk] == null) continue;
    const c0 = corset[0];
    const ach = Math.abs(lineOf(c0, lk).L.y - lineOf(c0, 'waist').L.y);
    const f = vk === 'waistToUnderbust' ? cupF : v.below;
    verts.push({
      key: vk,
      original: vertOrig[vk]!,
      target: vertOrig[vk]! * f,
      achieved: ach,
      factor: f,
    });
  }
  const seams: SeamReport[] = [];
  for (let s = 0; s < n - 1; s++) {
    const A = corset[s],
      B = corset[s + 1];
    const pts = (pr: PieceResult, side: 'A' | 'B', orig: boolean) => {
      const o = orig ? pr.orig : pr.out;
      const ids = side === 'A' ? (orig ? pr.seamsOrig : pr.seams).right : (orig ? pr.seamsOrig : pr.seams).left;
      return { o, ids };
    };
    const levels = sectionPairs(s);
    const delimA = [preps[s].corners.tr, ...levels.map((e) => e.a.idR!), preps[s].corners.br];
    const delimB = [preps[s + 1].corners.tl, ...levels.map((e) => e.b.idL!), preps[s + 1].corners.bl];
    const names = ['top', ...levels.map((e) => e.k), 'bottom'];
    const sections: SeamSection[] = [];
    for (let q = 0; q < delimA.length - 1; q++) {
      const g = (pr: PieceResult, side: 'A' | 'B', orig: boolean) => {
        const { o, ids } = pts(pr, side, orig);
        const d = side === 'A' ? delimA : delimB;
        return seamSectionLength(o, ids, d[q], d[q + 1]) ?? NaN;
      };
      sections.push({
        label: `${names[q]} → ${names[q + 1]}`,
        origA: g(A, 'A', true),
        origB: g(B, 'B', true),
        newA: g(A, 'A', false),
        newB: g(B, 'B', false),
      });
    }
    const sum = (f: (x: SeamSection) => number) => sections.reduce((t, x) => t + f(x), 0);
    seams.push({
      between: [A.piece.name, B.piece.name],
      sections,
      totalA: sum((x) => x.newA),
      totalB: sum((x) => x.newB),
      origTotalA: sum((x) => x.origA),
      origTotalB: sum((x) => x.origB),
    });
    const diffNew = Math.abs(sum((x) => x.newA) - sum((x) => x.newB));
    const diffOrig = Math.abs(sum((x) => x.origA) - sum((x) => x.origB));
    if (diffNew > 0.1 && diffNew > diffOrig + 0.05)
      warnings.push(
        `Seam ${A.piece.name} / ${B.piece.name}: lengths differ by ${(diffNew * 10).toFixed(1)} mm after resizing (originally ${(diffOrig * 10).toFixed(1)} mm).`,
      );
  }
  // angles created on straight seams at grading lines (checked on the resized outline before any
  // hand-made curve edits, which has exactly the same points as the original)
  corset.forEach((c, ci) => {
    const res = defs[ci].outline;
    for (const l of c.lines)
      for (const id of [l.idL, l.idR]) {
        if (!id) continue;
        const i = indexOfId(res, id);
        if (i < 0 || res[i].smooth) continue;
        const nn = res.length;
        const prev = res[(i - 1 + nn) % nn],
          next = res[(i + 1) % nn];
        const a = res[i];
        try {
          const t1 = tangentC(cubicBetween(res, prev.id, a.id), 1);
          const t2 = tangentC(cubicBetween(res, a.id, next.id), 0);
          const o1 = tangentC(cubicBetween(c.orig, prev.id, a.id), 1);
          const o2 = tangentC(cubicBetween(c.orig, a.id, next.id), 0);
          const ang = (u: Vec, w: Vec) => (Math.acos(Math.max(-1, Math.min(1, dot(u, w)))) * 180) / Math.PI;
          const added = ang(t1, t2) - ang(o1, o2);
          if (added > 0.75)
            warnings.push(
              `${c.piece.name}: straight seam bends by ${added.toFixed(1)}° at the ${l.key} line (enable "smooth graded straight seams" to curve it instead).`,
            );
        } catch {
          /* informational check only */
        }
      }
  });
  for (const lr of lines)
    if (Math.abs(lr.achieved - lr.target) > 0.05)
      warnings.push(`${lr.key}: achieved ${lr.achieved.toFixed(2)} cm vs target ${lr.target.toFixed(2)} cm.`);

  // ---- cups
  const { cupResult, cupPieces, corsetOut } = solveCups(project, corset, warnings);
  corset = corsetOut;

  // ---- eyelets along centre back
  let eyelets: SolveResult['eyelets'];
  const es = { ...DEFAULT_EYELETS, ...project.eyelets };
  const cb = corset[corset.length - 1];
  if (es.enabled && cb) {
    try {
      const lay = layoutEyelets(cb.out, cb.seams.right, es);
      if (lay) {
        eyelets = { ...lay, pieceId: cb.piece.id };
        warnings.push(...lay.warnings);
      }
    } catch (e) {
      warnings.push(`Eyelets could not be placed: ${(e as Error).message}`);
    }
  }

  return { corset, cups: cupPieces, lines, verts, seams, cup: cupResult, eyelets, warnings };
}

// ---------------------------------------------------------------------------------------------
// Cup bed and cup pattern

/** Scale the cup-bed curve's depth (distance from its chord) by c; chord endpoints stay fixed. */
export function scaleRangeDepth(o: Anchor[], range: Range, c: number): Anchor[] {
  const ids = forwardIds(o, range.from, range.to);
  if (ids.length < 2) return o;
  const out = o.map((a) => ({ ...a, hin: { ...a.hin }, hout: { ...a.hout } }));
  const A = out[indexOfId(out, ids[0])],
    B = out[indexOfId(out, ids[ids.length - 1])];
  const u = norm(sub(B, A));
  const nrm = { x: -u.y, y: u.x };
  const tv = (h: Vec) => add(mul(u, dot(h, u)), mul(nrm, c * dot(h, nrm)));
  const tp = (p: Vec) => add(A, tv(sub(p, A)));
  for (let k = 0; k < ids.length; k++) {
    const a = out[indexOfId(out, ids[k])];
    if (k > 0 && k < ids.length - 1) {
      const p = tp(a);
      a.x = p.x;
      a.y = p.y;
      a.hin = tv(a.hin);
      a.hout = tv(a.hout);
    } else if (k === 0) {
      a.hout = tv(a.hout);
      if (a.smooth && len(a.hout) > 1e-9 && len(a.hin) > 1e-9) a.hin = mul(norm(a.hout), -len(a.hin));
    } else {
      a.hin = tv(a.hin);
      if (a.smooth && len(a.hin) > 1e-9 && len(a.hout) > 1e-9) a.hout = mul(norm(a.hin), -len(a.hout));
    }
  }
  return out;
}

function bisect(f: (x: number) => number, lo: number, hi: number, iters = 50): { x: number; ok: boolean } {
  let flo = f(lo);
  const fhi = f(hi);
  if (flo * fhi > 0) return { x: Math.abs(flo) < Math.abs(fhi) ? lo : hi, ok: false };
  for (let i = 0; i < iters; i++) {
    const mid = (lo + hi) / 2;
    const fm = f(mid);
    if (flo * fm <= 0) hi = mid;
    else {
      lo = mid;
      flo = fm;
    }
  }
  return { x: (lo + hi) / 2, ok: true };
}

export function scaleCupPiece(o: Anchor[], sx: number, sy: number): Anchor[] {
  const b = bbox(o);
  const cx = (b.minX + b.maxX) / 2,
    by = b.maxY;
  return o.map((a) => ({
    ...a,
    x: cx + (a.x - cx) * sx,
    y: by + (a.y - by) * sy,
    hin: { x: a.hin.x * sx, y: a.hin.y * sy },
    hout: { x: a.hout.x * sx, y: a.hout.y * sy },
  }));
}

/**
 * Per-piece scale factors as close to 1 as possible (least squares) while meeting the rows (row.a · c = row.b) almost
 * exactly: minimises Σ W (a·c − b)² + Σ (c − 1)².
 */
function evenScales(n: number, rows: { a: number[]; b: number }[]): number[] {
  const W = 1e4;
  const M = Array.from({ length: n }, (_, i) => Array.from({ length: n + 1 }, (_, j) => (j === i ? 1 : j === n ? 1 : 0)));
  for (const { a, b } of rows) {
    const norm = Math.max(1e-9, Math.hypot(...a));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) M[i][j] += (W * a[i] * a[j]) / (norm * norm);
      M[i][n] += (W * a[i] * b) / (norm * norm);
    }
  }
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = M[r][i] / M[i][i];
      for (let j = i; j <= n; j++) M[r][j] -= f * M[i][j];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

function solveCups(project: Project, corset: PieceResult[], warnings: string[]) {
  const { m } = project;
  const bedPieces = corset.filter((c) => c.cupLine && indexOfId(c.out, c.cupLine.from) >= 0 && indexOfId(c.out, c.cupLine.to) >= 0);
  const cupSrc = project.cupPieces.filter((p) => p.outline.length >= 3);
  const bedOriginal = bedPieces.reduce((s, c) => s + rangeLength(c.piece.outline, c.cupLine), 0);
  const bedBefore = bedPieces.reduce((s, c) => s + rangeLength(c.out, c.cupLine), 0);
  const rimOriginal = cupSrc.reduce((s, p) => s + rimLength(p.outline, p), 0);

  if (!bedPieces.length && !cupSrc.length) return { cupResult: undefined, cupPieces: [] as CupPieceResult[], corsetOut: corset };

  let scale: ReturnType<typeof cupScale> | undefined;
  let targetSize: CupSize | undefined;
  let bustDiff: number | undefined;
  if (m.bodyBust && m.bodyUnderbust && m.bodyBust > m.bodyUnderbust) {
    const s = sizeFromBody(m.bodyBust, m.bodyUnderbust);
    targetSize = s.size;
    bustDiff = s.diff;
    scale = cupScale(m.cupOriginal, targetSize);
  }

  if (bedPieces.length && cupSrc.length && rimOriginal > 0 && Math.abs(rimOriginal - bedOriginal) > 0.2)
    warnings.push(
      `Original cup rim (${rimOriginal.toFixed(1)} cm) and cup bed (${bedOriginal.toFixed(1)} cm) differ by ${Math.abs(rimOriginal - bedOriginal).toFixed(1)} cm — check the marked ranges on the original pattern.`,
    );

  // The cup line on the corset is never reshaped to fit the cup: its depth is set by waist → underbust (see
  // moveCupHeights). The cup always follows it: its rim is scaled to the cup line's length.
  const targetLength = bedBefore;
  const depth = 1;
  const corsetOut = corset;
  const bedFinal = corsetOut.reduce((s, pr) => s + (pr.cupLine && bedPieces.some((b) => b.piece.id === pr.piece.id) ? rangeLength(pr.out, pr.cupLine) : 0), 0);

  // scale cup pieces
  let sx = 1,
    sy = scale ? scale.depth : 1;
  let cupPieces: CupPieceResult[] = cupSrc.map((p) => ({ piece: p, orig: p.outline, out: p.outline }));
  if (cupSrc.length) {
    const rimTarget = bedPieces.length ? bedFinal : rimOriginal * (scale ? scale.rim : 1);
    if (rimOriginal > 0) {
      const res = bisect(
        (x) => cupSrc.reduce((s, p) => s + rimLength(scaleCupPiece(p.outline, x, sy), p), 0) - rimTarget,
        0.2,
        5,
      );
      sx = res.x;
    } else {
      sx = scale ? scale.rim : 1;
      warnings.push('Mark the rim on the cup pieces so the cup can be matched to the cup bed.');
    }
    cupPieces = cupSrc.map((p) => ({
      piece: p,
      orig: p.outline,
      out: scaleCupPiece(p.outline, sx, sy),
      trueSize: scale ? scaleCupPiece(p.outline, scale.rim, scale.depth) : undefined,
    }));
  }
  // Seams sewn together keep their lengths matched (as on the original pattern). Scaling across and toward the apex by
  // different amounts lengthens seams that run in different directions differently (e.g. an upper piece's straight
  // bottom edge against the lower pieces' slanting top edges), so each piece gets a small extra even scale: as close
  // to 1 as possible, with every common line's two sides in their original proportion and the rim still fitting.
  const topo = cupTopology(cupPieces.map((c) => ({ piece: c.piece, o: c.orig })));
  if (cupPieces.length > 1 && rimOriginal > 0) {
    const n = cupPieces.length;
    const rows: { a: number[]; b: number }[] = [];
    for (const l of topo.lines) {
      if (!l.sides[0].length || !l.sides[1].length) continue;
      const orig = (k: 0 | 1) => l.sides[k].reduce((t, e) => t + rangeLength(cupPieces[e.pi].orig, e.range), 0);
      const k = orig(1) > 1e-6 ? orig(0) / orig(1) : 1;
      const a = new Array(n).fill(0);
      for (const e of l.sides[0]) a[e.pi] += rangeLength(cupPieces[e.pi].out, e.range);
      for (const e of l.sides[1]) a[e.pi] -= k * rangeLength(cupPieces[e.pi].out, e.range);
      rows.push({ a, b: 0 });
    }
    if (rows.length) {
      const rimRow = cupPieces.map((c) => rimLength(c.out, c.piece));
      rows.push({ a: rimRow, b: rimRow.reduce((t, x) => t + x, 0) });
      const c = evenScales(n, rows);
      if (c.every((x) => Number.isFinite(x) && x > 0.5 && x < 2))
        cupPieces = cupPieces.map((cp, i) => (Math.abs(c[i] - 1) < 1e-9 ? cp : { ...cp, out: scaleCupPiece(cp.out, c[i], c[i]) }));
    }
  }
  // hand edits on the fitted cup (never on the rim)
  cupPieces = cupPieces.map((cp) => ({ ...cp, out: applyCupEdits(cp.out, cp.piece) }));
  const rimTrueSize = scale && rimOriginal > 0 ? cupPieces.reduce((s, c) => s + rimLength(c.trueSize!, c.piece), 0) : undefined;
  if (rimTrueSize != null && bedPieces.length && Math.abs(rimTrueSize - bedFinal) > 1)
    warnings.push(
      `The cup line is ${bedFinal.toFixed(1)} cm long but a true-size cup rim for this bra size would be ${rimTrueSize.toFixed(1)} cm (${(bedFinal - rimTrueSize > 0 ? '+' : '') + (bedFinal - rimTrueSize).toFixed(1)} cm). The cup is fitted to the cup line; turn on the true-size overlay to compare.`,
    );
  const rimFinal = cupPieces.reduce((s, c) => s + rimLength(c.out, c.piece), 0);

  // common lines: edges with the same label are sewn together; the two sides' total lengths must match
  const cupSeams = topo.lines.map((l) => ({
    label: l.label,
    lengths: ([0, 1] as const).flatMap((side) =>
      l.sides[side].map((e) => ({ piece: cupPieces[e.pi].piece.name, orig: rangeLength(cupPieces[e.pi].orig, e.range), now: rangeLength(cupPieces[e.pi].out, e.range), side })),
    ),
  }));
  for (const n of topo.notes) warnings.push(`Cup: ${n}`);
  for (const s of cupSeams) {
    if (s.lengths.length < 2) continue;
    const a = s.lengths.filter((l) => l.side === 0),
      b = s.lengths.filter((l) => l.side === 1);
    const la = a.reduce((t, l) => t + l.now, 0),
      lb = b.reduce((t, l) => t + l.now, 0);
    if (Math.abs(la - lb) > 0.15)
      warnings.push(
        `Common line "${s.label}": ${a.map((l) => l.piece).join(' + ')} ${la.toFixed(1)} cm vs ${b.map((l) => l.piece).join(' + ')} ${lb.toFixed(1)} cm (${((lb - la) * 10).toFixed(1)} mm).`,
      );
  }

  // approximate distance between cup centres on the pattern (assembled along the waist line)
  let apexSpanPattern: number | undefined;
  if (bedPieces.length) {
    let offset = 0,
      best: { x: number; y: number } | null = null;
    for (const pr of corsetOut) {
      const w = pr.lines.find((l) => l.key === 'waist')!;
      if (pr.cupLine && indexOfId(pr.out, pr.cupLine.from) >= 0) {
        for (const id of forwardIds(pr.out, pr.cupLine.from, pr.cupLine.to)) {
          const a = pr.out[indexOfId(pr.out, id)];
          const X = offset + (a.x - w.L.x);
          if (!best || a.y - w.L.y > best.y) best = { x: X, y: a.y - w.L.y };
        }
      }
      offset += dist(w.L, w.R);
    }
    if (best) apexSpanPattern = 2 * best.x;
  }
  if (apexSpanPattern && m.apexSpan && Math.abs(apexSpanPattern - m.apexSpan) > 2)
    warnings.push(
      `Cup centres on the pattern are ≈${apexSpanPattern.toFixed(1)} cm apart but the measured apex distance is ${m.apexSpan.toFixed(1)} cm — consider moving the cup line.`,
    );

  const cupResult: CupReport = {
    targetSize,
    originalSize: m.cupOriginal,
    bustDiff,
    scale,
    bedOriginal,
    bedBeforeMatch: bedBefore,
    bedFinal,
    rimOriginal,
    rimFinal,
    targetLength,
    bedDepthFactor: depth,
    cupSx: sx,
    cupSy: sy,
    cupSeams,
    rimTrueSize,
    apexSpanPattern,
  };
  return { cupResult, cupPieces, corsetOut };
}

/**
 * The result as the pattern was before resizing: every piece's original outline, lines and seams, the cups as drawn,
 * eyelets laid out on the original back, and the breast for the pattern's own cup size. For showing the original
 * corset next to the resized one.
 */
export function originalResult(r: SolveResult, project: Project): SolveResult {
  const corset = r.corset.map((c) => (c.drawn ? { ...c, out: c.drawn.outline, lines: c.drawn.lines, seams: c.drawn.seams } : { ...c, out: c.orig, lines: c.origLines, seams: c.seamsOrig }));
  let eyelets: SolveResult['eyelets'];
  const es = { ...DEFAULT_EYELETS, ...project.eyelets };
  const cb = corset[corset.length - 1];
  if (es.enabled && cb)
    try {
      const lay = layoutEyelets(cb.out, cb.seams.right, es);
      if (lay) eyelets = { ...lay, pieceId: cb.piece.id };
    } catch {
      eyelets = undefined;
    }
  return {
    ...r,
    corset,
    cups: r.cups.map((c) => ({ ...c, out: c.orig })),
    cup: r.cup && { ...r.cup, targetSize: undefined },
    eyelets,
  };
}
