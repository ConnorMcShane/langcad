import { getAssistantStore, useAssistant } from '../store';

/** An assistant-proposed CAD change is applied only after this explicit review action. */
export function CadReview() {
  const pending = useAssistant((s) => s.pendingCadAction);
  if (!pending) return null;
  return (
    <section className="assistant-cad-review" aria-label="Review CAD change" data-testid="assistant-cad-review">
      <strong>{pending.status === 'ok' ? 'CAD preview ready' : 'CAD preview has an error'}</strong>
      <span>{pending.label}</span>
      <p>{pending.summary}</p>
      {pending.status === 'failed' ? <p className="assistant-cad-error">The preview did not build successfully, so it cannot be applied.</p> : null}
      <div className="assistant-actions-row">
        <button type="button" className="btn btn-primary" disabled={pending.status !== 'ok' || pending.applying} onClick={() => void getAssistantStore().getState().confirmCadAction()}>
          {pending.applying ? 'Applying…' : 'Apply change'}
        </button>
        <button type="button" className="btn" disabled={pending.applying} onClick={() => getAssistantStore().getState().rejectCadAction()}>
          Discard
        </button>
      </div>
    </section>
  );
}
