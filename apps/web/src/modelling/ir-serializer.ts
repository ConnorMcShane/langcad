import { evaluateSource, type Feature, type ModelDocument, type SketchFeature } from '@cad/document';
import { canonicalJson, GEOMETRY_IR_FORMAT, GEOMETRY_IR_VERSION, type CadGeometryProgram, type GeometryNode, type ParameterNode, type ProfileExtrusionNode } from '@cad/geometry-ir';
import type { PlanarProfile, ProfileLoop } from '@cad/kernel';
import type { ModellingState } from './modelling-controller';
import type { SketchOutput } from '@cad/document';

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && [...a].sort().every((id, index) => id === [...b].sort()[index]);
}

function profileLoop(loop: SketchOutput['regions'][number]['outer']): ProfileLoop {
  const pieces = loop.pieces.map((piece) => piece.curve);
  const first = pieces[0];
  if (pieces.length === 1 && first?.kind === 'circle') return { kind: 'circle', center: first.center, radius: first.radius };
  if (pieces.length === 1 && first?.kind === 'ellipse') return { kind: 'ellipse', center: first.center, majorRadius: first.majorRadius, minorRadius: first.minorRadius, rotation: first.rotation };
  if (!pieces.length || pieces.some((piece) => piece.kind !== 'line')) throw new Error('Only closed line loops, circles, and ellipses can be previewed from the current document.');
  const lines = pieces.filter((piece): piece is Extract<(typeof pieces)[number], { kind: 'line' }> => piece.kind === 'line');
  return { kind: 'path', start: lines[0]!.start, segments: lines.map((piece) => ({ kind: 'line', to: piece.end })) };
}

function solvedProfile(feature: Extract<Feature, { kind: 'extrude' }>, sketches: ReadonlyMap<string, SketchOutput>): PlanarProfile {
  if (feature.profiles.length !== 1) throw new Error(`${feature.name}: multiple profile regions are not supported by this preview serializer.`);
  const ref = feature.profiles[0]!;
  const sketch = sketches.get(ref.sketchId);
  if (!sketch) throw new Error(`${feature.name}: its sketch has no current solved geometry.`);
  const region = sketch.regions.find((candidate) => sameIds(candidate.outer.entities, ref.outer) && candidate.holes.length === ref.holes.length && candidate.holes.every((hole, index) => sameIds(hole.entities, ref.holes[index] ?? [])));
  if (!region) throw new Error(`${feature.name}: the selected profile region could not be matched to solved geometry.`);
  return { frame: sketch.frame, outer: profileLoop(region.outer), holes: region.holes.map(profileLoop) };
}

function evaluatedLength(expr: string, doc: ModelDocument, state: ModellingState): number {
  const environment = new Map<string, import('@cad/document').Value>();
  for (const parameter of doc.parameters) {
    const value = state.paramValues.get(parameter.id);
    if (value) environment.set(parameter.name, value);
  }
  const result = evaluateSource(expr, environment);
  if (result.kind !== 'num' || !Number.isFinite(result.value) || result.value <= 0) throw new Error(`Cannot serialize dimension expression “${expr}” to a positive length.`);
  return result.value;
}

/**
 * Serializes the currently solved, active native document into a geometry-first IR graph.
 * Supported scope is explicit: sketch plus one-sided blind extrusion, new bodies and cuts;
 * dimensions and sketch constraints become solved literal geometry in this first bridge.
 */
