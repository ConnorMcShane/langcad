// The Import dialogs' state, and the one way a picked, dropped or replaced file reaches the model (P7-04).
// Browser pieces only: the file input and the file's bytes. The rules are in import-flow.ts.

import { createStore } from 'zustand/vanilla';
import type { ImportUnits } from '@cad/kernel';
import { inspectImportFile, modelling } from '../modelling/runtime';
import { sketchFormatOf } from '@cad/document';
import { checkImportFile, submitImport, submitSketchImport, type ImportTarget } from './import-flow';

/** An STL file waiting for its units. Only STL asks: STEP and 3MF carry their own. */
export interface PendingStl {
  readonly fileName: string;
  readonly bytes: Uint8Array;
  readonly target: ImportTarget;
}

export interface ImportUi {
  readonly pending: PendingStl | null;
  /** A refusal, a failure, or the summary of a sketch import, in words, until the user dismisses it. */
  readonly notice: string | null;
  /** True while a file is read and added to the model. */
  readonly busy: boolean;
}

export const importUi = createStore<ImportUi>()(() => ({ pending: null, notice: null, busy: false }));

const patch = (p: Partial<ImportUi>) => importUi.setState(p);

/** The target of the file input's next pick: add a new Import, or replace one. */
let pickTarget: ImportTarget = { kind: 'add' };

/** The size the document layer refuses above (P8-05). Checked here before the bytes are read; the layer checks it again. */
const MAX_SKETCH_BYTES = 5 * 1024 * 1024;

const deps = {
  modelling,
  inspectUnits: async (format: 'step' | 'stl' | '3mf', bytes: Uint8Array): Promise<ImportUnits | undefined> => {
    if (format !== '3mf') return undefined;
    return (await inspectImportFile(format, bytes)).declaredUnits;
  },
};

async function run(target: ImportTarget, file: { fileName: string; format: 'step' | 'stl' | '3mf'; bytes: Uint8Array }, units?: ImportUnits): Promise<void> {
  patch({ busy: true, notice: null });
  try {
    const result = await submitImport(deps, target, file, units);
    if (!result.ok) patch({ notice: result.message });
  } finally {
    patch({ busy: false });
  }
}

/** Takes one file from the picker or the drop target. STL is held until its units are chosen. DXF and SVG make a sketch. */
export async function importPicked(file: File, target: ImportTarget): Promise<void> {
  if (sketchFormatOf(file.name) !== undefined) {
    await importSketchPicked(file, target);
    return;
  }
  const checked = checkImportFile(file.name, file.size);
  if (!checked.ok) {
    patch({ notice: checked.message });
    return;
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    patch({ notice: `${file.name} could not be read from disk.` });
    return;
  }
  if (checked.format === 'stl') {
    patch({ pending: { fileName: file.name, bytes, target }, notice: null });
    return;
  }
  await run(target, { fileName: file.name, format: checked.format, bytes });
}

/** A DXF or SVG file, added as a sketch. It cannot replace a body, so a replace is refused in words. */
async function importSketchPicked(file: File, target: ImportTarget): Promise<void> {
  if (target.kind === 'replace') {
    patch({ notice: `${file.name} makes a sketch, so it cannot replace an import. Add it as a new sketch instead.` });
    return;
  }
  if (file.size > MAX_SKETCH_BYTES) {
    patch({ notice: `${file.name} is over the 5 MB limit for a DXF or SVG file.` });
    return;
  }
  patch({ busy: true, notice: null });
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = await submitSketchImport(deps, { fileName: file.name, bytes });
    patch({ notice: result.message });
  } catch {
    patch({ notice: `${file.name} could not be read from disk.` });
  } finally {
    patch({ busy: false });
  }
}

/** The STL units the user chose: the pending file is imported in them. */
export async function confirmStlUnits(units: ImportUnits): Promise<void> {
  const pending = importUi.getState().pending;
  if (!pending) return;
  patch({ pending: null });
  await run(pending.target, { fileName: pending.fileName, format: 'stl', bytes: pending.bytes }, units);
}

export function dismissPendingStl(): void {
  patch({ pending: null });
}

export function dismissNotice(): void {
  patch({ notice: null });
}

/** Opens the file picker for a new Import, or for replacing the file of one. */
export function pickImportFile(target: ImportTarget = { kind: 'add' }): void {
  pickTarget = target;
  if (typeof document === 'undefined') return;
  document.querySelector<HTMLInputElement>('[data-testid="import-file-input"]')?.click();
}

/** The file input's change event: the picked file goes through the same path as a drop. */
export async function onPickerChange(input: HTMLInputElement): Promise<void> {
  const file = input.files?.[0];
  const target = pickTarget;
  pickTarget = { kind: 'add' };
  input.value = '';
  if (!file) return;
  await importPicked(file, target);
}

/** A drop on the viewport: one file, added as a new Import. */
export async function dropFiles(files: FileList | readonly File[]): Promise<void> {
  const list = Array.from(files);
  if (list.length === 0) return;
  if (list.length > 1) {
    patch({ notice: 'Drop one file at a time.' });
    return;
  }
  await importPicked(list[0]!, { kind: 'add' });
}
