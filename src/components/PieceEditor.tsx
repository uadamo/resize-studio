import { cupTopology } from '../model/cupTopology';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas } from './Canvas';
import {
  LINE_COLOR,
  LINE_KEYS,
  LINE_LABEL,
  type Anchor,
  type LineKey,
  type LineOffsets,
  type Piece,
  type Project,
  type Range,
} from '../model/types';
import {
  bbox,
  closestOnOutline,
  forwardIds,
  guessCorners,
  indexOfId,
  newId,
  openPathD,
  pathD,
  rangeLength,
  rimRanges,
  seamPointAtY,
  seamsOf,
  splitSegment,
  rangeIds,
  shortRange,
  reverseRange,
  cubicBetween,
} from '../engine/outline';
import { add, dist, evalC, len, mul, norm, sub, type Vec } from '../engine/geom';
import { arrowHead, grainLine } from '../export/pieces';
import { compareSeam, isLocked, matchSeam, syncLockedSeams, unlockSeam } from '../model/seams';
import type { SeamCompare } from '../engine/seamMatch';
import { compose, flipXAbout, lineOffsetsOf, rotationAbout, scaleAbout, transformPiece, waistYOf, withDefaults } from '../model/normalize';
import { importSvg } from '../io/svgImport';

type Kind = 'corset' | 'cup';
type Tool = 'select' | 'pen' | 'image' | 'align' | 'calibrate' | 'measure' | 'hand';

interface Props {
  project: Project;
  kind: Kind;
  setProject: (p: Project) => void;
  pushHistory: () => void;
}

type DragState =
  | { k: 'anchor'; id: string; off: Vec }
  | { k: 'hin' | 'hout'; id: string }
  | { k: 'newHandle'; id: string }
  | { k: 'line'; key: LineKey; startY: number; orig: number }
  | { k: 'image'; start: Vec; m: number[] };

