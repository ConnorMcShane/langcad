// The import flow in the app, without React (P7-04). A file is checked by its name and size, then handed to the
// modelling controller as an Import feature (or to replace one). Dependencies are passed in, so the flow is tested
// without the kernel or the browser.

import { MAX_EXPORT_BLOB_BYTES, type SketchImportReport } from '@cad/document';
import type { ImportFormat, ImportUnits } from '@cad/kernel';
import type { ImportInput, SketchFileInput } from '../modelling/import-blobs';
import type { OpResult, SketchImportResult } from '../modelling/modelling-controller';

/** What the file input and the drop target accept: bodies (STEP, STL, 3MF) and sketches (DXF, SVG, P8-05). */
export const IMPORT_ACCEPT = '.step,.stp,.stl,.3mf,.dxf,.svg';

/** Units an STL file can be read in. STEP carries its own; 3MF declares its unit in the file. */
export const STL_UNIT_CHOICES: readonly { readonly value: ImportUnits; readonly label: string }[] = [
  { value: 'mm', label: 'Millimetres' },
  { value: 'cm', label: 'Centimetres' },
  { value: 'm', label: 'Metres' },
  { value: 'in', label: 'Inches' },
];

export type ImportTarget = { readonly kind: 'add' } | { readonly kind: 'replace'; readonly featureId: string };

export interface ImportFlowDeps {
  readonly modelling: {
    addImport(input: ImportInput, index?: number): Promise<OpResult>;
    replaceImport(featureId: string, input: ImportInput): Promise<OpResult>;
  };
  /** The units a 3MF file declares (its header only). */
  readonly inspectUnits: (format: ImportFormat, bytes: Uint8Array) => Promise<ImportUnits | undefined>;
}

/** The format of a file by its extension, or null when it is not one of the three. */
export function formatOfName(name: string): ImportFormat | null {
  const lower = name.toLowerCase();
  if (lower.endsWith('.step') || lower.endsWith('.stp')) return 'step';
  if (lower.endsWith('.stl')) return 'stl';
  if (lower.endsWith('.3mf')) return '3mf';
  return null;
}

export function megabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

/** Checks a file before its bytes are read: the type, and the size limit. */
export function checkImportFile(name: string, size: number): { readonly ok: true; readonly format: ImportFormat } | { readonly ok: false; readonly message: string } {
  const format = formatOfName(name);
  if (!format) return { ok: false, message: `${name} is not a file this app can import. Use a STEP (.step, .stp), STL (.stl) or 3MF (.3mf) file.` };
  if (size > MAX_EXPORT_BLOB_BYTES) return { ok: false, message: `${name} is ${megabytes(size)} MB. The limit is ${megabytes(MAX_EXPORT_BLOB_BYTES)} MB.` };
  if (size === 0) return { ok: false, message: `${name} is empty.` };
  return { ok: true, format };
}

/**
 * Adds or replaces an Import with these bytes. A 3MF file takes the unit it declares; the other formats take the
 * units given (STL asks the user; STEP is always millimetres after it is read).
 */
export async function submitImport(
  deps: ImportFlowDeps,
  target: ImportTarget,
  file: { readonly fileName: string; readonly format: ImportFormat; readonly bytes: Uint8Array },
  units?: ImportUnits,
): Promise<OpResult> {
  let chosen: ImportUnits = units ?? 'mm';
  if (file.format === '3mf') {
    let declared: ImportUnits | undefined;
    try {
      declared = await deps.inspectUnits('3mf', file.bytes);
    } catch (err) {
      return { ok: false, code: 'IMPORT_FAILED', message: err instanceof Error ? err.message : `${file.fileName} could not be read.` };
    }
    chosen = declared ?? 'mm';
  }
  const input: ImportInput = { fileName: file.fileName, format: file.format, units: chosen, bytes: file.bytes };
  return target.kind === 'add' ? deps.modelling.addImport(input) : deps.modelling.replaceImport(target.featureId, input);
}

export interface SketchImportFlowDeps {
  readonly modelling: { importSketch(input: SketchFileInput): Promise<SketchImportResult> };
}

/** The message the user sees for a sketch import: what was read, what was skipped, and the units the file was read in. */
export function sketchImportSummary(report: SketchImportReport): string {
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  let text = `Imported ${report.fileName} as a sketch: ${count(report.lines, 'line')}, ${count(report.arcs, 'arc')}, ${count(report.circles, 'circle')}.`;
  if (report.skipped.length > 0) text += ` Not read: ${report.skipped.map((s) => `${s.what} (${s.count})`).join(', ')}.`;
  const units = report.notes[0];
  if (units) text += ` ${units}`;
  return text;
}

/**
 * Adds a DXF or SVG file as a sketch. Returns the message to show: the summary of what was read, or the refusal in words.
 * A sketch is never a replacement for a body, so the caller refuses a replace before it gets here.
 */
export async function submitSketchImport(deps: SketchImportFlowDeps, file: SketchFileInput): Promise<{ readonly ok: boolean; readonly message: string }> {
  const result = await deps.modelling.importSketch(file);
  if (!result.ok) return { ok: false, message: result.message };
  return { ok: true, message: sketchImportSummary(result.report) };
}
