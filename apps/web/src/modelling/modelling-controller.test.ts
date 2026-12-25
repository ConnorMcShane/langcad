// The modelling controller over the real kernel (in-process worker). These are the behaviours the app relies on:
// the sample part, depth edits with undo and redo, superseded runs, a failed feature keeping the last valid
// model, a worker crash during a regeneration, token counts over many edits, and disposal.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { addFeature, type FilletFeature } from '@cad/document';
import { createInProcessClient, type InProcessClient } from '@cad/kernel/testing';
import { createBodyCatalog, type BodyCatalogStore } from '../viewport/body-catalog';
import { boundsOf, type DisplayMesh } from '../viewport/display-mesh';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { KernelGeometry } from '@cad/engine';
import { createModellingController } from './modelling-controller';
import type { ModellingController } from './modelling-types';
import type { ImportBlobStore } from './import-blobs';
import { SketchSolverAdapter } from '@cad/engine';

interface Harness {
  readonly ctl: ModellingController;
  readonly catalog: BodyCatalogStore;
  readonly live: InProcessClient;
  readonly crashes: number[];
}

const harnesses: Harness[] = [];

afterEach(async () => {
  for (const h of harnesses.splice(0)) await h.ctl.dispose();
});

function setup(cacheLimit?: number, limits: { ackTimeoutMs?: number; operationTimeoutMs?: number } = {}, blobs?: ImportBlobStore): Harness {
  const crashes: number[] = [];
  let ctl: ModellingController | null = null;
  const live = createInProcessClient({
    ...limits,
    onCrash: () => {
      crashes.push(1);
      ctl?.reportKernelCrash();
    },
  });
  const catalog = createBodyCatalog();
  ctl = createModellingController({
    kernel: new KernelGeometry(live.client),
    solver: new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint)),
    catalog,
    ...(cacheLimit !== undefined ? { cacheLimit } : {}),
    ...(blobs ? { blobs } : {}),
  });
  const h: Harness = { ctl, catalog, live, crashes };
  harnesses.push(h);
  return h;
}

/** The mesh the viewport shows for a body, or undefined. */
function shownMesh(h: Harness, id = 'f1'): DisplayMesh | undefined {
  return h.catalog.getState().bodies[id];
}

/** Largest z of the shown body, in mm. */
function topOf(h: Harness): number {
  const m = shownMesh(h);
  if (!m) throw new Error('no body shown');
  return boundsOf(m)!.max[2];
}

/** Waits until `cond` holds, polling. Fails the test after a few seconds. */
async function waitFor(cond: () => boolean, what: string): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > 10_000) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

describe('modelling controller: the sample part', () => {
  it('starts empty; loading the sample shows one body built from every feature, and the viewport gets its mesh and keys', async () => {
    const h = setup();
    expect(h.ctl.getState().status).toBe('empty');
    expect(shownMesh(h)).toBeUndefined();

    await expect(h.ctl.loadSample()).resolves.toBe(true);
    const s = h.ctl.getState();
    expect(s.status).toBe('ok');
    expect(s.busy).toBe(false);
    expect(s.error).toBeNull();
    for (const id of ['f1', 'r1', 's2', 'f2', 'f3']) expect(s.features[id], id).toEqual({ state: 'ok' });
    expect(s.bodies.f1).toMatchObject({ revision: 1 });
    expect(s.bodies.f1!.faces).toBeGreaterThan(0);

    const mesh = shownMesh(h)!;
    expect(mesh.faces.map((f) => f.key)).toContain('f1/cap:top');
    expect(mesh.edges.map((e) => e.key)).toContain('f1/lat:e1&f1/lat:e4');
    expect(topOf(h)).toBeCloseTo(20, 4);
    const b = boundsOf(mesh)!;
    expect(b.max[0]).toBeCloseTo(40, 4);
    expect(b.max[1]).toBeCloseTo(20, 4);
  });

  it('loading the sample is one undo step, and loading it again into a non-empty document is refused', async () => {
    const h = setup();
    await h.ctl.loadSample();
    expect(h.ctl.getState().canUndo).toBe(true);
    await h.ctl.undo();
    expect(h.ctl.getState().document.features).toHaveLength(0);
    expect(h.ctl.getState().status).toBe('empty');
    expect(Object.keys(h.catalog.getState().bodies)).toHaveLength(0);
    await h.ctl.loadSample();
    await expect(h.ctl.loadSample()).resolves.toBe(false);
    expect(h.ctl.getState().error).toMatchObject({ source: 'edit', code: 'NOT_EMPTY' });
  });
});