export function PieceEditor({ project, kind, setProject, pushHistory }: Props) {
  const list = kind === 'corset' ? project.pieces : project.cupPieces;
  const [selPiece, setSelPiece] = useState<string | null>(list[0]?.id ?? null);
  const [selAnchor, setSelAnchor] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [calib, setCalib] = useState<Vec[]>([]);
  const drag = useRef<DragState | null>(null);
  const viewScale = useRef(10); // px per cm of the canvas, for pixel-based thresholds
  const fileImg = useRef<HTMLInputElement>(null);
  const fileSvg = useRef<HTMLInputElement>(null);
  const [svgTarget, setSvgTarget] = useState<'replace' | 'new'>('new');
  const [dpi, setDpi] = useState(300);
  const [alignScale, setAlignScale] = useState(false);

  useEffect(() => {
    if (!list.find((p) => p.id === selPiece)) setSelPiece(list[0]?.id ?? null);
  }, [list, selPiece]);

  const offsets = lineOffsetsOf(project);
  const rawPiece = list.find((p) => p.id === selPiece) ?? null;
  const piece = useMemo(() => (rawPiece && kind === 'corset' ? withDefaults(rawPiece, project) : rawPiece), [rawPiece, kind, project]);
  const pieceIndex = list.findIndex((p) => p.id === selPiece);

  const setList = (next: Piece[]) => setProject(kind === 'corset' ? { ...project, pieces: next } : { ...project, cupPieces: next });
  const updatePiece = (fn: (p: Piece) => Piece) => {
    if (!piece) return;
    let changedOutline = false;
    const next = list.map((p) => {
      if (p.id !== piece.id) return p;
      const q = fn(p);
      changedOutline = q.outline !== p.outline;
      return q;
    });
    // a locked seam edge that was reshaped is copied, mirrored, onto the neighbouring piece
    if (kind === 'corset' && changedOutline) setProject(syncLockedSeams({ ...project, pieces: next }, piece.id));
    else setList(next);
  };
  const [showPartner, setShowPartner] = useState(true);
  const seamCmp = useMemo(() => {
    if (kind !== 'corset' || pieceIndex < 0) return { left: null, right: null };
    return { left: pieceIndex > 0 ? compareSeam(project, pieceIndex - 1) : null, right: compareSeam(project, pieceIndex) };
  }, [project, pieceIndex, kind]);
  const commit = (fn: (p: Piece) => Piece) => {
    pushHistory();
    updatePiece(fn);
  };

  const addPiece = () => {
    pushHistory();
    const p: Piece = { id: newId('p'), name: kind === 'corset' ? `Piece ${list.length + 1}` : `Cup piece ${list.length + 1}`, outline: [], lines: {} };
    setList([...list, p]);
    setSelPiece(p.id);
    setTool('pen');
  };

  // keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selAnchor && piece) {
        e.preventDefault();
        commit((p) => ({ ...p, outline: p.outline.filter((a) => a.id !== selAnchor) }));
        setSelAnchor(null);
      } else if (e.key === 's' && selAnchor) toggleSmooth(selAnchor);
      else if (e.key === 'v') setTool('select');
      else if (e.key === 'p') setTool('pen');
      else if (e.key === 'm') setTool('measure');
      else if (e.key === 'h') setTool('hand');
      else if (e.key === 'Escape') {
        setSelAnchor(null);
        setCalib([]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const toggleSmooth = (id: string) =>
    commit((p) => ({
      ...p,
      outline: p.outline.map((a) => {
        if (a.id !== id) return a;
        if (a.smooth) return { ...a, smooth: false };
        // make smooth: align handles along their average direction (create if absent)
        const i = indexOfId(p.outline, id);
        const n = p.outline.length;
        const prev = p.outline[(i - 1 + n) % n],
          next = p.outline[(i + 1) % n];
        let dir = norm(sub(a.hout, a.hin));
        if (len(dir) < 1e-9) dir = norm(sub(next, prev));
        const li = len(a.hin) || dist(prev, a) / 3,
          lo = len(a.hout) || dist(a, next) / 3;
        return { ...a, smooth: true, hin: mul(dir, -li), hout: mul(dir, lo) };
      }),
    }));

  // ---------- geometry helpers for display
  const corners = kind !== 'corset' ? undefined : piece?.corners ?? (piece ? guessCorners(piece.outline) : undefined);
  const seams = piece && corners && piece.outline.length >= 4 ? safe(() => seamsOf(piece.outline, corners)) : undefined;
  const lineGeo = (key: LineKey) => {
    if (!piece || !seams) return null;
    const rl = piece.lines[key];
    if (!rl) return null;
    const L = seamPointAtY(piece.outline, seams.left, rl.yL);
    const R = seamPointAtY(piece.outline, seams.right, rl.yR);
    return { L, R };
  };

  const fit = useMemo(() => {
    if (!piece) return null;
    if (piece.outline.length >= 2) {
      const b = bbox(piece.outline);
      return { minX: b.minX - 3, minY: b.minY - 3, maxX: b.maxX + 3, maxY: b.maxY + 3 };
    }
    if (piece.image) {
      const m = piece.image.m;
      const pts = [
        [0, 0],
        [piece.image.w, 0],
        [0, piece.image.h],
        [piece.image.w, piece.image.h],
      ].map(([x, y]) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] }));
      return {
        minX: Math.min(...pts.map((p) => p.x)),
        maxX: Math.max(...pts.map((p) => p.x)),
        minY: Math.min(...pts.map((p) => p.y)),
        maxY: Math.max(...pts.map((p) => p.y)),
      };
    }
    return { minX: -5, minY: -25, maxX: 15, maxY: 25 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [piece?.id, piece?.image?.src, piece && piece.outline.length >= 2]);

  // ---------- pointer handling
  const onDown = (p: Vec, e: React.PointerEvent, target: Element): boolean => {
    if (!piece) return false;
    const el = target.closest('[data-k]') as HTMLElement | SVGElement | null;
    const k = el?.getAttribute('data-k');
    const id = el?.getAttribute('data-id') ?? '';
    if (tool === 'align') {
      if (!piece.image) return false;
      // odd clicks (2nd, 4th) are targets on the outline: snap to a point if one was clicked
      let q = p;
      if (calib.length % 2 === 1 && k === 'anchor') {
        const a = piece.outline.find((x) => x.id === id);
        if (a) q = { x: a.x, y: a.y };
      }
      const pts = [...calib, q];
      if (pts.length < 4) {
        setCalib(pts);
        return false;
      }
      setCalib([]);
      const [a1, b1, a2, b2] = pts;
      const da = sub(a2, a1),
        db = sub(b2, b1);
      if (len(da) < 1e-6) return false;
      const ang = Math.atan2(db.y, db.x) - Math.atan2(da.y, da.x);
      const k2 = alignScale ? len(db) / len(da) : 1;
      const c = k2 * Math.cos(ang),
        sn = k2 * Math.sin(ang);
      // map a1 → b1 exactly (and a2 → b2 in direction, and in distance if scaling is allowed)
      const M: [number, number, number, number, number, number] = [c, sn, -sn, c, b1.x - (c * a1.x - sn * a1.y), b1.y - (sn * a1.x + c * a1.y)];
      commit((pc) => (pc.image ? { ...pc, image: { ...pc.image, m: compose(M, pc.image.m) } } : pc));
      return false;
    }
    if (tool === 'calibrate') {
      const pts = [...calib, p];
      if (pts.length < 2) {
        setCalib(pts);
        return false;
      }
      setCalib([]);
      const measured = dist(pts[0], pts[1]);
      const ans = prompt(`Measured ${measured.toFixed(2)} cm on screen. What is the real distance between these two points in cm?`);
      const real = ans ? parseFloat(ans.replace(',', '.')) : NaN;
      if (!(real > 0)) return false;
      const k2 = real / measured;
      const withOutline = piece.outline.length > 0 && confirm('Scale the traced outline together with the scan?');
      commit((pc) => {
        const m = scaleAbout(k2, pts[0]);
        if (withOutline) return transformPiece(pc, m);
        return pc.image ? { ...pc, image: { ...pc.image, m: compose(m, pc.image.m) } } : pc;
      });
      return false;
    }
    if (tool === 'image' || (tool === 'select' && e.shiftKey && piece.image && !k)) {
      if (!piece.image) return false;
      pushHistory();
      drag.current = { k: 'image', start: p, m: [...piece.image.m] };
      return true;
    }
    if (tool === 'select' || tool === 'pen') {
      if (k === 'anchor') {
        setSelAnchor(id);
        if (tool === 'pen' && e.altKey) {
          toggleSmooth(id);
          return false;
        }
        const a = piece.outline.find((x) => x.id === id)!;
        pushHistory();
        drag.current = { k: 'anchor', id, off: sub(a, p) };
        return true;
      }
      if (k === 'hin' || k === 'hout') {
        pushHistory();
        drag.current = { k, id };
        return true;
      }
      if (k === 'lineL' || k === 'lineR' || k === 'lineBody') {
        const key = el!.getAttribute('data-key') as LineKey;
        pushHistory();
        // the waist is placed per piece; all other lines keep one shared distance from the waist
        const orig = key === 'waist' ? (waistYOf(piece) ?? 0) : offsets[key as keyof LineOffsets];
        drag.current = { k: 'line', key, startY: p.y, orig };
        return true;
      }
    }
    if (tool === 'pen') {
      if (k === 'seg' && piece.outline.length >= 2) {
        const hit = closestOnOutline(piece.outline, p);
        const nid = newId();
        commit((pc) => ({ ...pc, outline: splitSegment(pc.outline, hit.seg, hit.t, nid, true) }));
        setSelAnchor(nid);
        return false;
      }
      // add a new anchor after the selected one (or at the end)
      const nid = newId();
      const a: Anchor = { id: nid, x: p.x, y: p.y, hin: { x: 0, y: 0 }, hout: { x: 0, y: 0 }, smooth: false };
      pushHistory();
      updatePiece((pc) => {
        const o = pc.outline.slice();
        const i = selAnchor ? indexOfId(o, selAnchor) : -1;
        if (i >= 0) o.splice(i + 1, 0, a);
        else o.push(a);
        return { ...pc, outline: o };
      });
      setSelAnchor(nid);
      drag.current = { k: 'newHandle', id: nid };
      return true;
    }
    if (tool === 'select') setSelAnchor(null);
    return false;
  };

  const onMove = (p: Vec) => {
    const d = drag.current;
    if (!d || !piece) return;
    if (d.k === 'anchor') {
      const np = add(p, d.off);
      updatePiece((pc) => ({ ...pc, outline: pc.outline.map((a) => (a.id === d.id ? { ...a, x: np.x, y: np.y } : a)) }));
    } else if (d.k === 'hin' || d.k === 'hout') {
      updatePiece((pc) => ({
        ...pc,
        outline: pc.outline.map((a) => {
          if (a.id !== d.id) return a;
          const h = sub(p, a);
          const other = d.k === 'hin' ? 'hout' : 'hin';
          const res = { ...a, [d.k]: h };
          if (a.smooth) res[other] = mul(norm(h), -len(a[other]) || -len(h));
          return res;
        }),
      }));
    } else if (d.k === 'newHandle') {
      updatePiece((pc) => ({
        ...pc,
        outline: pc.outline.map((a) => {
          if (a.id !== d.id) return a;
          const h = sub(p, a);
          if (len(h) * viewScale.current < 6) return { ...a, hin: { x: 0, y: 0 }, hout: { x: 0, y: 0 }, smooth: false };
          return { ...a, hout: h, hin: mul(h, -1), smooth: true };
        }),
      }));
    } else if (d.k === 'line') {
      const v = d.orig + (p.y - d.startY);
      if (d.key === 'waist') updatePiece((pc) => ({ ...pc, waistY: v }));
      else setProject({ ...project, lineOffsets: { ...offsets, [d.key]: v } });
    } else if (d.k === 'image') {
      const dx = p.x - d.start.x,
        dy = p.y - d.start.y;
      updatePiece((pc) =>
        pc.image ? { ...pc, image: { ...pc.image, m: [d.m[0], d.m[1], d.m[2], d.m[3], d.m[4] + dx, d.m[5] + dy] } } : pc,
      );
    }
  };
  const onUp = () => {
    drag.current = null;
  };

  // ---------- file handling
  const onImage = async (f: File) => {
    const src = await new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result as string);
      r.onerror = rej;
      r.readAsDataURL(f);
    });
    const img = new Image();
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = rej;
      img.src = src;
    });
    const k = 2.54 / dpi;
    commit((pc) => {
      // centre the scan on an existing outline so it is easy to fit
      let e = 0,
        f = 0;
      if (pc.outline.length >= 2) {
        const b = bbox(pc.outline);
        e = (b.minX + b.maxX) / 2 - (img.naturalWidth * k) / 2;
        f = (b.minY + b.maxY) / 2 - (img.naturalHeight * k) / 2;
      }
      return { ...pc, image: { src, w: img.naturalWidth, h: img.naturalHeight, m: [k, 0, 0, k, e, f], opacity: 0.6 } };
    });
    setTool('image');
  };
  const onSvg = async (f: File) => {
    const text = await f.text();
    let shapes;
    try {
      shapes = importSvg(text);
    } catch (err) {
      alert(String(err));
      return;
    }
    if (!shapes.length) {
      alert('No closed shapes found in this SVG.');
      return;
    }
    pushHistory();
    if (svgTarget === 'replace' && piece) {
      const biggest = shapes.reduce((a, b) => (span(b.outline) > span(a.outline) ? b : a));
      updatePiece((pc) => ({ ...pc, outline: biggest.outline, corners: undefined, lines: {}, cupLine: undefined, rim: undefined, rimParts: undefined }));
    } else {
      const added: Piece[] = shapes.map((s, i) => ({
        id: newId('p'),
        name: s.name || `Imported ${i + 1}`,
        outline: s.outline,
        lines: {},
      }));
      setList([...list, ...added]);
      setSelPiece(added[0].id);
    }
  };

  const transform = (kindT: 'rot90' | 'rot-90' | 'rot1' | 'rot-1' | 'flip') => {
    if (!piece) return;
    const b = piece.outline.length ? bbox(piece.outline) : { minX: 0, maxX: 10, minY: 0, maxY: 10 };
    const c = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
    commit((pc) => {
      if (kindT === 'flip') {
        const t = transformPiece(pc, flipXAbout(c.x));
        const co = withDefaults(pc, project).corners;
        return { ...t, corners: co ? { tl: co.tr, tr: co.tl, bl: co.br, br: co.bl } : undefined };
      }
      const deg = kindT === 'rot90' ? 90 : kindT === 'rot-90' ? -90 : kindT === 'rot1' ? 0.5 : -0.5;
      const t = transformPiece(pc, rotationAbout(deg, c));
      if (Math.abs(deg) === 90) return { ...t, corners: undefined, waistY: undefined, lines: {} };
      return t;
    });
  };

  /** Transform the scan only (the outline stays where it is). */
  const scanOp = (op: { dx?: number; dy?: number; rot?: number; scale?: number; flip?: boolean; centre?: boolean }) => {
    if (!piece?.image) return;
    const im = piece.image;
    const ctr = { x: im.m[0] * (im.w / 2) + im.m[2] * (im.h / 2) + im.m[4], y: im.m[1] * (im.w / 2) + im.m[3] * (im.h / 2) + im.m[5] };
    let M: [number, number, number, number, number, number] = [1, 0, 0, 1, op.dx ?? 0, op.dy ?? 0];
    if (op.rot) M = rotationAbout(op.rot, ctr);
    if (op.scale) M = scaleAbout(op.scale, ctr);
    if (op.flip) M = flipXAbout(ctr.x);
    if (op.centre && piece.outline.length >= 2) {
      const b = bbox(piece.outline);
      M = [1, 0, 0, 1, (b.minX + b.maxX) / 2 - ctr.x, (b.minY + b.maxY) / 2 - ctr.y];
    }
    commit((pc) => (pc.image ? { ...pc, image: { ...pc.image, m: compose(M, pc.image.m) } } : pc));
  };

  const setRange = (field: 'cupLine' | 'rim', end: 'from' | 'to') => {
    if (!selAnchor) return;
    commit((pc) => {
      const cur = pc[field];
      const r: Range = { from: cur?.from ?? selAnchor, to: cur?.to ?? selAnchor };
      r[end] = selAnchor;
      return { ...pc, [field]: field === 'rim' && r.from !== r.to ? shortRange(pc.outline, r.from, r.to) : r };
    });
  };

  // ---------- render
  const sel = piece?.outline.find((a) => a.id === selAnchor);
  const enabledKeys = LINE_KEYS.filter((k) => project.enabledLines[k]);

  return (
    <div className="editor">
      <aside className="piece-list">
        <h3>{kind === 'corset' ? 'Corset pieces (one half, CF → CB)' : 'Cup pieces (one cup)'}</h3>
        <ol>
          {list.map((p, i) => (
            <li key={p.id} className={p.id === selPiece ? 'active' : ''} onClick={() => setSelPiece(p.id)}>
              <span>{p.name}</span>
              <span className="row-btns">
                {kind === 'corset' && (
                  <>
                    <button
                      className="icon"
                      title="Move toward centre front"
                      disabled={i === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        pushHistory();
                        const n = list.slice();
                        [n[i - 1], n[i]] = [n[i], n[i - 1]];
                        setList(n);
                      }}
                    >
                      ↑
                    </button>
                    <button
                      className="icon"
                      title="Move toward centre back"
                      disabled={i === list.length - 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        pushHistory();
                        const n = list.slice();
                        [n[i + 1], n[i]] = [n[i], n[i + 1]];
                        setList(n);
                      }}
                    >
                      ↓
                    </button>
                  </>
                )}
                <button
                  className="icon"
                  title="Delete piece"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!confirm(`Delete ${p.name}?`)) return;
                    pushHistory();
                    setList(list.filter((x) => x.id !== p.id));
                  }}
                >
                  ✕
                </button>
              </span>
            </li>
          ))}
        </ol>
        <button onClick={addPiece}>+ New piece</button>
        <div className="svg-import">
          <button onClick={() => fileSvg.current?.click()}>Import SVG…</button>
          <select value={svgTarget} onChange={(e) => setSvgTarget(e.target.value as 'replace' | 'new')}>
            <option value="new">each shape → new piece</option>
            <option value="replace">replace selected outline</option>
          </select>
          <input ref={fileSvg} type="file" accept=".svg,image/svg+xml" hidden onChange={(e) => e.target.files?.[0] && onSvg(e.target.files[0])} />
        </div>
        <p className="hint">
          {kind === 'corset'
            ? 'Orient every piece with the top up and the centre-front side on the left. Pieces are listed from centre front to centre back.'
            : 'Orient every cup piece with the rim (edge sewn to the corset) at the bottom.'}
        </p>
      </aside>

      <section className="stage">
        <div className="toolbar">
          {(
            [
              ['select', 'Select / move (V)'],
              ['pen', 'Pen: add points (P)'],
              ['image', 'Move scan'],
              ['align', 'Align scan'],
              ['calibrate', 'Calibrate scale'],
              ['measure', 'Measure (M)'],
              ['hand', 'Pan (H / space)'],
            ] as [Tool, string][]
          ).map(([t, label]) => (
            <button key={t} className={tool === t ? 'on' : ''} onClick={() => (setTool(t), setCalib([]))}>
              {label}
            </button>
          ))}
          <span className="sep" />
          <span className="muted" title="These rotate/mirror the whole piece: outline, lines and scan together">Whole piece:</span>
          <button onClick={() => transform('rot-90')} title="Rotate piece 90° left">⟲ 90°</button>
          <button onClick={() => transform('rot90')} title="Rotate piece 90° right">⟳ 90°</button>
          <button onClick={() => transform('rot-1')} title="Rotate 0.5° left">⟲ ½°</button>
          <button onClick={() => transform('rot1')} title="Rotate 0.5° right">⟳ ½°</button>
          <button onClick={() => transform('flip')} title="Mirror left/right">⇋ Mirror</button>
        </div>
        <div className="tool-help">{toolHelp(tool, calib.length)}</div>
        {piece ? (
          <Canvas
            fit={fit}
            fitKey={piece.id + (piece.outline.length >= 2 ? 'o' : '') + (piece.image ? 'i' : '')}
            onDown={onDown}
            onMove={onMove}
            onUp={onUp}
            measure={tool === 'measure'}
            cursor={tool === 'hand' ? 'grab' : tool === 'pen' || tool === 'calibrate' || tool === 'align' ? 'crosshair' : tool === 'image' ? 'move' : 'default'}
          >
            {(view) => {
              viewScale.current = view.s;
              const r = 4.5 / view.s;
              return (
                <g>
                  {piece.image && (
                    <image
                      href={piece.image.src}
                      width={piece.image.w}
                      height={piece.image.h}
                      transform={`matrix(${piece.image.m.join(' ')})`}
                      opacity={piece.image.opacity}
                      style={{ pointerEvents: 'none' }}
                    />
                  )}
                  {piece.outline.length >= 2 && (
                    <>
                      <path d={pathD(piece.outline)} className="outline" vectorEffect="non-scaling-stroke" />
                      <path d={pathD(piece.outline)} className="hit" data-k="seg" strokeWidth={10 / view.s} />
                    </>
                  )}
                  {piece.outline.length >= 3 && (() => {
                    const [ga, gb] = grainLine(piece.outline, piece.grain ?? 0, kind === 'corset' ? 0.55 : 0.5);
                    return [[ga, gb], arrowHead(gb, ga), arrowHead(ga, gb)].map((pl, i) => (
                      <polyline key={`gr${i}`} points={pl.map((q) => `${q.x},${q.y}`).join(' ')} className="grainline" vectorEffect="non-scaling-stroke" />
                    ));
                  })()}
                  {kind === 'corset' && showPartner && (
                    <g className="partner-edges">
                      {seamCmp.left && <polyline points={seamCmp.left.aOnB.map((q) => `${q.x},${q.y}`).join(' ')} className="partner-edge" vectorEffect="non-scaling-stroke" />}
                      {seamCmp.right && <polyline points={seamCmp.right.bOnA.map((q) => `${q.x},${q.y}`).join(' ')} className="partner-edge" vectorEffect="non-scaling-stroke" />}
                    </g>
                  )}
                  {kind === 'corset' && piece.cupLine && piece.outline.length > 2 && (
                    <path d={openPathD(piece.outline, forwardIds(piece.outline, piece.cupLine.from, piece.cupLine.to))} className="range cup" vectorEffect="non-scaling-stroke" />
                  )}
                  {kind === 'cup' &&
                    rimRanges(piece).map((rr, i) => <DirectedEdge key={i} o={piece.outline} r={rr} className="range cup" />)}
                  {kind === 'cup' &&
                    piece.cupSeams?.map((s, i) => <DirectedEdge key={i} o={piece.outline} r={s.range} className="range cupseam" label={s.label} />)}
                  {kind === 'corset' &&
                    enabledKeys.map((key) => {
                      const g = lineGeo(key);
                      if (!g) return null;
                      const col = LINE_COLOR[key];
                      const ghost = g.L.ghost || g.R.ghost;
                      return (
                        <g key={key}>
                          {g.L.ghost && corners && <GhostExt from={pieceTopOrBottom(piece, corners, 'L', g.L.pt)} to={g.L.pt} />}
                          {g.R.ghost && corners && <GhostExt from={pieceTopOrBottom(piece, corners, 'R', g.R.pt)} to={g.R.pt} />}
                          <line
                            x1={g.L.pt.x}
                            y1={g.L.pt.y}
                            x2={g.R.pt.x}
                            y2={g.R.pt.y}
                            stroke={col}
                            strokeWidth={2}
                            strokeDasharray={ghost ? '6 4' : undefined}
                            vectorEffect="non-scaling-stroke"
                          />
                          <line
                            x1={g.L.pt.x}
                            y1={g.L.pt.y}
                            x2={g.R.pt.x}
                            y2={g.R.pt.y}
                            className="hit"
                            strokeWidth={8 / view.s}
                            data-k="lineBody"
                            data-key={key}
                            style={{ cursor: 'ns-resize' }}
                          />
                          <text x={g.R.pt.x + 6 / view.s} y={g.R.pt.y + 4 / view.s} fontSize={11 / view.s} fill={col}>
                            {LINE_LABEL[key]} {dist(g.L.pt, g.R.pt).toFixed(1)}
                            {ghost ? ' (ghost)' : ''}
                          </text>
                          {(['L', 'R'] as const).map((s) => (
                            <rect
                              key={s}
                              x={g[s].pt.x - r}
                              y={g[s].pt.y - r}
                              width={2 * r}
                              height={2 * r}
                              fill={g[s].ghost ? '#fff' : col}
                              stroke={col}
                              strokeWidth={1.5}
                              vectorEffect="non-scaling-stroke"
                              data-k={s === 'L' ? 'lineL' : 'lineR'}
                              data-key={key}
                              style={{ cursor: 'ns-resize' }}
                            />
                          ))}
                        </g>
                      );
                    })}
                  {corners &&
                    (['tl', 'tr', 'bl', 'br'] as const).map((c) => {
                      const a = piece.outline.find((x) => x.id === corners[c]);
                      if (!a) return null;
                      return (
                        <text key={c} x={a.x + (c[1] === 'l' ? -14 : 5) / view.s} y={a.y + (c[0] === 't' ? -6 : 14) / view.s} fontSize={10 / view.s} className="corner-label">
                          {c.toUpperCase()}
                        </text>
                      );
                    })}
                  {piece.outline.map((a, i) => {
                    const isSel = a.id === selAnchor;
                    const n = piece.outline.length;
                    const near =
                      selAnchor &&
                      (piece.outline[(i + 1) % n].id === selAnchor || piece.outline[(i - 1 + n) % n].id === selAnchor);
                    return (
                      <g key={a.id}>
                        {(isSel || near) &&
                          (['hin', 'hout'] as const).map((h) =>
                            len(a[h]) > 1e-9 ? (
                              <g key={h}>
                                <line x1={a.x} y1={a.y} x2={a.x + a[h].x} y2={a.y + a[h].y} className="handle-line" vectorEffect="non-scaling-stroke" />
                                <circle cx={a.x + a[h].x} cy={a.y + a[h].y} r={r * 0.8} className="handle" data-k={h} data-id={a.id} vectorEffect="non-scaling-stroke" />
                              </g>
                            ) : null,
                          )}
                        {a.smooth ? (
                          <circle cx={a.x} cy={a.y} r={r} className={'anchor' + (isSel ? ' sel' : '')} data-k="anchor" data-id={a.id} vectorEffect="non-scaling-stroke" />
                        ) : (
                          <rect x={a.x - r} y={a.y - r} width={2 * r} height={2 * r} className={'anchor' + (isSel ? ' sel' : '')} data-k="anchor" data-id={a.id} vectorEffect="non-scaling-stroke" />
                        )}
                      </g>
                    );
                  })}
                  {calib.map((c, i) => (
                    <g key={i}>
                      <circle cx={c.x} cy={c.y} r={r} fill={tool === 'align' && i % 2 === 1 ? '#2563eb' : '#f59e0b'} />
                      {tool === 'align' && (
                        <text x={c.x + 6 / view.s} y={c.y - 6 / view.s} fontSize={11 / view.s} fill={i % 2 ? '#2563eb' : '#b45309'}>
                          {i % 2 ? `target ${(i + 1) / 2}` : `scan ${i / 2 + 1}`}
                        </text>
                      )}
                      {tool === 'align' && i % 2 === 1 && (
                        <line x1={calib[i - 1].x} y1={calib[i - 1].y} x2={c.x} y2={c.y} stroke="#2563eb" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
                      )}
                    </g>
                  ))}
                </g>
              );
            }}
          </Canvas>
        ) : (
          <div className="empty">
            <p>No piece selected.</p>
            <button onClick={addPiece}>+ New piece</button>
          </div>
        )}
      </section>

      {piece && (
        <aside className="props">
          <label>
            Name <input value={piece.name} onChange={(e) => updatePiece((p) => ({ ...p, name: e.target.value }))} />
          </label>
          {kind === 'corset' && (
            <p className="muted">
              Position {pieceIndex + 1} of {list.length}
              {pieceIndex === 0 ? ' — left edge is centre front' : ''}
              {pieceIndex === list.length - 1 ? ' — right edge is centre back' : ''}
            </p>
          )}
          <div className="row wrap">
            <label title="Grainline direction, degrees from vertical (perpendicular to the waist line)">
              Grainline <NumIn v={piece.grain ?? 0} on={(v) => commit((p) => ({ ...p, grain: v }))} />°
            </label>
            <button onClick={() => commit((p) => ({ ...p, grain: 0 }))} title="Perpendicular to the waist line">
              Vertical
            </button>
            {kind === 'corset' && piece.corners && (
              <button
                title="Parallel to the centre-front-side (left) edge"
                onClick={() =>
                  commit((p) => {
                    const c = piece.corners!;
                    const a = p.outline.find((x) => x.id === c.tl),
                      b = p.outline.find((x) => x.id === c.bl);
                    if (!a || !b) return p;
                    const g = (Math.atan2(-(b.x - a.x), b.y - a.y) * 180) / Math.PI;
                    return { ...p, grain: Math.round(g * 10) / 10 };
                  })
                }
              >
                Along left edge
              </button>
            )}
          </div>
          {kind === 'corset' && pieceIndex === 0 && (
            <label className="check">
              <input type="checkbox" checked={!!piece.cutOnFold} onChange={(e) => commit((p) => ({ ...p, cutOnFold: e.target.checked }))} /> Cut on the
              fold at centre front (no busk; no seam allowance on that edge)
            </label>
          )}

          <h4>Scan</h4>
          <div className="row">
            <label>
              Scan DPI <input type="number" value={dpi} onChange={(e) => setDpi(+e.target.value || 300)} style={{ width: 70 }} />
            </label>
            <button onClick={() => fileImg.current?.click()}>{piece.image ? 'Replace scan…' : 'Load scan…'}</button>
            <input ref={fileImg} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && onImage(e.target.files[0])} />
          </div>
          {piece.image && (
            <>
              <label>
                Opacity
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={piece.image.opacity}
                  onChange={(e) => updatePiece((p) => (p.image ? { ...p, image: { ...p.image, opacity: +e.target.value } } : p))}
                />
              </label>
              <p className="muted">
                Fit the scan to the outline: drag it with <b>Move scan</b> (or Shift-drag), adjust it with the buttons below,
                or use <b>Align scan</b>.
              </p>
              <div className="row wrap">
                <span className="muted">Move</span>
                <button title="Left 1 mm" onClick={() => scanOp({ dx: -0.1 })}>←</button>
                <button title="Right 1 mm" onClick={() => scanOp({ dx: 0.1 })}>→</button>
                <button title="Up 1 mm" onClick={() => scanOp({ dy: -0.1 })}>↑</button>
                <button title="Down 1 mm" onClick={() => scanOp({ dy: 0.1 })}>↓</button>
                <button title="Centre the scan on the outline" onClick={() => scanOp({ centre: true })} disabled={piece.outline.length < 2}>
                  Centre
                </button>
              </div>
              <div className="row wrap">
                <span className="muted">Rotate</span>
                <button onClick={() => scanOp({ rot: -90 })}>⟲ 90°</button>
                <button onClick={() => scanOp({ rot: -0.25 })}>⟲ ¼°</button>
                <button onClick={() => scanOp({ rot: 0.25 })}>⟳ ¼°</button>
                <button onClick={() => scanOp({ rot: 90 })}>⟳ 90°</button>
                <button onClick={() => scanOp({ flip: true })}>⇋</button>
              </div>
              <div className="row wrap">
                <span className="muted">Scale</span>
                <button onClick={() => scanOp({ scale: 1 / 1.01 })}>−1%</button>
                <button onClick={() => scanOp({ scale: 1 / 1.001 })}>−0.1%</button>
                <button onClick={() => scanOp({ scale: 1.001 })}>+0.1%</button>
                <button onClick={() => scanOp({ scale: 1.01 })}>+1%</button>
                <span className="muted">{((Math.hypot(piece.image.m[0], piece.image.m[1]) * dpi) / 2.54 * 100).toFixed(1)}% of {dpi} DPI</span>
              </div>
              <label className="check">
                <input type="checkbox" checked={alignScale} onChange={(e) => setAlignScale(e.target.checked)} /> Align scan may also rescale the scan
              </label>
              <div className="row">
                <button onClick={() => (setTool('align'), setCalib([]))}>Align scan (4 clicks)</button>
                <button onClick={() => (setTool('calibrate'), setCalib([]))}>Calibrate (2 clicks)</button>
              </div>
              <div className="row">
                <button onClick={() => commit((p) => ({ ...p, image: undefined }))}>Remove scan</button>
              </div>
            </>
          )}

          <h4>Outline</h4>
          <p className="muted">
            {piece.outline.length} points · <kbd>S</kbd> toggles smooth/corner · <kbd>Del</kbd> deletes
          </p>
          {sel && (
            <div className="sel-box">
              <div className="row">
                <label>
                  x <NumIn v={sel.x} on={(v) => commit((p) => ({ ...p, outline: p.outline.map((a) => (a.id === sel.id ? { ...a, x: v } : a)) }))} />
                </label>
                <label>
                  y <NumIn v={sel.y} on={(v) => commit((p) => ({ ...p, outline: p.outline.map((a) => (a.id === sel.id ? { ...a, y: v } : a)) }))} />
                </label>
              </div>
              <div className="row">
                <button onClick={() => toggleSmooth(sel.id)}>{sel.smooth ? 'Make corner' : 'Make smooth'}</button>
                <button
                  onClick={() =>
                    commit((p) => ({ ...p, outline: p.outline.map((a) => (a.id === sel.id ? { ...a, hin: { x: 0, y: 0 }, hout: { x: 0, y: 0 }, smooth: false } : a)) }))
                  }
                >
                  Straighten
                </button>
              </div>
              {kind === 'corset' && (
                <div className="row wrap">
                  <span className="muted">Set as corner:</span>
                  {(['tl', 'tr', 'bl', 'br'] as const).map((c) => (
                    <button
                      key={c}
                      className={corners?.[c] === sel.id ? 'on' : ''}
                      onClick={() => commit((p) => ({ ...p, corners: { ...(corners ?? { tl: '', tr: '', bl: '', br: '' }), [c]: sel.id } }))}
                    >
                      {c.toUpperCase()}
                    </button>
                  ))}
                </div>
              )}
              <div className="row wrap">
                <span className="muted">{kind === 'corset' ? 'Cup line:' : 'Rim:'}</span>
                <button onClick={() => setRange(kind === 'corset' ? 'cupLine' : 'rim', 'from')}>Start here</button>
                <button onClick={() => setRange(kind === 'corset' ? 'cupLine' : 'rim', 'to')}>End here</button>
              </div>
            </div>
          )}
          {!sel && <p className="muted">Select a point to edit it, set corners or mark the {kind === 'corset' ? 'cup line' : 'rim'}.</p>}
          {kind === 'corset' && (
            <button onClick={() => commit((p) => ({ ...p, corners: guessCorners(p.outline) }))}>Guess corners</button>
          )}

          {kind === 'corset' && (
            <>
              <h4>Reference lines</h4>
              <p className="muted">
                Lines are always horizontal and the same distance apart on every piece. Drag the <b>waist</b> to place it on this
                piece; dragging any other line moves it on <b>all</b> pieces. Hollow squares are ghost points beyond the piece.
              </p>
              <table className="mini">
                <thead>
                  <tr>
                    <th />
                    <th>position</th>
                    <th>length</th>
                  </tr>
                </thead>
                <tbody>
                  {enabledKeys.map((k) => {
                    const g = lineGeo(k);
                    return (
                      <tr key={k}>
                        <td style={{ color: LINE_COLOR[k] }}>{LINE_LABEL[k]}</td>
                        <td>
                          {k === 'waist' ? (
                            <>
                              y <NumIn v={waistYOf(piece) ?? 0} on={(v) => commit((p) => ({ ...p, waistY: v }))} />
                            </>
                          ) : (
                            <>
                              <NumIn
                                v={Math.abs(offsets[k as keyof LineOffsets])}
                                on={(v) => {
                                  pushHistory();
                                  setProject({ ...project, lineOffsets: { ...offsets, [k]: k === 'underbust' ? -Math.abs(v) : Math.abs(v) } });
                                }}
                              />{' '}
                              cm {k === 'underbust' ? 'above' : 'below'} waist
                            </>
                          )}
                        </td>
                        <td>{g ? dist(g.L.pt, g.R.pt).toFixed(2) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <button onClick={() => commit((p) => ({ ...p, waistY: undefined, lines: {} }))}>Reset waist position</button>

              <h4>Cup line</h4>
              {piece.cupLine ? (
                <>
                  <p>
                    Length <b>{rangeLength(piece.outline, piece.cupLine).toFixed(2)} cm</b>
                  </p>
                  <div className="row">
                    <button onClick={() => commit((p) => ({ ...p, cupLine: p.cupLine && { from: p.cupLine.to, to: p.cupLine.from } }))}>Other way round</button>
                    <button onClick={() => commit((p) => ({ ...p, cupLine: undefined }))}>Clear</button>
                  </div>
                </>
              ) : (
                <p className="muted">None. Select a point, then "Start here" / "End here".</p>
              )}

              <h4>Seams</h4>
              <p className="muted">
                Edges that are sewn together should be mirror images of each other, measured from the waist: then they are equally
                long and the lines meet. The orange dashed line is the neighbouring piece's edge, mirrored onto this piece.
                A <b>locked</b> seam stays mirrored: reshaping one edge reshapes the other, and both are resized together.
              </p>
              <label className="check">
                <input type="checkbox" checked={showPartner} onChange={(e) => setShowPartner(e.target.checked)} /> Show neighbouring edges
              </label>
              {pieceIndex > 0 && (
                <SeamRow
                  name={`${list[pieceIndex - 1].name} / ${piece.name}`}
                  thisSide="right"
                  cmp={seamCmp.left}
                  thisName={piece.name}
                  otherName={list[pieceIndex - 1].name}
                  locked={isLocked(project, pieceIndex - 1)}
                  onMatch={(mode) => {
                    pushHistory();
                    setProject(matchSeam(project, pieceIndex - 1, mode));
                  }}
                  onUnlock={() => {
                    pushHistory();
                    setProject(unlockSeam(project, pieceIndex - 1));
                  }}
                />
              )}
              {pieceIndex < list.length - 1 && (
                <SeamRow
                  name={`${piece.name} / ${list[pieceIndex + 1].name}`}
                  thisSide="left"
                  cmp={seamCmp.right}
                  thisName={piece.name}
                  otherName={list[pieceIndex + 1].name}
                  locked={isLocked(project, pieceIndex)}
                  onMatch={(mode) => {
                    pushHistory();
                    setProject(matchSeam(project, pieceIndex, mode));
                  }}
                  onUnlock={() => {
                    pushHistory();
                    setProject(unlockSeam(project, pieceIndex));
                  }}
                />
              )}
              {list.length > 1 && (
                <button
                  onClick={() => {
                    pushHistory();
                    let p = project;
                    for (let i = 0; i < p.pieces.length - 1; i++) if (!isLocked(p, i)) p = matchSeam(p, i, 'average');
                    setProject(p);
                  }}
                >
                  Match &amp; lock all unlocked seams (average shape)
                </button>
              )}
            </>
          )}

          {kind === 'cup' && (
            <>
              <h4>Rim</h4>
              <p className="muted">
                The rim is the edge sewn to the corset's cup line. If it is made of separate edges, add each one as part of the rim.
                They all count toward the total rim length, which is matched to the cup bed.
              </p>
              {rimRanges(piece).length ? (
                rimRanges(piece).map((rr, i) => (
                  <div className="row" key={i}>
                    <span>Edge {i + 1}</span>
                    <b>{rangeLength(piece.outline, rr).toFixed(2)} cm</b>
                    <button
                      className="icon"
                      title="Swap start and end"
                      onClick={() => commit((p) => setRims(p, rimRanges(p).map((x, j) => (j === i ? reverseRange(x) : x))))}
                    >
                      ⇄
                    </button>
                    <button className="icon" title="Remove this edge from the rim" onClick={() => commit((p) => setRims(p, rimRanges(p).filter((_, j) => j !== i)))}>
                      ✕
                    </button>
                  </div>
                ))
              ) : (
                <p className="muted">Not marked. Select a point, then "Start here" / "End here", or add an edge below.</p>
              )}
              {rimRanges(piece).length > 1 && (
                <p>
                  Rim on this piece <b>{rimRanges(piece).reduce((t, rr) => t + rangeLength(piece.outline, rr), 0).toFixed(2)} cm</b>
                </p>
              )}
              <p className="muted">
                All cup pieces together:{' '}
                <b>
                  {project.cupPieces
                    .reduce((t, cp) => t + rimRanges(cp).reduce((u, rr) => u + rangeLength(cp.outline, rr), 0), 0)
                    .toFixed(2)}{' '}
                  cm
                </b>
              </p>
              <div className="muted">Add edge as part of rim:</div>
              <RangeAdder selAnchor={selAnchor} onAdd={(range) => commit((p) => setRims(p, [...rimRanges(p), shortRange(p.outline, range.from, range.to)]))} />
              <h4>Common lines</h4>
              <p className="muted">
                Edges that are sewn together. Give the edges that meet the same name, on every piece. One line can be made of several
                edges on each side: for an upper piece over two lower pieces, name the top edge of each lower piece and the bottom
                edge of the upper piece e.g. "middle seam"; for the seam between the two lower pieces, name the side edge of each
                e.g. "side seam". The two sides of each line must add up to the same length (this is checked), and the 3D view
                joins the pieces along them.
              </p>
              <datalist id="common-line-names">
                {[...new Set(project.cupPieces.flatMap((cp) => (cp.cupSeams ?? []).map((x) => x.label)))].map((l) => (
                  <option key={l} value={l} />
                ))}
              </datalist>
              {(piece.cupSeams ?? []).map((s, i) => (
                <div className="row" key={i}>
                  <input
                    value={s.label}
                    list="common-line-names"
                    style={{ width: 110 }}
                    onChange={(e) =>
                      updatePiece((p) => ({ ...p, cupSeams: p.cupSeams!.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) }))
                    }
                  />
                  <span>{rangeLength(piece.outline, s.range).toFixed(2)} cm</span>
                  <button className="icon" title="Swap start and end" onClick={() => commit((p) => ({ ...p, cupSeams: p.cupSeams!.map((x, j) => (j === i ? { ...x, range: reverseRange(x.range) } : x)) }))}>
                    ⇄
                  </button>
                  <button className="icon" onClick={() => commit((p) => ({ ...p, cupSeams: p.cupSeams!.filter((_, j) => j !== i) }))}>
                    ✕
                  </button>
                </div>
              ))}
              {(() => {
                const cps = project.cupPieces.filter((cp) => cp.outline.length > 2);
                const topo = cupTopology(
                  cps.map((cp) => ({ piece: cp, o: cp.outline })),
                  project.pieces.filter((pc) => pc.cupLine).map((pc) => ({ o: pc.outline, range: pc.cupLine! })),
                );
                if (!topo.lines.length && topo.rim.length < 2) return null;
                const nm = (pi: number) => cps[pi].name;
                return (
                  <div className="muted common-lines">
                    <div>
                      <b>How the cup goes together</b> (from which side of each edge its piece lies on):
                    </div>
                    {topo.lines.map((l) => {
                      const sum = (k: 0 | 1) => l.sides[k].reduce((t, e) => t + e.len, 0);
                      const d = sum(1) - sum(0);
                      return (
                        <div key={l.label}>
                          <b>{l.label}</b>: {l.sides[0].map((e) => nm(e.pi)).join(' → ')} {sum(0).toFixed(2)}
                          {l.sides[1].length ? (
                            <>
                              {' '}↔ {l.sides[1].map((e) => nm(e.pi)).join(' → ')} {sum(1).toFixed(2)} cm{' '}
                              <span className={Math.abs(d) <= 0.15 ? 'ok' : 'bad'}>Δ {(d * 10).toFixed(1)} mm</span>
                              {!l.resolved && <span className="bad"> (order guessed)</span>}
                            </>
                          ) : (
                            <> cm <span className="bad">— only one edge</span></>
                          )}
                        </div>
                      );
                    })}
                    {topo.rim.length > 0 && (
                      <div>
                        <b>rim</b>: {topo.rim.map((e) => nm(e.pi)).join(' → ')} → corset cup line from centre front
                      </div>
                    )}
                    {topo.notes.map((n, i) => (
                      <div key={i} className="bad">
                        {n}
                      </div>
                    ))}
                  </div>
                );
              })()}
              <CupSeamAdder
                outline={piece.outline}
                selAnchor={selAnchor}
                onAdd={(label, range) => commit((p) => ({ ...p, cupSeams: [...(p.cupSeams ?? []), { label, range: shortRange(p.outline, range.from, range.to) }] }))}
              />
            </>
          )}
        </aside>
      )}
    </div>
  );
}

/** Store a list of rim edges: the first is the main rim, the rest are extra rim parts. */
function setRims(p: Piece, list: Range[]): Piece {
  return { ...p, rim: list[0], rimParts: list.length > 1 ? list.slice(1) : undefined };
}

/** One seam of the selected piece: lengths, shape difference and matching actions. In seam terms the piece on the
 * left is "left" and the one on the right is "right"; `thisSide` says which of them the selected piece is. */
function SeamRow({
  name,
  cmp,
  thisSide,
  thisName,
  otherName,
  locked,
  onMatch,
  onUnlock,
}: {
  name: string;
  cmp: SeamCompare | null;
  thisSide: 'left' | 'right';
  thisName: string;
  otherName: string;
  locked: boolean;
  onMatch: (mode: 'average' | 'left' | 'right') => void;
  onUnlock: () => void;
}) {
  if (!cmp) return <p className="muted">{name}: set the corners of both pieces to compare this seam.</p>;
  const lenThis = thisSide === 'left' ? cmp.lenA : cmp.lenB,
    lenOther = thisSide === 'left' ? cmp.lenB : cmp.lenA;
  const d = Math.abs(lenThis - lenOther) * 10;
  const otherSide = thisSide === 'left' ? 'right' : 'left';
  return (
    <div className={`seam-row ${locked ? 'locked' : ''}`}>
      <div>
        <b>{name}</b> {locked ? <span className="lock">🔒 locked</span> : null}
      </div>
      <div className="muted">
        {thisName} {lenThis.toFixed(2)} cm · {otherName} {lenOther.toFixed(2)} cm ·{' '}
        <span className={d > 1 ? 'bad' : 'ok'}>length differs by {d.toFixed(1)} mm</span> ·{' '}
        <span className={cmp.maxDev > 0.1 ? 'bad' : 'ok'}>shape differs by up to {(cmp.maxDev * 10).toFixed(1)} mm</span>
      </div>
      <div className="row wrap">
        <button onClick={() => onMatch('average')} title="Both edges get the average of their shapes (and so about the average length)">
          {locked ? 'Re-match: average' : 'Match & lock: average'}
        </button>
        <button onClick={() => onMatch(thisSide)} title={`${otherName}'s edge becomes the mirror image of ${thisName}'s`}>
          Use {thisName}'s shape
        </button>
        <button onClick={() => onMatch(otherSide)} title={`${thisName}'s edge becomes the mirror image of ${otherName}'s`}>
          Use {otherName}'s shape
        </button>
        {locked && <button onClick={onUnlock}>Unlock</button>}
      </div>
    </div>
  );
}

function RangeAdder({ selAnchor, onAdd }: { selAnchor: string | null; onAdd: (r: Range) => void }) {
  const [from, setFrom] = useState<string | null>(null);
  return (
    <div className="row wrap">
      <button disabled={!selAnchor} onClick={() => setFrom(selAnchor)}>
        {from ? 'Start ✓' : 'Start at selected'}
      </button>
      <button
        disabled={!selAnchor || !from || selAnchor === from}
        onClick={() => {
          onAdd({ from: from!, to: selAnchor! });
          setFrom(null);
        }}
      >
        End at selected
      </button>
    </div>
  );
}

function CupSeamAdder({ selAnchor, onAdd }: { outline: Anchor[]; selAnchor: string | null; onAdd: (label: string, r: Range) => void }) {
  const [from, setFrom] = useState<string | null>(null);
  const [label, setLabel] = useState('side seam');
  return (
    <div className="row wrap">
      <input value={label} list="common-line-names" onChange={(e) => setLabel(e.target.value)} style={{ width: 110 }} title="Name of the common line" />
      <button disabled={!selAnchor} onClick={() => setFrom(selAnchor)}>
        {from ? 'Start ✓' : 'Start at selected'}
      </button>
      <button
        disabled={!selAnchor || !from || selAnchor === from}
        onClick={() => {
          onAdd(label, { from: from!, to: selAnchor! });
          setFrom(null);
        }}
      >
        End at selected
      </button>
    </div>
  );
}

/** an edge drawn with its direction: a dot at its start, an arrowhead at its end */
function DirectedEdge({ o, r, className, label }: { o: Anchor[]; r: Range; className: string; label?: string }) {
  if (indexOfId(o, r.from) < 0 || indexOfId(o, r.to) < 0) return null;
  const ids = rangeIds(o, r);
  if (ids.length < 2) return null;
  const pts: Vec[] = [];
  for (let k = 0; k < ids.length - 1; k++) {
    const c = cubicBetween(o, ids[k], ids[k + 1]);
    for (let j = k ? 1 : 0; j <= 12; j++) pts.push(evalC(c, j / 12));
  }
  const end = pts[pts.length - 1];
  let k = pts.length - 2;
  while (k > 0 && Math.hypot(pts[k].x - end.x, pts[k].y - end.y) < 0.4) k--;
  const head = arrowHead(pts[k], end, 0.5);
  const mid = pts[Math.floor(pts.length / 2)];
  return (
    <g className="directed-edge">
      <polyline points={pts.map((q) => `${q.x},${q.y}`).join(' ')} className={className} vectorEffect="non-scaling-stroke" />
      <circle cx={pts[0].x} cy={pts[0].y} r={0.2} className="edge-start" />
      <polyline points={head.map((q) => `${q.x},${q.y}`).join(' ')} className="edge-arrow" vectorEffect="non-scaling-stroke" />
      {label && (
        <text x={mid.x} y={mid.y} className="edge-label" fontSize={0.45}>
          {label}
        </text>
      )}
    </g>
  );
}

function GhostExt({ from, to }: { from: Vec | null; to: Vec }) {
  if (!from) return null;
  return <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} className="ghost-ext" vectorEffect="non-scaling-stroke" />;
}

