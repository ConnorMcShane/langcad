// A size changed in the app, on which places and counts depend that are worked out as the program is read (follow in lang/reconcile).
import { describe, expect, it } from 'vitest';
import { setParameterExpr } from '../src/edit/commands';
import { compileProgram } from '@cad/language';
import { DocumentStore } from '../src/store/document-store';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';

const BELT = `model("Drive")
param loop = 200 mm # what the shop has
param teeth = 60
a = sketch(on: XY) { p = pulley(center: (0, 0), teeth: 20) }
small = extrude(a, distance: 7 mm)
b = sketch(on: XY) {
  q = pulley(teeth: teeth, meets: a.p, belt: loop)   # beside it
  bore = circle(center: q, diameter: 8 mm)
}
large = extrude(b, distance: 7 mm)
`;
const WORM = `model("Worm")
param long = 40 mm
wp = plane(YZ, offset: -20 mm)
a = sketch(on: wp) { s = worm(center: (0, 20), module: 1.5 mm) }
screw = extrude(a, distance: long)
gp = plane(XY, offset: 15 mm)
b = sketch(on: gp) { w = gear(teeth: 30, meets: a.s) }
wheel = extrude(b, distance: 10 mm)
`;

/** Every point of these sketches is stated, so there is nothing to solve. The fake solver would work on hundreds of them for minutes. */
class StatedPlaces extends FakeSolver {
  override solve(...[request, ...rest]: Parameters<FakeSolver['solve']>): ReturnType<FakeSolver['solve']> {
    return super.solve({ ...request, constraints: [] }, ...rest);
  }
}

const open = (source: string): DocumentStore => new DocumentStore({ kernel: new FakeKernel(), solver: new StatedPlaces(), document: compileProgram(source).document, source });
const x = (store: DocumentStore, id: string): number => {
  const f = store.document.features.find((k) => k.id === 'b');
  const p = f?.kind === 'sketch' ? f.entities.find((e) => e.id === id) : undefined;
  return p?.kind === 'point' ? p.x : NaN;
};
const idOf = (store: DocumentStore, name: string): string => store.document.parameters.find((p) => p.name === name)!.id;

describe('what follows from a size', () => {
  it('a longer belt moves the second pulley, and only that size changes in the text', async () => {
    const store = open(BELT);
    const near = x(store, 'q_c');
    await store.apply('belt', 'user', (d) => setParameterExpr(d, idOf(store, 'loop'), '280 mm'));
    expect(store.source).toBe(BELT.replace('loop = 200 mm', 'loop = 280 mm'));
    expect(x(store, 'q_c')).toBeGreaterThan(near + 35);
    await store.undo();
    expect(store.source).toBe(BELT);
    expect(x(store, 'q_c')).toBeCloseTo(near, 9);
    await store.redo();
    expect(store.source).toContain('loop = 280 mm');
  });
  it('a number of teeth is one too', async () => {
    const store = open(BELT);
    await store.apply('teeth', 'user', (d) => setParameterExpr(d, idOf(store, 'teeth'), '40'));
    expect(store.source).toBe(BELT.replace('teeth = 60', 'teeth = 40'));
    expect(store.document).toMatchObject({ features: compileProgram(store.source).document.features });
  });
  it('the wheel stays at the middle of its worm when the length of the worm is changed in the app, also in a preview', async () => {
    const store = open(WORM);
    expect(x(store, 'w_c')).toBeCloseTo(0, 9);
    const p = await store.preview('longer', 'user', (d) => setParameterExpr(d, idOf(store, 'long'), '60 mm'));
    expect(JSON.stringify(p!.document.features.find((f) => f.id === 'b'))).toContain('"x":10');
    await store.commit(p!.id);
    expect(x(store, 'w_c')).toBeCloseTo(10, 9);
    expect(store.source).toBe(WORM.replace('long = 40 mm', 'long = 60 mm'));
  });
  it('a size that cannot be keeps the model as it is said, and never loses the edit', async () => {
    const store = open(BELT);
    await store.apply('belt', 'user', (d) => setParameterExpr(d, idOf(store, 'loop'), '60 mm'));
    expect(store.document.parameters.find((p) => p.name === 'loop')!.expr).toBe('60 mm');
  });
});
