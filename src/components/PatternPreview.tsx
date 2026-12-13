import { useMemo, useRef, useState } from 'react';
import { add, sub, type Vec } from '../engine/geom';
import { fromFrame, runHandles, runsOf, toFrame } from '../engine/curveEdits';
import type { CurveEdit } from '../model/types';
import { Canvas } from './Canvas';
import type { SolveResult } from '../engine/solve';
import type { LineGeo } from '../engine/deform';
import { bbox, forwardIds, openPathD, pathD, rimRanges } from '../engine/outline';
import { LINE_COLOR, type Anchor, type ExportOpts } from '../model/types';
import { markPolylines, pieceGeometry, type PieceGeo } from '../export/pieces';

interface Props {
  result: SolveResult;
  showOrig?: boolean;
  showLines?: boolean;
  showSa?: boolean;
  /** cutting options: seam allowances, notches */
  exportOpts?: ExportOpts;
  /** draw the cup scaled by bra size alone over the fitted cup */
  showTrueCup?: boolean;
  /** enable hand-shaping of the resized curves between fixed points */
  editCurves?: boolean;
  onEditStart?: () => void;
  onEdits?: (pieceId: string, edits: Record<string, CurveEdit> | undefined) => void;
}

type Sel = { pieceId: string; key: string } | null;

