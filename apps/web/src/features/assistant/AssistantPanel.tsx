import { EmptyState } from '../../ui/EmptyState';

/**
 * Assistant tab. The assistant is not built yet (spec Phase 6), so this states
 * that plainly. There is no input, because a disabled input would look like a
 * control that does nothing.
 */
export function AssistantPanel() {
  return (
    <EmptyState
      icon="sparkle"
      title="Assistant not connected"
      body="The assistant arrives in Phase 6. It will act through the same modelling commands as the interface, so its changes stay visible, undoable and editable here."
    />
  );
}
