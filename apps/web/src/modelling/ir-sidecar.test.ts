// The project save carries the model as IR text only when the serializer can express it (ADR-016, first slice). The
// sample part has fillets, which are outside the serializer's scope, so its save carries no IR and its IR check is unknown.
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessClient } from '@cad/kernel/testing';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { createBodyCatalog } from '../viewport/body-catalog';
import { KernelGeometry } from './kernel-adapter';
import { irTextOf, storedIrMatches } from './ir-serializer';
import { createModellingController, type ModellingController } from './modelling-controller';
import { SketchSolverAdapter } from './sketch-solver-adapter';

const made: ModellingController[] = [];

afterEach(async () => {
  for (const ctl of made.splice(0)) await ctl.dispose();
});

function setup() {
  const ctl = createModellingController({
    kernel: new KernelGeometry(createInProcessClient({}).client),
    solver: new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint)),
    catalog: createBodyCatalog(),
  });
  made.push(ctl);
  return ctl;
}

describe('IR in the project file: the sample part', () => {
  it('has no IR text, so its save carries no geometryIr section and the IR check is unknown', async () => {
    const ctl = setup();
    await expect(ctl.loadSample()).resolves.toBe(true);
    expect(irTextOf(ctl.getState())).toBeUndefined();
    expect(storedIrMatches('{}', ctl.getState())).toBe('unavailable');
    expect(JSON.parse(ctl.documentSource().serialize('2026-12-21T10:00:00.000Z'))).not.toHaveProperty('geometryIr');
  });
});
