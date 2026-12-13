import type { SolveResult } from '../engine/solve';
import { layoutForPrint } from './layout';
import { LINE_COLOR, LINE_LABEL } from '../model/types';
import type { Vec } from '../engine/geom';

export function exportSvgString(r: SolveResult, sa: number): string {
  const L = layoutForPrint(r, sa);
  const pad = 1;
  const W = L.width + 2 * pad,
    H = L.height + 2 * pad;
  const pts = (p: Vec[]) => p.map((q) => `${(q.x + pad).toFixed(3)},${(q.y + pad).toFixed(3)}`).join(' ');
  let body = '';
  for (const p of L.pieces) {
    body += `<g><title>${p.name}</title>`;
    body += `<polygon points="${pts(p.cut)}" fill="none" stroke="#000" stroke-width="0.04"/>`;
    body += `<polygon points="${pts(p.seam)}" fill="none" stroke="#000" stroke-width="0.025" stroke-dasharray="0.2 0.12"/>`;
    for (const l of p.lines)
      body += `<polyline points="${pts([l.a, l.b])}" stroke="${LINE_COLOR[l.key]}" stroke-width="0.03" stroke-dasharray="${l.ghost ? '0.1 0.1' : '0.4 0.1 0.1 0.1'}"/><text x="${(l.a.x + pad + 0.1).toFixed(2)}" y="${(l.a.y + pad - 0.1).toFixed(2)}" font-size="0.6" fill="${LINE_COLOR[l.key]}">${LINE_LABEL[l.key]}</text>`;
    for (const m of p.marks) body += `<polyline points="${pts(m)}" fill="none" stroke="#db2777" stroke-width="0.06"/>`;
    for (const e of p.eyelets) {
      const x = (e.c.x + pad).toFixed(3),
        y = (e.c.y + pad).toFixed(3);
      body += `<circle cx="${x}" cy="${y}" r="${e.R.toFixed(3)}" fill="none" stroke="#b45309" stroke-width="0.02" stroke-dasharray="0.08 0.05"/>`;
      body += `<circle cx="${x}" cy="${y}" r="${e.r.toFixed(3)}" fill="none" stroke="#000" stroke-width="0.025"/>`;
      body += `<path d="M${(e.c.x + pad - 0.15).toFixed(3)} ${y}h0.3M${x} ${(e.c.y + pad - 0.15).toFixed(3)}v0.3" stroke="#000" stroke-width="0.015"/>`;
    }
    body += `<text x="${(p.label.x + pad).toFixed(2)}" y="${(p.label.y + pad).toFixed(2)}" font-size="1" text-anchor="middle">${p.name}</text>`;
    body += `<text x="${(p.label.x + pad).toFixed(2)}" y="${(p.label.y + pad + 0.8).toFixed(2)}" font-size="0.6" text-anchor="middle">${p.note}</text></g>\n`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W.toFixed(2)}cm" height="${H.toFixed(2)}cm" viewBox="0 0 ${W.toFixed(3)} ${H.toFixed(3)}">
${body}</svg>`;
}

export function download(name: string, data: string | Blob, type = 'application/octet-stream') {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
