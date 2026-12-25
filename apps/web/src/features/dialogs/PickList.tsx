// The edges or faces that were picked in the view, each with a button to take it out.

import { modelling } from '../../modelling/runtime';
import { workspaceStore } from '../../state/workspace-store';
import { Icon } from '../../ui/Icon';
import { bodyCatalog } from '../../viewport/body-catalog';
import { bodyName } from './fields';
import type { TopoPick } from '../../model/selection';

/** Shows a pick in the viewport: switches to the input view, then highlights it. */
/** Shows a pick in the viewport: switches to the input view, then highlights it. */
export function showPick(pick: TopoPick, setResultView: (v: boolean) => void): void {
  setResultView(false);
  workspaceStore.getState().select({ kind: pick.kind, bodyId: pick.bodyId, index: pick.index, key: pick.key });
}

/** The picks of the dialog as a list, each with Show and Remove. The count says how many are picked. */
export function PickList({
  title,
  kind,
  picks,
  error,
  doc,
  resultShown,
  onShow,
}: {
  title: string;
  kind: 'edge' | 'face';
  picks: readonly TopoPick[];
  error?: string | undefined;
  doc: ReturnType<typeof modelling.getState>['document'];
  resultShown: boolean;
  onShow: (pick: TopoPick) => void;
}) {
  const noun = kind === 'edge' ? 'edge' : 'face';
  const word = kind === 'edge' ? 'Edge' : 'Face';
  return (
    <fieldset className="dialog-fieldset">
      <legend>
        {title} <span className="muted" data-testid={`${kind}-count`}>({picks.length} picked)</span>
      </legend>
      {picks.length === 0 ? (
        <p className="field-hint" data-testid={`${kind}-empty`}>
          {resultShown ? `Switch to Input to pick ${noun}s.` : `Click ${noun}s in the viewport to pick them. Click a picked ${noun} again to remove it.`}
        </p>
      ) : (
        <ul className="pick-list" aria-label={`Picked ${title.toLowerCase()}`}>
          {picks.map((p, n) => (
            <li key={p.key} className="pick-item">
              <span>
                {word} {p.index + 1} on {bodyName(doc, p.bodyId)}
                {resultShown ? null : <span className="muted"> · {describeTopology(p)}</span>}
              </span>
              <span className="pick-actions">
                <button type="button" className="link-button" aria-label={`Show ${noun} ${p.index + 1} in the viewport`} data-testid={`show-${kind}-${n}`} onClick={() => onShow(p)}>
                  Show
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Remove ${noun} ${p.index + 1}`}
                  data-testid={`remove-${kind}-${n}`}
                  onClick={() => workspaceStore.getState().togglePick(p)}
                >
                  <Icon name="close" size={12} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {resultShown && picks.length > 0 ? <p className="field-note">The result is shown. Switch to Input to change these {noun}s.</p> : null}
      {error ? (
        <p className="field-error" role="alert" data-testid={`${kind}-error`}>
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

/** A short description of a picked face or edge, from the shown body's descriptors. Only meaningful on the input view. */
function describeTopology(item: TopoPick): string {
  const mesh = bodyCatalog.getState().bodies[item.bodyId];
  if (!mesh) return 'not shown';
  if (item.kind === 'edge') {
    const e = mesh.edges[item.index];
    return e ? `${e.descriptor.curve === 'line' ? 'straight' : e.descriptor.curve} edge` : 'edge';
  }
  const f = mesh.faces[item.index];
  return f ? `${f.descriptor.surface} face` : 'face';
}
