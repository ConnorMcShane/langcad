// The toolbar row under the top bar (UI_LAYOUT, toolbar). Part mode: the Sketch button. Sketch mode: the sketch tools.
// Until the new top toolbar lands, this is the one place sketch tools are shown, so it can be removed in one step.
import { useSyncExternalStore } from 'react';
import { SketchToolbar } from '../sketch/ui/SketchToolbar';
import { sketchMode } from './index';
import '../sketch/ui/sketch.css';
import './sketch-mode.css';

export function SketchToolbarRow() {
  const s = useSyncExternalStore(sketchMode.subscribe, sketchMode.getState);
  const sketching = s.phase === 'sketching';
  return (
    <div className="sketch-toolbar-row" data-testid="toolbar-row" data-mode={sketching ? 'sketch' : 'part'}>
      {sketching ? (
        <SketchToolbar
          mode={(sketchMode.toolMode() as never) ?? 'select'}
          onPick={(info) => sketchMode.pickTool(info.kind)}
          disabled={s.finishing}
        />
      ) : (
        <button
          type="button"
          className="btn"
          data-testid="sketch-start"
          aria-keyshortcuts="Shift+S"
          title="Sketch (Shift+S)"
          onClick={() => sketchMode.startSketch()}
        >
          Sketch
        </button>
      )}
    </div>
  );
}
