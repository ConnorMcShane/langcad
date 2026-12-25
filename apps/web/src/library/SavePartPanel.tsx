// The Save to library panel. It floats over the view, because the face that the part sits with is clicked there.
import { useEffect, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { clearViewOfDialog, restoreViewOfDialog } from '../features/dialogs/dialog-view';
import type { Sits } from './part-shape';
import { closeSavePart, replaces, savePart, savePartStore, setOpening, setSavePart, setSits, whyNotYet } from './save-part';
import '../print-check/print-check.css';

const WAYS: readonly { readonly id: Sits; readonly label: string; readonly click: string }[] = [
  { id: 'behind', label: 'Behind a panel, and comes through it', click: 'Click the face that lies against the back of the panel.' },
  { id: 'into', label: 'Set into a panel from the front', click: 'Click the underside of its rim, which rests on the panel.' },
  { id: 'flat', label: 'Stands on a face', click: 'Click its underside.' },
  { id: 'on', label: 'A board on posts', click: 'Click its underside.' },
];

export function SavePartPanel() {
  const s = useStore(savePartStore);
  // The part is clicked in the view, so it must not lie under the panel.
  useEffect(() => {
    if (!s.open) return undefined;
    clearViewOfDialog('save-part-panel');
    return () => void restoreViewOfDialog();
  }, [s.open]);
  if (!s.open) return null;
  const missing = whyNotYet(s);
  const opening = s.shape?.openings?.[0];
  const screws = s.shape?.screws;
  const text = (label: string, value: string, key: 'name' | 'words' | 'note', placeholder: string) => (
    <label className="print-field">
      <span>{label}</span>
      <input className="dialog-input" value={value} placeholder={placeholder} autoComplete="off" data-testid={`save-part-${key}`} onChange={(e) => setSavePart({ [key]: e.target.value })} />
    </label>
  );
  const size = (label: string, value: number, key: 'round' | 'width' | 'height') => (
    <label className="print-field">
      <span>{label}</span>
      <span className="print-field-row">
        <input type="number" step="any" min="0" className="dialog-input" value={value} data-testid={`save-part-${key}`} onChange={(e) => setOpening({ [key]: Number(e.target.value) })} />
        <span className="print-unit">mm</span>
      </span>
    </label>
  );
  return (
    <div
      className="print-panel"
      role="dialog"
      aria-label="Save to your library"
      data-testid="save-part-panel"
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        closeSavePart();
      }}
    >
      <header className="print-header">
        <h2>Save to your library</h2>
        <button type="button" className="icon-only" aria-label="Close without saving" data-testid="save-part-close" onClick={closeSavePart}>×</button>
      </header>
      {s.saved !== null ? (
        <div className="print-body">
          <p role="status" data-testid="save-part-done"><b>{s.saved}</b> is in your library. Find it under <b>Insert</b>, From the library, in every project in this browser. The assistant can use it too.</p>
          <button type="button" className="btn is-primary" autoFocus onClick={closeSavePart}>Done</button>
        </div>
      ) : (
        <div className="print-body">
          <p className="print-note">Part: <b data-testid="save-part-body">{s.body?.name ?? 'none yet, click one'}</b></p>
          {text('Name', s.name, 'name', 'Lamp holder E27')}
          <label className="print-field">
            <span>How it sits</span>
            <select className="dialog-input" value={s.sits} data-testid="save-part-sits" onChange={(e) => setSits(e.target.value as Sits)}>
              {WAYS.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
            </select>
          </label>
          <p className={`print-note ${s.seat ? '' : 'is-warn'}`} data-testid="save-part-seat">{s.seat ? 'The face is chosen. Click another to change it.' : WAYS.find((w) => w.id === s.sits)!.click}</p>
          {opening ? (
            <>
              <label className="print-note"><input type="checkbox" checked={s.withOpening} data-testid="save-part-opening" onChange={(e) => setSavePart({ withOpening: e.target.checked })} /> It needs an opening, with half a millimetre of room</label>
              {!s.withOpening ? null : 'round' in opening ? size('Across', opening.round, 'round') : <>{size('Width', opening.box[0], 'width')}{size('Height', opening.box[1], 'height')}</>}
            </>
          ) : null}
          {screws ? <label className="print-note"><input type="checkbox" checked={s.withScrews} data-testid="save-part-screws" onChange={(e) => setSavePart({ withScrews: e.target.checked })} /> Held by {screws.at.length} {screws.size} {screws.at.length === 1 ? 'screw' : 'screws'}, from the holes in it</label> : s.seat ? <p className="print-note" data-testid="save-part-no-screws">No screw holes open in this face.</p> : null}
          {text('Other words to find it by', s.words, 'words', 'bulb, socket, light fitting')}
          {text('Note', s.note, 'note', 'measured with a caliper')}
          {s.message ? <p className="print-note is-warn" role="alert" data-testid="save-part-message">{s.message}</p> : null}
          <button type="button" className="btn is-primary" disabled={missing !== null || s.busy} title={missing ?? undefined} data-testid="save-part-ok" onClick={() => void savePart()}>
            {s.busy ? 'Saving' : replaces(s.name) ? 'Replace the one in the library' : 'Save'}
          </button>
        </div>
      )}
    </div>
  );
}
