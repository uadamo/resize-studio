import { jsPDF } from 'jspdf';
import type { SolveResult } from '../engine/solve';
import type { Vec } from '../engine/geom';
import { layoutForPrint } from './layout';
import { LINE_COLOR, LINE_LABEL, type Project } from '../model/types';
import { formatSize } from '../engine/sizing';

const PAPER = { A4: [210, 297], Letter: [215.9, 279.4] } as const;

function hex(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Full-scale tiled PDF. Units in the PDF are mm; pattern units are cm. */
export function exportPdf(project: Project, r: SolveResult, sa: number, paper: keyof typeof PAPER = 'A4') {
  const [pw, ph] = PAPER[paper];
  const margin = 10,
    overlap = 0;
  const tileW = pw - 2 * margin,
    tileH = ph - 2 * margin;
  const L = layoutForPrint(r, sa);
  const pad = 1; // cm around content
  const W = (L.width + 2 * pad) * 10,
    H = (L.height + 2 * pad) * 10;
  const cols = Math.max(1, Math.ceil(W / (tileW - overlap))),
    rows = Math.max(1, Math.ceil(H / (tileH - overlap)));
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
  line(`Seam allowance included: ${sa.toFixed(2)} cm (dashed line = seam line, solid = cutting line).`);
  line(`Print at 100% / "actual size". Check the 10 cm test square below before cutting.`);
  line(`Pages: ${cols} across × ${rows} down = ${cols * rows}. Trim the left/top margin of each page and align the corner marks.`);
  y += 2;
  for (const l of r.lines) line(`${LINE_LABEL[l.key]}: pattern ${l.original.toFixed(1)} → ${l.achieved.toFixed(1)} cm (full circumference)`);
  for (const v of r.verts) line(`${v.key}: ${v.original.toFixed(1)} → ${v.achieved.toFixed(1)} cm`);
  if (r.cup?.targetSize)
    line(`Cup: ${formatSize(r.cup.originalSize, 'EU')} → ${formatSize(r.cup.targetSize, 'EU')} EU (${formatSize(r.cup.targetSize, 'UK')} UK); rim = cup bed = ${r.cup.bedFinal.toFixed(1)} cm`);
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
  // page map
  const mapX = margin + 110,
    mapY = y + 35,
    k = Math.min(70 / W, 120 / H);
  doc.setFontSize(7);
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      doc.rect(mapX + j * tileW * k, mapY + i * tileH * k, tileW * k, tileH * k);
      doc.text(`${i + 1}-${j + 1}`, mapX + j * tileW * k + 1, mapY + i * tileH * k + 3);
    }

  const toMm = (p: Vec) => ({ x: (p.x + pad) * 10, y: (p.y + pad) * 10 });
  const poly = (pts: Vec[], ox: number, oy: number, closed: boolean) => {
    if (pts.length < 2) return;
    const q = pts.map(toMm);
    const rel: number[][] = [];
    for (let i = 1; i < q.length; i++) rel.push([q[i].x - q[i - 1].x, q[i].y - q[i - 1].y]);
    doc.lines(rel, q[0].x + ox, q[0].y + oy, [1, 1], 'S', closed);
  };

  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      doc.addPage([pw, ph], 'portrait');
      const ox = margin - j * tileW,
        oy = margin - i * tileH;
      doc.saveGraphicsState();
      doc.rect(margin, margin, tileW, tileH, null);
      doc.clip();
      doc.discardPath();
      for (const p of L.pieces) {
        doc.setDrawColor(0, 0, 0);
        doc.setLineWidth(0.35);
        doc.setLineDashPattern([], 0);
        poly(p.cut, ox, oy, true);
        doc.setLineWidth(0.2);
        doc.setLineDashPattern([2, 1.2], 0);
        poly(p.seam, ox, oy, true);
        for (const l of p.lines) {
          doc.setDrawColor(...hex(LINE_COLOR[l.key]));
          doc.setLineDashPattern(l.ghost ? [1, 1] : [4, 1, 1, 1], 0);
          poly([l.a, l.b], ox, oy, false);
          const a = toMm(l.a);
          doc.setFontSize(6);
          doc.setTextColor(...hex(LINE_COLOR[l.key]));
          doc.text(LINE_LABEL[l.key], a.x + ox + 1, a.y + oy - 0.8);
        }
        doc.setDrawColor(219, 39, 119);
        doc.setLineDashPattern([], 0);
        doc.setLineWidth(0.6);
        for (const mk of p.marks) poly(mk, ox, oy, false);
        for (const e of p.eyelets) {
          const c = toMm(e.c);
          const x = c.x + ox,
            y = c.y + oy;
          doc.setDrawColor(180, 83, 9);
          doc.setLineWidth(0.15);
          doc.setLineDashPattern([0.8, 0.5], 0);
          doc.circle(x, y, e.R * 10, 'S');
          doc.setDrawColor(0, 0, 0);
          doc.setLineWidth(0.25);
          doc.setLineDashPattern([], 0);
          doc.circle(x, y, e.r * 10, 'S');
          doc.setLineWidth(0.15);
          doc.line(x - 1.5, y, x + 1.5, y);
          doc.line(x, y - 1.5, x, y + 1.5);
        }
        const lb = toMm(p.label);
        doc.setTextColor(0, 0, 0);
        doc.setFontSize(10);
        doc.text(p.name, lb.x + ox, lb.y + oy, { align: 'center' });
        doc.setFontSize(7);
        doc.text(p.note, lb.x + ox, lb.y + oy + 4, { align: 'center' });
      }
      doc.restoreGraphicsState();
      // frame, corner marks, labels
      doc.setLineDashPattern([], 0);
      doc.setDrawColor(150, 150, 150);
      doc.setLineWidth(0.1);
      doc.rect(margin, margin, tileW, tileH);
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.3);
      for (const [cx, cy] of [
        [margin, margin],
        [margin + tileW, margin],
        [margin, margin + tileH],
        [margin + tileW, margin + tileH],
      ]) {
        doc.line(cx - 4, cy, cx + 4, cy);
        doc.line(cx, cy - 4, cx, cy + 4);
      }
      doc.setFontSize(8);
      doc.setTextColor(80, 80, 80);
      doc.text(`${project.name} — page ${i + 1}-${j + 1} (row-column) of ${rows}×${cols}`, margin, margin - 3);
    }
  doc.save(`${project.name.replace(/[^\w-]+/g, '_')}_${paper}.pdf`);
}
