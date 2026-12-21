import { canonicalizeProgram, programHash } from './canonical';
import { validateProgram } from './validate';
import type { CadGeometryProgram, GeometryGraphDelta } from './types';

export async function applyGraphDelta(program: CadGeometryProgram, delta: GeometryGraphDelta): Promise<CadGeometryProgram> {
  if (await programHash(program) !== delta.baseHash) throw new Error('Graph edit is based on a stale program.');
  const nodes = [...program.nodes]; const outputs = [...program.outputs];
  for (const edit of delta.edits) {
    if (edit.kind === 'set_parameter') {
      if (!Number.isFinite(edit.value)) throw new Error('Parameter value must be finite.');
      const index = nodes.findIndex((node) => node.id === edit.node && node.kind === 'parameter');
      if (index < 0) throw new Error(`Parameter node not found: ${edit.node}.`);
      nodes[index] = { ...nodes[index] as Extract<(typeof nodes)[number], {kind:'parameter'}>, value: edit.value };
    } else if (edit.kind === 'add_node') {
      if (nodes.some((node) => node.id === edit.node.id)) throw new Error(`Node already exists: ${edit.node.id}.`);
      nodes.push(edit.node);
    } else if (edit.kind === 'set_output') {
      const index = outputs.findIndex((output) => output.id === edit.output);
      if (index < 0) throw new Error(`Output not found: ${edit.output}.`);
      const output = outputs[index]!;
      outputs[index] = { ...output, node: edit.node };
    } else {
      if (outputs.some((output) => output.id === edit.output.id)) throw new Error(`Output already exists: ${edit.output.id}.`);
      outputs.push(edit.output);
    }
  }
  const next = canonicalizeProgram({ ...program, nodes, outputs });
  validateProgram(next);
  return next;
}
