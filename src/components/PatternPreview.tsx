import { useMemo } from 'react';
import { Canvas } from './Canvas';
import type { SolveResult } from '../engine/solve';
import type { LineGeo } from '../engine/deform';
import { bbox, flattenOutline, forwardIds, openPathD, pathD } from '../engine/outline';
import { LINE_COLOR, type Anchor } from '../model/types';
import { offsetPolygon } from '../export/offset';

interface Props {
  result: SolveResult;
  showOrig?: boolean;
  showLines?: boolean;
  showSa?: boolean;
  sa?: number;
}

/** Canvas showing the resized pieces (solid) over the original ones (grey, dashed). */
export function PatternPreview({ result, showOrig = true, showLines = true, showSa = false, sa = 0 }: Props) {
  // placement: corset pieces aligned on their waist (CF-side point), cups below
  const placed = useMemo(() => {
    
    let X = 0;
    const corset = result.corset.map((c, idx) => {
      // align original and new on the waist line: at centre front for the first piece, at the middle otherwise
      const anchor = (l: LineGeo) => (idx === 0 ? l.L : { x: (l.L.x + l.R.x) / 2, y: (l.L.y + l.R.y) / 2 });
      const wo = anchor(c.origLines.find((l) => l.key === 'waist')!);
      const wn = anchor(c.lines.find((l) => l.key === 'waist')!);
      const bo = bbox(c.orig),
        bn = bbox(c.out);
      const left = Math.min(bo.minX - wo.x, bn.minX - wn.x);
      const right = Math.max(bo.maxX - wo.x, bn.maxX - wn.x);
      const tx = X - left;
      X += right - left + 3;
      const cp = (id: string) => c.out.find((a) => a.id === id)!;
      const ghosts = c.lines.flatMap((l) => {
        const g: { a: { x: number; y: number }; b: { x: number; y: number } }[] = [];
        const near = (ids: string[], pt: { x: number; y: number }) =>
          ids.map(cp).reduce((a, b) => (Math.abs(b.y - pt.y) < Math.abs(a.y - pt.y) ? b : a));
        if (l.ghostL) g.push({ a: near([c.corners.tl, c.corners.bl], l.L), b: l.L });
        if (l.ghostR) g.push({ a: near([c.corners.tr, c.corners.br], l.R), b: l.R });
        return g;
      });
      return { c, ghosts, lines: c.lines, range: c.cupLine, to: { x: tx - wo.x, y: -wo.y }, tn: { x: tx - wn.x, y: -wn.y } };
    });
    const maxY = Math.max(0, ...result.corset.map((c) => bbox(c.out).maxY - c.lines.find((l) => l.key === 'waist')!.L.y));
    let CX = 0;
    const cups = result.cups.map((c) => {
      const bo = bbox(c.orig),
        bn = bbox(c.out);
      const w = Math.max(bo.maxX - bo.minX, bn.maxX - bn.minX);
      const tx = CX - Math.min(bo.minX, bn.minX);
      CX += w + 3;
      const ty = maxY + 6 - Math.min(bo.minY, bn.minY);
      return { c, ghosts: [] as { a: { x: number; y: number }; b: { x: number; y: number } }[], lines: [] as LineGeo[], range: c.piece.rim, to: { x: tx, y: ty }, tn: { x: tx, y: ty } };
    });
    return { corset, cups };
  }, [result]);

  const fit = useMemo(() => {
    if (!placed) return null;
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    const acc = (o: Anchor[], t: { x: number; y: number }) => {
      const b = bbox(o);
      minX = Math.min(minX, b.minX + t.x);
      maxX = Math.max(maxX, b.maxX + t.x);
      minY = Math.min(minY, b.minY + t.y);
      maxY = Math.max(maxY, b.maxY + t.y);
    };
    for (const p of [...placed.corset, ...placed.cups]) {
      acc(p.c.out, p.tn);
      acc(p.c.orig, p.to);
    }
    return { minX: minX - 2, minY: minY - 2, maxX: maxX + 2, maxY: maxY + 2 };
  }, [placed]);


  if (!placed) return null;
  return (
        <Canvas fit={fit} fitKey={String(result.corset.length + result.cups.length)} measure>
          {(view) => (
            <g>
              {[...placed.corset, ...placed.cups].map(({ c, ghosts, lines, range, to, tn }) => (
                <g key={c.piece.id}>
                  {showOrig && (
                    <g transform={`translate(${to.x} ${to.y})`}>
                      <path d={pathD(c.orig)} className="orig" vectorEffect="non-scaling-stroke" />
                    </g>
                  )}
                  <g transform={`translate(${tn.x} ${tn.y})`}>
                    {showSa && sa > 0 && (
                      <polygon
                        points={offsetPolygon(flattenOutline(c.out, 0.02), sa)
                          .map((p) => `${p.x},${p.y}`)
                          .join(' ')}
                        className="sa"
                        vectorEffect="non-scaling-stroke"
                      />
                    )}
                    <path d={pathD(c.out)} className="newpiece" vectorEffect="non-scaling-stroke" />
                    {ghosts.map((g, i) => (
                      <line key={i} x1={g.a.x} y1={g.a.y} x2={g.b.x} y2={g.b.y} className="ghost-ext" vectorEffect="non-scaling-stroke" />
                    ))}
                    {showLines &&
                      lines.map((l) => (
                        <g key={l.key}>
                          <line
                            x1={l.L.x}
                            y1={l.L.y}
                            x2={l.R.x}
                            y2={l.R.y}
                            stroke={LINE_COLOR[l.key]}
                            strokeWidth={1.5}
                            strokeDasharray={l.ghostL || l.ghostR ? '5 4' : undefined}
                            vectorEffect="non-scaling-stroke"
                          />
                        </g>
                      ))}
                    {range && (
                      <path d={openPathD(c.out, forwardIds(c.out, range.from, range.to))} className="range cup" vectorEffect="non-scaling-stroke" />
                    )}
                    <text x={(bbox(c.out).minX + bbox(c.out).maxX) / 2} y={bbox(c.out).minY - 8 / view.s} fontSize={12 / view.s} textAnchor="middle" className="piece-label">
                      {c.piece.name}
                    </text>
                  </g>
                </g>
              ))}
            </g>
          )}
        </Canvas>
  );
}