describe('modelling controller: depth, undo and redo', () => {
  it('changing the depth changes the shown bounds; undo and redo move the shown bounds back and forth', async () => {
    const h = setup();
    await h.ctl.loadSample();
    const rev = h.ctl.getState().revision;
    await expect(h.ctl.setParameter('depth', '30 mm')).resolves.toBe(true);
    expect(h.ctl.getState().revision).toBe(rev + 1);
    expect(topOf(h)).toBeCloseTo(30, 4);
    expect(h.ctl.getState().bodies.f1!.revision).toBe(2);

    await h.ctl.undo();
    expect(topOf(h)).toBeCloseTo(20, 4);
    expect(h.ctl.getState().canRedo).toBe(true);
    await h.ctl.redo();
    expect(topOf(h)).toBeCloseTo(30, 4);
    expect(h.ctl.getState().canRedo).toBe(false);
  });

  it('a parameter that does not exist is refused, reported as an edit error, and changes nothing', async () => {
    const h = setup();
    await h.ctl.loadSample();
    const before = h.ctl.getState().document;
    await expect(h.ctl.setParameter('nope', '3 mm')).resolves.toBe(false);
    expect(h.ctl.getState().error).toMatchObject({ source: 'edit', code: 'NO_SUCH_PARAMETER' });
    expect(h.ctl.getState().document).toBe(before);
  });

  it('a topology reference is available for a face of the shown body, and not for a body that is not shown', async () => {
    const h = setup();
    await h.ctl.loadSample();
    const index = shownMesh(h)!.faces.findIndex((f) => f.key === 'f1/cap:top');
    const ref = h.ctl.topoRef('f1', 'face', index);
    expect(ref).toMatchObject({ featureId: 'f1', type: 'face', key: 'f1/cap:top', cardinality: 'one' });
    expect(h.ctl.topoRef('nope', 'face', 0)).toBeUndefined();
  });
});

describe('modelling controller: typed lengths', () => {
  it('a refused entry changes nothing: the document is the same object and the reason is reported', async () => {
    const h = setup();
    await h.ctl.loadSample();
    const before = h.ctl.getState().document;
    await expect(h.ctl.setLengthParameter('depth', '30 kg')).resolves.toBe(false);
    expect(h.ctl.getState().document).toBe(before);
    expect(h.ctl.getState().error).toMatchObject({ source: 'input', code: 'INVALID_LENGTH' });
    expect(h.ctl.getState().error?.message).toBe('kg is a mass unit, not a length. Lengths use mm, cm, m, in or ft.');
    expect(topOf(h)).toBeCloseTo(20, 4);
  });

  it('a typed length in inches is converted to mm before it is written', async () => {
    const h = setup();
    await h.ctl.loadSample();
    await expect(h.ctl.setLengthParameter('depth', '1 in')).resolves.toBe(true);
    expect(topOf(h)).toBeCloseTo(25.4, 4);
    const depth = h.ctl.getState().document.parameters.find((p) => p.name === 'depth');
    expect(depth?.expr).toBe('25.4 mm');
  });

  it('a value below the kernel minimum is refused before any kernel work, so no fixed-point text "1e-7" is written', async () => {
    const h = setup();
    await h.ctl.loadSample();
    const before = h.ctl.getState().revision;
    await expect(h.ctl.setLengthParameter('depth', '0.0000001 mm')).resolves.toBe(false);
    expect(h.ctl.getState().revision).toBe(before);
    expect(h.ctl.getState().error?.message).toContain('below the smallest length');
  });
});

describe('modelling controller: superseded runs', () => {
  it('two depth edits in a row: the first run is dropped, and the viewport never shows its depth', async () => {
    const h = setup();
    await h.ctl.loadSample();
    const tops: number[] = [];
    h.catalog.subscribe((s) => {
      const m = s.bodies.f1;
      if (m) tops.push(boundsOf(m)!.max[2]);
    });
    const first = h.ctl.setParameter('depth', '30 mm');
    const second = h.ctl.setParameter('depth', '40 mm');
    await Promise.all([first, second]);
    await h.ctl.settled();
    expect(topOf(h)).toBeCloseTo(40, 4);
    expect(tops.some((t) => Math.abs(t - 30) < 1e-3)).toBe(false);
    expect(h.ctl.getState().status).toBe('ok');
  });
});

