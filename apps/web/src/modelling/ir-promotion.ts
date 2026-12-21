import type { ModelDocument, Parameter, SketchFeature } from '@cad/document';
import { canonicalJson, type CadGeometryProgram, type GeometryNode, type ParameterNode, type ProfileExtrusionNode, type SubtractNode } from '@cad/geometry-ir';

function stableNode(node: GeometryNode): string {
  if (node.kind === 'parameter') return JSON.stringify({ ...node, value: 0 });
  return JSON.stringify(node);
}

function sameOutputs(a: CadGeometryProgram, b: CadGeometryProgram): boolean {
  return JSON.stringify([...a.outputs].sort((x, y) => x.id.localeCompare(y.id))) === JSON.stringify([...b.outputs].sort((x, y) => x.id.localeCompare(y.id)));
}

function makeLengthParameter(value: number, names: Set<string>, prefix = 'ir_depth'): Parameter {
  let name = `${prefix}_${crypto.randomUUID().replaceAll('-', '').slice(0, 8)}`;
  while (names.has(name)) name = `${prefix}_${crypto.randomUUID().replaceAll('-', '').slice(0, 8)}`;
  names.add(name);
  return { id: `ir-param:${crypto.randomUUID()}`, name, kind: 'length', expr: `${Number(value.toPrecision(12))} mm`, scope: { kind: 'global' } };
}

interface NativeDimensionUpdate { depth?: number; radius?: number }

function promoteExistingDimensions(document: ModelDocument, updates: ReadonlyMap<string, NativeDimensionUpdate>, names: Set<string>): { parameters: Parameter[]; features: ModelDocument['features']; } {
  const parameters: Parameter[] = [];
  const depthByFeature = new Map<string, Parameter>();
  const radiusBySketchCircle = new Map<string, { parameter: Parameter; diameter: boolean }>();
  for (const [featureId, update] of updates) {
    const feature = document.features.find((candidate) => candidate.id === featureId);
    if (!feature || feature.kind !== 'extrude') throw new Error(`Native extrusion ${featureId} is no longer available.`);
    if (update.depth !== undefined) { const parameter = makeLengthParameter(update.depth, names); parameters.push(parameter); depthByFeature.set(featureId, parameter); }
    if (update.radius !== undefined) {
      const ref = feature.profiles[0];
      const sketch = ref ? document.features.find((candidate): candidate is SketchFeature => candidate.kind === 'sketch' && candidate.id === ref.sketchId) : undefined;
      const circleId = ref?.outer.find((id) => sketch?.entities.some((entity) => entity.id === id && entity.kind === 'circle'));
      const constraint = sketch?.constraints.find((item) => (item.constraint.kind === 'radius' || item.constraint.kind === 'diameter') && item.constraint.entity === circleId);
      if (!sketch || !circleId || !constraint || (constraint.constraint.kind !== 'radius' && constraint.constraint.kind !== 'diameter')) throw new Error(`The circular profile source for extrusion ${featureId} is no longer available.`);
      const profileUseCount = document.features.filter((candidate) => candidate.kind === 'extrude' && candidate.profiles.some((profileRef) => profileRef.sketchId === sketch.id && profileRef.outer.includes(circleId))).length;
      if (profileUseCount !== 1) throw new Error(`The circular sketch profile for extrusion ${featureId} is shared by multiple native features and cannot be edited from this IR control.`);
      const parameter = makeLengthParameter(update.radius, names, 'ir_radius');
      parameters.push(parameter);
      radiusBySketchCircle.set(`${sketch.id}\0${circleId}`, { parameter, diameter: constraint.constraint.kind === 'diameter' });
    }
  }
  const features = document.features.map((feature) => {
    if (feature.kind !== 'extrude' || feature.extent.kind !== 'blind') return feature;
    const parameter = depthByFeature.get(feature.id);
    return parameter ? { ...feature, extent: { ...feature.extent, distance: { expr: parameter.name } } } : feature;
  }).map((feature) => {
    if (feature.kind !== 'sketch') return feature;
    let changed = false;
    const constraints = feature.constraints.map((item) => {
      if (item.constraint.kind !== 'radius' && item.constraint.kind !== 'diameter') return item;
      const update = radiusBySketchCircle.get(`${feature.id}\0${item.constraint.entity}`);
      if (!update) return item;
      changed = true;
      return { ...item, constraint: { ...item.constraint, value: { expr: update.diameter ? `${update.parameter.name} * 2` : update.parameter.name } } };
    });
    return changed ? { ...feature, constraints } : feature;
  });
  return { parameters, features };
}

function rootProfile(program: CadGeometryProgram, nodeId: string): ProfileExtrusionNode | undefined {
  const node = program.nodes.find((candidate) => candidate.id === nodeId);
  if (node?.kind === 'operation' && node.op === 'solid.extrude_profile') return node;
  if (node?.kind === 'operation' && node.op === 'solid.subtract') return rootProfile(program, node.target);
  return undefined;
}

