// Import (P7-00). An imported body. STEP is a solid; STL and 3MF are mesh bodies. The bytes are not in the document.
import type { ImportFeature } from '../types';
import { compact, enumProblem, idProblem } from './common';
import { NO_BODIES, type KindSpec } from './spec';

export const importKind: KindSpec<ImportFeature> = {
  label: 'Import',
  problems: (f) => {
    const s = f.source as unknown as Record<string, unknown> | undefined;
    if (!s || typeof s !== 'object') return ['The imported file is not described.'];
    const out: string[] = [];
    const name = idProblem(s.fileName, 'The file name');
    if (name) out.push(name);
    else if (/[/\\]/.test(s.fileName as string)) out.push('The file name must be a name, not a path.');
    out.push(...compact([enumProblem(s.format, ['step', 'stl', '3mf'], 'The file format'), enumProblem(s.units, ['mm', 'cm', 'm', 'in'], 'The units')]));
    if (typeof s.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(s.sha256)) out.push('The file has no valid SHA-256 content hash.');
    if (typeof s.bytes !== 'number' || !Number.isInteger(s.bytes) || s.bytes < 0) out.push('The file size in bytes is not valid.');
    out.push(...compact([enumProblem(s.storage, ['blob'], 'Where the file is kept')]));
    return out;
  },
  writes: () => undefined,
  creates: () => true,
  consumes: () => NO_BODIES,
};
