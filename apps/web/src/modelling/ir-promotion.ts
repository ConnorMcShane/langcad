import type { ModelDocument } from '@cad/document';
import { canonicalJson, type CadGeometryProgram, type GeometryNode } from '@cad/geometry-ir';

function stableNode(node: GeometryNode): string {
  if (node.kind === 'parameter') return JSON.stringify({ ...node, value: 0 });
  return JSON.stringify(node);
}

/** Maps a reviewed parameter-only IR revision back to the native extrusion dimensions it came from. */
export function promoteIrEditToDocument(base: CadGeometryProgram, edited: CadGeometryProgram, document: ModelDocument): ModelDocument {
  if (base.modelId !== document.id || edited.modelId !== document.id) throw new Error('The model changed since this IR preview was created. Reopen the preview before applying it.');
  if (canonicalJson(base) === canonicalJson(edited)) throw new Error('There are no IR changes to apply.');
  if (JSON.stringify([...base.outputs].sort((a, b) => a.id.localeCompare(b.id))) !== JSON.stringify([...edited.outputs].sort((a, b) => a.id.localeCompare(b.id))) || base.nodes.length !== edited.nodes.length) throw new Error('Only edits to existing extrusion depth parameters can be applied to the current document.');
  const before = new Map(base.nodes.map((node) => [node.id, node]));
  const updates = new Map<string, number>();
  for (const node of edited.nodes) {
    const prior = before.get(node.id);
    if (!prior || stableNode(prior) !== stableNode(node)) throw new Error('Only edits to existing extrusion depth parameters can be applied to the current document.');
    if (node.kind !== 'parameter' || prior.kind !== 'parameter' || node.value === prior.value) continue;
    const prefix = 'native-depth:';
    if (!node.id.startsWith(prefix) || !Number.isFinite(node.value) || node.value <= 0) throw new Error(`Parameter “${node.name}” has no safe native source mapping.`);
    const featureId = node.id.slice(prefix.length);
    const feature = document.features.find((candidate) => candidate.id === featureId);
    if (!feature || feature.kind !== 'extrude' || feature.extent.kind !== 'blind' || feature.direction.kind !== 'oneSide') throw new Error(`The native extrusion for “${node.name}” is no longer available.`);
    updates.set(featureId, node.value);
  }
  if (!updates.size) throw new Error('There are no IR changes to apply.');
  const names = new Set(document.parameters.map((parameter) => parameter.name));
  const promotedParameters = new Map<string, { id: string; name: string; expr: string }>();
  for (const [featureId, value] of updates) {
    let name = `ir_depth_${crypto.randomUUID().replaceAll('-', '').slice(0, 8)}`;
    while (names.has(name)) name = `ir_depth_${crypto.randomUUID().replaceAll('-', '').slice(0, 8)}`;
    names.add(name);
    promotedParameters.set(featureId, { id: `ir-param:${featureId}:${crypto.randomUUID()}`, name, expr: `${Number(value.toPrecision(12))} mm` });
  }
  return {
    ...document,
    parameters: [...document.parameters, ...[...promotedParameters.values()].map((parameter) => ({ ...parameter, kind: 'length' as const, scope: { kind: 'global' as const } }))],
    features: document.features.map((feature) => {
      const parameter = promotedParameters.get(feature.id);
      return parameter && feature.kind === 'extrude' && feature.extent.kind === 'blind'
        ? { ...feature, extent: { ...feature.extent, distance: { expr: parameter.name } } }
        : feature;
    }),
  };
}
