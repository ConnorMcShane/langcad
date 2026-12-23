// The assistant tab. It mounts the store's views and nothing else: the store owns the rules (see store/).
// Dropping image files anywhere on the panel attaches them.

import { useEffect, useState, type DragEvent } from 'react';
import { followConnectivity, getAssistantStore, useAssistant } from '../store';
import { ClearButton, Composer } from './Composer';
import { ModelPicker } from './ModelPicker';
import { CloudNote } from './CloudNote';
import { ConnectorCard } from './ConnectorCard';
import { ScopeNote } from './ScopeNote';
import { StatusArea } from './Status';
import { Transcript } from './Transcript';
import { CadReview } from './CadReview';
import { ErrorBoundary } from './ErrorBoundary';
import './assistant.css';

/** The assistant's own failure screen. It clears the conversation, so the next render starts from a clean state. */
function PanelFailure({ reset }: { reset: () => void }) {
  return (
    <div className="assistant" data-testid="assistant-failed-panel">
    <section className="assistant-card is-warning" role="alert" data-testid="assistant-failed">
      <h3>The assistant hit an error</h3>
      <p>The CAD workspace is unaffected. Reset the assistant to continue. The conversation is cleared.</p>
      <div className="assistant-actions-row">
        <button
          type="button"
          className="btn"
          data-testid="assistant-reset"
          onClick={() => {
            // Clears the conversation and the draft, so the fault that caused this screen does not come back on reset.
            getAssistantStore().getState().clear();
            getAssistantStore().setState({ draft: '', pendingImages: [], attachmentNotice: undefined });
            reset();
          }}
        >
          Reset assistant
        </button>
      </div>
    </section>
    </div>
  );
}

export function AssistantPanel() {
  return (
    <ErrorBoundary fallback={(_error, reset) => <PanelFailure reset={reset} />} onError={(e) => console.error('assistant render failed', e)}>
      <AssistantPanelBody />
    </ErrorBoundary>
  );
}

function AssistantPanelBody() {
  const store = getAssistantStore();
  const announcement = useAssistant((s) => s.announcement);
  const [dropping, setDropping] = useState(false);

  useEffect(() => {
    const dispose = followConnectivity(store);
    if (store.getState().backend.phase !== 'up') void store.getState().refresh();
    return dispose;
  }, [store]);

  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault(); // without this the browser would open the dropped file
    e.dataTransfer.dropEffect = 'copy';
    setDropping(true);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault();
    setDropping(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) void store.getState().addImages(files);
  };

  return (
    <div
      className={`assistant ${dropping ? 'is-dropping' : ''}`}
      data-testid="assistant-panel"
      onDragOver={onDragOver}
      onDragLeave={() => setDropping(false)}
      onDrop={onDrop}
    >
      <div className="assistant-toolbar">
        <ModelPicker />
        <ClearButton />
      </div>
      <ScopeNote />
      <StatusArea />
      <CloudNote />
      <ConnectorCard />
      <Transcript />
      <CadReview />
      <Composer />
      <div className="visually-hidden" role="status" aria-live="polite" data-testid="assistant-announcer">
        {announcement}
      </div>
    </div>
  );
}
