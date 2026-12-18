// P8-05: the DXF and SVG import flow, without React or the kernel. The summary says what was read and what was skipped, and a
// refusal comes back as the sentence the document layer wrote.
import { describe, expect, it } from 'vitest';
import type { SketchImportReport } from '@cad/document';
import type { SketchImportResult } from '../modelling/modelling-controller';
import { formatOfName, IMPORT_ACCEPT, sketchImportSummary, submitSketchImport } from './import-flow';

const report: SketchImportReport = {
  fileName: 'plate.dxf',
  format: 'dxf',
  units: 'mm',
  lines: 4,
  arcs: 0,
  circles: 1,
  skipped: [{ what: 'spline', count: 1 }],
  notes: ['The DXF file does not declare its units, so its coordinates are taken as millimetres.'],
};

describe('the sketch import summary', () => {
  it('says what was read, what was skipped, and the units', () => {
    expect(sketchImportSummary(report)).toBe(
      'Imported plate.dxf as a sketch: 4 lines, 0 arcs, 1 circle. Not read: spline (1). The DXF file does not declare its units, so its coordinates are taken as millimetres.',
    );
  });

  it('uses the singular for one of a kind, and leaves out the skipped part when nothing was skipped', () => {
    const text = sketchImportSummary({ ...report, lines: 1, arcs: 2, circles: 0, skipped: [], notes: [] });
    expect(text).toBe('Imported plate.dxf as a sketch: 1 line, 2 arcs, 0 circles.');
  });
});

describe('submitSketchImport', () => {
  it('returns the summary for a sketch the modelling layer made', async () => {
    const result = await submitSketchImport(
      { modelling: { importSketch: async (): Promise<SketchImportResult> => ({ ok: true, report }) } },
      { fileName: 'plate.dxf', bytes: new Uint8Array([1]) },
    );
    expect(result).toEqual({ ok: true, message: sketchImportSummary(report) });
  });

  it('passes a refusal through in its own words', async () => {
    const result = await submitSketchImport(
      { modelling: { importSketch: async (): Promise<SketchImportResult> => ({ ok: false, code: 'IMPORT_TOO_LARGE', message: 'big.dxf is over the 5.00 MB limit for a DXF or SVG file. It is 6.00 MB.' }) } },
      { fileName: 'big.dxf', bytes: new Uint8Array([1]) },
    );
    expect(result).toEqual({ ok: false, message: 'big.dxf is over the 5.00 MB limit for a DXF or SVG file. It is 6.00 MB.' });
  });
});

describe('the file picker', () => {
  it('accepts DXF and SVG as well as the body formats', () => {
    expect(IMPORT_ACCEPT.split(',')).toEqual(expect.arrayContaining(['.dxf', '.svg', '.step', '.stl', '.3mf']));
  });

  it('a DXF or SVG name is not a body format, so the body import never takes it', () => {
    expect(formatOfName('plate.dxf')).toBeNull();
    expect(formatOfName('plate.svg')).toBeNull();
  });
});
