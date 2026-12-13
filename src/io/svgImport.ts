import svgpath from 'svgpath';
import type { Anchor } from '../model/types';
import { newId, signedArea, flattenOutline, straightenNearlyStraight } from '../engine/outline';
import { dist, len, dot, type Vec } from '../engine/geom';

type Seg = { p0: Vec; c1: Vec; c2: Vec; p3: Vec; straight: boolean };

const UNIT_CM: Record<string, number> = { mm: 0.1, cm: 1, in: 2.54, pt: 2.54 / 72, pc: 2.54 / 6, px: 2.54 / 96, '': 2.54 / 96 };

function parseLen(s: string | null): { v: number; cm: number } | null {
  if (!s) return null;
  const m = /^\s*([\d.+-eE]+)\s*([a-z%]*)\s*$/.exec(s);
  if (!m || m[2] === '%') return null;
  const v = parseFloat(m[1]);
  const k = UNIT_CM[m[2]] ?? UNIT_CM.px;
  return { v, cm: v * k };
}

export interface ImportedShape {
  name: string;
  outline: Anchor[];
}

/** Parse an SVG file into closed outlines (in cm). Element transforms are honoured. */
export function importSvg(text: string, overrideUnitsPerCm?: number): ImportedShape[] {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement as unknown as SVGSVGElement;
  if (root.nodeName.toLowerCase() !== 'svg') throw new Error('Not an SVG file');
  // determine user-unit → cm
  let cmPerUnit = 2.54 / 96;
  const vb = root.getAttribute('viewBox')?.split(/[\s,]+/).map(Number);
  const w = parseLen(root.getAttribute('width'));
  if (overrideUnitsPerCm) cmPerUnit = 1 / overrideUnitsPerCm;
  else if (w && vb && vb.length === 4 && vb[2] > 0) cmPerUnit = w.cm / vb[2];
  else if (w) cmPerUnit = w.cm / w.v;

  // render off-screen so getCTM() includes group transforms
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;left:-99999px;top:0;width:10px;height:10px;overflow:hidden';
  const live = document.importNode(root, true) as unknown as SVGSVGElement;
  host.appendChild(live);
  document.body.appendChild(host);
  const out: ImportedShape[] = [];
  try {
    const els = Array.from(live.querySelectorAll('path,polygon,polyline,rect'));
    const vbX = vb && vb.length === 4 ? vb[0] : 0,
      vbY = vb && vb.length === 4 ? vb[1] : 0;
    els.forEach((el, idx) => {
      let d = '';
      const tag = el.tagName.toLowerCase();
      if (tag === 'path') d = el.getAttribute('d') ?? '';
      else if (tag === 'polygon' || tag === 'polyline') {
        const nums = (el.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number);
        for (let i = 0; i + 1 < nums.length; i += 2) d += `${i ? 'L' : 'M'}${nums[i]},${nums[i + 1]}`;
        d += 'Z';
      } else if (tag === 'rect') {
        const g = (a: string) => parseFloat(el.getAttribute(a) ?? '0');
        const x = g('x'),
          y = g('y'),
          ww = g('width'),
          hh = g('height');
        d = `M${x},${y}H${x + ww}V${y + hh}H${x}Z`;
      }
      if (!d) return;
      const ctm = (el as SVGGraphicsElement).getCTM?.();
      // getCTM maps to the root's viewport; undo the root viewBox scaling
      const rootCtm = live.getCTM?.();
      let a = 1, b = 0, c = 0, dd = 1, e = 0, f = 0;
      if (ctm && rootCtm) {
        const m = rootCtm.inverse().multiply(ctm);
        ({ a, b, c, d: dd, e, f } = m);
      }
      const T = (p: Vec): Vec => ({ x: (a * p.x + c * p.y + e - vbX) * cmPerUnit, y: (b * p.x + dd * p.y + f - vbY) * cmPerUnit });
      for (const sub of toSubpaths(d)) {
        if (sub.length < 2) continue;
        const segs = sub.map((s) => ({ p0: T(s.p0), c1: T(s.c1), c2: T(s.c2), p3: T(s.p3), straight: s.straight }));
        const outline = segsToAnchors(segs);
        if (outline.length >= 3) out.push({ name: el.getAttribute('id') || `${tag} ${idx + 1}`, outline });
      }
    });
  } finally {
    document.body.removeChild(host);
  }
  return out;
}

