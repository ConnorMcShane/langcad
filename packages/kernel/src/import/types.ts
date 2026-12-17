/** Plain types for file imports, shared by the worker and the client. No runtime code, so the client imports them freely. */
import type { ImportUnits } from '../kernel-units.js';

export type { ImportUnits };
export type ImportFormat = 'step' | 'stl' | '3mf';

export interface ImportFileRequest {
  readonly format: ImportFormat;
  /** The unit an STL file is in. A 3MF file declares its own (it must match), and a STEP file is read in millimetres. */
  readonly units: ImportUnits;
  readonly bytes: Uint8Array;
}

/** What `inspectImport` reports about a file, without building geometry. */
export interface ImportInspection {
  readonly format: ImportFormat;
  readonly bytes: number;
  readonly triangles?: number;
  readonly declaredUnits?: ImportUnits;
  readonly objects?: number;
  readonly stlFormat?: 'binary' | 'ascii';
}

export type ImportPhase = 'reading' | 'faces' | 'sewing' | 'checking' | 'describing';

export interface ImportProgress {
  readonly phase: ImportPhase;
  /** For sewing: the name of the object being sewn. */
  readonly detail?: string;
}
