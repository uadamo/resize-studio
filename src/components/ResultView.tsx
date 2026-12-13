import { useState } from 'react';
import { PatternPreview } from './PatternPreview';
import { SolveError } from './SolveError';
import type { SolveResult } from '../engine/solve';
import { DEFAULT_EXPORT, LINE_COLOR, LINE_LABEL, VERT_LABEL, type ExportOpts, type Project } from '../model/types';
import { formatSize } from '../engine/sizing';

import { download, exportSvgString } from '../export/svg';

interface Props {
  project: Project;
  setProject: (p: Project) => void;
  result: SolveResult | null;
  error: string | null;
  onUndo?: () => void;
  onResetCurves?: () => void;
}

export function ResultView({ project, setProject, result, error, onUndo, onResetCurves }: Props) {
  const [showOrig, setShowOrig] = useState(true);
  const [showLines, setShowLines] = useState(true);
  const opts = { ...DEFAULT_EXPORT, ...project.exportOpts };
  const sa = opts.sa;
  const setOpts = (patch: Partial<ExportOpts>) => setProject({ ...project, exportOpts: { ...opts, ...patch } });
  const optNum = (v: number | null | undefined, on: (v: number | null) => void, title: string) => (
    <input
      className="num"
      type="number"
      step={0.1}
      min={0}
      value={v ?? ''}
      placeholder={String(sa)}
      title={title}
      onChange={(e) => on(e.target.value === '' ? null : Math.max(0, +e.target.value))}
    />
  );
  const [showSa, setShowSa] = useState(false);
  const [paper, setPaper] = useState<'A4' | 'Letter'>('A4');

  if (error)
    return (
      <div className="result-page">
        <SolveError error={error} onUndo={onUndo} onResetCurves={onResetCurves} />
      </div>
    );
  if (!result) return <div className="result-page">Add pieces to see a result.</div>;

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
            Seam allowance <input className="num" type="number" step={0.1} min={0} value={sa} onChange={(e) => setOpts({ sa: Math.max(0, +e.target.value) })} /> cm
          </label>
          <label title="Top and bottom edges; 0 if they will be bound">
            edges {optNum(opts.saEdges, (v) => setOpts({ saEdges: v }), 'Top and bottom edges (empty = same as seams, 0 = bound edge)')}
          </label>
          <label>
            CB {optNum(opts.saCB, (v) => setOpts({ saCB: v }), 'Centre back edge (empty = same as seams)')}
          </label>
          <label className="check">
            <input type="checkbox" checked={!!opts.notches} onChange={(e) => setOpts({ notches: e.target.checked })} /> Notches
          </label>
          <label className="check">
            <input type="checkbox" checked={!!opts.modesty} onChange={(e) => setOpts({ modesty: e.target.checked })} /> Modesty panel
          </label>
          <select value={paper} onChange={(e) => setPaper(e.target.value as 'A4' | 'Letter')}>
            <option>A4</option>
            <option>Letter</option>
          </select>
          <button className="primary" onClick={() => import('../export/pdf').then((m) => m.exportPdf(project, r, paper))}>
            Download PDF (1:1, tiled)
          </button>
          <button onClick={() => download(`${project.name.replace(/[^\w-]+/g, '_')}.svg`, exportSvgString(project, r), 'image/svg+xml')}>SVG</button>
        </div>
        <div className="tool-help">Drag with the left mouse button to measure. Scroll to zoom; right-drag to pan. Original (grey, dashed) and new pieces are aligned on the waist line.</div>
        <PatternPreview result={r} showOrig={showOrig} showLines={showLines} showSa={showSa} exportOpts={opts} showTrueCup={!!project.m.showTrueCup} />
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
                {r.cup.rimTrueSize != null && (
                  <tr>
                    <td>True-size cup rim (bra size alone)</td>
                    <td>
                      {r.cup.rimTrueSize.toFixed(2)} ({(r.cup.bedFinal - r.cup.rimTrueSize >= 0 ? '+' : '') + (r.cup.bedFinal - r.cup.rimTrueSize).toFixed(2)} cm on the
                      cup line)
                    </td>
                  </tr>
                )}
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
            {r.cup.middleSeam && (() => {
              const ms = r.cup.middleSeam;
              const lo = ms.lower.reduce((t, x) => t + x.now, 0),
                hi = ms.upper.reduce((t, x) => t + x.now, 0);
              return (
                <p className="muted">
                  Middle seam: lower {ms.lower.map((l) => `${l.piece} ${l.now.toFixed(2)}`).join(' + ')} = <b>{lo.toFixed(2)}</b> cm · upper{' '}
                  {ms.upper.map((l) => `${l.piece} ${l.now.toFixed(2)}`).join(' + ')} = <b>{hi.toFixed(2)}</b> cm{' '}
                  {ms.lower.length > 0 && ms.upper.length > 0 && <span className={Math.abs(lo - hi) <= 0.3 ? 'ok' : 'bad'}>Δ {((hi - lo) * 10).toFixed(1)} mm</span>}
                </p>
              );
            })()}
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