describe('modelling controller: failure keeps the last valid model', () => {
  it('a fillet that cannot be made leaves the last valid body on screen, marks the feature, and recovers when fixed', async () => {
    const h = setup();
    await h.ctl.loadSample();
    const good = shownMesh(h);
    expect(good).toBeDefined();

    await h.ctl.setParameter('fillet_radius', '100 mm');
    const bad = h.ctl.getState();
    expect(bad.status).toBe('failed');
    expect(bad.features.f3).toMatchObject({ state: 'error', kernelCode: 'FAILED_OPERATION' });
    expect(bad.error).toMatchObject({ source: 'feature', featureId: 'f3', code: 'FAILED_OPERATION' });
    // The kernel's own explanation comes with the error, so the user sees why the fillet cannot be made.
    expect(bad.error?.likelyCause).toContain('radius is larger');
    // The viewport still shows the last fully valid body, the one from before the failed edit.
    expect(shownMesh(h)).toBe(good);
    expect(bad.bodies.f1).toBeDefined();

    await h.ctl.setParameter('fillet_radius', '2 mm');
    expect(h.ctl.getState().status).toBe('ok');
    expect(h.ctl.getState().error).toBeNull();
  });

  it('a feature that uses the failed body is blocked, not reported as failing itself', async () => {
    const h = setup();
    await h.ctl.loadSample();
    // A second fillet on the back top edge, added after the sample's fillet. It builds on the body f3 writes.
    const back: FilletFeature = {
      id: 'f4',
      name: 'Back fillet',
      kind: 'fillet',
      suppressed: false,
      target: 'f1',
      edges: [
        {
          featureId: 'f1',
          type: 'edge',
          key: 'f1/cap:top&f1/lat:e3',
          fingerprint: { type: 'edge', geom: 'line', length: 40, centroid: [20, 20, 20] },
          cardinality: 'one',
        },
      ],
      radius: { expr: '1 mm' },
    };
    await h.ctl.edit('Add back fillet', (d) => addFeature(d, back));
    expect(h.ctl.getState().features.f4).toEqual({ state: 'ok' });

    await h.ctl.setParameter('fillet_radius', '100 mm');
    const s = h.ctl.getState();
    expect(s.features.f3).toMatchObject({ state: 'error' });
    expect(s.features.f4?.state).toBe('blocked');
    // The reported problem is the failing feature, not the one that was blocked behind it.
    expect(s.error?.featureId).toBe('f3');
  });
});

describe('modelling controller: kernel worker crash', () => {
  it('a crash while a regeneration is in flight: the kernel restarts, the model is rebuilt, and the state says so', async () => {
    const h = setup();
    await h.ctl.loadSample();
    const worker = h.live.workers.at(-1)!;
    const before = worker.sent.length;
    const pending = h.ctl.setParameter('depth', '25 mm');
    await waitFor(() => worker.sent.length > before, 'a request in flight');
    worker.crash();
    await expect(pending).resolves.toBe(true);
    await h.ctl.settled();

    expect(h.crashes).toHaveLength(1);
    expect(h.live.workers).toHaveLength(2);
    const s = h.ctl.getState();
    expect(s.status).toBe('ok');
    expect(s.error).toBeNull();
    expect(s.kernelRestarts).toBe(1);
    expect(topOf(h)).toBeCloseTo(25, 4);
  });

  it('after a crash, undo still works on the new worker', async () => {
    const h = setup();
    await h.ctl.loadSample();
    h.live.workers.at(-1)!.crash();
    await h.ctl.setParameter('depth', '26 mm');
    expect(topOf(h)).toBeCloseTo(26, 4);
    await h.ctl.undo();
    expect(topOf(h)).toBeCloseTo(20, 4);
  });
});

describe('modelling controller: a worker that stops silently', () => {
  it('is replaced after the ack limit, the edit completes on a new worker, and the state reports the restart', async () => {
    const h = setup(undefined, { ackTimeoutMs: 150, operationTimeoutMs: 5000 });
    await h.ctl.loadSample();
    h.live.workers.at(-1)!.silentDeath();
    const started = Date.now();
    await expect(h.ctl.setLengthParameter('depth', '26 mm')).resolves.toBe(true);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(h.live.workers).toHaveLength(2);
    expect(h.crashes).toHaveLength(1);
    expect(h.ctl.getState().kernelRestarts).toBe(1);
    expect(h.ctl.getState().status).toBe('ok');
    expect(topOf(h)).toBeCloseTo(26, 4);
  });
});