function toSubpaths(d: string): Seg[][] {
  const subs: Seg[][] = [];
  let cur: Seg[] = [];
  let start: Vec = { x: 0, y: 0 };
  const lineSeg = (p0: Vec, p3: Vec): Seg => ({ p0, c1: p0, c2: p3, p3, straight: true });
  svgpath(d)
    .abs()
    .unarc()
    .unshort()
    .iterate((s: (string | number)[], _i: number, x: number, y: number) => {
      const cmd = s[0] as string;
      const p0 = { x, y };
      const n = s as unknown as [string, ...number[]];
      switch (cmd) {
        case 'M':
          if (cur.length) subs.push(cur);
          cur = [];
          start = { x: n[1], y: n[2] };
          break;
        case 'L':
          cur.push(lineSeg(p0, { x: n[1], y: n[2] }));
          break;
        case 'H':
          cur.push(lineSeg(p0, { x: n[1], y }));
          break;
        case 'V':
          cur.push(lineSeg(p0, { x, y: n[1] }));
          break;
        case 'C':
          cur.push({ p0, c1: { x: n[1], y: n[2] }, c2: { x: n[3], y: n[4] }, p3: { x: n[5], y: n[6] }, straight: false });
          break;
        case 'Q': {
          const q = { x: n[1], y: n[2] },
            p3 = { x: n[3], y: n[4] };
          cur.push({
            p0,
            c1: { x: p0.x + (2 / 3) * (q.x - p0.x), y: p0.y + (2 / 3) * (q.y - p0.y) },
            c2: { x: p3.x + (2 / 3) * (q.x - p3.x), y: p3.y + (2 / 3) * (q.y - p3.y) },
            p3,
            straight: false,
          });
          break;
        }
        case 'Z':
        case 'z':
          if (dist(p0, start) > 1e-9) cur.push(lineSeg(p0, start));
          subs.push(cur);
          cur = [];
          break;
      }
    });
  if (cur.length) {
    const last = cur[cur.length - 1].p3;
    if (dist(last, cur[0].p0) > 1e-9) cur.push(lineSeg(last, cur[0].p0));
    subs.push(cur);
  }
  return subs;
}

export function segsToAnchors(segsIn: Seg[]): Anchor[] {
  const segs = segsIn.filter((s) => dist(s.p0, s.p3) > 1e-6 || dist(s.c1, s.p0) > 1e-6);
  const n = segs.length;
  const anchors: Anchor[] = segs.map((s) => ({
    id: newId(),
    x: s.p0.x,
    y: s.p0.y,
    hin: { x: 0, y: 0 },
    hout: s.straight ? { x: 0, y: 0 } : { x: s.c1.x - s.p0.x, y: s.c1.y - s.p0.y },
    smooth: false,
  }));
  for (let i = 0; i < n; i++) {
    const s = segs[i];
    const next = anchors[(i + 1) % n];
    if (!s.straight) next.hin = { x: s.c2.x - s.p3.x, y: s.c2.y - s.p3.y };
  }
  for (const a of anchors) {
    const li = len(a.hin),
      lo = len(a.hout);
    if (li > 1e-6 && lo > 1e-6 && dot(a.hin, a.hout) / (li * lo) < -0.9994) a.smooth = true;
  }
  const straightened = straightenNearlyStraight(anchors, 0.005);
  anchors.splice(0, anchors.length, ...straightened);
  // normalise winding to clockwise on screen (y down → positive area)
  if (signedArea(flattenOutline(anchors, 0.2)) < 0) {
    return anchors
      .slice()
      .reverse()
      .map((a) => ({ ...a, hin: a.hout, hout: a.hin }));
  }
  return anchors;
}
