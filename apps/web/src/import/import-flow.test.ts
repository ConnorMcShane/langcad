// P7-04: the import flow without the browser or the kernel. The modelling controller is a fake that records calls.

import { describe, expect, it } from 'vitest';
import type { ImportInput } from '../modelling/import-blobs';
import type { OpResult } from '../modelling/modelling-controller';
import { checkImportFile, formatOfName, submitImport, type ImportFlowDeps } from './import-flow';

const BYTES = new TextEncoder().encode('ISO-10303-21;\nEND-ISO-10303-21;\n');

function fakeDeps(over: { declared?: 'mm' | 'cm' | 'm' | 'in' | undefined; inspectError?: string; refuse?: string } = {}) {
  const calls: { op: 'add' | 'replace'; featureId?: string; input: ImportInput }[] = [];
  const reply = (): OpResult => (over.refuse ? { ok: false, code: 'UNAVAILABLE', message: over.refuse } : { ok: true });
  const deps: ImportFlowDeps = {
    modelling: {
      async addImport(input) {
        calls.push({ op: 'add', input });
        return reply();
      },
      async replaceImport(featureId, input) {
        calls.push({ op: 'replace', featureId, input });
        return reply();
      },
    },
    inspectUnits: async () => {
      if (over.inspectError) throw new Error(over.inspectError);
      return over.declared;
    },
  };
  return { deps, calls };
}

describe('formatOfName', () => {
  it('reads the three formats by extension, in any case', () => {
    expect(formatOfName('part.STEP')).toBe('step');
    expect(formatOfName('part.stp')).toBe('step');
    expect(formatOfName('bracket.stl')).toBe('stl');
    expect(formatOfName('bracket.3MF')).toBe('3mf');
    expect(formatOfName('drawing.obj')).toBeNull();
    expect(formatOfName('readme')).toBeNull();
  });
});

describe('checkImportFile', () => {
  it('refuses a file type it cannot read, and names the three it can', () => {
    const r = checkImportFile('drawing.obj', 10);
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.message).toMatch(/STEP \(\.step, \.stp\), STL \(\.stl\) or 3MF \(\.3mf\)/);
  });

  it('refuses a file over the 50 MB limit, with both sizes in words', () => {
    const r = checkImportFile('big.stl', 51 * 1024 * 1024);
    expect(!r.ok && r.message).toBe('big.stl is 51.0 MB. The limit is 50.0 MB.');
  });

  it('refuses an empty file', () => {
    expect(checkImportFile('empty.stl', 0)).toMatchObject({ ok: false });
  });

  it('accepts a file of a known type within the limit, and gives its format', () => {
    expect(checkImportFile('ok.stl', 1000)).toEqual({ ok: true, format: 'stl' });
  });
});

describe('submitImport', () => {
  it('adds a STEP file in millimetres, the units the kernel reads it in', async () => {
    const { deps, calls } = fakeDeps();
    const r = await submitImport(deps, { kind: 'add' }, { fileName: 'parts.step', format: 'step', bytes: BYTES });
    expect(r).toEqual({ ok: true });
    expect(calls).toEqual([{ op: 'add', input: { fileName: 'parts.step', format: 'step', units: 'mm', bytes: BYTES } }]);
  });

  it('passes the units the user chose for an STL file', async () => {
    const { deps, calls } = fakeDeps();
    await submitImport(deps, { kind: 'add' }, { fileName: 'cube.stl', format: 'stl', bytes: BYTES }, 'in');
    expect(calls[0]?.input.units).toBe('in');
  });

  it('takes a 3MF file in the unit the file declares, not a guess', async () => {
    const { deps, calls } = fakeDeps({ declared: 'in' });
    await submitImport(deps, { kind: 'add' }, { fileName: 'assembly.3mf', format: '3mf', bytes: BYTES });
    expect(calls[0]?.input.units).toBe('in');
  });

  it('a 3MF file that declares no unit is taken as millimetres', async () => {
    const { deps, calls } = fakeDeps({ declared: undefined });
    await submitImport(deps, { kind: 'add' }, { fileName: 'plain.3mf', format: '3mf', bytes: BYTES });
    expect(calls[0]?.input.units).toBe('mm');
  });

  it('a 3MF file that cannot be read is refused in words and nothing is added', async () => {
    const { deps, calls } = fakeDeps({ inspectError: 'the file is not a ZIP archive' });
    const r = await submitImport(deps, { kind: 'add' }, { fileName: 'bad.3mf', format: '3mf', bytes: BYTES });
    expect(r).toEqual({ ok: false, code: 'IMPORT_FAILED', message: 'the file is not a ZIP archive' });
    expect(calls).toEqual([]);
  });

  it('a replace names the feature it changes', async () => {
    const { deps, calls } = fakeDeps();
    await submitImport(deps, { kind: 'replace', featureId: 'imp_1' }, { fileName: 'v2.step', format: 'step', bytes: BYTES });
    expect(calls).toEqual([{ op: 'replace', featureId: 'imp_1', input: { fileName: 'v2.step', format: 'step', units: 'mm', bytes: BYTES } }]);
  });

  it('a refusal from the model is passed back unchanged', async () => {
    const { deps } = fakeDeps({ refuse: 'The project file store is not open yet.' });
    const r = await submitImport(deps, { kind: 'add' }, { fileName: 'parts.step', format: 'step', bytes: BYTES });
    expect(r).toEqual({ ok: false, code: 'UNAVAILABLE', message: 'The project file store is not open yet.' });
  });
});