export function serializeCurrentModelToIr(state: ModellingState): CadGeometryProgram {
  const doc = state.document;
  if (state.status !== 'ok' || state.preview || state.busy) throw new Error('Wait for the committed model to finish rebuilding before opening its IR preview.');
  if (doc.rollbackFeatureId !== null) throw new Error('Models with a rollback marker are not supported by this preview serializer yet.');
  const nodes: GeometryNode[] = [];
  const bodies = new Map<string, string>();
  for (const feature of doc.features) {
    if (feature.suppressed) throw new Error(`Suppressed feature “${feature.name}” is not supported by this preview serializer.`);
    if (feature.kind === 'sketch') {
      if (feature.extraEntities?.length || feature.importedFrom) throw new Error(`Sketch “${feature.name}” includes linked or imported geometry that is not supported by this preview serializer yet.`);
      continue;
    }
    if (feature.kind !== 'extrude') throw new Error(`Feature “${feature.name}” (${feature.kind}) is outside the current IR preview serializer scope.`);
    if (feature.direction.kind !== 'oneSide' || feature.extent.kind !== 'blind') throw new Error(`${feature.name}: only one-sided blind extrusions are supported by this preview serializer.`);
    if (feature.operation !== 'newBody' && feature.operation !== 'cut') throw new Error(`${feature.name}: only new-body and cut extrusions are supported by this preview serializer.`);
    const sketch = doc.features.find((candidate): candidate is SketchFeature => candidate.kind === 'sketch' && candidate.id === feature.profiles[0]?.sketchId);
    if (!sketch) throw new Error(`${feature.name}: source sketch is missing.`);
    const profileNodeId = `native:${feature.id}:profile-extrude`;
    const depthParameterId = `native-depth:${feature.id}`;
    const depth: ParameterNode = { id: depthParameterId, kind: 'parameter', name: `${feature.name} depth`, dimension: 'length', value: evaluatedLength(feature.extent.distance.expr, doc, state) };
    const nativeProfile = solvedProfile(feature, state.sketches);
    let radiusNode: ParameterNode | undefined;
    let radiusInput: ProfileExtrusionNode['radius'];
    if (nativeProfile.outer.kind === 'circle' && feature.profiles[0]!.outer.length === 1) {
      const circleId = feature.profiles[0]!.outer[0]!;
      const sketchFeature = doc.features.find((candidate): candidate is SketchFeature => candidate.kind === 'sketch' && candidate.id === feature.profiles[0]!.sketchId);
      const circleConstraint = sketchFeature?.constraints.find((constraint) => (constraint.constraint.kind === 'radius' || constraint.constraint.kind === 'diameter') && constraint.constraint.entity === circleId);
      const profileUseCount = doc.features.filter((candidate) => candidate.kind === 'extrude' && candidate.profiles.some((profileRef) => profileRef.sketchId === sketchFeature?.id && profileRef.outer.includes(circleId))).length;
      if (circleConstraint && profileUseCount === 1 && (circleConstraint.constraint.kind === 'radius' || circleConstraint.constraint.kind === 'diameter')) {
        const radius = evaluatedLength(circleConstraint.constraint.value.expr, doc, state) / (circleConstraint.constraint.kind === 'diameter' ? 2 : 1);
        const radiusId = `native-radius:${feature.id}`;
        radiusNode = { id: radiusId, kind: 'parameter', name: `${feature.name} profile radius`, dimension: 'length', value: radius };
        radiusInput = { kind: 'parameter', node: radiusId };
      }
    }
    const profile: ProfileExtrusionNode = {
      id: profileNodeId,
      kind: 'operation',
      op: 'solid.extrude_profile',
      profile: nativeProfile,
      distance: { kind: 'parameter', node: depthParameterId },
      direction: feature.direction.flip ? sketchFrameDirection(state, feature.profiles[0]!.sketchId, -1) : sketchFrameDirection(state, feature.profiles[0]!.sketchId, 1),
      ...(radiusInput ? { radius: radiusInput } : {}),
    };
    nodes.push(depth, ...(radiusNode ? [radiusNode] : []), profile);
    if (feature.operation === 'newBody') bodies.set(feature.id, profileNodeId);
    else {
      const target = feature.target ? bodies.get(feature.target) : undefined;
      if (!target) throw new Error(`${feature.name}: target body is not available in this serializer's graph.`);
      const cutId = `native:${feature.id}:cut`;
      nodes.push({ id: cutId, kind: 'operation', op: 'solid.subtract', target, tool: profileNodeId });
      bodies.set(feature.target!, cutId);
    }
  }
  if (nodes.length === 0 || bodies.size === 0) throw new Error('The current document has no supported solid geometry to preview.');
  // Bodies come from the extrusions that make them. The body list only names them and hides some: a new extrusion does not
  // add a record there, so reading outputs from the list alone would find no body in a fresh model.
  const records = new Map(doc.bodies.map((body) => [body.id, body] as const));
  const outputs = [...bodies.entries()]
    .filter(([id]) => records.get(id)?.visible !== false)
    .map(([id, node]) => ({ id: `body:${id}`, node, role: records.get(id)?.name ?? id }));
  if (!outputs.length) throw new Error('The current document has no visible supported bodies to preview.');
  return { format: GEOMETRY_IR_FORMAT, languageVersion: GEOMETRY_IR_VERSION, modelId: doc.id, units: { length: 'mm', angle: 'rad', handedness: 'right', up: 'Z' }, nodes, outputs };
}

function sketchFrameDirection(state: ModellingState, sketchId: string, sign: 1 | -1): readonly [number, number, number] {
  const frame = state.sketches.get(sketchId)?.frame;
  if (!frame) throw new Error(`Sketch ${sketchId} has no solved plane frame.`);
  return [frame.normal[0] * sign, frame.normal[1] * sign, frame.normal[2] * sign];
}

/**
 * The committed model as canonical IR text, for a project file. `null` when the model is outside the serializer's scope or
 * is not settled (rebuilding, previewing, or rolled back). The file then carries no IR, and nothing is lost: the document is
 * the source of truth until the IR path is the only one (ADR-016).
 */
export function irTextOf(state: ModellingState): string | undefined {
  try {
    return canonicalJson(serializeCurrentModelToIr(state));
  } catch {
    return undefined;
  }
}

/**
 * Whether stored IR text still describes the committed model. `'unavailable'` when the model cannot be serialized now, so the
 * answer is unknown rather than a mismatch.
 */
export function storedIrMatches(stored: string, state: ModellingState): true | false | 'unavailable' {
  const now = irTextOf(state);
  if (now === undefined) return 'unavailable';
  // The model's id names the project, not its geometry. A project imported as a new copy gets a new id, so it is not compared.
  return withoutModelId(now) === withoutModelId(stored);
}

function withoutModelId(text: string): string {
  try {
    const { modelId: _id, ...rest } = JSON.parse(text) as Record<string, unknown>;
    return canonicalJson(rest as unknown as CadGeometryProgram);
  } catch {
    return text;
  }
}
