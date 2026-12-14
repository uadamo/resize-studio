import { Component, type ReactNode } from 'react';

interface Props {
  error: string;
  onUndo?: () => void;
  onResetCurves?: () => void;
}

/** Error card with ways out: undo the last change, or drop hand edits (shaped curves, moved cup points). */
export function SolveError({ error, onUndo, onResetCurves }: Props) {
  return (
    <div className="card error-card">
      <h3>Can't resize yet</h3>
      <p>{error}</p>
      <div className="row wrap">
        {onUndo && <button onClick={onUndo}>Undo last change</button>}
        {onResetCurves && <button onClick={onResetCurves}>Remove all hand edits</button>}
      </div>
    </div>
  );
}

/** Catches rendering errors so the app never gets stuck on a blank screen. */
export class ErrorBoundary extends Component<{ children: ReactNode; onUndo: () => void; resetKey: unknown }, { err: string | null; key: unknown }> {
  state = { err: null as string | null, key: undefined as unknown };
  static getDerivedStateFromError(e: Error) {
    return { err: e.message || String(e) };
  }
  static getDerivedStateFromProps(props: { resetKey: unknown }, state: { err: string | null; key: unknown }) {
    // clear the error when the project changes (e.g. after undo)
    if (props.resetKey !== state.key) return { err: null, key: props.resetKey };
    return null;
  }
  render() {
    if (this.state.err)
      return (
        <div className="result-page">
          <div className="card error-card">
            <h3>Something went wrong</h3>
            <p>{this.state.err}</p>
            <div className="row">
              <button onClick={this.props.onUndo}>Undo last change</button>
              <button onClick={() => this.setState({ err: null })}>Try again</button>
            </div>
          </div>
        </div>
      );
    return this.props.children;
  }
}
