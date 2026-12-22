import { describe, expect, it } from 'vitest';
import { createInProcessClient } from '@cad/kernel/testing';
import { compileProgram, twoHolePlate, validateProgram, type CadGeometryProgram } from '../src';

function withOpaque(program: CadGeometryProgram): CadGeometryProgram {
  return {
    ...program,
    nodes: [...program.nodes, { id: 'opaque-hole', kind: 'opaque', feature: 'hole', payload: { name: 'Hole 1', diameter: 5 } }],
  };
}

describe('opaque nodes: features the language does not build yet', () => {
  it('validate when they carry a feature kind and content', () => {
    expect(() => validateProgram(withOpaque(twoHolePlate()))).not.toThrow();
  });

  it('refuse an opaque node with no feature kind or no content', () => {
    const bad = { ...twoHolePlate(), nodes: [...twoHolePlate().nodes, { id: 'x', kind: 'opaque', feature: '', payload: null }] } as unknown as CadGeometryProgram;
    expect(() => validateProgram(bad)).toThrow(/opaque node x/);
  });

  it('are not built: compiling a program with one says which feature, and never guesses its geometry', async () => {
    const { client } = createInProcessClient();
    await expect(compileProgram(withOpaque(twoHolePlate()), client)).rejects.toThrow(/“hole” is not in the IR language yet/);
  });
});
