// Pure edit commands: each takes a document and returns the next document, or throws an EditError
// with a stable code. Nothing here touches the regenerator or the store. The store applies these
// through transactions, so UI and AI edits share one path.

import { buildGraph, directDependents, EditError, type Feature, featureReferences, findCycles, type Id, kindProblems, type ModelDocument, type Parameter, type PlaneRef, type ProfileRef } from '@cad/language';
import { parameterCycle, parameterNameIssue } from '../params/parameters';

function indexOf(doc: ModelDocument, id: Id): number {
  const i = doc.features.findIndex((f) => f.id === id);
  if (i < 0) throw new EditError('NO_SUCH_FEATURE', `no feature ${id}`);
  return i;
}

/** Throws CYCLE when the document's dependency graph is cyclic. */
export function assertAcyclic(doc: ModelDocument): void {
  const cycles = findCycles(buildGraph(doc));
  if (cycles.length > 0) throw new EditError('CYCLE', `dependency cycle: ${cycles[0]!.join(' -> ')}`);
}

/**
 * Throws BEFORE_DEPENDENCY when a feature comes before a feature it references (a sketch's face, its profile, a
 * reference plane). Unknown features are not evaluated, so they are not checked.
 */
export function assertReferencesEarlier(doc: ModelDocument): void {
  const pos = new Map(doc.features.map((f, i) => [f.id, i] as const));
  for (const f of doc.features) {
    if (f.kind === 'unknown') continue;
    for (const ref of featureReferences(f).features) {
      const p = pos.get(ref);
      if (p !== undefined && p > (pos.get(f.id) ?? 0)) throw new EditError('BEFORE_DEPENDENCY', `${f.id} would come before ${ref}, which it references`);
    }
    // A sketch on a face reads its body (P3-07a). The body is a body reference, so the check is made here as well.
    if (f.kind === 'sketch' && f.plane.kind === 'face') {
      const p = pos.get(f.plane.target);
      if (p !== undefined && p > (pos.get(f.id) ?? 0)) throw new EditError('BEFORE_DEPENDENCY', `${f.id} would come before ${f.plane.target}, the body its face is on`);
    }
  }
}

/** Refuses a feature of a new kind whose stored form is not valid, with the problems in plain words. */
function assertFeatureValid(f: Feature): void {
  const problems = kindProblems(f);
  if (problems.length > 0) throw new EditError('INVALID_FEATURE', problems.join(' '));
}

export function addFeature(doc: ModelDocument, feature: Feature, index?: number): ModelDocument {
  if (doc.features.some((f) => f.id === feature.id)) throw new EditError('DUPLICATE_ID', `feature ${feature.id} already exists`);
  assertFeatureValid(feature);
  const at = index ?? doc.features.length;
  if (!Number.isInteger(at) || at < 0 || at > doc.features.length) throw new EditError('BAD_INDEX', `index ${at} is out of range`);
  const next = { ...doc, features: [...doc.features.slice(0, at), feature, ...doc.features.slice(at)] };
  assertAcyclic(next);
  assertReferencesEarlier(next);
  return next;
}

/** Replaces a feature with `change(feature)`. The id and kind must not change. */
export function editFeature(doc: ModelDocument, id: Id, change: (f: Feature) => Feature): ModelDocument {
  const i = indexOf(doc, id);
  const before = doc.features[i]!;
  const after = change(before);
  if (after.id !== id) throw new EditError('ID_CHANGED', 'a feature keeps its id');
  if (after.kind !== before.kind) throw new EditError('KIND_CHANGED', 'a feature keeps its kind');
  assertFeatureValid(after);
  const next = { ...doc, features: doc.features.map((f, j) => (j === i ? after : f)) };
  assertAcyclic(next);
  assertReferencesEarlier(next);
  return next;
}

export function renameFeature(doc: ModelDocument, id: Id, name: string): ModelDocument {
  const trimmed = name.trim();
  if (trimmed.length === 0) throw new EditError('BAD_NAME', 'a feature needs a name');
  const old = doc.features.find((f) => f.id === id)?.name;
  const next = editFeature(doc, id, (f) => ({ ...f, name: trimmed }));
  // A body that has the name of its step keeps having it. One with a name of its own keeps that.
  return next.bodies.some((b) => b.id === id && b.name === old) ? { ...next, bodies: next.bodies.map((b) => (b.id === id ? { ...b, name: trimmed } : b)) } : next;
}

export function setSuppressed(doc: ModelDocument, id: Id, suppressed: boolean): ModelDocument {
  return editFeature(doc, id, (f) => ({ ...f, suppressed }) as Feature);
}

export function setRollback(doc: ModelDocument, featureId: Id | null): ModelDocument {
  if (featureId !== null) indexOf(doc, featureId);
  return { ...doc, rollbackFeatureId: featureId };
}

