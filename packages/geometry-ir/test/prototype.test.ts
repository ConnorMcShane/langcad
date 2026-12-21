import { describe, expect, it } from 'vitest';
import { createInProcessClient } from '@cad/kernel/testing';
import { applyGraphDelta, canonicalizeProgram, compileProgram, programHash, serializeCompiledProgram, twoHolePlate, type GeometryGraphDelta } from '../src';

describe('geometry IR round-trip vertical slice', () => {
  it('compiles a parameterized operation graph through OCCT and applies edits with geometry checks', async () => {
    const { client } = createInProcessClient();
    const original = twoHolePlate();
    const compiled = await compileProgram(original, client);
    try {
      const props = compiled.outputProperties.get('main-body')!;
      expect(props.volume).toBeCloseTo(60 * 30 * 8 - 2 * Math.PI * 3 ** 2 * 8, 1);
      expect(compiled.outputMeshes.get('main-body')!.positions.length).toBeGreaterThan(0);
      expect(serializeCompiledProgram(compiled)).toEqual(canonicalizeProgram(original));
    } finally { await compiled.dispose(); }

    const edit: GeometryGraphDelta = { baseHash: await programHash(original), edits: [{ kind: 'set_parameter', node: 'width', value: 70 }] };
    const changed = await applyGraphDelta(original, edit);
    const recompiled = await compileProgram(changed, client);
    try { expect(recompiled.outputProperties.get('main-body')!.volume).toBeCloseTo(70 * 30 * 8 - 2 * Math.PI * 3 ** 2 * 8, 1); }
    finally { await recompiled.dispose(); }

    const graphEdit: GeometryGraphDelta = { baseHash: await programHash(changed), edits: [
      { kind: 'add_node', node: { id: 'extra-hole', kind: 'operation', op: 'solid.cylinder', radius: { kind: 'literal', value: 2, dimension: 'length' }, height: { kind: 'literal', value: 8, dimension: 'length' } } },
      { kind: 'add_node', node: { id: 'extra-hole-at', kind: 'operation', op: 'geometry.translate', geometry: 'extra-hole', offset: [{ kind: 'literal', value: 10, dimension: 'length' }, { kind: 'literal', value: 15, dimension: 'length' }, { kind: 'literal', value: 0, dimension: 'length' }] } },
      { kind: 'add_node', node: { id: 'cut-extra', kind: 'operation', op: 'solid.subtract', target: 'cut-b', tool: 'extra-hole-at' } },
      { kind: 'set_output', output: 'main-body', node: 'cut-extra' },
    ] };
    const extended = await applyGraphDelta(changed, graphEdit);
    const graphCompiled = await compileProgram(extended, client);
    try { expect(graphCompiled.outputProperties.get('main-body')!.volume).toBeCloseTo(70 * 30 * 8 - 2 * Math.PI * 3 ** 2 * 8 - Math.PI * 2 ** 2 * 8, 1); }
    finally { await graphCompiled.dispose(); }
    await client.dispose();
  });
});
