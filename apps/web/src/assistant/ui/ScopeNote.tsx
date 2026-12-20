// Always shown. The assistant can inspect a model with a read-only tool, but cannot change it. This line stays on
// screen for every provider and every state, so the limit is never only in a placeholder or an empty state.

export function ScopeNote() {
  return (
    <p className="assistant-scope" role="note" data-testid="scope-note">
      Can inspect your model and propose simple model changes. You confirm before anything is applied.
    </p>
  );
}
