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

function promoteAddedCircularCut(
  base: CadGeometryProgram,
  edited: CadGeometryProgram,
  document: ModelDocument,
  added: readonly GeometryNode[],
  names: Set<string>,
): { sketch: SketchFeature; cut: Extract<ModelDocument['features'][number], { kind: 'extrude' }>; parameters: Parameter[] } {
  const profiles = added.filter((node): node is ProfileExtrusionNode => node.kind === 'operation' && node.op === 'solid.extrude_profile');
  const cuts = added.filter((node): node is SubtractNode => node.kind === 'operation' && node.op === 'solid.subtract');
  const parameters = added.filter((node): node is ParameterNode => node.kind === 'parameter');
  if (profiles.length !== 1 || cuts.length !== 1 || parameters.length !== 2 || added.length !== 4) throw new Error('This promotion supports one new circular cut with radius and depth parameters.');
  const profile = profiles[0]!; const cutNode = cuts[0]!;
  const radiusInput = profile.radius; const depthInput = profile.distance;
  if (!radiusInput || radiusInput.kind !== 'parameter' || depthInput.kind !== 'parameter') throw new Error('The new cut profile needs editable radius and depth parameter nodes.');
  const radius = parameters.find((parameter) => parameter.id === radiusInput.node);
  const depth = parameters.find((parameter) => parameter.id === depthInput.node);
  if (!radius || !depth || radius.dimension !== 'length' || depth.dimension !== 'length' || radius.value <= 0 || depth.value <= 0) throw new Error('The new cut dimensions are invalid.');
  if (profile.profile.outer.kind !== 'circle') throw new Error('Only a circular profile can be promoted by this preview action.');
  const frame = profile.profile.frame;
  if (frame.origin.some((value) => Math.abs(value) > 1e-7) || frame.normal.some((value, index) => Math.abs(value - (index === 2 ? 1 : 0)) > 1e-7) || frame.xDir.some((value, index) => Math.abs(value - (index === 0 ? 1 : 0)) > 1e-7)) throw new Error('The new circular cut is not on the native XY origin plane.');
  if (cutNode.tool !== profile.id) throw new Error('The added cut does not reference its new profile extrusion.');
  const outputChanges = edited.outputs.filter((output) => base.outputs.find((prior) => prior.id === output.id)?.node !== output.node);
  if (outputChanges.length !== 1 || outputChanges[0]!.node !== cutNode.id || cutNode.target !== base.outputs.find((output) => output.id === outputChanges[0]!.id)?.node) throw new Error('The added cut must extend exactly one existing body output.');
  const outputId = outputChanges[0]!.id;
  if (!outputId.startsWith('body:')) throw new Error('The cut target has no native body source mapping.');
  const targetBodyId = outputId.slice('body:'.length);
  if (!document.bodies.some((body) => body.id === targetBodyId)) throw new Error('The native cut target body is no longer available.');

  const radiusNative = makeLengthParameter(radius.value, names, 'ir_radius');
  const depthNative = makeLengthParameter(depth.value, names, 'ir_depth');
  const sketchId = `ir-sketch:${crypto.randomUUID()}`;
  const featureId = `ir-cut:${crypto.randomUUID()}`;
  const pointId = `${sketchId}:centre`;
  const circleId = `${sketchId}:circle`;
  const sketch: SketchFeature = {
    id: sketchId,
    name: 'IR circular cut sketch',
    kind: 'sketch',
    suppressed: false,
    plane: { kind: 'origin', plane: 'XY' },
    entities: [
      { id: pointId, kind: 'point', x: profile.profile.outer.center[0], y: profile.profile.outer.center[1] },
      { id: circleId, kind: 'circle', center: pointId, radius: radius.value },
    ],
    constraints: [{ id: `${sketchId}:radius`, enabled: true, constraint: { kind: 'radius', entity: circleId, value: { expr: radiusNative.name } } }],
  };
  const cut: Extract<ModelDocument['features'][number], { kind: 'extrude' }> = {
    id: featureId,
    name: 'IR circular cut',
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId, outer: [circleId], holes: [] }],
    direction: { kind: 'oneSide', flip: false },
    extent: { kind: 'blind', distance: { expr: depthNative.name } },
    operation: 'cut',
    target: targetBodyId,
  };
  return { sketch, cut, parameters: [radiusNative, depthNative] };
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
    const addition = promoteAddedCircularCut(base, edited, document, added, names);
    const native = promoteExistingDimensions(document, updates, names);
    return { ...document, parameters: [...document.parameters, ...native.parameters, ...addition.parameters], features: [...native.features, addition.sketch, addition.cut] };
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
