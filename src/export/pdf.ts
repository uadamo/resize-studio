import { jsPDF } from 'jspdf';
import type { SolveResult } from '../engine/solve';
import type { Vec } from '../engine/geom';
import { layoutForPrint } from './layout';
import { frameTransform, paginate, placementTransform, type PrintItem } from './paginate';
import { DEFAULT_EXPORT, LINE_COLOR, LINE_LABEL, LINE_KEYS, type Project } from '../model/types';
import { markPolylines } from './pieces';
import { gapAt } from '../engine/solve';
import { formatSize } from '../engine/sizing';

const PAPER = { A4: [210, 297], Letter: [215.9, 279.4] } as const;

function hex(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Full-scale PDF. Whole pieces are packed onto as few pages as possible (turned when that helps); only a piece that
 * does not fit on one page at any angle is split into parts, which are joined along numbered join lines.
 * Units in the PDF are mm; pattern units are cm.
 */
export function exportPdf(project: Project, r: SolveResult, paper: keyof typeof PAPER = 'A4') {
  buildPdf(project, r, paper).save(`${project.name.replace(/[^\w-]+/g, '_')}_${paper}.pdf`);
}

export function buildPdf(project: Project, r: SolveResult, paper: keyof typeof PAPER = 'A4') {
  const opts = { ...DEFAULT_EXPORT, ...project.exportOpts };
  const sa = opts.sa;
  const [pw, ph] = PAPER[paper];
  const margin = 10;
  const W = (pw - 2 * margin) / 10,
    H = (ph - 2 * margin) / 10; // printable area in cm
  const overlap = 1;
  const L = layoutForPrint(r, opts, maxGap(project));
  const pages = paginate(L.pieces, W, H, overlap);
  const doc = new jsPDF({ unit: 'mm', format: [pw, ph], orientation: 'portrait' });

  // ---- cover page
  doc.setFontSize(16);
  doc.text(project.name, margin, margin + 6);
  doc.setFontSize(9);
  let y = margin + 14;
  const line = (s: string) => {
    doc.text(s, margin, y);
    y += 5;
  };
  const saTxt = (v: number | null | undefined) => (v == null ? `${sa.toFixed(2)} cm` : `${v.toFixed(2)} cm`);
  line(`Seam allowance included: seams ${sa.toFixed(2)} cm, top/bottom edges ${saTxt(opts.saEdges)}, centre back ${saTxt(opts.saCB)}.`);
  line(`Dashed line = seam line, solid = cutting line. Double arrow = grainline (parallel to the selvedge).`);
  if (opts.notches) line(`Notches mark where the reference lines cross the seams: match them when sewing.`);
  line(`Print at 100% / "actual size" and check the 10 cm test square below before cutting.`);
  line(`${pages.length} pattern page(s). Whole pieces are kept whole (some are turned to fit); a piece too large for one`);
  line(`page is split into parts: cut the part without the grey strip along its join line and lay it on the other part,`);
  line(`so the join lines and their tick marks meet.`);
  y += 2;
  for (const l of r.lines) line(`${LINE_LABEL[l.key]}: pattern ${l.original.toFixed(1)} -> ${l.achieved.toFixed(1)} cm (full circumference)`);
  for (const v of r.verts) line(`${v.key}: ${v.original.toFixed(1)} -> ${v.achieved.toFixed(1)} cm`);
  if (r.cup?.targetSize)
    line(`Cup: ${formatSize(r.cup.originalSize, 'EU')} -> ${formatSize(r.cup.targetSize, 'EU')} EU (${formatSize(r.cup.targetSize, 'UK')} UK); rim = cup bed = ${r.cup.bedFinal.toFixed(1)} cm`);
  if (r.eyelets?.centers.length) {
    const e = r.eyelets;
    line(`Eyelets (centre back): ${e.centers.length} × Ø${(e.holeR * 20).toFixed(1)} mm hole / Ø${(e.outerR * 20).toFixed(1)} mm overall, ${e.pitch.toFixed(2)} cm apart (centre to centre).`);
    line(`First eyelet ${e.top.toFixed(2)} cm from the top edge, last ${e.bottom.toFixed(2)} cm from the bottom edge.`);
  }
  // test square
  y += 4;
  doc.setLineWidth(0.3);
  doc.rect(margin, y, 100, 100);
  doc.text('10 cm × 10 cm test square', margin + 2, y + 5);
  doc.rect(margin + 110, y, 25.4, 25.4);
  doc.text('1 inch', margin + 112, y + 5);
  // contents
  let cy = y + 35;
  doc.setFontSize(8);
  doc.text('Pages', margin + 110, cy);
  cy += 4;
  pages.forEach((pg, i) => {
    const names = pg.map((pl) => itemName(pl.item));
    for (const s of doc.splitTextToSize(`${i + 1}: ${names.join(', ')}`, pw - margin - (margin + 110)) as string[]) {
      if (cy > ph - margin) return;
      doc.text(s, margin + 110, cy);
      cy += 3.6;
    }
  });

  const toMm = (p: Vec) => ({ x: margin + p.x * 10, y: margin + p.y * 10 });
  const poly = (pts: Vec[], closed: boolean, style: 'S' | 'F' = 'S') => {
    if (pts.length < 2) return;
    const q = pts.map(toMm);
    const rel: number[][] = [];
    for (let i = 1; i < q.length; i++) rel.push([q[i].x - q[i - 1].x, q[i].y - q[i - 1].y]);
    doc.lines(rel, q[0].x, q[0].y, [1, 1], style, closed);
  };

  pages.forEach((pg, pi) => {
    doc.addPage([pw, ph], 'portrait');
    for (const pl of pg) {
      const it = pl.item;
      const p = it.piece;
      const T = placementTransform(pl);
      const F = frameTransform(pl);
      const rectPts = (rc: { x0: number; y0: number; x1: number; y1: number }, grow = 0) =>
        [
          { x: rc.x0 - grow, y: rc.y0 - grow },
          { x: rc.x1 + grow, y: rc.y0 - grow },
          { x: rc.x1 + grow, y: rc.y1 + grow },
          { x: rc.x0 - grow, y: rc.y1 + grow },
        ].map(F);
      doc.saveGraphicsState();
      // clip to this item's area (parts end exactly at their cut; whole pieces get a little room for line ends)
      poly(rectPts(it.clip, it.part ? 0 : 0.25), true, null as unknown as 'S');
      doc.clip();
      doc.discardPath();
      // overlap strips
      doc.setFillColor(225, 225, 225);
      for (const j of it.joins) if (j.overlapRect) poly(rectPts(j.overlapRect), true, 'F');
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.35);
      doc.setLineDashPattern([], 0);
      poly(p.cut.map(T), true);
      doc.setLineWidth(0.2);
      doc.setLineDashPattern([2, 1.2], 0);
      poly(p.seam.map(T), true);
      for (const l of p.lines) {
        doc.setDrawColor(...hex(LINE_COLOR[l.key]));
        doc.setLineDashPattern(l.ghost ? [1, 1] : [4, 1, 1, 1], 0);
        poly([T(l.a), T(l.b)], false);
        const a = toMm(T(l.a));
        doc.setFontSize(6);
        doc.setTextColor(...hex(LINE_COLOR[l.key]));
        doc.text(LINE_LABEL[l.key], a.x + 1, a.y - 0.8);
      }
      doc.setDrawColor(219, 39, 119);
      doc.setLineDashPattern([], 0);
      doc.setLineWidth(0.6);
      for (const mk of p.marks) poly(mk.map(T), false);
      for (const e of p.eyelets) {
        const c = toMm(T(e.c));
        doc.setDrawColor(180, 83, 9);
        doc.setLineWidth(0.15);
        doc.setLineDashPattern([0.8, 0.5], 0);
        doc.circle(c.x, c.y, e.R * 10, 'S');
        doc.setDrawColor(0, 0, 0);
        doc.setLineWidth(0.25);
        doc.setLineDashPattern([], 0);
        doc.circle(c.x, c.y, e.r * 10, 'S');
        doc.setLineWidth(0.15);
        doc.line(c.x - 1.5, c.y, c.x + 1.5, c.y);
        doc.line(c.x, c.y - 1.5, c.x, c.y + 1.5);
      }
      // grainline, fold bracket, notches
      doc.setDrawColor(0, 0, 0);
      doc.setLineDashPattern([], 0);
      doc.setLineWidth(0.3);
      for (const pl of markPolylines(p)) poly(pl.map(T), false);
      doc.setLineWidth(0.35);
      for (const [a, b] of p.notches) poly([T(a), T(b)], false);
      // join lines with tick marks every 2 cm
      for (const j of it.joins) {
        doc.setDrawColor(37, 99, 235);
        doc.setLineDashPattern([], 0);
        doc.setLineWidth(0.4);
        const a = F(j.a),
          b = F(j.b);
        poly([a, b], false);
        const d = { x: b.x - a.x, y: b.y - a.y };
        const len = Math.hypot(d.x, d.y);
        const n = { x: -d.y / len, y: d.x / len };
        doc.setLineWidth(0.25);
        for (let s = 1; s < len; s += 2) {
          const m = { x: a.x + (d.x * s) / len, y: a.y + (d.y * s) / len };
          poly([{ x: m.x - n.x * 0.3, y: m.y - n.y * 0.3 }, { x: m.x + n.x * 0.3, y: m.y + n.y * 0.3 }], false);
        }
      }
      doc.restoreGraphicsState();
      // labels (outside the clip so they are never cut off)
      const center = F({ x: (it.clip.x0 + it.clip.x1) / 2, y: (it.clip.y0 + it.clip.y1) / 2 });
      const lb = toMm(it.part ? center : T(p.label));
      doc.setTextColor(0, 0, 0);
      doc.setFontSize(10);
      doc.text(itemName(it), lb.x, lb.y, { align: 'center' });
      doc.setFontSize(7);
      doc.text(p.note, lb.x, lb.y + 4, { align: 'center' });
      if (pl.turned || it.angle) doc.text('(turned to fit the page)', lb.x, lb.y + 7.5, { align: 'center' });
      if (p.fold) {
        const m = toMm(T({ x: (p.fold.bracket[1].x + p.fold.bracket[2].x) / 2, y: (p.fold.bracket[1].y + p.fold.bracket[2].y) / 2 }));
        doc.setFontSize(7);
        doc.text('PLACE ON FOLD', m.x + 2, m.y);
      }
      for (const j of it.joins) {
        const m = toMm(F({ x: (j.a.x + j.b.x) / 2, y: (j.a.y + j.b.y) / 2 }));
        doc.setTextColor(37, 99, 235);
        doc.setFontSize(7);
        doc.text(`join ${j.no} (parts ${it.part!.index + 1} + ${j.other + 1})`, m.x, m.y - 1.2, { align: 'center' });
      }
    }
    // frame, scale bar, page label
    doc.setLineDashPattern([], 0);
    doc.setDrawColor(170, 170, 170);
    doc.setLineWidth(0.1);
    doc.rect(margin, margin, pw - 2 * margin, ph - 2 * margin);
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.3);
    const by = ph - margin + 5;
    doc.line(margin, by, margin + 50, by);
    for (let k = 0; k <= 5; k++) doc.line(margin + k * 10, by - (k % 5 ? 1 : 2), margin + k * 10, by);
    doc.setFontSize(7);
    doc.setTextColor(80, 80, 80);
    doc.text('5 cm', margin + 52, by + 1);
    doc.setFontSize(8);
    doc.text(`${project.name} — page ${pi + 1} of ${pages.length}`, margin, margin - 3);
  });
  return doc;
}

/** widest lacing gap of the project (for the modesty panel) */
export function maxGap(project: Project) {
  return Math.max(0, ...LINE_KEYS.map((k) => gapAt(project.m, k)));
}

function itemName(it: PrintItem) {
  return it.part ? `${it.piece.name} — part ${it.part.index + 1} of ${it.part.count}` : it.piece.name;
}
