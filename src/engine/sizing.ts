import type { CupSize, SizeSystem } from '../model/types';

/*
 * Bra sizing.
 *
 * EU (EN 13402-3): band = under-bust girth rounded to the nearest 5 cm (60, 65, 70 …).
 * Cup letter from the difference bust − under-bust, in 2 cm steps:
 *   AA 10–12, A 12–14, B 14–16, C 16–18, D 18–20, E 20–22, F 22–24, G 24–26, H 26–28 …
 * UK / US sizes are obtained from the usual EU→UK/US conversion tables
 * (band 70 = 32, 75 = 34 …; cup letters diverge from D upward).
 *
 * Sister sizes share the same underwire (same breast-root width): going one band up and one cup
 * down keeps the wire. The "sister index" band step + cup step therefore identifies the wire.
 */

export const EU_CUPS = ['AA', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'];
export const UK_CUPS = ['AA', 'A', 'B', 'C', 'D', 'DD', 'E', 'F', 'FF', 'G', 'GG', 'H'];
export const US_CUPS = ['AA', 'A', 'B', 'C', 'D', 'DD', 'DDD/F', 'G', 'H', 'I', 'J', 'K'];
export const EU_BANDS = [60, 65, 70, 75, 80, 85, 90, 95, 100, 105, 110, 115, 120, 125, 130];

/** Centre of the bust − under-bust difference range for an EU cup index. */
export const cupDiffCentre = (cupIdx: number) => 11 + 2 * cupIdx;

export function sizeFromBody(bust: number, underbust: number): { size: CupSize; diff: number; exactBand: number } {
  const band = Math.min(130, Math.max(60, Math.round(underbust / 5) * 5));
  const diff = bust - underbust;
  const cup = Math.min(EU_CUPS.length - 1, Math.max(0, Math.round((diff - 11) / 2)));
  return { size: { band, cup }, diff, exactBand: underbust };
}

export function formatSize(s: CupSize, sys: SizeSystem): string {
  if (sys === 'EU') return `${s.band}${EU_CUPS[s.cup]}`;
  const inch = 28 + (2 * (s.band - 60)) / 5;
  if (sys === 'UK') return `${inch}${UK_CUPS[s.cup]}`;
  return `${inch}${US_CUPS[s.cup]}`;
}

/** Sister index: equal for sizes that share an underwire (e.g. 70C = 75B = 65D). */
export const sisterIndex = (s: CupSize) => (s.band - 60) / 5 + s.cup;

/*
 * Breast model used to scale cup patterns.
 *
 * The breast is modelled as a spherical cap on the chest wall:
 *   - root (wire) width b grows ~0.6 cm per sister step (≈ ¼" per underwire size, the common
 *     step between underwire sizes); 70B / UK 32B ≈ 11.4 cm.
 *   - The bust − under-bust difference d is made of a baseline chest allowance (≈ 9 cm: a
 *     torso with AA cups still measures more over the bust than under it) plus, for each breast,
 *     the extra tape length the cap adds over its flat base:  d − 9 = 2·(arc − b).
 *   - From b and d the cap height (projection) p is solved; volume V = πp(3a² + p²)/6.
 * Only ratios between the original and target size are used to scale the cup pattern, so the
 * constants mainly affect proportions, not absolute size.
 */
export const MODEL = { rootAt70B: 11.4, rootStep: 0.6, chestAllowance: 9 };

export function rootWidth(s: CupSize) {
  return MODEL.rootAt70B + MODEL.rootStep * (sisterIndex(s) - sisterIndex({ band: 70, cup: 2 }));
}

function capArc(a: number, p: number) {
  const R = (a * a + p * p) / (2 * p);
  const alpha = 2 * Math.atan(p / a); // half-angle of the cap
  return { arc: 2 * R * alpha, meridian: R * alpha, R };
}

export interface BreastModel {
  rootWidth: number; // b
  projection: number; // p
  volumeMl: number;
  meridian: number; // arc length from root edge over the apex (half section)
  arc: number;
}

export function breastModel(s: CupSize, diffOverride?: number): BreastModel {
  const b = rootWidth(s);
  const a = b / 2;
  const d = diffOverride ?? cupDiffCentre(s.cup);
  const excess = Math.max(0.2, (d - MODEL.chestAllowance) / 2);
  const target = b + excess;
  let lo = 1e-4,
    hi = 4 * a;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (capArc(a, mid).arc < target) lo = mid;
    else hi = mid;
  }
  const p = (lo + hi) / 2;
  const { meridian, arc } = capArc(a, p);
  const vol = (Math.PI * p * (3 * a * a + p * p)) / 6; // cm³ = ml
  return { rootWidth: b, projection: p, volumeMl: vol, meridian, arc };
}

/** Scale factors to go from the cup pattern's original size to the target size. */
export function cupScale(orig: CupSize, target: CupSize) {
  const m0 = breastModel(orig),
    m1 = breastModel(target);
  return {
    rim: m1.rootWidth / m0.rootWidth, // along the rim / around the breast root
    depth: m1.meridian / m0.meridian, // from rim toward apex
    m0,
    m1,
  };
}

/*
 * Breast volume for the 3D view (one breast, ml), from published measurements:
 *   - Lund University study of bra and cup size vs measured volume: median volume per breast
 *     ≈ 225 ml for an A cup, 425 ml for B, 700 ml for C and 950 ml for D or larger, with wide ranges in each cup;
 *   - 3D-scan normative data (via Wikipedia, "Breast measurement"): median ≈ 515 ml, interquartile range 310–850 ml;
 *   - fitted-bra studies agree that volume grows with both band and cup.
 * The study's sizes are taken as band 75 (34). Volume grows with the band too, but more slowly than with the cup: one
 * band step counts as half a cup step. Past the data, each step adds ~230 ml; below it, each step takes ~40 %.
 */
const VOLUME_BY_SISTER: [number, number][] = [
  [0, 30],
  [1, 50],
  [2, 85],
  [3, 140],
  [4, 225],
  [5, 425],
  [6, 700],
  [7, 950],
];
export function breastVolume(s: CupSize): number {
  const si = 4 + (s.cup - 1) + 0.5 * ((s.band - 75) / 5); // 75A = 4
  const T = VOLUME_BY_SISTER;
  if (si <= T[0][0]) return T[0][1];
  const last = T[T.length - 1];
  if (si >= last[0]) return last[1] + 230 * (si - last[0]);
  const k = T.findIndex(([x]) => x > si);
  const [x0, y0] = T[k - 1],
    [x1, y1] = T[k];
  return y0 + ((y1 - y0) * (si - x0)) / (x1 - x0);
}
