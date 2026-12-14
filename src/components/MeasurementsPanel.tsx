import { useMemo, useRef, useState } from 'react';
import type { SolveResult } from '../engine/solve';
import { PatternPreview } from './PatternPreview';
import { SolveError } from './SolveError';
import { DEFAULT_EYELETS, LINE_COLOR, LINE_KEYS, LINE_LABEL, VERT_KEYS, VERT_LINE, type EyeletSettings, type LineKey, type MeasureInput, type Project } from '../model/types';
import { lineOffsetsOf, normalize } from '../model/normalize';
import { gapAt } from '../engine/solve';
import { prepare } from '../engine/deform';
import { dist } from '../engine/geom';
import { EU_BANDS, EU_CUPS, breastModel, formatSize, sizeFromBody, cupScale } from '../engine/sizing';

interface Props {
  onUndo?: () => void;
  onResetCurves?: () => void;
  result: SolveResult | null;
  error: string | null;
  project: Project;
  setProject: (p: Project) => void;
  pushHistory: () => void;
}

export function MeasurementsPanel({ project, setProject, pushHistory, result, error, onUndo, onResetCurves }: Props) {
  const p = normalize(project);
  const offs = lineOffsetsOf(project);
  const [editCurves, setEditCurves] = useState(false);
  // functional updates so several edits in one event (e.g. "reset all") do not overwrite each other
  const latest = useRef(project);
  latest.current = project;
  const setProjectRef = useRef((f: (p: Project) => Project) => {
    latest.current = f(latest.current);
    setProject(latest.current);
  });
  setProjectRef.current = (f) => {
    latest.current = f(latest.current);
    setProject(latest.current);
  };
  const m = project.m;
  const setM = (patch: Partial<Project['m']>) => setProject({ ...project, m: { ...project.m, ...patch } });

  // derived pattern measurements
  const derived = useMemo(() => {
    try {
      const keys = LINE_KEYS.filter((k) => p.enabledLines[k] || k === 'waist');
      const preps = p.pieces.filter((x) => x.outline.length >= 3).map((pc, i, arr) =>
        prepare(pc, { keys, isFirst: i === 0, isLast: i === arr.length - 1, smoothGradedStraights: false }),
      );
      const circ: Partial<Record<LineKey, number>> = {};
      const perPiece: Partial<Record<LineKey, number[]>> = {};
      for (const k of keys) {
        perPiece[k] = preps.map((pr) => {
          const l = pr.lines.find((x) => x.key === k)!;
          return dist(l.L, l.R);
        });
        circ[k] = 2 * perPiece[k]!.reduce((a, b) => a + b, 0);
      }
      const vert: Record<string, number> = {};
      if (preps.length) {
        const w = preps[0].lines.find((l) => l.key === 'waist')!.L;
        for (const vk of VERT_KEYS) {
          const l = preps[0].lines.find((x) => x.key === VERT_LINE[vk]);
          if (l) vert[vk] = Math.abs(l.L.y - w.y);
        }
      }
      return { circ, perPiece, vert, error: null as string | null };
    } catch (e) {
      return { circ: {}, perPiece: {}, vert: {}, error: String((e as Error).message ?? e) };
    }
  }, [p]);

  const size = m.bodyBust && m.bodyUnderbust && m.bodyBust > m.bodyUnderbust ? sizeFromBody(m.bodyBust, m.bodyUnderbust) : null;

  return (
    <div className="measure-split">
    <div className="measure-page">
      <div className="card info">
        Changes apply instantly. The preview on the right shows the resized pattern: solid outlines are the new pieces, grey
        dashed outlines are the original. The <b>Result</b> columns show the lengths actually achieved. Download the pattern from{' '}
        <b>4 · Result &amp; export</b>.
      </div>
      <section className="card">
        <h3>Horizontal lines (full circumference)</h3>
        <p className="muted">
          Pattern values are derived from the pieces × 2 (both halves). Enter the body measurement; ease is added to it (use a
          negative value for waist reduction), and the lacing gap is taken off, so the back edges stay apart when the corset
          is laced. Leave the measurement empty to keep the pattern's size.
        </p>
        <div className="row">
          <label>
            Lacing gap at the back{' '}
            <input
              className="num"
              type="number"
              step={0.5}
              min={0}
              value={m.lacingGap ?? 0}
              onChange={(e) => setM({ lacingGap: Math.max(0, +e.target.value || 0) })}
            />{' '}
            cm (all lines; override per line in the Gap column)
          </label>
        </div>
        {(m.lacingGap ?? 0) === 0 && !Object.keys(m.lacingGapAt ?? {}).length && (
          <p className="muted">
            A gap of 0 means the corset closes edge to edge at the back. Makers usually leave 3–5 cm (a parallel gap is the
            aim), so there is room to lace tighter or looser.
          </p>
        )}
        {derived.error && <p className="error">{derived.error}</p>}
        <table className="grid">
          <thead>
            <tr>
              <th>Line</th>
              <th>Use</th>
              <th>Pattern now</th>
              <th>Measurement</th>
              <th>Ease</th>
              <th title="Lacing gap at the back, taken off the pattern">Gap</th>
              <th>Pattern target</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {LINE_KEYS.map((k) => (
              <tr key={k}>
                <td style={{ color: LINE_COLOR[k], fontWeight: 600 }}>{LINE_LABEL[k]}</td>
                <td>
                  <input
                    type="checkbox"
                    disabled={k === 'waist'}
                    checked={project.enabledLines[k]}
                    onChange={(e) => setProject({ ...project, enabledLines: { ...project.enabledLines, [k]: e.target.checked } })}
                  />
                </td>
                <td>{fmt(derived.circ[k])}</td>
                <MeasureCells v={m.circ[k]} on={(v) => setM({ circ: { ...m.circ, [k]: v } })} />
                <td>
                  <input
                    className="num"
                    type="number"
                    step={0.5}
                    min={0}
                    value={m.lacingGapAt?.[k] ?? ''}
                    placeholder={String(m.lacingGap ?? 0)}
                    title="Leave empty to use the lacing gap above"
                    onChange={(e) => {
                      const at = { ...(m.lacingGapAt ?? {}) };
                      if (e.target.value === '') delete at[k];
                      else at[k] = Math.max(0, +e.target.value);
                      setM({ lacingGapAt: at });
                    }}
                  />
                </td>
                <td>{m.circ[k].target != null ? fmt(m.circ[k].target! + m.circ[k].ease - gapAt(m, k)) : '—'}</td>
                <td className="ok">{fmt(result?.lines.find((l) => l.key === k)?.achieved)}</td>
              </tr>
            ))}
          </tbody>
        </table>
</section>

      <section className="card">
        <h3>Vertical lengths</h3>
        <p className="muted">
          Measured at centre front, from the waist. The waist stays in place. The <b>underbust</b> factor only moves the cup:
          the magenta cup line and the underbust line move toward or away from the waist, and seams that end on the cup line
          stretch to meet it. The pieces above the waist otherwise keep their height. Everything <b>below</b> the waist,
          including the hip line and the bottom edge, is scaled by the upper-hip factor. The lines stay parallel and the same
          distance apart on every piece.
        </p>
        <table className="grid">
          <thead>
            <tr>
              <th>Length</th>
              <th>Pattern now</th>
              <th>Measurement</th>
              <th>Ease</th>
              <th>Factor</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {(['waistToUnderbust', 'waistToUpperHip'] as const).map((k) => {
              const o = derived.vert[k] ?? (k === 'waistToUnderbust' ? Math.abs(offs.underbust) : offs.upperHip);
              const t = m.vert[k].target != null ? m.vert[k].target! + m.vert[k].ease : null;
              return (
                <tr key={k}>
                  <td>{k === 'waistToUnderbust' ? 'Waist → underbust (cup start): how far above the waist the cup starts' : 'Waist → upper hip: how far below the waist the upper hip is'}</td>
                  <td>{fmt(o)}</td>
                  <MeasureCells v={m.vert[k]} on={(v) => setM({ vert: { ...m.vert, [k]: v } })} />
                  <td>{t != null && o ? `×${(t / o).toFixed(3)}` : '—'}</td>
                  <td className="ok">{fmt(result?.verts.find((v) => v.key === k)?.achieved)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {result?.verts.find((v) => v.key === 'waistToHip') && (
          <p className="muted">
            Hip line: {fmt(result.verts.find((v) => v.key === 'waistToHip')!.original)} below the waist on the pattern →{' '}
            {fmt(result.verts.find((v) => v.key === 'waistToHip')!.achieved)} after resizing (follows the upper-hip factor).
          </p>
        )}
        <p className="muted">The positions of the lines on the original pattern are set in tab 1 (drag them on any piece).</p>
      </section>

      <section className="card">
        <h3>Where the extra width goes</h3>
        <p className="muted">
          Centre front and centre back are never changed. Each seam gets a share of the change, split between the two pieces it
          joins. Weight 0 locks a seam; 2 gives it twice the share.
        </p>
        <table className="grid">
          <thead>
            <tr>
              <th>Seam</th>
              <th>Weight</th>
            </tr>
          </thead>
          <tbody>
            {p.m.seamWeights.map((w, i) => (
              <tr key={i}>
                <td>
                  {p.pieces[i]?.name} / {p.pieces[i + 1]?.name}
                </td>
                <td>
                  <input
                    className="num"
                    type="number"
                    step={0.1}
                    min={0}
                    value={w}
                    onChange={(e) => {
                      const sw = p.m.seamWeights.slice();
                      sw[i] = Math.max(0, +e.target.value);
                      setM({ seamWeights: sw });
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <label className="check">
          <input type="checkbox" checked={m.trueSeams} onChange={(e) => setM({ trueSeams: e.target.checked })} /> Keep matching seams equally long
          (rebalances each seam's share between its two pieces)
        </label>
        <label className="check">
          <input type="checkbox" checked={m.smoothGradedStraights} onChange={(e) => setM({ smoothGradedStraights: e.target.checked })} /> Smooth
          graded straight seams (curve gently instead of bending at a line)
        </label>
      </section>

      <EyeletCard project={project} setProject={setProject} result={result} />

      <section className="card">
        <h3>Bust and cup</h3>
        <div className="form-grid">
          <label>
            Full bust <NumOpt v={m.bodyBust} on={(v) => setM({ bodyBust: v })} /> cm
          </label>
          <label>
            Underbust (body) <NumOpt v={m.bodyUnderbust} on={(v) => setM({ bodyUnderbust: v })} /> cm
          </label>
          <label>
            Apex to apex <NumOpt v={m.apexSpan} on={(v) => setM({ apexSpan: v })} /> cm
          </label>
          <label>
            Neck (shoulder point) to bust apex <NumOpt v={m.neckToBust} on={(v) => setM({ neckToBust: v })} /> cm
          </label>
        </div>
        {size && (
          <div className="size-box">
            <div>
              Bra size: <b>{formatSize(size.size, 'EU')}</b> EU · <b>{formatSize(size.size, 'UK')}</b> UK · <b>{formatSize(size.size, 'US')}</b> US
            </div>
            <div className="muted">
              Bust − underbust = {size.diff.toFixed(1)} cm (EN 13402: 2 cm per cup step, A = 12–14 cm). Band = underbust rounded to 5 cm.
            </div>
          </div>
        )}
        <div className="row">
          <label>
            Cup pattern was drafted for size{' '}
            <select value={m.cupOriginal.band} onChange={(e) => setM({ cupOriginal: { ...m.cupOriginal, band: +e.target.value } })}>
              {EU_BANDS.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
            <select value={m.cupOriginal.cup} onChange={(e) => setM({ cupOriginal: { ...m.cupOriginal, cup: +e.target.value } })}>
              {EU_CUPS.map((c, i) => (
                <option key={c} value={i}>
                  {c}
                </option>
              ))}
            </select>{' '}
            (EU) = {formatSize(m.cupOriginal, 'UK')} UK
          </label>
        </div>
        {size && <CupModelTable orig={m.cupOriginal} target={size.size} />}
        <p className="muted">
          The cup always fits the corset: its rim is scaled to the length of the cup line, whose depth is set by waist →
          underbust. Toward the apex the cup is scaled by bra size.
        </p>
        <label className="check">
          <input type="checkbox" checked={!!m.showTrueCup} onChange={(e) => setM({ showTrueCup: e.target.checked })} /> Show the{' '}
          <span className="legend-true">true-size cup</span> (scaled by bra size alone) as a blue dashed overlay on the cup pieces
        </label>
        {result?.cup?.rimTrueSize != null && (
          <div className="size-box">
            Cup line (fitted rim) <b>{result.cup.bedFinal.toFixed(2)} cm</b> · true-size rim <b>{result.cup.rimTrueSize.toFixed(2)} cm</b> ·{' '}
            <span className={Math.abs(result.cup.bedFinal - result.cup.rimTrueSize) > 1 ? 'bad' : 'ok'}>
              difference {(result.cup.bedFinal - result.cup.rimTrueSize >= 0 ? '+' : '') + (result.cup.bedFinal - result.cup.rimTrueSize).toFixed(2)} cm
            </span>
          </div>
        )}
      </section>
    </div>
    <aside className="live-preview">
      <div className="toolbar">
        <b>Live preview</b>
        <label className="check">
          <input type="checkbox" checked={editCurves} onChange={(e) => setEditCurves(e.target.checked)} /> Edit curves
        </label>
        {result && result.warnings.length > 0 && <span className="bad">{result.warnings.length} warning(s) — see Result tab</span>}
      </div>
      {error ? <div style={{ padding: 12 }}><SolveError error={error} onUndo={onUndo} onResetCurves={onResetCurves} /></div> : result ? (
        <PatternPreview
          result={result}
          showTrueCup={!!m.showTrueCup}
          editCurves={editCurves}
          onEditStart={pushHistory}
          onEdits={(pieceId, patch) =>
            setProjectRef.current((pr) => ({
              ...pr,
              pieces: pr.pieces.map((pc) => (pc.id === pieceId ? { ...pc, ...patch } : pc)),
              cupPieces: pr.cupPieces.map((pc) => (pc.id === pieceId ? { ...pc, ...patch } : pc)),
            }))
          }
        />
      ) : null}
    </aside>
    </div>
  );
}

function EyeletCard({ project, setProject, result }: { project: Project; setProject: (p: Project) => void; result: SolveResult | null }) {
  const es: EyeletSettings = { ...DEFAULT_EYELETS, ...project.eyelets };
  const set = (patch: Partial<EyeletSettings>) => setProject({ ...project, eyelets: { ...es, ...patch } });
  const cbName = project.pieces[project.pieces.length - 1]?.name ?? 'centre back';
  const e = result?.eyelets;
  const num = (v: number, on: (v: number) => void, step = 0.1, min = 0) => (
    <input className="num" type="number" step={step} min={min} value={+v.toFixed(3)} onChange={(ev) => ev.target.value !== '' && on(Math.max(min, +ev.target.value))} />
  );
  return (
    <section className="card">
      <h3>Centre back eyelets</h3>
      <label className="check">
        <input type="checkbox" checked={es.enabled} onChange={(ev) => set({ enabled: ev.target.checked })} /> Add lacing eyelets to{' '}
        <b>{cbName}</b> (the last piece), along its centre back edge
      </label>
      {es.enabled && (
        <>
          <p className="muted">
            The spacing between the eyelets is always equal. Whatever length is left over goes to the top and bottom ends, so
            those gaps can differ from the spacing.
          </p>
          <div className="row">
            <label className="check">
              <input type="radio" checked={es.mode === 'count'} onChange={() => set({ mode: 'count' })} /> Number of eyelets{' '}
              {num(es.count, (v) => set({ count: Math.round(v) }), 1, 1)}: spread from the top end distance to the bottom end distance
            </label>
          </div>
          <div className="row">
            <label className="check">
              <input type="radio" checked={es.mode === 'spacing'} onChange={() => set({ mode: 'spacing' })} /> Spacing{' '}
              {num(es.spacing, (v) => set({ spacing: v }), 0.1, 0.1)} cm (centre to centre): as many eyelets as fit, centred
            </label>
          </div>
          <div className="form-grid">
            <label>
              Hole diameter {num(es.hole * 10, (v) => set({ hole: v / 10 }), 0.5)} mm
            </label>
            <label>
              Rim width {num(es.rim * 10, (v) => set({ rim: v / 10 }), 0.5)} mm → eyelet Ø {((es.hole + 2 * es.rim) * 10).toFixed(1)} mm
            </label>
            <label>
              Centre back edge → eyelet centre {num(es.fromEdge, (v) => set({ fromEdge: v }))} cm
            </label>
            <label>
              Top / bottom edge → nearest eyelet centre, at least {num(es.endMargin, (v) => set({ endMargin: v }))} cm
            </label>
          </div>
          <p className="muted">
            Distances are measured from the finished edges (the seam line, without seam allowance). Eyelets are placed on the
            resized pattern.
          </p>
          {e && e.centers.length > 0 && (
            <div className="size-box eyelet-summary">
              <div>
                <b>{e.centers.length}</b> eyelets, <b>{e.pitch.toFixed(2)} cm</b> apart (centre to centre)
                {e.centers.length > 1 && <> · {((e.pitch - 2 * e.outerR) * 10).toFixed(1)} mm between the rims</>}
              </div>
              <div className="muted">
                First eyelet {e.top.toFixed(2)} cm from the top edge, last {e.bottom.toFixed(2)} cm from the bottom edge. Rim edge{' '}
                {((es.fromEdge - e.outerR) * 10).toFixed(1)} mm from the centre back edge. Eyelet line length {e.length.toFixed(2)} cm.
              </div>
              {e.warnings.map((w, i) => (
                <div key={i} className="bad">
                  {w}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function CupModelTable({ orig, target }: { orig: { band: number; cup: number }; target: { band: number; cup: number } }) {
  const a = breastModel(orig),
    b = breastModel(target);
  const sc = cupScale(orig, target);
  return (
    <table className="grid small">
      <thead>
        <tr>
          <th />
          <th>Pattern cup ({formatSize(orig, 'EU')})</th>
          <th>Target ({formatSize(target, 'EU')})</th>
          <th>Scale</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>Breast root / wire width</td>
          <td>{a.rootWidth.toFixed(1)} cm</td>
          <td>{b.rootWidth.toFixed(1)} cm</td>
          <td>×{sc.rim.toFixed(3)} along the rim</td>
        </tr>
        <tr>
          <td>Projection</td>
          <td>{a.projection.toFixed(1)} cm</td>
          <td>{b.projection.toFixed(1)} cm</td>
          <td />
        </tr>
        <tr>
          <td>Rim → apex arc</td>
          <td>{a.meridian.toFixed(1)} cm</td>
          <td>{b.meridian.toFixed(1)} cm</td>
          <td>×{sc.depth.toFixed(3)} toward apex</td>
        </tr>
        <tr>
          <td>Volume (model)</td>
          <td>{Math.round(a.volumeMl)} ml</td>
          <td>{Math.round(b.volumeMl)} ml</td>
          <td />
        </tr>
      </tbody>
    </table>
  );
}

function MeasureCells({ v, on }: { v: MeasureInput; on: (v: MeasureInput) => void }) {
  return (
    <>
      <td>
        <NumOpt v={v.target} on={(t) => on({ ...v, target: t })} />
      </td>
      <td>
        <input className="num" type="number" step={0.5} value={v.ease} onChange={(e) => on({ ...v, ease: +e.target.value || 0 })} />
      </td>
    </>
  );
}

function NumOpt({ v, on }: { v: number | null; on: (v: number | null) => void }) {
  return (
    <input
      className="num"
      type="number"
      step={0.1}
      value={v ?? ''}
      placeholder="—"
      onChange={(e) => on(e.target.value === '' ? null : +e.target.value)}
    />
  );
}

const fmt = (x: number | undefined | null) => (x == null || !Number.isFinite(x) ? '—' : `${x.toFixed(2)} cm`);