/** Canvas showing the resized pieces (solid) over the original ones (grey, dashed). */
export function PatternPreview({ result, showOrig = true, showLines = true, showSa = false, exportOpts, showTrueCup = false, editCurves = false, onEditStart, onEdits }: Props) {
  const [sel, setSel] = useState<Sel>(null);
  const drag = useRef<{ pieceId: string; key: string; end: 'a' | 'b' } | null>(null);
  // piece positions are frozen while dragging so the layout does not shift under the mouse
  const frozen = useRef<Map<string, { to: Vec; tn: Vec }> | null>(null);
  // placement: corset pieces aligned on their waist (CF-side point), cups below
  const placed = useMemo(() => {
    
    let X = 0;
    const corset = result.corset.map((c, idx) => {
      // align original and new on the waist line: at centre front for the first piece, at the middle otherwise
      const anchor = (l: LineGeo) => (idx === 0 ? l.L : { x: (l.L.x + l.R.x) / 2, y: (l.L.y + l.R.y) / 2 });
      const wo = anchor(c.origLines.find((l) => l.key === 'waist')!);
      const wn = anchor(c.lines.find((l) => l.key === 'waist')!);
      const bo = bbox(c.piece.outline),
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
      return { c, ghosts, lines: c.lines, ranges: c.cupLine ? [c.cupLine] : [], to: { x: tx - wo.x, y: -wo.y }, tn: { x: tx - wn.x, y: -wn.y } };
    });
    const maxY = Math.max(0, ...result.corset.map((c) => bbox(c.out).maxY - c.lines.find((l) => l.key === 'waist')!.L.y));
    let CX = 0;
    const cups = result.cups.map((c) => {
      const bo = bbox(c.piece.outline),
        bn = bbox(c.out);
      const w = Math.max(bo.maxX - bo.minX, bn.maxX - bn.minX);
      const tx = CX - Math.min(bo.minX, bn.minX);
      CX += w + 3;
      const ty = maxY + 6 - Math.min(bo.minY, bn.minY);
      return { c, ghosts: [] as { a: { x: number; y: number }; b: { x: number; y: number } }[], lines: [] as LineGeo[], ranges: rimRanges(c.piece), to: { x: tx, y: ty }, tn: { x: tx, y: ty } };
    });
    return { corset, cups };
  }, [result]);

  const geo = useMemo(() => {
    try {
      return new Map(pieceGeometry(result, exportOpts).map((g) => [g.id, g]));
    } catch {
      return new Map<string, PieceGeo>();
    }
  }, [result, exportOpts]);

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
      acc(p.c.piece.outline, p.to);
    }
    return { minX: minX - 2, minY: minY - 2, maxX: maxX + 2, maxY: maxY + 2 };
  }, [placed]);


  if (!placed) return null;
  const pos = (id: string, to: Vec, tn: Vec) => frozen.current?.get(id) ?? { to, tn };
  const corsetById = new Map(placed.corset.map((p) => [p.c.piece.id, p]));

  const editOf = (pieceId: string, key: string): CurveEdit | null => {
    const pr = corsetById.get(pieceId);
    if (!pr) return null;
    const e = pr.c.piece.curveEdits?.[key];
    if (e) return e;
    const run = runsOf(pr.c.out).find((r) => r.key === key);
    if (!run) return null;
    const h = runHandles(pr.c.out, run);
    return { a: toFrame(h.a, h.A, h.B), b: toFrame(h.b, h.A, h.B) };
  };

  const onDown = (_p: Vec, _e: React.PointerEvent, target: Element) => {
    if (!editCurves) return false;
    const el = target.closest('[data-k]');
    const k = el?.getAttribute('data-k');
    const pieceId = el?.getAttribute('data-piece') ?? '';
    const key = el?.getAttribute('data-key') ?? '';
    if (k === 'run') {
      setSel({ pieceId, key });
      return false;
    }
    if (k === 'ch') {
      frozen.current = new Map([...placed.corset, ...placed.cups].map((p) => [p.c.piece.id, pos(p.c.piece.id, p.to, p.tn)]));
      drag.current = { pieceId, key, end: el!.getAttribute('data-end') as 'a' | 'b' };
      onEditStart?.();
      return true;
    }
    setSel(null);
    return false;
  };
  const onMove = (p: Vec) => {
    const d = drag.current;
    if (!d || !onEdits) return;
    const pr = corsetById.get(d.pieceId);
    if (!pr) return;
    const run = runsOf(pr.c.out).find((r) => r.key === d.key);
    const cur = editOf(d.pieceId, d.key);
    if (!run || !cur) return;
    const { A, B } = runHandles(pr.c.out, run);
    const local = sub(p, pos(d.pieceId, pr.to, pr.tn).tn);
    const h = sub(local, d.end === 'a' ? A : B);
    const next: CurveEdit = { ...cur, [d.end]: toFrame(h, A, B) };
    onEdits(d.pieceId, { ...(pr.c.piece.curveEdits ?? {}), [d.key]: next });
  };
  const onUp = () => {
    drag.current = null;
    frozen.current = null;
  };

  const selPiece = sel ? corsetById.get(sel.pieceId) : undefined;
  const selEdited = !!(sel && selPiece?.c.piece.curveEdits?.[sel.key]);
  const nEdits = placed.corset.reduce((n, p) => n + Object.keys(p.c.piece.curveEdits ?? {}).length, 0);

  return (
    <>
        {editCurves && (
          <div className="curve-bar">
            {sel ? (
              <>
                <span>
                  {selPiece?.c.piece.name}: drag the blue handles to shape this curve. Its end points stay fixed.
                </span>
                <button disabled={!selEdited} onClick={() => {
                  if (!selPiece || !onEdits) return;
                  onEditStart?.();
                  const e = { ...(selPiece.c.piece.curveEdits ?? {}) };
                  delete e[sel.key];
                  onEdits(sel.pieceId, Object.keys(e).length ? e : undefined);
                }}>Reset this curve</button>
              </>
            ) : (
              <span>Click an edge between two fixed points (grey squares) to shape it.</span>
            )}
            <button disabled={!nEdits} onClick={() => {
              if (!onEdits) return;
              onEditStart?.();
              for (const p of placed.corset) if (p.c.piece.curveEdits) onEdits(p.c.piece.id, undefined);
              setSel(null);
            }}>Reset all curves ({nEdits})</button>
          </div>
        )}
        <Canvas fit={fit} fitKey={String(result.corset.length + result.cups.length)} measure={!editCurves} onDown={onDown} onMove={onMove} onUp={onUp}>
          {(view) => (
            <g>
              {[...placed.corset, ...placed.cups].map(({ c, ghosts, lines, ranges, to: to0, tn: tn0 }) => {
                const { to, tn } = pos(c.piece.id, to0, tn0);
                const isCorset = corsetById.has(c.piece.id);
                return (
                <g key={c.piece.id}>
                  {showOrig && (
                    <g transform={`translate(${to.x} ${to.y})`}>
                      <path d={pathD(c.piece.outline)} className="orig" vectorEffect="non-scaling-stroke" />
                    </g>
                  )}
                  <g transform={`translate(${tn.x} ${tn.y})`}>
                    {showSa && geo.get(c.piece.id) && (
                      <g>
                        <polygon points={geo.get(c.piece.id)!.cut.map((p) => `${p.x},${p.y}`).join(' ')} className="sa" vectorEffect="non-scaling-stroke" />
                        {geo.get(c.piece.id)!.notches.map(([a, b], i) => (
                          <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="notch" vectorEffect="non-scaling-stroke" />
                        ))}
                      </g>
                    )}
                    {geo.get(c.piece.id) &&
                      markPolylines(geo.get(c.piece.id)!).map((pl, i) => (
                        <polyline key={`g${i}`} points={pl.map((p) => `${p.x},${p.y}`).join(' ')} className="grainline" vectorEffect="non-scaling-stroke" />
                      ))}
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
                    {ranges.map((range, i) => (
                      <path key={i} d={openPathD(c.out, forwardIds(c.out, range.from, range.to))} className="range cup" vectorEffect="non-scaling-stroke" />
                    ))}
                    {result.eyelets?.pieceId === c.piece.id && <Eyelets e={result.eyelets} />}
                    {showTrueCup && 'trueSize' in c && c.trueSize && (
                      <g className="true-cup">
                        <path d={pathD(c.trueSize)} className="true-cup-outline" vectorEffect="non-scaling-stroke" />
                        {rimRanges(c.piece).map((rr, i) => (
                          <path key={i} d={openPathD(c.trueSize!, forwardIds(c.trueSize!, rr.from, rr.to))} className="true-cup-rim" vectorEffect="non-scaling-stroke" />
                        ))}
                      </g>
                    )}
                    <text x={(bbox(c.out).minX + bbox(c.out).maxX) / 2} y={bbox(c.out).minY - 8 / view.s} fontSize={12 / view.s} textAnchor="middle" className="piece-label">
                      {c.piece.name}
                    </text>
                    {editCurves && isCorset && (
                      <CurveEditLayer
                        out={c.out}
                        pieceId={c.piece.id}
                        edited={c.piece.curveEdits ?? {}}
                        sel={sel?.pieceId === c.piece.id ? sel.key : null}
                        s={view.s}
                      />
                    )}
                  </g>
                </g>
                );
              })}
            </g>
          )}
        </Canvas>
    </>
  );
}

