import { getAssistantStore, useAssistant } from '../store';

/** Shown when the assistant finished a part that could not go in the model at once, so nothing newer is overwritten unasked. */
export function CadReview() {
  const pending = useAssistant((s) => s.pendingCadAction);
  if (!pending) return null;
  return (
    <section className="assistant-cad-review" aria-label="Apply the assistant's part" data-testid="assistant-cad-review">
      <strong>{pending.unfinished ? 'The part is not finished' : 'The part is ready'}</strong>
      <p>{pending.summary}</p>
      <div className="assistant-actions-row">
        <button type="button" className="btn btn-primary" disabled={pending.applying} onClick={() => void getAssistantStore().getState().confirmCadAction()}>
          {pending.applying ? 'Applying…' : 'Apply'}
        </button>
        <button type="button" className="btn" disabled={pending.applying} onClick={() => getAssistantStore().getState().rejectCadAction()}>
          Discard
        </button>
      </div>
    </section>
  );
}
