// Migrations to the current schema. Each step is a pure function from one version to the next.
// Documents of a newer version are refused, never silently downgraded. Unknown feature kinds
// are wrapped as UnknownFeature with their original object in `raw`, never dropped.
//
// Version history:
//   0 -> 1  Unversioned documents from the proof of concept. Dimensions were raw numbers
//           (mm, or degrees for angles). They become expressions with units. Extrude
//           `symmetric: true` becomes direction `symmetric`. Profile references by
//           `regionKey` cannot name entities, so they become an empty selection, which
//           the regenerator reports. Nothing is guessed.
//   P7-00   Step kinds added (split, deleteBody, sweep, loft, helix, thread, import, and extent toPlane). The change only
//           adds kinds, so the version stays 1 and every file saved before still opens and saves byte for byte. A file of
//           a new kind is checked when it is loaded; a file with a kind this build does not know is kept as unknown.
//   P8-00   Step kinds added (move, rotate, scale, rib, draft, thicken, surface), sketch entities added to SketchFeature.extraEntities
//           (ellipse, text, projectedEdge), SketchFeature.importedFrom (DXF and SVG), and Parameter.step (a slider step). All
//           additive; the version stays 1 (ADR-015). A parameter's step, when present, must be a number above zero.

import { DOCUMENT_FORMAT, type Feature, type ModelDocument, SCHEMA_VERSION } from './types';
import { NEW_KINDS, kindProblems } from './kinds';

type Rec = Record<string, unknown>;

export type MigrationStep = (doc: Rec) => Rec;

export class SchemaError extends Error {
  readonly code: 'NOT_A_DOCUMENT' | 'FUTURE_SCHEMA' | 'BAD_SCHEMA_VERSION' | 'INVALID_DOCUMENT';
  constructor(code: SchemaError['code'], message: string) {
    super(message);
    this.name = 'SchemaError';
    this.code = code;
  }
}

