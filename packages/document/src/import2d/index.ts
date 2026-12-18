// DXF and SVG import as an ordinary sketch (P8-05, ADR-015). Pure: no DOM, no kernel, no solver, no React.
//
// A 2D file becomes a SketchFeature on a plane (the XY plane by default), whose curves are sketch entities. The file itself
// is kept as a blob reference (SketchFeature.importedFrom), as a body import is. The caller stores the bytes and passes
// their SHA-256 in; this module only reads the file and builds the feature.
//
// Refusals are sentences: a file over the size cap, an empty file, a format this import does not read, text that is not a
// drawing, and a file with nothing this build reads. What the file holds that is not read is reported as skipped, never
// dropped silently.

import type { ImportUnits, PlaneRef, SketchFeature, SketchImportFormat } from '../schema/types';
import { buildSketchEntities, MAX_IMPORT_CURVES, type Curve2D, type SkippedKind } from './curves';
import { DxfError, readDxf } from './dxf';
import { readSvg, SvgError } from './svg';
import { XmlError } from './xml';

export { buildSketchEntities, MAX_IMPORT_CURVES, type Curve2D, type Pt, type SkippedKind } from './curves';
export { readDxf, DxfError, type DxfReading, type DxfUnits } from './dxf';
export { readSvg, readPath, parseTransform, SvgError, type SvgReading } from './svg';
export { parseXml, XmlError, type XmlElement } from './xml';

/** The largest DXF or SVG file one import reads. Larger files are refused before they are read. */
export const MAX_SKETCH_IMPORT_BYTES = 5 * 1024 * 1024;

/** A 2D file read into curves, in sketch millimetres, with what it holds that was not read. */
export interface ParsedSketchFile {
  /** The file's name, without any folder. */
  readonly fileName: string;
  readonly format: SketchImportFormat;
  /** The unit the file's coordinates were in: the declared DXF unit, or millimetres (no declared unit, or SVG). */
  readonly units: ImportUnits;
  readonly curves: readonly Curve2D[];
  /** Counts by kind, sorted by name. */
  readonly skipped: readonly SkippedKind[];
  /** Plain sentences about how the file was read. The first one says what units were assumed or converted. */
  readonly notes: readonly string[];
}

export type SketchFileErrorCode = 'UNSUPPORTED_FORMAT' | 'EMPTY' | 'TOO_LARGE' | 'UNREADABLE' | 'NOTHING_TO_IMPORT' | 'TOO_MANY_CURVES';

export type SketchFileOutcome = { readonly ok: true; readonly parsed: ParsedSketchFile } | { readonly ok: false; readonly code: SketchFileErrorCode; readonly message: string };

/** The format of a file by its name, or undefined when it is not a DXF or SVG file. */
export function sketchFormatOf(fileName: string): SketchImportFormat | undefined {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.dxf')) return 'dxf';
  if (lower.endsWith('.svg')) return 'svg';
  return undefined;
}

function megabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(2);
}

function refuse(code: SketchFileErrorCode, message: string): SketchFileOutcome {
  return { ok: false, code, message };
}

/** Reads a DXF or SVG file's bytes. Pure: the caller stores the bytes and makes the sketch (see sketchFeatureFromImport). */
export function parseSketchFile(name: string, bytes: Uint8Array): SketchFileOutcome {
  const fileName = name.split(/[\\/]/).pop() ?? name;
  const format = sketchFormatOf(fileName);
  if (!format) return refuse('UNSUPPORTED_FORMAT', `${fileName} is not a file this import reads. Use a DXF (.dxf) or SVG (.svg) file.`);
  if (bytes.byteLength === 0) return refuse('EMPTY', `${fileName} is empty.`);
  if (bytes.byteLength > MAX_SKETCH_IMPORT_BYTES) {
    return refuse('TOO_LARGE', `${fileName} is over the ${megabytes(MAX_SKETCH_IMPORT_BYTES)} MB limit for a DXF or SVG file. It is ${megabytes(bytes.byteLength)} MB.`);
  }
  let text = new TextDecoder('utf-8').decode(bytes);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  let curves: readonly Curve2D[];
  let skipped: ReadonlyMap<string, number>;
  let notes: string[];
  let units: ImportUnits;
  try {
    if (format === 'dxf') {
      const r = readDxf(text);
      curves = r.curves;
      skipped = r.skipped;
      notes = [...r.notes];
      units = r.units;
    } else {
      const r = readSvg(text);
      curves = r.curves;
      skipped = r.skipped;
      notes = [...r.notes];
      units = 'mm';
    }
  } catch (err) {
    // A DXF refusal is already a sentence. An XML or SVG problem is named, and so is the file.
    if (err instanceof DxfError) return refuse('UNREADABLE', err.message);
    if (err instanceof SvgError || err instanceof XmlError) return refuse('UNREADABLE', `${fileName} is not a readable SVG file: ${err.message}.`);
    throw err;
  }

  const skippedList: SkippedKind[] = [...skipped.entries()].map(([what, count]) => ({ what, count })).sort((a, b) => a.what.localeCompare(b.what));
  if (curves.length === 0) {
    const holds = skippedList.length > 0 ? ` It holds ${skippedList.map((s) => `${s.count} ${s.what}`).join(', ')}, which this build does not read.` : '';
    return refuse('NOTHING_TO_IMPORT', `${fileName} has no lines, arcs or circles that this build reads.${holds}`);
  }
  if (curves.length > MAX_IMPORT_CURVES) {
    return refuse('TOO_MANY_CURVES', `${fileName} has ${curves.length} lines, arcs and circles. A sketch imports up to ${MAX_IMPORT_CURVES}.`);
  }
  return { ok: true, parsed: { fileName, format, units, curves, skipped: skippedList, notes } };
}

/** The plane a sketch is made on, when none is given: the XY plane of the model. */
export const IMPORT_PLANE: PlaneRef = { kind: 'origin', plane: 'XY' };

/**
 * The sketch an imported file makes: its curves as entities, and the file as a blob reference. `sha256` and `bytes` describe
 * the file the caller stored; the caller must have stored exactly those bytes.
 */
export function sketchFeatureFromImport(id: string, parsed: ParsedSketchFile, stored: { readonly sha256: string; readonly bytes: number }, plane: PlaneRef = IMPORT_PLANE): SketchFeature {
  return {
    id,
    name: parsed.fileName,
    kind: 'sketch',
    suppressed: false,
    plane,
    entities: buildSketchEntities(parsed.curves),
    constraints: [],
    importedFrom: { fileName: parsed.fileName, format: parsed.format, units: parsed.units, sha256: stored.sha256, bytes: stored.bytes, storage: 'blob' },
  };
}

/** What an import made, in words and counts, for the caller to show. */
export interface SketchImportReport {
  readonly fileName: string;
  readonly format: SketchImportFormat;
  readonly units: ImportUnits;
  readonly lines: number;
  readonly arcs: number;
  readonly circles: number;
  readonly skipped: readonly SkippedKind[];
  readonly notes: readonly string[];
}

export function reportOf(parsed: ParsedSketchFile): SketchImportReport {
  let lines = 0;
  let arcs = 0;
  let circles = 0;
  for (const c of parsed.curves) {
    if (c.kind === 'line') lines++;
    else if (c.kind === 'arc') arcs++;
    else circles++;
  }
  return { fileName: parsed.fileName, format: parsed.format, units: parsed.units, lines, arcs, circles, skipped: parsed.skipped, notes: parsed.notes };
}
