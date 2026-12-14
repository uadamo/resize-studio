import type { Vec } from '../engine/geom';

/** A point on a closed outline. Handles are stored relative to the anchor. */
export interface Anchor {
  id: string;
  x: number;
  y: number;
  hin: Vec; // handle toward previous anchor
  hout: Vec; // handle toward next anchor
  smooth: boolean; // true: hin/hout kept collinear (G1 continuity)
}

/** 2x3 affine matrix [a,b,c,d,e,f] mapping image pixels to centimetres: x' = a*x + c*y + e, y' = b*x + d*y + f */
export type Mat = [number, number, number, number, number, number];

export interface ScanImage {
  src: string; // data URL
  w: number;
  h: number;
  m: Mat;
  opacity: number;
}

export type LineKey = 'underbust' | 'waist' | 'upperHip' | 'hip';
export const LINE_KEYS: LineKey[] = ['underbust', 'waist', 'upperHip', 'hip'];
export const LINE_LABEL: Record<LineKey, string> = {
  underbust: 'Underbust',
  waist: 'Waist',
  upperHip: 'Upper hip',
  hip: 'Hip',
};
export const LINE_COLOR: Record<LineKey, string> = {
  underbust: '#7c3aed',
  waist: '#dc2626',
  upperHip: '#0891b2',
  hip: '#16a34a',
};

/** A reference line inside a piece: y position (cm) at the left (CF-side) seam and at the right seam. */
export interface RefLine {
  yL: number;
  yR: number;
}

export interface Range {
  from: string; // anchor id: where the edge starts
  to: string; // anchor id: where it ends, reached by walking forward along the outline (backward when `back`)
  /** the edge runs against the outline's drawing order (so its start and end can be chosen freely) */
  back?: boolean;
}

export interface Corners {
  tl: string;
  tr: string;
  bl: string;
  br: string;
}

export interface Piece {
  id: string;
  name: string;
  outline: Anchor[];
  image?: ScanImage;
  corners?: Corners;
  /** legacy per-piece line positions; now derived from `waistY` + the project's `lineOffsets` */
  lines: Partial<Record<LineKey, RefLine>>;
  /** corset pieces: height (cm, y down) of the waist line on this piece */
  waistY?: number;
  /** corset pieces: part of the outline where the cup is sewn on */
  cupLine?: Range;
  /** cup pieces: part of the outline forming the cup rim (attaches to the cup bed) */
  rim?: Range;
  /** cup pieces: further edges that are also part of the rim (e.g. a second, separate rim edge on this piece) */
  rimParts?: Range[];
  /** legacy: a separate middle seam; now a common line labelled "middle seam" (see model/commonLines) */
  middleSeam?: Range;
  /** cup pieces: common lines — labelled edges; edges with the same label are sewn together (see model/commonLines) */
  cupSeams?: { label: string; range: Range }[];
  /** grainline direction, degrees from vertical (perpendicular to the waist line); positive = clockwise */
  grain?: number;
  /** first corset piece only: cut on the fold along its centre-front edge (no seam allowance there) */
  cutOnFold?: boolean;
  /** hand-shaped curves of the resized outline, keyed "fromId>toId" (see engine/curveEdits); on cup pieces never a rim edge */
  curveEdits?: Record<string, CurveEdit>;
  /** cup pieces: points of the resized outline moved by hand (cm, x/y), keyed by anchor id; never a point on the rim */
  pointEdits?: Record<string, [number, number]>;
}

/** Handles of one edited curve, in the chord frame (along, across) / chord length, so they follow resizing. */
export interface CurveEdit {
  a: [number, number]; // handle leaving the start point
  b: [number, number]; // handle entering the end point
}

export interface MeasureInput {
  target: number | null; // body / finished measurement in cm; null = keep pattern size
  ease: number; // cm added to the target (negative = reduction)
}