export interface DeleteResult {
  readonly document: ModelDocument;
  /** Features removed. Empty when the delete was refused for dependents. */
  readonly removed: readonly Id[];
  /** Features that read the deleted one directly. Reported whether or not the delete went ahead. */
  readonly dependents: readonly Id[];
}

/**
 * Deletes a feature. Its direct dependents are reported. Without `cascade` the document is left
 * unchanged when there are dependents, so the caller can show them and ask. With `cascade` the
 * dependents are removed too, transitively.
 */
export function deleteFeature(doc: ModelDocument, id: Id, options: { cascade?: boolean } = {}): DeleteResult {
  indexOf(doc, id);
  const dependents = directDependents(doc, id);
  if (dependents.length > 0 && !options.cascade) return { document: doc, removed: [], dependents };

  const doomed = new Set<Id>([id]);
  const queue = [id];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const d of directDependents(doc, cur)) {
      if (!doomed.has(d)) {
        doomed.add(d);
        queue.push(d);
      }
    }
  }
  const removed = doc.features.filter((f) => doomed.has(f.id)).map((f) => f.id);
  const next: ModelDocument = {
    ...doc,
    features: doc.features.filter((f) => !doomed.has(f.id)),
    bodies: doc.bodies.filter((b) => !doomed.has(b.id)),
    rollbackFeatureId: doc.rollbackFeatureId !== null && doomed.has(doc.rollbackFeatureId) ? null : doc.rollbackFeatureId,
    parameters: doc.parameters.filter((p) => p.scope.kind !== 'feature' || !doomed.has(p.scope.featureId)),
  };
  assertAcyclic(next);
  return { document: next, removed, dependents };
}

/**
 * Moves a feature to a new tree position. Refused when the move changes which feature writes a
 * body that another feature reads, when a feature would come before one it references, or when
 * the move creates a cycle.
 */
export function moveFeature(doc: ModelDocument, id: Id, toIndex: number): ModelDocument {
  const from = indexOf(doc, id);
  if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex >= doc.features.length) throw new EditError('BAD_INDEX', `index ${toIndex} is out of range`);
  const list = doc.features.slice();
  const [moved] = list.splice(from, 1);
  list.splice(toIndex, 0, moved!);
  const next = { ...doc, features: list };

  const before = buildGraph(doc).bodyInputs;
  const after = buildGraph(next).bodyInputs;
  for (const f of doc.features) {
    const a = before.get(f.id) ?? new Map();
    const b = after.get(f.id) ?? new Map();
    const same = a.size === b.size && [...a].every(([body, writer]) => b.get(body) === writer);
    if (!same) throw new EditError('CHANGES_BODY_INPUT', `moving ${id} would change the body that ${f.id} reads`);
  }
  assertReferencesEarlier(next);
  assertAcyclic(next);
  return next;
}

/** Replaces the profile selection of an extrude or a revolve. Every sketch must exist. */
/**
 * Puts a sketch on another plane (P3-07b): one of the origin planes, or a flat face of a body. The sketch keeps its entities,
 * constraints and name. A face plane must come after its body, as any reference does; the same check as for an edit refuses
 * a plane that would come before it. Nothing else changes, and the result is one edit.
 */
export function setSketchPlane(doc: ModelDocument, sketchId: Id, plane: PlaneRef): ModelDocument {
  const sketch = doc.features.find((f) => f.id === sketchId);
  if (!sketch || sketch.kind !== 'sketch') throw new EditError('NOT_A_SKETCH', `${sketchId} is not a sketch`);
  if (plane.kind === 'face' && !doc.features.some((f) => f.id === plane.target)) {
    throw new EditError('NO_SUCH_BODY', `body ${plane.target} is not in the document`);
  }
  return editFeature(doc, sketchId, (f) => {
    if (f.kind !== 'sketch') throw new EditError('NOT_A_SKETCH', `${f.id} is not a sketch`);
    return { ...f, plane };
  });
}

export function setProfiles(doc: ModelDocument, featureId: Id, profiles: readonly ProfileRef[]): ModelDocument {
  for (const p of profiles) {
    const sketch = doc.features.find((f) => f.id === p.sketchId);
    if (!sketch || sketch.kind !== 'sketch') throw new EditError('NOT_A_SKETCH', `${p.sketchId} is not a sketch`);
  }
  return editFeature(doc, featureId, (f) => {
    if (f.kind !== 'extrude' && f.kind !== 'revolve' && f.kind !== 'sweep' && f.kind !== 'loft') throw new EditError('NO_PROFILES', `${f.id} has no profile`);
    return { ...f, profiles: profiles.map((p) => ({ sketchId: p.sketchId, outer: [...p.outer], holes: p.holes.map((h) => [...h]) })) };
  });
}

/** Refuses a parameter set in which some parameter reads itself through others. The message gives the path. */
function refuseCycles(doc: ModelDocument): ModelDocument {
  const cycle = parameterCycle(doc);
  if (cycle) throw new EditError('PARAMETER_CYCLE', cycle);
  return doc;
}