function frameMatches(a: ProfileExtrusionNode['profile']['frame'], b: ProfileExtrusionNode['profile']['frame']): boolean {
  return [...a.origin, ...a.xDir, ...a.normal].every((value, index) => Math.abs(value - [...b.origin, ...b.xDir, ...b.normal][index]!) < 1e-6);
}

function promoteAddedProfileFeature(
  base: CadGeometryProgram,
  edited: CadGeometryProgram,
  document: ModelDocument,
  added: readonly GeometryNode[],
  names: Set<string>,
): { sketch: SketchFeature; feature: Extract<ModelDocument['features'][number], { kind: 'extrude' }>; parameters: Parameter[]; body?: ModelDocument['bodies'][number] } {
  const profiles = added.filter((node): node is ProfileExtrusionNode => node.kind === 'operation' && node.op === 'solid.extrude_profile');
  const cuts = added.filter((node): node is SubtractNode => node.kind === 'operation' && node.op === 'solid.subtract');
  const parameters = added.filter((node): node is ParameterNode => node.kind === 'parameter');
  const isCut = cuts.length === 1;
  if (profiles.length !== 1 || cuts.length > 1 || parameters.length !== 2 || added.length !== (isCut ? 4 : 3)) throw new Error('This promotion supports one circular profile feature with radius and depth parameters.');
  const profile = profiles[0]!; const cutNode = cuts[0]!;
  const radiusInput = profile.radius; const depthInput = profile.distance;
  if (!radiusInput || radiusInput.kind !== 'parameter' || depthInput.kind !== 'parameter') throw new Error('The new cut profile needs editable radius and depth parameter nodes.');
  const radius = parameters.find((parameter) => parameter.id === radiusInput.node);
  const depth = parameters.find((parameter) => parameter.id === depthInput.node);
  if (!radius || !depth || radius.dimension !== 'length' || depth.dimension !== 'length' || radius.value <= 0 || depth.value <= 0) throw new Error('The new cut dimensions are invalid.');
  if (profile.profile.outer.kind !== 'circle') throw new Error('Only a circular profile can be promoted by this preview action.');
  const additionId = profile.id.endsWith(':profile') ? profile.id.slice(0, -':profile'.length) : '';
  const source = base.outputs[0] ? rootProfile(base, base.outputs[0].node) : undefined;
  const sourceFeatureId = source?.id.startsWith('native:') && source.id.endsWith(':profile-extrude') ? source.id.slice('native:'.length, -':profile-extrude'.length) : undefined;
  const sourceFeature = sourceFeatureId ? document.features.find((candidate) => candidate.id === sourceFeatureId) : undefined;
  const sourceSketch = sourceFeature?.kind === 'extrude' ? document.features.find((candidate): candidate is SketchFeature => candidate.kind === 'sketch' && candidate.id === sourceFeature.profiles[0]?.sketchId) : undefined;
  if (!source || sourceSketch?.kind !== 'sketch' || !frameMatches(profile.profile.frame, source.profile.frame)) throw new Error('The new profile does not map to a supported native sketch plane.');
  const directionDot = profile.direction[0] * profile.profile.frame.normal[0] + profile.direction[1] * profile.profile.frame.normal[1] + profile.direction[2] * profile.profile.frame.normal[2];
  if (Math.abs(Math.abs(directionDot) - 1) > 1e-5) throw new Error('The new extrusion direction cannot be represented by the native sketch plane.');
  if (isCut && (cutNode.tool !== profile.id || !additionId)) throw new Error('The added cut does not reference its new profile extrusion.');
  if (!additionId.startsWith('ir-add:')) throw new Error('The added profile has no safe native source mapping.');
  const outputChanges = edited.outputs.filter((output) => {
    const prior = base.outputs.find((candidate) => candidate.id === output.id);
    return prior !== undefined && prior.node !== output.node;
  });
  const addedOutputs = edited.outputs.filter((output) => !base.outputs.some((prior) => prior.id === output.id));
  if (isCut) {
    if (outputChanges.length !== 1 || addedOutputs.length || outputChanges[0]!.node !== cutNode.id || cutNode.target !== base.outputs.find((output) => output.id === outputChanges[0]!.id)?.node) throw new Error('The added cut must extend exactly one existing body output.');
  } else if (outputChanges.length || addedOutputs.length !== 1 || addedOutputs[0]!.node !== profile.id || addedOutputs[0]!.id !== `body:${additionId}`) throw new Error('The added body must create one new output without changing existing bodies.');
  const targetBodyId = isCut ? outputChanges[0]!.id.slice('body:'.length) : additionId;
  if (isCut && (!outputChanges[0]!.id.startsWith('body:') || !document.bodies.some((body) => body.id === targetBodyId))) throw new Error('The native cut target body is no longer available.');
  if (!isCut && document.bodies.some((body) => body.id === targetBodyId)) throw new Error('The new native body id is already in use.');

  const radiusNative = makeLengthParameter(radius.value, names, 'ir_radius');
  const depthNative = makeLengthParameter(depth.value, names, 'ir_depth');
  const sketchId = `${additionId}:sketch`;
  const featureId = additionId;
  const pointId = `${sketchId}:centre`;
  const circleId = `${sketchId}:circle`;
  const sketch: SketchFeature = {
    id: sketchId,
    name: 'IR circular cut sketch',
    kind: 'sketch',
    suppressed: false,
    plane: sourceSketch.plane,
    entities: [
      { id: pointId, kind: 'point', x: profile.profile.outer.center[0], y: profile.profile.outer.center[1] },
      { id: circleId, kind: 'circle', center: pointId, radius: radius.value },
    ],
    constraints: [{ id: `${sketchId}:radius`, enabled: true, constraint: { kind: 'radius', entity: circleId, value: { expr: radiusNative.name } } }],
  };
  const feature: Extract<ModelDocument['features'][number], { kind: 'extrude' }> = {
    id: featureId,
    name: isCut ? 'IR circular cut' : 'IR circular body',
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId, outer: [circleId], holes: [] }],
    direction: { kind: 'oneSide', flip: directionDot < 0 },
    extent: { kind: 'blind', distance: { expr: depthNative.name } },
    operation: isCut ? 'cut' : 'newBody',
    ...(isCut ? { target: targetBodyId } : {}),
  };
  return { sketch, feature, parameters: [radiusNative, depthNative], ...(!isCut ? { body: { id: featureId, name: feature.name, visible: true } } : {}) };
}

