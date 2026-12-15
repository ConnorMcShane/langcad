import type { SessionView } from '../interaction/session';

export interface SketchStatusProps {
  readonly view: SessionView | null;
}

/** Status bar: the tool, what it expects next, any error, the solver status and the snap in use. */
export function SketchStatus({ view }: SketchStatusProps) {
  if (!view) {
    return (
      <div className="sk-status" role="status" data-testid="sketch-status">
        <span>Sketch closed</span>
      </div>
    );
  }
  return (
    <div className="sk-status" role="status" aria-live="polite" data-testid="sketch-status">
      <strong data-testid="sketch-tool-name">{view.toolName}</strong>
      <span data-testid="sketch-stage">{view.stage}</span>
      <span data-testid="sketch-hint">{view.hint}</span>
      {view.error ? (
        <span className="sk-error" role="alert" data-testid="sketch-error">
          {view.error}
        </span>
      ) : null}
      {view.notice ? (
        <span className="sk-notice" data-testid="sketch-notice">
          {view.notice}
        </span>
      ) : null}
      <span className="sk-status-solve" data-testid="sketch-solve-status" style={{ marginLeft: 'auto' }}>
        {view.status}
      </span>
    </div>
  );
}
