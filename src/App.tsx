import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { get, set } from 'idb-keyval';
import type { Project } from './model/types';
import { demoProject, emptyProject } from './model/defaults';
import { migrate, normalize } from './model/normalize';
import { solve, type SolveResult } from './engine/solve';
import { PieceEditor } from './components/PieceEditor';
import { MeasurementsPanel } from './components/MeasurementsPanel';
import { ResultView } from './components/ResultView';
import { download } from './export/svg';
import { HelpPage } from './components/HelpPage';
import { ErrorBoundary } from './components/SolveError';

type Tab = 'pattern' | 'cups' | 'measure' | 'result' | '3d' | 'help';
const Corset3D = lazy(() => import('./components/Corset3D'));
const KEY = 'resize-studio:project';

export default function App() {
  const [project, setProjectState] = useState<Project>(() => demoProject());
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<Tab>('pattern');
  const undo = useRef<Project[]>([]);
  const redo = useRef<Project[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const [, force] = useState(0);

  // load last project
  useEffect(() => {
    get(KEY)
      .then((p) => {
        if (p && (p as Project).version === 1) setProjectState(migrate(p as Project));
      })
      .finally(() => setLoaded(true));
  }, []);
  // autosave
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(() => set(KEY, project).catch(() => {}), 400);
    return () => clearTimeout(t);
  }, [project, loaded]);

  const pushHistory = useCallback(() => {
    undo.current.push(project);
    if (undo.current.length > 150) undo.current.shift();
    redo.current = [];
    force((x) => x + 1);
  }, [project]);
  const setProject = useCallback((p: Project) => setProjectState(p), []);
  const doUndo = () => {
    const p = undo.current.pop();
    if (!p) return;
    redo.current.push(project);
    setProjectState(p);
  };
  const doRedo = () => {
    const p = redo.current.pop();
    if (!p) return;
    undo.current.push(project);
    setProjectState(p);
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.target instanceof HTMLInputElement) return;
      if (e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        doUndo();
      } else if (e.key === 'y' || (e.key === 'z' && e.shiftKey) || e.key === 'Z') {
        e.preventDefault();
        doRedo();
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const { result, error } = useMemo((): { result: SolveResult | null; error: string | null } => {
    if (!project.pieces.some((p) => p.outline.length >= 3)) return { result: null, error: 'Add at least one corset piece with an outline.' };
    try {
      return { result: solve(normalize(project)), error: null };
    } catch (e) {
      const msg = (e as Error).message ?? String(e);
      // if hand edits (curves, moved cup points) are involved, fall back to the pattern without them
      if (hasEdits(project)) {
        try {
          const r = solve(normalize(withoutEdits(project)));
          r.warnings.unshift(`Hand edits could not be applied (${msg}); showing the pattern without them. Use "Reset all edits" to clear them.`);
          return { result: r, error: null };
        } catch {
          /* fall through */
        }
      }
      return { result: null, error: msg };
    }
  }, [project]);

  const resetCurves = () => {
    pushHistory();
    setProjectState(withoutEdits(project));
  };
  const hasCurves = hasEdits(project);

  const openFile = async (f: File) => {
    try {
      const p = JSON.parse(await f.text()) as Project;
      if (p.version !== 1 || !Array.isArray(p.pieces)) throw new Error('Not a Resize Studio project file');
      pushHistory();
      setProjectState(migrate(p));
    } catch (e) {
      alert(String(e));
    }
  };

  return (
    <div className="app">
      <header>
        <div className="brand">
          <span className="logo">✂</span> Resize Studio
        </div>
        <input className="title" value={project.name} onChange={(e) => setProject({ ...project, name: e.target.value })} />
        <nav>
          {(
            [
              ['pattern', '1 · Corset pattern'],
              ['cups', '2 · Cup pattern'],
              ['measure', '3 · Measurements'],
              ['result', '4 · Result & export'],
              ['3d', '5 · 3D view'],
              ['help', 'Help'],
            ] as [Tab, string][]
          ).map(([t, l]) => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              {l}
            </button>
          ))}
        </nav>
        <div className="file-btns">
          <button onClick={doUndo} disabled={!undo.current.length} title="Undo (Ctrl+Z)">
            ↶
          </button>
          <button onClick={doRedo} disabled={!redo.current.length} title="Redo (Ctrl+Y)">
            ↷
          </button>
          <button
            onClick={() => {
              if (!confirm('Start a new, empty project? (The current one stays in your undo history until you reload.)')) return;
              pushHistory();
              setProjectState(emptyProject());
              setTab('pattern');
            }}
          >
            New
          </button>
          <button
            onClick={() => {
              pushHistory();
              setProjectState(demoProject());
            }}
          >
            Demo
          </button>
          <button onClick={() => fileRef.current?.click()}>Open…</button>
          <button onClick={() => download(`${project.name.replace(/[^\w-]+/g, '_')}.resize.json`, JSON.stringify(project), 'application/json')}>Save file</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => e.target.files?.[0] && openFile(e.target.files[0])} />
        </div>
      </header>
      <main>
        <ErrorBoundary onUndo={doUndo} resetKey={project}>
        {tab === 'pattern' && <PieceEditor key="corset" kind="corset" project={project} setProject={setProject} pushHistory={pushHistory} />}
        {tab === 'cups' && <PieceEditor key="cup" kind="cup" project={project} setProject={setProject} pushHistory={pushHistory} />}
        {tab === 'measure' && <MeasurementsPanel onUndo={undo.current.length ? doUndo : undefined} onResetCurves={hasCurves ? resetCurves : undefined} result={result} error={error} project={project} setProject={setProject} pushHistory={pushHistory} />}
        {tab === 'result' && <ResultView project={project} setProject={setProject} result={result} error={error} onUndo={undo.current.length ? doUndo : undefined} onResetCurves={hasCurves ? resetCurves : undefined} />}
        {tab === '3d' && (
          <Suspense fallback={<div className="panel">Loading the 3D view…</div>}>
            <Corset3D project={project} setProject={setProject} result={result} error={error} />
          </Suspense>
        )}
        {tab === 'help' && <HelpPage />}
        </ErrorBoundary>
      </main>
    </div>
  );
}

/** hand edits on the resized pattern: shaped curves (corset and cup pieces) and moved cup points */
function hasEdits(p: Project) {
  return [...p.pieces, ...p.cupPieces].some((pc) => Object.keys(pc.curveEdits ?? {}).length || Object.keys(pc.pointEdits ?? {}).length);
}
function withoutEdits(p: Project): Project {
  const clear = (pc: Project['pieces'][number]) => ({ ...pc, curveEdits: undefined, pointEdits: undefined });
  return { ...p, pieces: p.pieces.map(clear), cupPieces: p.cupPieces.map(clear) };
}
