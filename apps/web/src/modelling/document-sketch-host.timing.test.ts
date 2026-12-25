// P3-02 timing: drag frames and action-to-settled times of DocumentSketchHost, over the real document, regenerator,
// planegcs solver and in-process kernel, in Node. Prints the numbers (prefix P302-TIMING) and asserts only that every
// frame was solved. Speed targets are judged from the printed numbers, not from this test.
import { afterEach, describe, expect, it } from 'vitest';
import { blockWithHolePart, emptyDocument, type ModelDocument, type SketchFeature } from '@cad/document';
import { createInProcessClient, type InProcessClient } from '@cad/kernel/testing';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { createBodyCatalog } from '../viewport/body-catalog';
import { frameFromReferencePlane } from '../sketch/plane/frame';
import type { SketchConstraint, SketchEntity } from '../sketch/model/types';
import { KernelGeometry } from '@cad/engine';
import { createModellingController } from './modelling-controller';
import type { ModellingController } from './modelling-types';
import { DocumentSketchHost, type SketchTarget } from './document-sketch-host';
import { SketchSolverAdapter } from '@cad/engine';

const live: InProcessClient[] = [];
const controllers: ModellingController[] = [];

afterEach(async () => {
  for (const c of controllers.splice(0)) await c.dispose();
  for (const l of live.splice(0)) await l.client.dispose();
});

function setup(document: ModelDocument = emptyDocument()): ModellingController {
  const kernel = createInProcessClient({});
  live.push(kernel);
  const ctl = createModellingController({
    kernel: new KernelGeometry(kernel.client),
    solver: new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint, {})),
    catalog: createBodyCatalog(),
    document,
  });
  controllers.push(ctl);
  return ctl;
}

/** Rectangles of four shared points and four lines each (8 entities), spread on a grid, with no constraints. */
function freeRectangles(count: number): { entities: SketchEntity[]; points: string[] } {
  const entities: SketchEntity[] = [];
  const points: string[] = [];
  for (let r = 0; r < count; r++) {
    const ox = (r % 4) * 30;
    const oy = Math.floor(r / 4) * 30;
    const ids = [0, 1, 2, 3].map((i) => `r${r}p${i}`);
    const xy = [
      [ox, oy],
      [ox + 20, oy],
      [ox + 20, oy + 14],
      [ox, oy + 14],
    ];
    ids.forEach((id, i) => entities.push({ id, kind: 'point', x: xy[i]![0]!, y: xy[i]![1]! }));
    for (let i = 0; i < 4; i++) entities.push({ id: `r${r}l${i}`, kind: 'line', start: ids[i]!, end: ids[(i + 1) % 4]! });
    points.push(ids[0]!);
  }
  return { entities, points };
}

/** Pads a sketch to `target` entities with loose points (each one entity). */
function padTo(entities: SketchEntity[], target: number): SketchEntity[] {
  const out = [...entities];
  let n = 0;
  while (out.length < target) out.push({ id: `pad${n++}`, kind: 'point', x: -50 - n, y: -50 });
  return out;
}

function hostFor(ctl: ModellingController, entities: SketchEntity[], constraints: SketchConstraint[] = [], id = 'sk'): DocumentSketchHost {
  const target: SketchTarget = {
    sketchId: id,
    isNew: true,
    name: 'Sketch 1',
    plane: { kind: 'origin', plane: 'XY' },
    frame: frameFromReferencePlane('plane-xy'),
    entities,
    constraints,
  };
  return new DocumentSketchHost(ctl, target);
}

async function until(cond: () => boolean, limitMs = 20000): Promise<void> {
  const t0 = performance.now();
  while (!cond()) {
    if (performance.now() - t0 > limitMs) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 0));
  }
}

function stats(xs: number[]): string {
  const s = [...xs].sort((a, b) => a - b);
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  return `n=${s.length} mean=${mean.toFixed(1)}ms median=${s[Math.floor(s.length / 2)]!.toFixed(1)}ms max=${s[s.length - 1]!.toFixed(1)}ms`;
}

/** Times drag frames: each move waits until its own frame is on the snapshot. */
async function dragFrames(host: DocumentSketchHost, pointId: string, frames: number): Promise<number[]> {
  const start = host.snapshot().entities.find((e) => e.id === pointId) as { x: number; y: number };
  expect(host.dragBegin(pointId).ok).toBe(true);
  const times: number[] = [];
  for (let i = 1; i <= frames; i++) {
    const before = host.snapshot().states;
    const t0 = performance.now();
    host.dragMove({ x: start.x + i * 0.4, y: start.y + i * 0.25 });
    await until(() => host.snapshot().states !== before);
    times.push(performance.now() - t0);
  }
  host.dragEnd();
  await until(() => host.snapshot().pending === 0);
  return times;
}

describe('P302-TIMING sketch host', () => {
  for (const size of [20, 100]) {
    it(`drag frames on a free sketch of about ${size} entities`, async () => {
      const ctl = setup();
      const { entities, points } = freeRectangles(Math.max(1, Math.round(size / 8)));
      const padded = padTo(entities, size);
      const host = hostFor(ctl, padded);
      await until(() => host.snapshot().pending === 0);
      const times = await dragFrames(host, points[0]!, 30);
      console.log(`P302-TIMING drag frame, ${padded.length} entities (free): ${stats(times)}`);
      expect(host.snapshot().states.status).not.toBe('failed');
    }, 120000);
  }

  it('drag, edit and finish on the block part: its sketch drives an extrude, a hole and a fillet', async () => {
    const base = blockWithHolePart(emptyDocument());
    const ctl = setup(base);
    await ctl.settled();
    const sketch = base.features.find((f): f is SketchFeature => f.id === 's1' && f.kind === 'sketch')!;
    const host = new DocumentSketchHost(ctl, {
      sketchId: 's1',
      isNew: false,
      name: sketch.name,
      plane: sketch.plane,
      frame: frameFromReferencePlane('plane-xy'),
      entities: sketch.entities as SketchEntity[],
      constraints: sketch.constraints as SketchConstraint[],
    });
    await until(() => host.snapshot().pending === 0);

    // A fully defined corner does not move, but every frame is still solved.
    const dragTimes = await dragFrames(host, 'ep2', 20);
    console.log(`P302-TIMING drag frame, block sketch with extrude, hole and fillet: ${stats(dragTimes)}`);

    // Action to settled: a dimension edit that resizes the block.
    const t0 = performance.now();
    const edit = host.editDimension('k_width', '50');
    expect(edit.ok).toBe(true);
    await until(() => host.snapshot().pending === 0);
    const settledMs = performance.now() - t0;
    console.log(`P302-TIMING dimension edit to settled (block sketch, dependants not rebuilt): ${settledMs.toFixed(1)}ms`);

    // Finish: the one full rebuild of the document.
    const t1 = performance.now();
    const done = await host.finish();
    await ctl.settled();
    const finishMs = performance.now() - t1;
    console.log(`P302-TIMING finish with full rebuild (block): ${finishMs.toFixed(1)}ms, ok=${done.ok}, problem=${ctl.getState().error?.message ?? 'none'}`);
    expect(done.ok).toBe(true);
  }, 120000);
});