function pieceTopOrBottom(piece: Piece, c: NonNullable<Piece['corners']>, side: 'L' | 'R', pt: Vec): Vec | null {
  const ids = side === 'L' ? [c.tl, c.bl] : [c.tr, c.br];
  const as = ids.map((id) => piece.outline.find((a) => a.id === id)).filter(Boolean) as Anchor[];
  if (!as.length) return null;
  return as.reduce((a, b) => (Math.abs(b.y - pt.y) < Math.abs(a.y - pt.y) ? b : a));
}

function NumIn({ v, on }: { v: number; on: (v: number) => void }) {
  const [s, setS] = useState(v.toFixed(2));
  useEffect(() => setS(v.toFixed(2)), [v]);
  return (
    <input
      className="num"
      value={s}
      onChange={(e) => setS(e.target.value)}
      onBlur={() => {
        const x = parseFloat(s.replace(',', '.'));
        if (Number.isFinite(x) && Math.abs(x - v) > 1e-9) on(x);
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

function toolHelp(t: Tool, n: number) {
  switch (t) {
    case 'select':
      return 'Drag points, handles and reference lines. Scroll to zoom, right/middle-drag or hold space to pan.';
    case 'pen':
      return 'Click to add a corner point after the selected point; click-drag to add a smooth point with handles. Click on the outline to insert a point. Alt-click a point toggles smooth.';
    case 'image':
      return 'Drag to move the scan underneath the outline (Shift-drag also works with the select tool). Rotate and scale the scan with the buttons on the right.';
    case 'align':
      return [
        'Align scan: click a point on the SCAN (e.g. a corner of the printed piece).',
        'Now click where that point belongs on the OUTLINE (clicking a point snaps to it).',
        'Click a second point on the SCAN, far from the first.',
        'Click where it belongs on the OUTLINE. The scan is then moved and rotated (and scaled, if allowed) to fit.',
      ][n];
    case 'calibrate':
      return n === 0 ? 'Click the first of two points with a known distance (e.g. ruler marks on the scan).' : 'Click the second point.';
    case 'measure':
      return 'Drag to measure a distance in cm.';
    case 'hand':
      return 'Drag to pan.';
  }
}

function safe<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

function span(o: Anchor[]) {
  const b = bbox(o);
  return (b.maxX - b.minX) * (b.maxY - b.minY);
}
