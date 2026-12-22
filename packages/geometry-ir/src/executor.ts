import type { KernelClient, KernelResult, Properties, ShapeToken, TessellationResult } from '@cad/kernel';
import { canonicalizeProgram, programHash } from './canonical';
import { dependencyOrder, validateProgram } from './validate';
import type { CadGeometryProgram, CompiledGeometryProgram, NumericInput, NodeGeometryResult } from './types';

export interface InspectableKernel extends KernelClient { properties(token: ShapeToken): Promise<Properties>; tessellate(token: ShapeToken, linearDeflection: number, angularDeflection: number): Promise<TessellationResult> }
function value(input: NumericInput, values: Map<string, number>): number {
  const raw = input.kind === 'literal' ? input.value : values.get(input.node);
  if (raw === undefined) throw new Error(`Missing parameter ${input.kind === 'parameter' ? input.node : ''}.`);
  return raw * (input.kind === 'parameter' ? input.scale ?? 1 : 1) + (input.kind === 'parameter' ? input.offset ?? 0 : 0);
}

export async function compileProgram(program: CadGeometryProgram, kernel: InspectableKernel): Promise<CompiledGeometryProgram> {
  validateProgram(program);
  const ordered = dependencyOrder(program); const numeric = new Map<string, number>(); const compiled = new Map<string, NodeGeometryResult>();
  const owned: ShapeToken[] = [];
  try {
    for (const node of ordered) {
      if (node.kind === 'parameter') { numeric.set(node.id, node.value); continue; }
      if (node.kind === 'opaque') throw new Error(`“${node.feature}” is not in the IR language yet, so this model cannot be built from the IR.`);
      let op: Parameters<InspectableKernel['run']>[0]; let inputs: ShapeToken[] = [];
      if (node.op === 'solid.rectangular_prism') op = { op: 'extrudeRect', width: value(node.width, numeric), height: value(node.height, numeric), depth: value(node.depth, numeric), sideOrigins: [`${node.id}:side:0`, `${node.id}:side:1`, `${node.id}:side:2`, `${node.id}:side:3`] };
      else if (node.op === 'solid.cylinder') op = { op: 'cylinder', radius: value(node.radius, numeric), height: value(node.height, numeric) };
      else if (node.op === 'solid.extrude_profile') {
        let profileDefinition = node.profile;
        if (node.radius) {
          if (profileDefinition.outer.kind !== 'circle') throw new Error(`Profile extrusion ${node.id} uses a radius override on a non-circular profile.`);
          profileDefinition = { ...profileDefinition, outer: { ...profileDefinition.outer, radius: value(node.radius, numeric) } };
        }
        const profile = await kernel.run({ op: 'profileFace', profile: profileDefinition }, []); owned.push(profile.shape);
        const result = await kernel.run({ op: 'extrude', mode: { kind: 'oneSide', distance: value(node.distance, numeric), direction: node.direction } }, [profile.shape]);
        await kernel.release(profile.shape); owned.pop(); owned.push(result.shape); compiled.set(node.id, { nodeId: node.id, kernel: result, token: result.shape }); continue;
      }
      else if (node.op === 'geometry.translate') { op = { op: 'translate', x: value(node.offset[0], numeric), y: value(node.offset[1], numeric), z: value(node.offset[2], numeric) }; inputs = [compiled.get(node.geometry)!.token]; }
      else { op = { op: 'cut' }; inputs = [compiled.get(node.target)!.token, compiled.get(node.tool)!.token]; }
      const result: KernelResult = await kernel.run(op, inputs); owned.push(result.shape); compiled.set(node.id, { nodeId: node.id, kernel: result, token: result.shape });
    }
    const outputProperties = new Map<string, Properties>(); const outputMeshes = new Map<string, TessellationResult>();
    for (const output of program.outputs) { const node = compiled.get(output.node); if (!node) throw new Error(`Output ${output.id} is not geometry.`); outputProperties.set(output.id, await kernel.properties(node.token)); outputMeshes.set(output.id, await kernel.tessellate(node.token, 0.1, 0.35)); }
    let disposed = false;
    return { programHash: await programHash(program), program: canonicalizeProgram(program), nodes: compiled, outputProperties, outputMeshes, dispose: async () => { if (disposed) return; disposed = true; for (const token of owned.reverse()) await kernel.release(token); } };
  } catch (error) { for (const token of owned.reverse()) await kernel.release(token); throw error; }
}

/** Re-emits the retained canonical source graph associated with this compilation, not inferred design intent from a B-rep. */
export function serializeCompiledProgram(compiled: CompiledGeometryProgram): CadGeometryProgram { return canonicalizeProgram(compiled.program); }