function isRecord(v: unknown): v is Rec {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** A raw number in a dimension position becomes an expression string with the given unit. */
function scalar(v: unknown, unit: 'mm' | 'deg'): unknown {
  return typeof v === 'number' ? { expr: `${v} ${unit}` } : v;
}

const LENGTH_FIELDS = ['radius', 'distance', 'distance2', 'thickness', 'diameter', 'offset'] as const;

function migrateFeature(f: unknown): unknown {
  if (!isRecord(f)) return f;
  const out: Rec = { ...f };
  for (const field of LENGTH_FIELDS) if (field in out) out[field] = scalar(out[field], 'mm');
  if (out.kind === 'revolve' && 'angle' in out) out.angle = scalar(out.angle, 'deg');
  if (out.kind === 'sketch' && Array.isArray(out.constraints)) {
    out.constraints = out.constraints.map((c) => {
      if (!isRecord(c) || !isRecord(c.constraint)) return c;
      const k = c.constraint;
      const unit = k.kind === 'angle' ? 'deg' : 'mm';
      return { ...c, constraint: { ...k, ...('value' in k ? { value: scalar(k.value, unit) } : {}) } };
    });
  }
  if (out.kind === 'extrude') {
    const extent = isRecord(out.extent) ? { ...out.extent } : out.extent;
    if (isRecord(extent)) {
      const symmetric = extent.symmetric === true;
      delete extent.symmetric;
      if (extent.kind === 'blind') {
        extent.distance = scalar(extent.distance, 'mm');
        if (extent.distance2 !== undefined) extent.distance2 = scalar(extent.distance2, 'mm');
      }
      out.extent = extent;
      if (out.direction === undefined) out.direction = symmetric ? { kind: 'symmetric' } : { kind: 'oneSide', flip: false };
    }
    if (Array.isArray(out.profiles)) out.profiles = out.profiles.map(migrateProfile);
  }
  if (out.kind === 'revolve' && Array.isArray(out.profiles)) out.profiles = out.profiles.map(migrateProfile);
  return out;
}

function migrateProfile(p: unknown): unknown {
  if (!isRecord(p)) return p;
  if (Array.isArray(p.outer)) return p;
  return { sketchId: p.sketchId, outer: [], holes: [] };
}

/** Version 0 to 1. */
export const migrate0to1: MigrationStep = (doc) => {
  const features = Array.isArray(doc.features) ? doc.features.map(migrateFeature) : [];
  return {
    ...doc,
    schemaVersion: 1,
    format: DOCUMENT_FORMAT,
    features,
    components: doc.components ?? [],
    bodies: doc.bodies ?? [],
    configurations: doc.configurations ?? [],
    activeConfigurationId: doc.activeConfigurationId ?? 'default',
    rollbackFeatureId: doc.rollbackFeatureId ?? null,
    displayLengthUnit: doc.displayLengthUnit ?? 'mm',
  };
};

/** The migration table: key is the version the step starts from. */
export const MIGRATIONS: Readonly<Record<number, MigrationStep>> = {
  0: migrate0to1,
};

const KNOWN_KINDS: ReadonlySet<string> = new Set([
  'sketch',
  'extrude',
  'revolve',
  'fillet',
  'chamfer',
  'boolean',
  'hole',
  'shell',
  'pattern',
  'referencePlane',
  ...NEW_KINDS,
]);

/** Keeps a feature of a kind this build does not know as it is, marked unknown. */
export function wrapUnknownKind(f: unknown): Feature {
  if (!isRecord(f)) throw new SchemaError('INVALID_DOCUMENT', 'a feature entry is not an object');
  const kind = String(f.kind);
  if (KNOWN_KINDS.has(kind)) return f as unknown as Feature;
  // Already wrapped by an earlier load: keep the original kind and raw data, do not nest them.
  if (kind === 'unknown' && typeof f.originalKind === 'string') return f as unknown as Feature;
  return {
    id: String(f.id),
    name: String(f.name ?? kind),
    suppressed: f.suppressed === true,
    kind: 'unknown',
    originalKind: kind,
    raw: f,
  };
}

/** Structural checks that do not need the feature semantics. */
function checkStructure(doc: Rec): void {
  if (!Array.isArray(doc.features) || !Array.isArray(doc.parameters)) {
    throw new SchemaError('INVALID_DOCUMENT', 'features and parameters must be arrays');
  }
  for (const p of doc.parameters as Rec[]) {
    if (p.step !== undefined && (typeof p.step !== 'number' || !Number.isFinite(p.step) || p.step <= 0)) {
      throw new SchemaError('INVALID_DOCUMENT', `parameter ${String(p.name ?? p.id)}: the slider step must be a number above zero`);
    }
  }
  const seen = new Set<string>();
  for (const f of doc.features as Rec[]) {
    if (typeof f.id !== 'string' || f.id === '') throw new SchemaError('INVALID_DOCUMENT', 'every feature needs a string id');
    if (seen.has(f.id)) throw new SchemaError('INVALID_DOCUMENT', `feature id ${f.id} is used twice`);
    seen.add(f.id);
    const problems = kindProblems(f);
    if (problems.length > 0) throw new SchemaError('INVALID_DOCUMENT', `feature ${String(f.name ?? f.id)}: ${problems.join(' ')}`);
  }
}

/**
 * Runs a migration chain from the version of `raw` up to `target`. Exported so tests can
 * exercise the chain with synthetic steps.
 */
export function runMigrations(raw: unknown, steps: Readonly<Record<number, MigrationStep>>, target: number): Rec {
  if (!isRecord(raw) || (raw.format !== undefined && raw.format !== DOCUMENT_FORMAT)) {
    throw new SchemaError('NOT_A_DOCUMENT', 'not a sketch-studio document');
  }
  const v = raw.schemaVersion ?? 0;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
    throw new SchemaError('BAD_SCHEMA_VERSION', `schemaVersion must be a non-negative integer, got ${String(v)}`);
  }
  if (v > target) {
    throw new SchemaError('FUTURE_SCHEMA', `file schema ${v} is newer than this build (${target}); open it read-only`);
  }
  let doc: Rec = { ...raw, format: DOCUMENT_FORMAT, schemaVersion: v };
  let version = v;
  while (version < target) {
    const step = steps[version];
    if (!step) throw new SchemaError('BAD_SCHEMA_VERSION', `no migration from schema ${version}`);
    doc = step(doc);
    const next = doc.schemaVersion;
    version = typeof next === 'number' ? next : version + 1;
  }
  return doc;
}

/**
 * Migrates an arbitrary parsed JSON value to the current schema. The result is the in-memory
 * type, so every consumer sees one shape.
 */
export function migrateDocument(raw: unknown): ModelDocument {
  const doc = runMigrations(raw, MIGRATIONS, SCHEMA_VERSION);
  checkStructure(doc);
  const features = (doc.features as unknown[]).map(wrapUnknownKind);
  return { ...(doc as unknown as ModelDocument), format: DOCUMENT_FORMAT, schemaVersion: SCHEMA_VERSION, features };
}
