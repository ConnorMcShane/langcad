import type { CadGeometryProgram, GeometryNode, NumericInput, NodeId } from './types';

export function validateProgram(program: CadGeometryProgram): void {
  const errors: string[] = [];
  if (!program.modelId?.trim()) errors.push('modelId must be a non-empty string.');
  const nodes = new Map<NodeId, GeometryNode>();
  for (const node of program.nodes ?? []) {
    if (!node.id?.trim()) { errors.push('Every node needs an id.'); continue; }
    if (nodes.has(node.id)) errors.push(`Duplicate node id: ${node.id}.`);
    nodes.set(node.id, node);
    if (node.kind === 'parameter' && (!Number.isFinite(node.value) || node.name.length === 0)) errors.push(`Invalid parameter ${node.id}.`);
    if (node.kind === 'opaque' && (typeof node.feature !== 'string' || node.feature.length === 0 || node.payload === undefined)) errors.push(`Invalid opaque node ${node.id}: it needs a feature kind and its content.`);
  }
  const refs = (node: GeometryNode): string[] => {
    const numeric: NumericInput[] = node.kind === 'operation' && node.op === 'solid.rectangular_prism' ? [node.width, node.height, node.depth]
      : node.kind === 'operation' && node.op === 'solid.cylinder' ? [node.radius, node.height]
      : node.kind === 'operation' && node.op === 'solid.extrude_profile' ? [node.distance, ...(node.radius ? [node.radius] : [])]
      : node.kind === 'operation' && node.op === 'geometry.translate' ? [...node.offset]
      : [];
    const result = numeric.filter((n) => n.kind === 'parameter').map((n) => n.node);
    if (node.kind === 'operation' && node.op === 'geometry.translate') result.push(node.geometry);
    if (node.kind === 'operation' && node.op === 'solid.subtract') result.push(node.target, node.tool);
    for (const n of numeric) if (n.kind === 'literal' && !Number.isFinite(n.value)) errors.push(`Non-finite literal in ${node.id}.`);
    return result;
  };
  for (const node of nodes.values()) for (const ref of refs(node)) if (!nodes.has(ref)) errors.push(`Node ${node.id} refers to missing node ${ref}.`);
  const visiting = new Set<string>(); const visited = new Set<string>();
  const visit = (id: string): void => {
    if (visiting.has(id)) { errors.push(`Dependency cycle at ${id}.`); return; }
    if (visited.has(id)) return;
    visiting.add(id);
    const node = nodes.get(id); if (node) for (const dep of refs(node)) if (nodes.has(dep)) visit(dep);
    visiting.delete(id); visited.add(id);
  };
  for (const id of nodes.keys()) visit(id);
  for (const output of program.outputs ?? []) if (!nodes.has(output.node)) errors.push(`Output ${output.id} refers to missing node ${output.node}.`);
  if (!program.outputs?.length) errors.push('Program needs at least one output.');
  if (errors.length) throw new Error(errors.join('\n'));
}

export function dependencyOrder(program: CadGeometryProgram): GeometryNode[] {
  validateProgram(program);
  const nodes = new Map(program.nodes.map((node) => [node.id, node]));
  const ordered: GeometryNode[] = []; const visited = new Set<string>();
  const visit = (node: GeometryNode): void => {
    if (visited.has(node.id)) return;
    const dependencies: string[] = [];
    if (node.kind === 'operation') {
      if (node.op === 'geometry.translate') dependencies.push(node.geometry);
      if (node.op === 'solid.subtract') dependencies.push(node.target, node.tool);
      const fields: NumericInput[] = node.op === 'solid.rectangular_prism' ? [node.width, node.height, node.depth] : node.op === 'solid.cylinder' ? [node.radius, node.height] : node.op === 'solid.extrude_profile' ? [node.distance, ...(node.radius ? [node.radius] : [])] : node.op === 'geometry.translate' ? [...node.offset] : [];
      dependencies.push(...fields.filter((v) => v.kind === 'parameter').map((v) => v.node));
    }
    for (const id of dependencies) { const dep = nodes.get(id); if (dep) visit(dep); }
    visited.add(node.id); ordered.push(node);
  };
  for (const node of program.nodes) visit(node);
  return ordered;
}