export function addParameter(doc: ModelDocument, p: Parameter): ModelDocument {
  const issue = parameterNameIssue(doc, p.name);
  if (issue) throw new EditError(issue.code, issue.message);
  if (doc.parameters.some((x) => x.id === p.id)) throw new EditError('DUPLICATE_ID', `parameter ${p.id} already exists`);
  return refuseCycles({ ...doc, parameters: [...doc.parameters, p] });
}

export function setParameterExpr(doc: ModelDocument, paramId: Id, expr: string): ModelDocument {
  if (!doc.parameters.some((p) => p.id === paramId)) throw new EditError('NO_SUCH_PARAMETER', `no parameter ${paramId}`);
  return refuseCycles({ ...doc, parameters: doc.parameters.map((p) => (p.id === paramId ? { ...p, expr } : p)) });
}

/** The configuration that means the base model: its values are the document's own. */
export const BASE_CONFIGURATION_ID = 'default';

/** Adds a design variant with no overrides. Names are unique without regard to case. Making it active is a separate command. */
export function addConfiguration(doc: ModelDocument, name: string): ModelDocument {
  const trimmed = name.trim();
  if (trimmed === '') throw new EditError('VARIANT_NAME_BLANK', 'a variant needs a name');
  if (doc.configurations.some((c) => c.name.toLowerCase() === trimmed.toLowerCase())) throw new EditError('VARIANT_NAME_TAKEN', `a variant named "${trimmed}" already exists`);
  const slug = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'variant';
  let id = `variant-${slug}`;
  for (let n = 2; doc.configurations.some((c) => c.id === id); n++) id = `variant-${slug}-${n}`;
  return { ...doc, configurations: [...doc.configurations, { id, name: trimmed, parameterOverrides: {}, suppressionOverrides: {} }] };
}

/** Makes a configuration the active one. The base is always available: a document without it gets an empty one. */
export function setActiveConfiguration(doc: ModelDocument, configurationId: Id): ModelDocument {
  let next = doc;
  if (configurationId === BASE_CONFIGURATION_ID && !doc.configurations.some((c) => c.id === configurationId)) {
    next = { ...doc, configurations: [...doc.configurations, { id: BASE_CONFIGURATION_ID, name: 'Base', parameterOverrides: {}, suppressionOverrides: {} }] };
  }
  if (!next.configurations.some((c) => c.id === configurationId)) throw new EditError('NO_SUCH_CONFIGURATION', `no variant ${configurationId}`);
  return { ...next, activeConfigurationId: configurationId };
}

/** Sets or clears (null) one parameter's expression in a configuration. The base document is not changed. */
export function setConfigurationOverride(doc: ModelDocument, configurationId: Id, paramId: Id, expr: string | null): ModelDocument {
  if (!doc.configurations.some((c) => c.id === configurationId)) throw new EditError('NO_SUCH_CONFIGURATION', `no variant ${configurationId}`);
  if (!doc.parameters.some((p) => p.id === paramId)) throw new EditError('NO_SUCH_PARAMETER', `no parameter ${paramId}`);
  return {
    ...doc,
    configurations: doc.configurations.map((c) => {
      if (c.id !== configurationId) return c;
      const { [paramId]: _old, ...rest } = c.parameterOverrides;
      return { ...c, parameterOverrides: expr === null ? rest : { ...rest, [paramId]: expr } };
    }),
  };
}

/**
 * Sets a parameter's slider limits and step, in canonical units (mm, rad or a plain number). An omitted field is cleared.
 * A slider needs both limits; min must be below max, and the step above zero. Nothing else about the parameter changes.
 */
export function setParameterLimits(doc: ModelDocument, paramId: Id, limits: { readonly min?: number; readonly max?: number; readonly step?: number }): ModelDocument {
  if (!doc.parameters.some((p) => p.id === paramId)) throw new EditError('NO_SUCH_PARAMETER', `no parameter ${paramId}`);
  for (const [name, v] of Object.entries(limits)) {
    if (v !== undefined && !Number.isFinite(v)) throw new EditError('BAD_LIMIT', `${name} must be a number`);
  }
  if (limits.min !== undefined && limits.max !== undefined && !(limits.min < limits.max)) throw new EditError('BAD_LIMIT', 'the minimum must be below the maximum');
  if (limits.step !== undefined && !(limits.step > 0)) throw new EditError('BAD_LIMIT', 'the step must be above zero');
  const next = (p: Parameter): Parameter => {
    const { min: _min, max: _max, step: _step, ...rest } = p;
    return { ...rest, ...(limits.min !== undefined ? { min: limits.min } : {}), ...(limits.max !== undefined ? { max: limits.max } : {}), ...(limits.step !== undefined ? { step: limits.step } : {}) };
  };
  return { ...doc, parameters: doc.parameters.map((p) => (p.id === paramId ? next(p) : p)) };
}
