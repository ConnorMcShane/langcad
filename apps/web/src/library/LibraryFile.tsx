// Two buttons under the library in the Insert window: keep a copy of the user's own parts, and add the parts of such a file.
import { useRef, useState } from 'react';
import { useStore } from 'zustand';
import { downloadFile } from '../export/ui/download';
import { keepFile, readKept } from '../modelling/runtime';
import { LIBRARY_FILE_LIMIT, newParts, readLibrary, writeLibrary } from './library-file';
import { ownPartsStore, saveOwnPart } from './own-parts';

const count = (n: number): string => `${n} ${n === 1 ? 'part' : 'parts'}`;

async function saveCopy(): Promise<string> {
  const { parts } = ownPartsStore.getState();
  const { text, missing } = await writeLibrary(parts, readKept);
  if (missing.length === parts.length) throw new Error('The shapes of your parts are not in this browser any more.');
  downloadFile({ name: 'my-parts.langcad-parts.json', type: 'application/json', bytes: new TextEncoder().encode(text) });
  return missing.length === 0 ? `Saved ${count(parts.length)} to a file.` : `Saved ${count(parts.length - missing.length)}. Not in the file, because the shape is gone: ${missing.join(', ')}.`;
}

async function addFrom(file: File): Promise<string> {
  if (file.size > LIBRARY_FILE_LIMIT) throw new Error('This file is too large.');
  const { parts, broken } = readLibrary(await file.text());
  const fresh = newParts(ownPartsStore.getState().parts, parts);
  for (const { part, shape } of fresh) {
    await keepFile(shape);
    if (!saveOwnPart(part)) throw new Error('This browser does not let the app keep your library. Its storage may be full or switched off.');
  }
  const same = parts.length - fresh.length;
  return [`Added ${count(fresh.length)}.`, same > 0 ? `You have ${count(same)} of it already.` : '', broken > 0 ? `${count(broken)} could not be read.` : ''].filter(Boolean).join(' ');
}

export function LibraryFile() {
  const has = useStore(ownPartsStore, (s) => s.parts.length > 0);
  const input = useRef<HTMLInputElement>(null);
  const [said, setSaid] = useState<{ readonly text: string; readonly bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = (work: () => Promise<string>): void => {
    setBusy(true);
    void work().then((text) => setSaid({ text, bad: false }), (e: unknown) => setSaid({ text: e instanceof Error ? e.message : String(e), bad: true })).finally(() => setBusy(false));
  };
  return (
    <>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', paddingLeft: 10 }}>
        {has ? <button type="button" className="btn" disabled={busy} data-testid="library-file-save" onClick={() => run(saveCopy)} title="All parts of your own, to keep or to use in another browser">Save my parts</button> : null}
        <button type="button" className="btn" disabled={busy} data-testid="library-file-add" onClick={() => input.current?.click()} title="Adds the parts of a file that was saved here">Add from a file</button>
        <input ref={input} type="file" accept=".json" hidden data-testid="library-file-input" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) run(() => addFrom(file)); }} />
      </div>
      {said ? <p className={said.bad ? 'field-error' : 'field-note'} role={said.bad ? 'alert' : 'status'} data-testid="library-file-said">{said.text}</p> : null}
    </>
  );
}