/** Promotes supported, reviewed graph edits to one native history transaction with checked source mappings. */
export function promoteIrEditToDocument(base: CadGeometryProgram, edited: CadGeometryProgram, document: ModelDocument): ModelDocument {
  if (base.modelId !== document.id || edited.modelId !== document.id) throw new Error('The model changed since this IR preview was created. Reopen the preview before applying it.');
  if (canonicalJson(base) === canonicalJson(edited)) throw new Error('There are no IR changes to apply.');
  const before = new Map(base.nodes.map((node) => [node.id, node]));
  const after = new Map(edited.nodes.map((node) => [node.id, node]));
  const added = edited.nodes.filter((node) => !before.has(node.id));
  const updates = new Map<string, NativeDimensionUpdate>();
  for (const node of base.nodes) {
    const next = after.get(node.id);
    if (!next || stableNode(node) !== stableNode(next)) throw new Error('Only existing extrusion depths and one added circular cut can be promoted.');
    if (node.kind === 'parameter' && next.kind === 'parameter' && node.value !== next.value) {
      if ((!node.id.startsWith('native-depth:') && !node.id.startsWith('native-radius:')) || next.value <= 0 || !Number.isFinite(next.value)) throw new Error(`Parameter “${node.name}” has no safe native source mapping.`);
      const prefix = node.id.startsWith('native-depth:') ? 'native-depth:' : 'native-radius:';
      const featureId = node.id.slice(prefix.length);
      const feature = document.features.find((candidate) => candidate.id === featureId);
      if (!feature || feature.kind !== 'extrude' || feature.extent.kind !== 'blind' || feature.direction.kind !== 'oneSide') throw new Error(`The native extrusion for “${node.name}” is no longer available.`);
      const current = updates.get(featureId) ?? {};
      updates.set(featureId, prefix === 'native-depth:' ? { ...current, depth: next.value } : { ...current, radius: next.value });
    }
  }

  if (added.length > 0 && !sameOutputs(base, edited)) {
    const names = new Set(document.parameters.map((parameter) => parameter.name));
    const addition = promoteAddedProfileFeature(base, edited, document, added, names);
    const native = promoteExistingDimensions(document, updates, names);
    return { ...document, parameters: [...document.parameters, ...native.parameters, ...addition.parameters], features: [...native.features, addition.sketch, addition.feature], bodies: addition.body ? [...document.bodies, addition.body] : document.bodies };
  }
  if (added.length) throw new Error('Added IR graph nodes must update one existing output through the supported circular cut operation.');
  if (!sameOutputs(base, edited)) throw new Error('Changing model outputs without adding a supported feature cannot be promoted.');
  if (!updates.size) throw new Error('There are no supported IR changes to apply.');
  const names = new Set(document.parameters.map((parameter) => parameter.name));
  const native = promoteExistingDimensions(document, updates, names);
  return {
    ...document,
    parameters: [...document.parameters, ...native.parameters],
    features: native.features,
  };
}
