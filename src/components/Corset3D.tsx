import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { gapAt, originalResult, type SolveResult } from '../engine/solve';
import { assemble, type Mesh3, type RimAnchor, type V3 } from '../engine/assemble3d';
import { LINE_COLOR, LINE_LABEL, type Project } from '../model/types';
import { formatSize } from '../engine/sizing';

interface Props {
  project: Project;
  setProject: (p: Project) => void;
  result: SolveResult | null;
  error: string | null;
}

const FABRIC = ['#e9d8cf', '#dcc5ba'];

function geometry(m: Mesh3, mirror: boolean) {
  const g = new THREE.BufferGeometry();
  const pos = mirror ? m.positions.map((v, i) => (i % 3 === 0 ? -v : v)) : m.positions;
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const idx = mirror ? m.indices.map((_, i, a) => a[i - (i % 3) + [0, 2, 1][i % 3]]) : m.indices;
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const lineObj = (pts: V3[], color: string, mirror: boolean, label?: string) => {
  const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(mirror ? -p.x : p.x, p.y, p.z))), new THREE.LineBasicMaterial({ color }));
  if (label) l.userData.label = label;
  return l;
};
/** what the pointer is over: the nearest labelled line close to the nearest surface, else that surface */
function pick(hits: THREE.Intersection[]): THREE.Object3D | null {
  const labelled = hits.filter((h) => h.object.userData.label);
  const surf = labelled.find((h) => !(h.object instanceof THREE.Line));
  const line = labelled.find((h) => h.object instanceof THREE.Line && (!surf || h.distance < surf.distance + 1.5));
  return (line ?? surf)?.object ?? null;
}

const COMMON_COLORS = ['#0d9488', '#7c3aed', '#ea580c', '#2563eb', '#be123c'];
const lineColor = (a: { cupInfo?: { lines: { label: string }[] } }, label: string) => COMMON_COLORS[Math.max(0, (a.cupInfo?.lines ?? []).findIndex((l) => l.label === label)) % COMMON_COLORS.length];

const CUP_FABRIC = ['#f1dcd2', '#e6cabd', '#f6e8e1', '#dcbcad'];

