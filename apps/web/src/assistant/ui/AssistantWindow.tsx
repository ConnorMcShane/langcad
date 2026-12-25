// Draws the assistant panel in its own window while that is open, and says in the side panel where it went.
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { AssistantPanel } from './AssistantPanel';
import { assistantWindowStore, dockAssistant, openAssistantWindow } from './assistant-window';

export function AssistantWindow() {
  const win = useStore(assistantWindowStore, (s) => s.win);
  return win ? createPortal(<main className="assistant-window" aria-label="Assistant"><AssistantPanel /></main>, win.document.body) : null;
}

/** The Assistant tab of the side panel: the panel, with a way out, or where it is now. */
export function AssistantTab() {
  const { win, blocked } = useStore(assistantWindowStore);
  if (!win) {
    return (
      <>
        {blocked ? <p className="assistant-away" role="alert" data-testid="assistant-window-blocked">The browser did not let the window open. Allow pop-up windows for this page, then try again.</p> : null}
        <AssistantPanel />
      </>
    );
  }
  return (
    <div className="assistant-away" data-testid="assistant-away">
      <p>The assistant is in its own window.</p>
      <div className="assistant-actions-row">
        <button type="button" className="btn" data-testid="assistant-window-show" onClick={openAssistantWindow}>Show the window</button>
        <button type="button" className="btn" data-testid="assistant-window-dock" onClick={dockAssistant}>Bring it back here</button>
      </div>
    </div>
  );
}
