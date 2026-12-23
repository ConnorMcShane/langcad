// Always shown. It says what the assistant may do to the open model, for every provider and every state.

export function ScopeNote() {
  return (
    <p className="assistant-scope" role="note" data-testid="scope-note">
      Builds and changes the open model. Each change is one undo step.
    </p>
  );
}
