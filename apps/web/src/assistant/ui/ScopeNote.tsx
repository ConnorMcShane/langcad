// Always shown. The assistant is chat only in this version: it cannot see or change the model. This line stays on
// screen for every provider and every state, so the limit is never only in a placeholder or an empty state.

export function ScopeNote() {
  return (
    <p className="assistant-scope" role="note" data-testid="scope-note">
      Chat only. The assistant cannot see or change your model yet.
    </p>
  );
}