/** Eyelets drawn to scale: outer rim and hole, plus the line they sit on. */
export function Eyelets({ e }: { e: NonNullable<SolveResult['eyelets']> }) {
  return (
    <g className="eyelets">
      <polyline points={e.path.map((p) => `${p.x},${p.y}`).join(' ')} className="eyelet-line" vectorEffect="non-scaling-stroke" />
      {e.centers.map((c, i) => (
        <g key={i}>
          <circle cx={c.x} cy={c.y} r={e.outerR} className="eyelet-rim" vectorEffect="non-scaling-stroke" />
          <circle cx={c.x} cy={c.y} r={e.holeR} className="eyelet-hole" vectorEffect="non-scaling-stroke" />
        </g>
      ))}
    </g>
  );
}

function CurveEditLayer({ out, pieceId, edited, sel, s }: { out: Anchor[]; pieceId: string; edited: Record<string, CurveEdit>; sel: string | null; s: number }) {
  const runs = runsOf(out);
  const r = 3.5 / s;
  const selRun = runs.find((x) => x.key === sel);
  let handles: { A: Vec; B: Vec; a: Vec; b: Vec } | null = null;
  if (selRun) {
    const h = runHandles(out, selRun);
    const e = edited[selRun.key];
    handles = e ? { A: h.A, B: h.B, a: fromFrame(e.a, h.A, h.B), b: fromFrame(e.b, h.A, h.B) } : h;
  }
  return (
    <g>
      {runs.map((run) => (
        <g key={run.key}>
          {edited[run.key] && <path d={openPathD(out, run.ids)} className="curve-edited" vectorEffect="non-scaling-stroke" />}
          <path d={openPathD(out, run.ids)} className="hit run-hit" strokeWidth={10 / s} data-k="run" data-piece={pieceId} data-key={run.key} />
        </g>
      ))}
      {selRun && <path d={openPathD(out, selRun.ids)} className="curve-sel" vectorEffect="non-scaling-stroke" />}
      {out
        .filter((a) => !a.id.startsWith('sub'))
        .map((a) => (
          <rect key={a.id} x={a.x - r} y={a.y - r} width={2 * r} height={2 * r} className="fixed-pt" vectorEffect="non-scaling-stroke">
            <title>Fixed point</title>
          </rect>
        ))}
      {selRun && handles && (
        <g>
          {(['a', 'b'] as const).map((end) => {
            const base = end === 'a' ? handles!.A : handles!.B;
            const tip = add(base, end === 'a' ? handles!.a : handles!.b);
            return (
              <g key={end}>
                <line x1={base.x} y1={base.y} x2={tip.x} y2={tip.y} className="handle-line" vectorEffect="non-scaling-stroke" />
                <circle cx={tip.x} cy={tip.y} r={r * 1.4} className="handle" data-k="ch" data-piece={pieceId} data-key={selRun.key} data-end={end} vectorEffect="non-scaling-stroke" />
              </g>
            );
          })}
        </g>
      )}
    </g>
  );
}