export default function Corset3D({ project, result, error }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [depth, setDepth] = useState(0.78);
  const [both, setBoth] = useState(true);
  const [showLines, setShowLines] = useState(true);
  const [showCup, setShowCup] = useState(true);
  const [wire, setWire] = useState(false);
  const [onBreast, setOnBreast] = useState(true);
  const [rimAnchor, setRimAnchor] = useState<RimAnchor>('start');
  const [original, setOriginal] = useState(false);
  const tip = useRef<HTMLDivElement>(null);
  const view = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; group: THREE.Group; framed: boolean } | null>(null);

  const gap = useMemo(() => {
    if (!result) return 0;
    const ks = result.lines.map((l) => l.key);
    return ks.length ? ks.reduce((s, k) => s + gapAt(project.m, k), 0) / ks.length : (project.m.lacingGap ?? 0);
  }, [project.m, result]);

  // the pattern as resized, or as it was drawn
  const shown = useMemo(() => (result && original ? originalResult(result, project) : result), [result, original, project]);
  const asm = useMemo(() => {
    if (!shown) return null;
    try {
      return assemble(shown, { depthRatio: depth, gap, breast: onBreast, rimAnchor });
    } catch (e) {
      console.error(e);
      return null;
    }
  }, [shown, depth, gap, onBreast, rimAnchor]);
  const size = shown?.cup ? (shown.cup.targetSize ?? shown.cup.originalSize) : undefined;

  // set up three.js once
  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setClearColor(0xf6f5f3);
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7f78, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(40, 60, 80);
    scene.add(sun);
    const back = new THREE.DirectionalLight(0xffffff, 0.6);
    back.position.set(-50, 10, -60);
    scene.add(back);
    const camera = new THREE.PerspectiveCamera(35, 1, 1, 2000);
    camera.position.set(45, 10, 110);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    const group = new THREE.Group();
    scene.add(group);
    view.current = { renderer, scene, camera, controls, group, framed: false };
    const resize = () => {
      const w = el.clientWidth,
        h = el.clientHeight;
      renderer.setSize(w, h);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    let raf = 0;
    const loop = () => {
      controls.update();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();
    // hover: name the cup piece, cup line or corset piece under the pointer
    const ray = new THREE.Raycaster();
    ray.params.Line = { threshold: 0.4 };
    let lit: THREE.Mesh | null = null;
    let pending = 0;
    const light = (o: THREE.Object3D | null) => {
      if (lit && lit !== o) (lit.material as THREE.MeshStandardMaterial).emissive.setHex(0x000000);
      lit = o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial ? o : null;
      if (lit) (lit.material as THREE.MeshStandardMaterial).emissive.setHex(0x2a1a14);
    };
    const hide = () => {
      light(null);
      if (tip.current) tip.current.style.display = 'none';
    };
    const onMove = (e: PointerEvent) => {
      if (e.buttons) return hide();
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => {
        const r = renderer.domElement.getBoundingClientRect();
        ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
        const o = pick(ray.intersectObjects(group.children, false));
        const t = tip.current;
        if (!o || !t) return hide();
        light(o);
        t.textContent = o.userData.label;
        t.style.display = 'block';
        t.style.left = `${e.clientX - r.left + 14}px`;
        t.style.top = `${e.clientY - r.top + 12}px`;
      });
    };
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerleave', hide);
    return () => {
      cancelAnimationFrame(pending);
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerleave', hide);
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      el.removeChild(renderer.domElement);
      view.current = null;
    };
  }, []);

  // (re)build the model
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const g = v.group;
    for (const c of [...g.children]) {
      g.remove(c);
      c.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      });
    }
    if (!asm) return;
    const halves = both ? [false, true] : [false];
    for (const mirror of halves) {
      asm.pieces.forEach((p, i) => {
        const mat = new THREE.MeshStandardMaterial({ color: FABRIC[i % 2], roughness: 0.85, side: THREE.DoubleSide, wireframe: wire, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
        const mesh = new THREE.Mesh(geometry(p.mesh, mirror), mat);
        mesh.userData.label = p.name;
        g.add(mesh);
        g.add(lineObj(p.outline, '#5b4a42', mirror));
      });
      if (showLines) for (const l of asm.lines) g.add(lineObj(l.pts, LINE_COLOR[l.key], mirror, `${LINE_LABEL[l.key]} line`));
      if (asm.cupLine.length) g.add(lineObj(asm.cupLine, '#db2777', mirror, asm.cupPieces.length ? 'Cup line (rim sewn here)' : 'Cup line'));
      if (showCup && asm.cupPieces.length) {
        // the breast is see-through and drawn first; the cup pieces are drawn over it so it never shows through them
        if (onBreast) {
          const breast = new THREE.Mesh(geometry(asm.cup!.breast, mirror), new THREE.MeshStandardMaterial({ color: '#e8c4b0', roughness: 0.7, side: THREE.DoubleSide, transparent: true, opacity: 0.3, depthWrite: false }));
          breast.renderOrder = 1;
          g.add(breast);
        }
        asm.cupPieces.forEach((cp, i) => {
          const mat = new THREE.MeshStandardMaterial({ color: CUP_FABRIC[i % CUP_FABRIC.length], roughness: 0.8, side: THREE.DoubleSide, wireframe: wire, transparent: true, opacity: 1 });
          const mesh = new THREE.Mesh(geometry(cp.mesh, mirror), mat);
          mesh.renderOrder = 2;
          mesh.userData.label = cp.name;
          g.add(mesh);
          g.add(lineObj(cp.outline, '#5b4a42', mirror));
        });
        asm.commonLines.forEach((l) => l.pts.length > 1 && g.add(lineObj(l.pts, lineColor(asm, l.label), mirror, l.label)));
      } else if (showCup && asm.cup) {
        const mat = new THREE.MeshStandardMaterial({ color: '#f3e6df', roughness: 0.8, side: THREE.DoubleSide, wireframe: wire, transparent: true, opacity: 0.95 });
        g.add(new THREE.Mesh(geometry(asm.cup, mirror), mat));
        g.add(new THREE.Mesh(geometry(asm.cup.breast, mirror), new THREE.MeshStandardMaterial({ color: '#e8c4b0', roughness: 0.7, side: THREE.DoubleSide, transparent: true, opacity: 0.35, depthWrite: false })));
        if (asm.cup.edge.length > 1) g.add(lineObj(asm.cup.edge, '#5b4a42', mirror));
      }
      for (const e of asm.eyelets) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(Math.max(0.25, e.R * 0.75), Math.max(0.08, e.R * 0.25), 8, 20), new THREE.MeshStandardMaterial({ color: '#9ca3af', metalness: 0.8, roughness: 0.3 }));
        ring.position.set(mirror ? -e.c.x : e.c.x, e.c.y, e.c.z);
        ring.lookAt(ring.position.x + (mirror ? -e.n.x : e.n.x), ring.position.y + e.n.y, ring.position.z + e.n.z);
        g.add(ring);
      }
    }
    // lacing: criss-cross between the two halves
    if (both && asm.eyelets.length > 1) {
      const E = asm.eyelets;
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k < E.length - 1; k++) {
        const a = E[k].c,
          b = E[k + 1].c;
        pts.push(new THREE.Vector3(a.x, a.y, a.z), new THREE.Vector3(-b.x, b.y, b.z), new THREE.Vector3(-a.x, a.y, a.z), new THREE.Vector3(b.x, b.y, b.z));
      }
      g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#1f2328' })));
    }
    if (!v.framed) {
      const b = asm.bounds;
      const cy = (b.min.y + b.max.y) / 2;
      v.controls.target.set(0, cy, 0);
      const H = b.max.y - b.min.y;
      v.camera.position.set(H * 0.9, cy + H * 0.55, H * 2.2);
      v.framed = true;
    }
  }, [asm, both, showLines, showCup, wire, onBreast]);



  const resetView = () => {
    if (view.current) view.current.framed = false;
    setDepth((d) => d + 1e-9);
  };

  return (
    <div className="panel view3d">
      <div className="view3d-bar">
        <span className="view3d-which" role="group" aria-label="Which corset">
          <button className={original ? '' : 'on'} aria-pressed={!original} onClick={() => setOriginal(false)}>
            Resized
          </button>
          <button className={original ? 'on' : ''} aria-pressed={original} onClick={() => setOriginal(true)} title="The corset as the pattern pieces were drawn, before resizing">
            Original pattern
          </button>
        </span>
        <label>
          Body depth{' '}
          <input type="range" min={0.55} max={1} step={0.01} value={depth} onChange={(e) => setDepth(+e.target.value)} /> {Math.round(depth * 100)}% of width
        </label>
        <label>
          <input type="checkbox" checked={both} onChange={(e) => setBoth(e.target.checked)} /> Both halves
        </label>
        <label>
          <input type="checkbox" checked={showLines} onChange={(e) => setShowLines(e.target.checked)} /> Reference lines
        </label>
        <label>
          <input type="checkbox" checked={showCup} onChange={(e) => setShowCup(e.target.checked)} /> Cups
        </label>
        <label title="On: a breast of the measured bra size guides the cup as it takes shape. Off: the cup stands on its own, in the shape its pieces make.">
          <input type="checkbox" checked={onBreast} onChange={(e) => setOnBreast(e.target.checked)} /> Breast
        </label>
        <label title="The cup rim is laid along the cup line at its own length. Anchor at start: from the centre front end, any extra running on past the side end. Anchor at end: ending at the side end, any extra running on past the centre front.">
          Cup rim{' '}
          <select value={rimAnchor} onChange={(e) => setRimAnchor(e.target.value as RimAnchor)}>
            <option value="start">anchored at CF</option>
            <option value="end">anchored at side</option>
          </select>
        </label>
        <label>
          <input type="checkbox" checked={wire} onChange={(e) => setWire(e.target.checked)} /> Wireframe
        </label>

        <button onClick={resetView}>Reset view</button>
      </div>
      {error && <div className="warn">{error}</div>}
      <div className="view3d-canvas" ref={host}>
        <div className="view3d-tip" ref={tip} />
      </div>
      {asm?.cupInfo && (asm.cupInfo.rimOrder.length > 0 || asm.cupInfo.lines.length > 0) && (
        <div className="view3d-assembly">
          <b>Cup assembly</b>
          {asm.cupInfo.rimOrder.length > 0 && <span>Rim from centre front: {asm.cupInfo.rimOrder.join(' → ')}</span>}
          {asm.cupInfo.lines.map((l) => (
            <span key={l.label} style={{ color: lineColor(asm, l.label) }}>
              {l.label}: {l.a.join(' + ')} ↔ {l.b.length ? l.b.join(' + ') : '—'}
              {!l.resolved && ' (guessed)'}
            </span>
          ))}
          {asm.cupInfo.fit && <span>{asm.cupInfo.fit}</span>}
          {asm.cupInfo.notes.map((n, i) => (
            <span key={i} className="bad">
              {n}
            </span>
          ))}
        </div>
      )}
      {asm && (
        <div className="view3d-info">
          <span>
            {original && <b>Original pattern: the pieces as drawn, before resizing, with the breast for the pattern's own cup size. </b>}
            Drag to turn, scroll to zoom, right-drag to pan; point at a piece or line to see its name. The pieces are wrapped around an oval body at each height, keeping their widths and lengths; the breast reaches from the underbust line up past the cup line (the corset front lying over it below the cup line) and holds the average measured volume for the bra size, in a natural teardrop shape (full below the nipple, sloping above it). The cup pieces are sewn together along their common lines, with the rim on the cup line, and the cup then takes the shape its pieces make, like foam-lined fabric with firm seams, filled out from inside: a round cup stays round, a pointed (bullet) cup stands to a point. With Breast on, the breast fills the cup out wherever it reaches, so the cup never caves in there (a cup too small for it is stretched over it); with Breast off the cup stands on its own. Either way the cup keeps a full, rounded shape like a foam cup: it never dips inwards. If no rim is marked, the cup is shown as far up the breast as the cup pieces' area reaches. It is a preview of proportions, not a fitting.
          </span>
          {asm.girth.length > 0 && (
            <span className="view3d-girth">
              {asm.girth.map((g) => (
                <span key={g.key} style={{ color: LINE_COLOR[g.key] }}>
                  {LINE_LABEL[g.key]} {g.cm.toFixed(1)} cm
                </span>
              ))}
              {gap > 0 && <span>(incl. {gap.toFixed(1)} cm lacing gap)</span>}
              {asm.cupPieces.length > 0 &&
                [...new Set(asm.commonLines.map((l) => l.label))].map((l) => (
                  <span key={l} style={{ color: lineColor(asm, l) }}>
                    {l}
                  </span>
                ))}
              {asm.cup && onBreast && (
                <span>
                  Breast{size ? ` for ${formatSize(size, 'EU')} (${formatSize(size, 'UK')} UK)` : ''}: about {Math.round(asm.cup.volume / 10) * 10} ml, projecting {asm.cup.height.toFixed(1)} cm
                  {asm.cup.full ? ' · the cup pieces cover the whole modelled breast' : ''}
                </span>
              )}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