describe('modelling controller: tokens and disposal', () => {
  /**
   * Every token the client hands out, and every one it releases, through the client the controller uses. A token
   * is live from a run result until its release. Counting here does not read the kernel after it is disposed.
   */
  function trackTokens(h: Harness): Set<string> {
    const live = new Set<string>();
    const client = h.live.client;
    const realRun = client.run.bind(client);
    const realRelease = client.release.bind(client);
    client.run = async (op, inputs, options) => {
      const r = await realRun(op, inputs, options);
      live.add(r.shape);
      return r;
    };
    client.release = async (token) => {
      live.delete(token);
      return realRelease(token);
    };
    return live;
  }

  it('over 50 edits the kernel holds a bounded number of tokens, and dispose gives every one of them back', async () => {
    const h = setup(4);
    const live = trackTokens(h);
    await h.ctl.loadSample();
    const session = () => h.live.workers.at(-1)!.sessions[0]!;
    const counts: number[] = [];
    for (let i = 0; i < 50; i++) {
      if (i % 10 === 9) {
        await h.ctl.undo();
        await h.ctl.redo();
      } else {
        await h.ctl.setParameter('depth', `${20 + (i % 5)} mm`);
      }
      counts.push(session().stats().tokens);
    }
    // The cache holds 4 results; the viewport holds the bodies it shows. That is a steady bound, not growth.
    const early = Math.max(...counts.slice(0, 25));
    const late = Math.max(...counts.slice(25));
    expect(late).toBeLessThanOrEqual(early + 2);
    expect(Math.max(...counts)).toBeLessThan(60);
    // The kernel's own count and the tokens the client handed out agree.
    expect(counts.at(-1)).toBe(live.size);

    await h.ctl.dispose();
    expect(live.size).toBe(0);
    expect(Object.keys(h.catalog.getState().bodies)).toHaveLength(0);
  }, 120_000);

  it('dispose removes the shown bodies from the catalog and stops the worker', async () => {
    const h = setup();
    await h.ctl.loadSample();
    expect(shownMesh(h)).toBeDefined();
    await h.ctl.dispose();
    expect(shownMesh(h)).toBeUndefined();
    expect(h.live.workers.at(-1)!.terminated).toBe(true);
  });

  it('an edit that the store refuses reports an error without throwing, so the UI never has an unhandled rejection', async () => {
    const h = setup();
    await h.ctl.loadSample();
    await expect(h.ctl.edit('Broken', () => {
      throw new Error('the edit is invalid');
    })).resolves.toBe(false);
    expect(h.ctl.getState().error).toMatchObject({ source: 'edit', code: 'INTERNAL' });
  });
});

describe('modelling controller: changes made while a deferral is up', () => {
  it('an import started during a deferral waits for it, and is added to the opened document', async () => {
    const mem = new Map<string, Uint8Array>();
    const blobs: ImportBlobStore = {
      store: async (b) => {
        const key = createHash('sha256').update(b).digest('hex');
        mem.set(key, b);
        return key;
      },
      read: async (k) => mem.get(k),
    };
    const h = setup(undefined, {}, blobs);
    const step = new Uint8Array(readFileSync(new URL('../../e2e/fixtures/import/two-parts-inches.step', import.meta.url)));
    let open: () => void = () => undefined;
    h.ctl.deferChanges(new Promise<void>((resolve) => (open = resolve)));
    const early = h.ctl.addImport({ fileName: 'two-parts-inches.step', format: 'step', units: 'mm', bytes: step });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(h.ctl.getState().document.features.some((f) => f.kind === 'import')).toBe(false);
    open();
    const res = await early;
    expect(res.ok, JSON.stringify(res)).toBe(true);
    expect(h.ctl.getState().document.features.some((f) => f.kind === 'import')).toBe(true);
  }, 60_000);

  it('an edit made during a deferral waits for it, then applies to the document as it is then; a load is not held back', async () => {
    const h = setup();
    let open: () => void = () => undefined;
    h.ctl.deferChanges(new Promise<void>((resolve) => (open = resolve)));

    const early = h.ctl.edit('Rename early', (doc) => ({ ...doc, name: 'Typed early' }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    // Nothing has changed yet: the early edit waits for the deferral.
    expect(h.ctl.getState().document.name).not.toBe('Typed early');

    // The project opens: a load replaces the document while the edit still waits, and is not held back.
    const saved = { ...h.ctl.getState().document, name: 'Saved project' };
    const text = JSON.stringify(saved);
    const loaded = await h.ctl.loadProject(text);
    expect(loaded.ok).toBe(true);
    expect(h.ctl.getState().document.name).toBe('Saved project');

    open();
    expect(await early).toBe(true);
    // The early edit ran after the load, on the opened project: it is not lost, and it did not undo the load.
    expect(h.ctl.getState().document.name).toBe('Typed early');
  });

  it('a sample part click made during a deferral is loaded once the deferral ends, and is refused if the opened project is not empty', async () => {
    const h = setup();
    let open: () => void = () => undefined;
    h.ctl.deferChanges(new Promise<void>((resolve) => (open = resolve)));
    const early = h.ctl.loadSample();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.ctl.getState().document.features.length).toBe(0);
    open();
    expect(await early).toBe(true);
    expect(h.ctl.getState().document.features.length).toBeGreaterThan(0);
  });
});