export type VertKey = 'waistToUnderbust' | 'waistToUpperHip' | 'waistToHip';
export const VERT_KEYS: VertKey[] = ['waistToUnderbust', 'waistToUpperHip', 'waistToHip'];
export const VERT_LINE: Record<VertKey, LineKey> = {
  waistToUnderbust: 'underbust',
  waistToUpperHip: 'upperHip',
  waistToHip: 'hip',
};
export const VERT_LABEL: Record<VertKey, string> = {
  waistToUnderbust: 'Waist → underbust (cup start), at centre front',
  waistToUpperHip: 'Waist → upper hip, at centre front',
  waistToHip: 'Waist → hip, at centre front',
};

export type SizeSystem = 'EU' | 'UK' | 'US';

export interface CupSize {
  band: number; // EU band (cm): 60, 65, 70 …
  cup: number; // EU cup index: 0 = AA, 1 = A, …
}

export interface Measurements {
  circ: Record<LineKey, MeasureInput>;
  vert: Record<VertKey, MeasureInput>;
  bodyBust: number | null;
  bodyUnderbust: number | null;
  apexSpan: number | null;
  neckToBust: number | null;
  upperHipOffset: number; // legacy, unused
  seamWeights: number[]; // per seam (between piece i and i+1), default 1
  /** legacy, unused: the cup always follows the corset's cup line now */
  cupMode: 'cupDrives' | 'corsetDrives';
  /** show the cup scaled by bra size alone as an overlay, to compare with the cup that fits the cup line */
  showTrueCup?: boolean;
  cupOriginal: CupSize;
  sizeSystem: SizeSystem;
  smoothGradedStraights: boolean;
  trueSeams: boolean;
  /** lacing gap left open at centre back when the corset is worn (cm, full gap, both halves together) */
  lacingGap?: number;
  /** per-line lacing gap overrides (for a deliberately shaped gap); missing = lacingGap */
  lacingGapAt?: Partial<Record<LineKey, number>>;
}

export type LineOffsets = { underbust: number; upperHip: number; hip: number };
export const DEFAULT_OFFSETS: LineOffsets = { underbust: -13, upperHip: 8, hip: 18 };

/** Lacing eyelets along the centre back edge of the last corset piece (all lengths in cm). */
export interface EyeletSettings {
  enabled: boolean;
  /** 'count': the number is given, spacing follows; 'spacing': the spacing is given, as many as fit */
  mode: 'count' | 'spacing';
  count: number;
  spacing: number; // centre to centre
  hole: number; // hole diameter
  rim: number; // width of the rim around the hole
  fromEdge: number; // finished centre back edge → eyelet centre
  endMargin: number; // minimum distance top / bottom edge → centre of the first / last eyelet
}
export const DEFAULT_EYELETS: EyeletSettings = {
  enabled: false,
  mode: 'count',
  count: 14,
  spacing: 2.5,
  hole: 0.6,
  rim: 0.2,
  fromEdge: 1.5,
  endMargin: 1.5,
};

/** Cutting options (seam allowances in cm). */
export interface ExportOpts {
  sa: number; // seams
  saEdges?: number | null; // top and bottom edges (null = same as seams; 0 for bound edges)
  saCB?: number | null; // centre back edge (null = same as seams)
  notches?: boolean;
  modesty?: boolean; // add a modesty panel piece
}
export const DEFAULT_EXPORT: ExportOpts = { sa: 0.5, saEdges: null, saCB: null, notches: true, modesty: false };

export interface Project {
  version: 1;
  name: string;
  pieces: Piece[]; // corset pieces for one half, centre front → centre back
  cupPieces: Piece[]; // pieces of one cup
  enabledLines: Record<LineKey, boolean>;
  /** distance of each reference line from the waist on the ORIGINAL pattern, same on every piece (cm, + = below) */
  lineOffsets?: LineOffsets;
  eyelets?: EyeletSettings;
  /** seams kept as mirror images of each other: keys "leftPieceId>rightPieceId" of neighbouring corset pieces */
  seamLocks?: string[];
  exportOpts?: ExportOpts;
  m: Measurements;
}
