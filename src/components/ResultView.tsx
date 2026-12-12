import { useMemo, useState } from 'react';
import { Canvas } from './Canvas';
import type { SolveResult } from '../engine/solve';
import type { LineGeo } from '../engine/deform';
import { bbox, flattenOutline, forwardIds, openPathD, pathD } from '../engine/outline';
import { LINE_COLOR, LINE_LABEL, VERT_LABEL, type Anchor, type Project } from '../model/types';
import { formatSize } from '../engine/sizing';
import { offsetPolygon } from '../export/offset';

import { download, exportSvgString } from '../export/svg';

interface Props {
  project: Project;
  result: SolveResult | null;
  error: string | null;
}

export function ResultView({ project, result, error }: Props) {
  const [showOrig, setShowOrig] = useState(true);
  const [showLines, setShowLines] = useState(true);
  const [sa, setSa] = useState(0.5);
  const [showSa, setShowSa] = useState(false);
  const [paper, setPaper] = useState<'A4' | 'Letter'>('A4');

  // placement: corset pieces aligned on their waist (CF-side point), cups below
  const placed = useMemo(() => {
    if (!result) return null;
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

  if (error)
    return (
      <div className="result-page">
        <div className="card error">
          <h3>Can't resize yet</h3>
          <p>{error}</p>
        </div>
      </div>
    );
  if (!result || !placed) return <div className="result-page">Add pieces to see a result.</div>;

  const r = result;
  return (
    <div className="result">
      <section className="stage">
        <div className="toolbar">
          <label className="check">
            <input type="checkbox" checked={showOrig} onChange={(e) => setShowOrig(e.target.checked)} /> Original (grey)
          </label>
          <label className="check">
            <input type="checkbox" checked={showLines} onChange={(e) => setShowLines(e.target.checked)} /> Reference lines
          </label>
          <label className="check">
            <input type="checkbox" checked={showSa} onChange={(e) => setShowSa(e.target.checked)} /> Seam allowance
          </label>
          <span className="sep" />
          <label>
            Seam allowance <input className="num" type="number" step={0.1} min={0} value={sa} onChange={(e) => setSa(Math.max(0, +e.target.value))} /> cm
          </label>
          <select value={paper} onChange={(e) => setPaper(e.target.value as 'A4' | 'Letter')}>
            <option>A4</option>
            <option>Letter</option>
          </select>
          <button className="primary" onClick={() => import('../export/pdf').then((m) => m.exportPdf(project, r, sa, paper))}>
            Download PDF (1:1, tiled)
          </button>
          <button onClick={() => download(`${project.name.replace(/[^\w-]+/g, '_')}.svg`, exportSvgString(r, sa), 'image/svg+xml')}>SVG</button>
        </div>
        <div className="tool-help">Drag with the left mouse button to measure. Scroll to zoom; right-drag to pan. Original (grey, dashed) and new pieces are aligned on the waist line.</div>
        <Canvas fit={fit} fitKey={String(r.corset.length + r.cups.length)} measure>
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
      </section>
      <aside className="report">
        {r.warnings.length > 0 && (
          <div className="card warn">
            <h4>Check</h4>
            <ul>
              {r.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="card">
          <h4>Circumferences</h4>
          <table className="grid small">
            <thead>
              <tr>
                <th />
                <th>Before</th>
                <th>Target</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {r.lines.map((l) => (
                <tr key={l.key}>
                  <td style={{ color: LINE_COLOR[l.key] }}>{LINE_LABEL[l.key]}</td>
                  <td>{l.original.toFixed(2)}</td>
                  <td>{l.target.toFixed(2)}</td>
                  <td className={Math.abs(l.achieved - l.target) < 0.05 ? 'ok' : 'bad'}>{l.achieved.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h4>Vertical (centre front)</h4>
          <table className="grid small">
            <tbody>
              {r.verts.map((v) => (
                <tr key={v.key}>
                  <td>{VERT_LABEL[v.key].split(',')[0]}</td>
                  <td>{v.original.toFixed(2)}</td>
                  <td>→</td>
                  <td className={Math.abs(v.achieved - v.target) < 0.05 ? 'ok' : 'bad'}>{v.achieved.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {r.cup && (
          <div className="card">
            <h4>Cup</h4>
            {r.cup.targetSize ? (
              <p>
                {formatSize(r.cup.originalSize, 'EU')} → <b>{formatSize(r.cup.targetSize, 'EU')}</b> EU ({formatSize(r.cup.targetSize, 'UK')} UK,{' '}
                {formatSize(r.cup.targetSize, 'US')} US)
              </p>
            ) : (
              <p className="muted">Enter full bust and underbust to size the cup.</p>
            )}
            <table className="grid small">
              <tbody>
                <tr>
                  <td>Cup bed (corset), original</td>
                  <td>{r.cup.bedOriginal.toFixed(2)}</td>
                </tr>
                <tr>
                  <td>Cup rim, original</td>
                  <td className={Math.abs(r.cup.bedOriginal - r.cup.rimOriginal) < 0.2 ? 'ok' : 'bad'}>{r.cup.rimOriginal.toFixed(2)}</td>
                </tr>
                <tr>
                  <td>Cup bed after resize</td>
                  <td>{r.cup.bedFinal.toFixed(2)}</td>
                </tr>
                <tr>
                  <td>Cup rim after resize</td>
                  <td className={Math.abs(r.cup.bedFinal - r.cup.rimFinal) < 0.05 ? 'ok' : 'bad'}>{r.cup.rimFinal.toFixed(2)}</td>
                </tr>
                <tr>
                  <td>Cup scale (along rim × toward apex)</td>
                  <td>
                    ×{r.cup.cupSx.toFixed(3)} × {r.cup.cupSy.toFixed(3)}
                  </td>
                </tr>
                <tr>
                  <td>Cup bed depth factor</td>
                  <td>×{r.cup.bedDepthFactor.toFixed(3)}</td>
                </tr>
                {r.cup.apexSpanPattern != null && (
                  <tr>
                    <td>Cup centres apart (pattern ≈)</td>
                    <td>
                      {r.cup.apexSpanPattern.toFixed(1)}
                      {project.m.apexSpan ? ` (measured ${project.m.apexSpan})` : ''}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {r.cup.cupSeams.map((s) => (
              <p key={s.label} className="muted">
                Cup seam “{s.label}”: {s.lengths.map((l) => `${l.piece} ${l.now.toFixed(2)}`).join(' / ')} cm
              </p>
            ))}
          </div>
        )}
        <div className="card">
          <h4>Seams (both sides of each seam)</h4>
          {r.seams.map((s, i) => (
            <details key={i}>
              <summary>
                {s.between[0]} / {s.between[1]}: {s.totalA.toFixed(2)} / {s.totalB.toFixed(2)} cm{' '}
                <span className={Math.abs(s.totalA - s.totalB) <= Math.abs(s.origTotalA - s.origTotalB) + 0.05 ? 'ok' : 'bad'}>
                  Δ {((s.totalA - s.totalB) * 10).toFixed(1)} mm
                </span>
              </summary>
              <table className="grid small">
                <thead>
                  <tr>
                    <th>Section</th>
                    <th>Before</th>
                    <th>After</th>
                  </tr>
                </thead>
                <tbody>
                  {s.sections.map((x) => (
                    <tr key={x.label}>
                      <td>{x.label}</td>
                      <td>
                        {x.origA.toFixed(2)} / {x.origB.toFixed(2)}
                      </td>
                      <td>
                        {x.newA.toFixed(2)} / {x.newB.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ))}
        </div>
      </aside>
    </div>
  );
}
