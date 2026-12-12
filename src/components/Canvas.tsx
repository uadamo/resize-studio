import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Vec } from '../engine/geom';

export interface View {
  x0: number; // cm at left edge
  y0: number; // cm at top edge
  s: number; // px per cm
}

export interface CanvasHandlers {
  /** return true to capture the pointer for a drag */
  onDown?: (p: Vec, e: React.PointerEvent, target: Element) => boolean;
  onMove?: (p: Vec, e: React.PointerEvent) => void;
  onUp?: (p: Vec, e: React.PointerEvent) => void;
  onHover?: (p: Vec) => void;
}

interface Props extends CanvasHandlers {
  children: (view: View) => ReactNode;
  fit?: { minX: number; minY: number; maxX: number; maxY: number } | null;
  fitKey?: string; // refit when this changes
  tool?: string;
  measure?: boolean;
  cursor?: string;
}

const RULER = 26;

function niceStep(s: number) {
  // choose label step (cm) so labels are >= ~50px apart
  for (const st of [0.5, 1, 2, 5, 10, 20, 50, 100]) if (st * s >= 48) return st;
  return 200;
}

export function Canvas({ children, fit, fitKey, onDown, onMove, onUp, onHover, measure, cursor }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [view, setView] = useState<View>({ x0: -10, y0: -30, s: 12 });
  const drag = useRef<null | { kind: 'pan' | 'cap' | 'measure'; sx: number; sy: number; v: View }>(null);
  const [meas, setMeas] = useState<null | { a: Vec; b: Vec }>(null);
  const [mouse, setMouse] = useState<Vec | null>(null);
  const space = useRef(false);

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const doFit = useCallback(() => {
    if (!fit) return;
    const w = size.w - RULER,
      h = size.h - RULER;
    const bw = Math.max(1, fit.maxX - fit.minX),
      bh = Math.max(1, fit.maxY - fit.minY);
    const s = Math.min(w / (bw * 1.15), h / (bh * 1.15));
    setView({ s, x0: (fit.minX + fit.maxX) / 2 - w / s / 2, y0: (fit.minY + fit.maxY) / 2 - h / s / 2 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fit?.minX, fit?.minY, fit?.maxX, fit?.maxY, size.w, size.h]);

  // refit when the key changes or the canvas is first sized
  const lastKey = useRef<string | undefined>('__none__');
  useEffect(() => {
    if (lastKey.current !== fitKey && size.w > 50) {
      lastKey.current = fitKey;
      doFit();
    }
  }, [fitKey, doFit, size.w]);

  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement)) space.current = true;
    };
    const ku = (e: KeyboardEvent) => {
      if (e.code === 'Space') space.current = false;
    };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    return () => {
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
    };
  }, []);

  // wheel zoom (non-passive listener so we can preventDefault)
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left,
        my = e.clientY - r.top;
      setView((v) => {
        const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
        const s = Math.min(400, Math.max(1, v.s * k));
        const cx = v.x0 + mx / v.s,
          cy = v.y0 + my / v.s;
        return { s, x0: cx - mx / s, y0: cy - my / s };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const toCm = (e: { clientX: number; clientY: number }): Vec => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: view.x0 + (e.clientX - r.left) / view.s, y: view.y0 + (e.clientY - r.top) / view.s };
  };

  const pd = (e: React.PointerEvent) => {
    const p = toCm(e);
    const panning = e.button === 1 || e.button === 2 || space.current || cursor === 'grab';
    if (panning) {
      drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, v: view };
    } else if (measure && e.button === 0) {
      drag.current = { kind: 'measure', sx: e.clientX, sy: e.clientY, v: view };
      setMeas({ a: p, b: p });
    } else if (e.button === 0 && onDown && onDown(p, e, e.target as Element)) {
      drag.current = { kind: 'cap', sx: e.clientX, sy: e.clientY, v: view };
    } else return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const pm = (e: React.PointerEvent) => {
    const p = toCm(e);
    setMouse(p);
    const d = drag.current;
    if (!d) {
      onHover?.(p);
      return;
    }
    if (d.kind === 'pan') {
      setView({ ...d.v, x0: d.v.x0 - (e.clientX - d.sx) / d.v.s, y0: d.v.y0 - (e.clientY - d.sy) / d.v.s });
    } else if (d.kind === 'measure') {
      setMeas((m) => (m ? { a: m.a, b: p } : m));
    } else onMove?.(p, e);
  };
  const pu = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'cap') onUp?.(toCm(e), e);
  };

  const W = size.w - RULER,
    H = size.h - RULER;
  const vb = `${view.x0} ${view.y0} ${W / view.s} ${H / view.s}`;
  const step = niceStep(view.s);
  const minor = step >= 10 ? step / 5 : step >= 2 ? 1 : step / 5;

  // grid
  const gx: ReactNode[] = [];
  const x1 = view.x0 + W / view.s,
    y1 = view.y0 + H / view.s;
  const gMinor = view.s >= 6 ? 1 : 5;
  for (let x = Math.ceil(view.x0 / gMinor) * gMinor; x <= x1; x += gMinor) {
    const major = Math.abs(x % 10) < 1e-6;
    const mid = Math.abs(x % 5) < 1e-6;
    gx.push(
      <line key={'x' + x} x1={x} x2={x} y1={view.y0} y2={y1} className={major ? 'grid-major' : mid ? 'grid-mid' : 'grid-minor'} vectorEffect="non-scaling-stroke" />,
    );
  }
  for (let y = Math.ceil(view.y0 / gMinor) * gMinor; y <= y1; y += gMinor) {
    const major = Math.abs(y % 10) < 1e-6;
    const mid = Math.abs(y % 5) < 1e-6;
    gx.push(
      <line key={'y' + y} y1={y} y2={y} x1={view.x0} x2={x1} className={major ? 'grid-major' : mid ? 'grid-mid' : 'grid-minor'} vectorEffect="non-scaling-stroke" />,
    );
  }

  const ticksX: ReactNode[] = [];
  for (let x = Math.ceil(view.x0 / minor) * minor; x <= x1; x += minor) {
    const px = (x - view.x0) * view.s;
    const isLabel = Math.abs(x / step - Math.round(x / step)) < 1e-6;
    ticksX.push(<line key={x} x1={px} x2={px} y1={isLabel ? 8 : 17} y2={RULER} stroke="#64748b" />);
    if (isLabel)
      ticksX.push(
        <text key={'t' + x} x={px + 3} y={11} fontSize={10} fill="#334155">
          {+x.toFixed(1)}
        </text>,
      );
  }
  const ticksY: ReactNode[] = [];
  for (let y = Math.ceil(view.y0 / minor) * minor; y <= y1; y += minor) {
    const py = (y - view.y0) * view.s;
    const isLabel = Math.abs(y / step - Math.round(y / step)) < 1e-6;
    ticksY.push(<line key={y} y1={py} y2={py} x1={isLabel ? 8 : 17} x2={RULER} stroke="#64748b" />);
    if (isLabel)
      ticksY.push(
        <text key={'t' + y} x={11} y={py + 3} fontSize={10} fill="#334155" transform={`rotate(-90 11 ${py + 3})`}>
          {+y.toFixed(1)}
        </text>,
      );
  }

  return (
    <div className="canvas-wrap" ref={wrap}>
      <svg className="ruler ruler-x" width={W} height={RULER} style={{ left: RULER }}>
        {ticksX}
      </svg>
      <svg className="ruler ruler-y" width={RULER} height={H} style={{ top: RULER }}>
        {ticksY}
      </svg>
      <div className="ruler-corner" title="Units: centimetres">cm</div>
      <svg
        ref={svgRef}
        className="canvas"
        width={W}
        height={H}
        viewBox={vb}
        style={{ left: RULER, top: RULER, cursor: measure ? 'crosshair' : cursor }}
        onPointerDown={pd}
        onPointerMove={pm}
        onPointerUp={pu}
        onPointerLeave={() => setMouse(null)}
        onContextMenu={(e) => e.preventDefault()}
      >
        <g>{gx}</g>
        {children(view)}
        {meas && (
          <g className="measure">
            <line x1={meas.a.x} y1={meas.a.y} x2={meas.b.x} y2={meas.b.y} vectorEffect="non-scaling-stroke" />
            <circle cx={meas.a.x} cy={meas.a.y} r={3 / view.s} />
            <circle cx={meas.b.x} cy={meas.b.y} r={3 / view.s} />
            <text x={meas.b.x + 8 / view.s} y={meas.b.y - 8 / view.s} fontSize={13 / view.s}>
              {Math.hypot(meas.b.x - meas.a.x, meas.b.y - meas.a.y).toFixed(2)} cm
            </text>
          </g>
        )}
      </svg>
      <div className="canvas-hud">
        {mouse && (
          <span>
            x {mouse.x.toFixed(1)} · y {mouse.y.toFixed(1)} cm
          </span>
        )}
        <span>{(view.s / (96 / 2.54)).toFixed(2)}× screen scale</span>
        <button className="small" onClick={doFit} title="Fit to view">
          Fit
        </button>
        {meas && (
          <button className="small" onClick={() => setMeas(null)}>
            Clear measure
          </button>
        )}
      </div>
      <ScaleBar s={view.s} />
    </div>
  );
}

function ScaleBar({ s }: { s: number }) {
  let cm = 1;
  for (const c of [1, 2, 5, 10, 20, 50]) if (c * s <= 160) cm = c;
  return (
    <div className="scalebar">
      <div className="bar" style={{ width: cm * s }} />
      <span>{cm} cm</span>
    </div>
  );
}
