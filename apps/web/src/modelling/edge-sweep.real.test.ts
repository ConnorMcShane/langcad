// P7-06 through the app's own kernel adapter (KernelGeometry over the in-process kernel) and the modelling controller: a sweep on
// the edges of a block, checked against hand volumes. The references are the block's edge keys (the extrude names its top edges
// by their two faces, so the keys are the same whatever the block's size). The adapter must pass the block as the sweep's input.
import { afterEach, describe, expect, it } from 'vitest';
import { addFeature, type ExtrudeFeature, type Feature, type ModelDocument, type SketchFeature, type SweepFeature, type TopoRef } from '@cad/document';
import { createInProcessClient, type InProcessClient } from '@cad/kernel/testing';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { createBodyCatalog } from '../viewport/body-catalog';
import { KernelGeometry } from '@cad/engine';
import { createModellingController } from './modelling-controller';
import type { ModellingController } from './modelling-types';
import { SketchSolverAdapter } from '@cad/engine';

interface Harness {
  readonly ctl: ModellingController;
  readonly live: InProcessClient;
}

const harnesses: Harness[] = [];

afterEach(async () => {
  for (const h of harnesses.splice(0)) await h.ctl.dispose();
});

function setup(): Harness {
  let ctl: ModellingController | null = null;
  const live = createInProcessClient({ onCrash: () => ctl?.reportKernelCrash() });
  ctl = createModellingController({ kernel: new KernelGeometry(live.client), solver: new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint)), catalog: createBodyCatalog() });
  const h = { ctl, live };
  harnesses.push(h);
  return h;
}

async function waitFor(cond: () => boolean, what: string): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > 10_000) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

/** The block: a 40 x 30 rectangle on XY, extruded 20 mm, a new body `blk`. */
function blockFeatures(w: number): Feature[] {
  const pts = [
    { id: 'bp1', x: 0, y: 0 },
    { id: 'bp2', x: w, y: 0 },
    { id: 'bp3', x: w, y: 30 },
    { id: 'bp4', x: 0, y: 30 },
  ];
  const sketch: SketchFeature = {
    id: 'sb',
    name: 'Sketch block',
    kind: 'sketch',
    suppressed: false,
    plane: { kind: 'origin', plane: 'XY' },
    entities: [
      ...pts.map((p) => ({ id: p.id, kind: 'point' as const, x: p.x, y: p.y })),
      { id: 'b1', kind: 'line' as const, start: 'bp1', end: 'bp2' },
      { id: 'b2', kind: 'line' as const, start: 'bp2', end: 'bp3' },
      { id: 'b3', kind: 'line' as const, start: 'bp3', end: 'bp4' },
      { id: 'b4', kind: 'line' as const, start: 'bp4', end: 'bp1' },
    ],
    constraints: [],
  };
  const extrude: ExtrudeFeature = {
    id: 'blk',
    name: 'Block',
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId: 'sb', outer: ['b1', 'b2', 'b3', 'b4'], holes: [] }],
    direction: { kind: 'oneSide', flip: false },
    extent: { kind: 'blind', distance: { expr: '20 mm' } },
    operation: 'newBody',
  };
  return [sketch, extrude];
}

/** A reference to an edge of the block by its key: the two faces it joins (the extrude's naming, see provenance.ts). */
function blockEdge(a: string, b: string): TopoRef {
  return { featureId: 'blk', type: 'edge', key: `blk/${a}&blk/${b}`, fingerprint: { type: 'edge', geom: 'line', centroid: [0, 0, 0], length: 0 } as TopoRef['fingerprint'], cardinality: 'one' };
}

const FRONT = blockEdge('cap:top', 'lat:b1');
const RIGHT = blockEdge('cap:top', 'lat:b2');
const BACK = blockEdge('cap:top', 'lat:b3');
const LEFT = blockEdge('cap:top', 'lat:b4');

/** A bead of radius 2 on the YZ plane, centred on the block's top corner (0, 0, 20): the path's start. */
function beadFeatures(): Feature[] {
  const sketch: SketchFeature = {
    id: 'pro',
    name: 'Bead profile',
    kind: 'sketch',
    suppressed: false,
    plane: { kind: 'origin', plane: 'YZ' },
    entities: [
      { id: 'pcc', kind: 'point', x: 0, y: 20 },
      { id: 'pc', kind: 'circle', center: 'pcc', radius: 2 },
    ],
    constraints: [],
  };
  return [sketch];
}

function sweepOn(edges: TopoRef[], over: Partial<SweepFeature> = {}): SweepFeature {
  return {
    id: 'sw',
    name: 'Bead',
    kind: 'sweep',
    suppressed: false,
    profiles: [{ sketchId: 'pro', outer: ['pc'], holes: [] }],
    path: { kind: 'edges', edges },
    corner: 'mitre',
    orientation: 'follow',
    operation: 'newBody',
    ...over,
  };
}

/** Adds features to the document in order, one step. */
async function build(ctl: ModellingController, features: Feature[]): Promise<void> {
  await ctl.edit('Add features', (doc: ModelDocument) => features.reduce((d, f) => addFeature(d, f), doc));
  await waitFor(() => ctl.getState().status !== 'empty' && !ctl.getState().busy, 'the rebuild');
}

/** The volume of a body in the built model, read through the live kernel that owns its token. */
async function volumeOf(h: Harness, bodyId: string): Promise<number> {
  const built = h.ctl.builtModel();
  const body = built.bodies.find((b) => b.bodyId === bodyId);
  if (!body) throw new Error(`no body ${bodyId} in the built model (${built.status})`);
  return (await h.live.client.properties(body.token)).volume;
}

describe('edge sweep through the app adapter', () => {
  it('a round bead along three top edges of the block, through KernelGeometry, has pi r^2 times the centre-line length', async () => {
    const h = setup();
    await build(h.ctl, [...blockFeatures(40), ...beadFeatures(), sweepOn([FRONT, RIGHT, BACK])]);
    expect(h.ctl.getState().features['sw']).toEqual({ state: 'ok' });
    expect(await volumeOf(h, 'sw')).toBeCloseTo(Math.PI * 4 * 110, 0);
  });

  it('a bead along the whole top rim, a closed loop, has pi r^2 times 140 mm', async () => {
    const h = setup();
    await build(h.ctl, [...blockFeatures(40), ...beadFeatures(), sweepOn([FRONT, RIGHT, BACK, LEFT])]);
    expect(h.ctl.getState().features['sw']).toEqual({ state: 'ok' });
    expect(await volumeOf(h, 'sw')).toBeCloseTo(Math.PI * 4 * 140, 0);
  });

  it('a groove cut along the front top edge takes 40 pi out of the block', async () => {
    const h = setup();
    await build(h.ctl, [...blockFeatures(40), ...beadFeatures(), sweepOn([FRONT], { operation: 'cut', target: 'blk' })]);
    expect(h.ctl.getState().features['sw']).toEqual({ state: 'ok' });
    expect(await volumeOf(h, 'blk')).toBeCloseTo(40 * 30 * 20 - 40 * Math.PI, 0);
  });
});
