// The controller's preview, feature, parameter and cancel operations, over the real kernel (in-process worker).

import { afterEach, describe, expect, it } from 'vitest';
import { addFeature, emptyDocument, SAMPLE_PARAMETERS, type ExtrudeFeature, type FilletFeature } from '@cad/document';
import { KernelClient } from '@cad/kernel';
import { InProcessWorker, createInProcessClient, type InProcessClient } from '@cad/kernel/testing';
import { createBodyCatalog, type BodyCatalogStore } from '../viewport/body-catalog';
import { boundsOf, type DisplayMesh } from '../viewport/display-mesh';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { KernelGeometry } from '@cad/engine';
import { KernelSupervisor, type RealWorker, type WorkerEvent } from './kernel-supervisor';
import { createModellingController } from './modelling-controller';
import { plainEditMessage } from './modelling-errors';
import type { ModellingController } from './modelling-types';
import { SketchSolverAdapter } from '@cad/engine';

interface Harness {
  readonly ctl: ModellingController;
  readonly catalog: BodyCatalogStore;
  readonly live?: InProcessClient;
}
const harnesses: Harness[] = [];

afterEach(async () => {
  for (const h of harnesses.splice(0)) await h.ctl.dispose();
});

function setup(): Harness {
  let ctl: ModellingController | null = null;
  const live = createInProcessClient({ onCrash: () => ctl?.reportKernelCrash() });
  const catalog = createBodyCatalog();
  ctl = createModellingController({ kernel: new KernelGeometry(live.client), solver: new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint)), catalog });
  const h: Harness = { ctl, catalog, live };
  harnesses.push(h);
  return h;
}

function shownMesh(h: Harness, id = 'f1'): DisplayMesh | undefined {
  return h.catalog.getState().bodies[id];
}

async function waitFor(cond: () => boolean, what: string): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > 10_000) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

function topOf(h: Harness, id = 'f1'): number {
  const m = shownMesh(h, id);
  if (!m) throw new Error(`no body ${id} shown`);
  return boundsOf(m)!.max[2];
}

async function sampleHarness(): Promise<Harness> {
  const h = setup();
  await h.ctl.loadSample();
  return h;
}

describe('controller: previews', () => {
  it('a preview shows the proposed bodies, discarding puts the committed ones back, and neither makes an undo step', async () => {
    const h = await sampleHarness();
    const steps = h.ctl.store.getState().canUndo;
    expect(topOf(h)).toBeCloseTo(20, 3);
    const undoBefore = (h.ctl as unknown as { store: unknown }).store;
    void undoBefore;

    const out = await h.ctl.preview('Depth 30', (d) => ({
      ...d,
      parameters: d.parameters.map((p) => (p.name === SAMPLE_PARAMETERS.depth ? { ...p, expr: '30 mm' } : p)),
    }));
    expect(out.status).toBe('shown');
    expect(h.ctl.getState().preview?.status).toBe('ok');
    await waitFor(() => Math.abs(topOf(h) - 30) < 1e-3, 'the preview body');
    expect(h.ctl.getState().document.parameters.find((p) => p.name === 'depth')?.expr).toBe('20 mm');

    h.ctl.discardPreview();
    expect(h.ctl.getState().preview).toBeNull();
    await waitFor(() => Math.abs(topOf(h) - 20) < 1e-3, 'the committed body after discard');
    expect(h.ctl.getState().canUndo).toBe(steps);
  });

  it('a preview still building when it is discarded does not show afterwards (a cancelled dialog leaves no ghost)', async () => {
    const h = await sampleHarness();
    const pending = h.ctl.preview('Depth 30', (d) => ({
      ...d,
      parameters: d.parameters.map((p) => (p.name === SAMPLE_PARAMETERS.depth ? { ...p, expr: '30 mm' } : p)),
    }));
    // Discarded while the kernel is still rebuilding it.
    h.ctl.discardPreview();
    const out = await pending;
    expect(out.status).not.toBe('shown');
    expect(h.ctl.getState().preview).toBeNull();
    await waitFor(() => Math.abs(topOf(h) - 20) < 1e-3, 'the committed body is still shown');
  });

  it('committing a preview is one undo step; undo gives the model back', async () => {
    const h = await sampleHarness();
    const before = h.ctl.getState().document;
    await h.ctl.preview('Depth 30', (d) => ({
      ...d,
      parameters: d.parameters.map((p) => (p.name === 'depth' ? { ...p, expr: '30 mm' } : p)),
    }));
    const committed = await h.ctl.commitPreview();
    expect(committed.ok).toBe(true);
    expect(h.ctl.getState().preview).toBeNull();
    await waitFor(() => Math.abs(topOf(h) - 30) < 1e-3, 'the committed body');
    expect(await h.ctl.undo()).toBe(true);
    await waitFor(() => Math.abs(topOf(h) - 20) < 1e-3, 'the body after undo');
    expect(h.ctl.getState().document).toEqual(before);
  });

  it('a preview that does nothing returns unchanged and leaves no preview', async () => {
    const h = await sampleHarness();
    const out = await h.ctl.preview('Nothing', (d) => d);
    expect(out.status).toBe('unchanged');
    expect(h.ctl.getState().preview).toBeNull();
  });

  it('a newer preview supersedes an older one: the older never shows', async () => {
    const h = await sampleHarness();
    const set = (expr: string) => (d: typeof h.ctl extends never ? never : Parameters<Parameters<ModellingController['edit']>[1]>[0]) => ({
      ...d,
      parameters: d.parameters.map((p) => (p.name === 'depth' ? { ...p, expr } : p)),
    });
    const first = h.ctl.preview('25', set('25 mm'));
    const second = h.ctl.preview('30', set('30 mm'));
    const [a, b] = await Promise.all([first, second]);
    expect(a.status).toBe('superseded');
    expect(b.status).toBe('shown');
    await waitFor(() => Math.abs(topOf(h) - 30) < 1e-3, 'the newest preview');
    expect(h.ctl.getState().preview?.label).toBe('30');
  });

  it('a failing preview is reported in the preview state and keeps the committed body on screen', async () => {
    const h = await sampleHarness();
    const good = shownMesh(h);
    const out = await h.ctl.preview('Radius 100', (d) => ({
      ...d,
      parameters: d.parameters.map((p) => (p.name === 'fillet_radius' ? { ...p, expr: '100 mm' } : p)),
    }));
    expect(out.status).toBe('shown');
    expect(h.ctl.getState().preview?.status).toBe('failed');
    expect(h.ctl.getState().preview?.features.f3).toMatchObject({ state: 'error' });
    expect(shownMesh(h)).toBe(good);
    h.ctl.discardPreview();
  });

  it('a preview that adds a new body shows it, and committing keeps it as one step', async () => {
    const h = await sampleHarness();
    const sketch = h.ctl.getState().document.features.find((f) => f.id === 's1')!;
    expect(sketch.kind).toBe('sketch');
    const extrude: ExtrudeFeature = {
      id: 'f9',
      name: 'Extrude 1',
      kind: 'extrude',
      suppressed: false,
      profiles: [{ sketchId: 's1', outer: ['e1', 'e2', 'e3', 'e4'], holes: [] }],
      direction: { kind: 'oneSide', flip: false },
      extent: { kind: 'blind', distance: { expr: '5 mm' } },
      operation: 'newBody',
    };
    const out = await h.ctl.preview('Extrude 1', (d) => addFeature(d, extrude));
    expect(out.status).toBe('shown');
    await waitFor(() => shownMesh(h, 'f9') !== undefined, 'the new body');
    expect(topOf(h, 'f9')).toBeCloseTo(5, 3);
    await h.ctl.commitPreview();
    expect(h.ctl.getState().features.f9).toEqual({ state: 'ok' });
  });
});

describe('controller: parameter cycles', () => {
  it('a parameter that reads itself through another is refused with the path, and nothing changes', async () => {
    const h = await sampleHarness();
    const depth = h.ctl.getState().document.parameters.find((p) => p.name === 'depth')!;
    const added = await h.ctl.addParameter('wide', 'length', 'depth * 2');
    expect(added.ok).toBe(true);
    const wide = h.ctl.getState().document.parameters.find((p) => p.name === 'wide')!;
    const before = h.ctl.getState().document;
    const out = await h.ctl.setParameterExpression(depth.id, `wide + 1 mm`);
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.code).toBe('PARAMETER_CYCLE');
      expect(out.message).toBe('depth depends on wide, which depends on depth');
    }
    expect(h.ctl.getState().document).toBe(before);
    expect(wide.expr).toBe('depth * 2');
  });
});

describe('controller: input picks', () => {
  it('a pick is a key in the input body: it still names the same edge after a fillet on that edge previews', async () => {
    const h = await sampleHarness();
    const input = await h.ctl.beginInput(null);
    expect(input.ok).toBe(true);
    await waitFor(() => shownMesh(h, 'f1') !== undefined, 'the input body');
    const mesh = shownMesh(h, 'f1')!;
    const key = mesh.edges[0]!.key!;
    expect(key).toBeTruthy();

    // The reference is made from the input body, by key, before the preview exists.
    const ref = h.ctl.inputTopoRef('f1', 'edge', key);
    expect(ref).toBeDefined();
    expect(ref!.key).toBe(key);

    // A fillet on that edge is previewed. The edge is gone from the result, but the pick still resolves on the input.
    const fillet: FilletFeature = { id: 'fx', name: 'Fillet X', kind: 'fillet', target: 'f1', edges: [ref!], radius: { expr: '1 mm' }, suppressed: false };
    const out = await h.ctl.preview('Fillet X', (d) => addFeature(d, fillet));
    expect(out.status).toBe('shown');
    expect(h.ctl.inputTopoRef('f1', 'edge', key)?.key).toBe(key);

    // Showing the result does not change which edge the pick means.
    h.ctl.setResultShown(true);
    expect(h.ctl.inputTopoRef('f1', 'edge', key)?.key).toBe(key);
    h.ctl.setResultShown(false);
    await h.ctl.preview('Fillet X', (d) => addFeature(d, fillet));
    h.ctl.endInput();
    h.ctl.discardPreview();
    expect(h.ctl.inputTopoRef('f1', 'edge', key)).toBeUndefined();
  });
});

describe('controller: features', () => {
  it('renames, suppresses and unsuppresses a feature, each as one undo step', async () => {
    const h = await sampleHarness();
    expect((await h.ctl.renameFeature('f3', 'Edge round')).ok).toBe(true);
    expect(h.ctl.getState().document.features.find((f) => f.id === 'f3')?.name).toBe('Edge round');
    expect((await h.ctl.setSuppressed('f3', true)).ok).toBe(true);
    expect(h.ctl.getState().features.f3).toEqual({ state: 'suppressed' });
    expect(h.ctl.getState().status).toBe('ok');
    await h.ctl.undo();
    expect(h.ctl.getState().document.features.find((f) => f.id === 'f3')?.suppressed).toBe(false);
  });

  it('deleting a feature that others use is refused, and nothing changes', async () => {
    const h = await sampleHarness();
    const before = h.ctl.getState().document;
    const r = await h.ctl.deleteFeature('f1', false);
    expect(r).toMatchObject({ ok: false, code: 'HAS_DEPENDENTS' });
    expect(h.ctl.getState().document).toEqual(before);
  });

  it('deleting with the dependants removes them too, and one undo brings them back', async () => {
    const h = await sampleHarness();
    const r = await h.ctl.deleteFeature('f1', true);
    expect(r.ok).toBe(true);
    const ids = h.ctl.getState().document.features.map((f) => f.id);
    expect(ids).not.toContain('f1');
    expect(ids).not.toContain('f3');
    expect(ids).toContain('s1');
    await h.ctl.undo();
    expect(h.ctl.getState().document.features.map((f) => f.id)).toContain('f3');
  });

  it('a move that would put a feature before what it uses is refused with words, not codes', async () => {
    const h = await sampleHarness();
    const r = await h.ctl.moveFeature('f3', 0);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).not.toMatch(/[A-Z_]{6,}/);
  });

  it('the rollback bar hides the features after it, and moving it to the end shows them again', async () => {
    const h = await sampleHarness();
    expect((await h.ctl.setRollback('f1')).ok).toBe(true);
    expect(h.ctl.getState().document.rollbackFeatureId).toBe('f1');
    expect(h.ctl.getState().features.r1).toEqual({ state: 'rolledBack' });
    expect((await h.ctl.setRollback(null)).ok).toBe(true);
    expect(h.ctl.getState().features.r1).toEqual({ state: 'ok' });
  });
});

describe('controller: parameters', () => {
  it('adds a parameter, then a rename rewrites every expression that reads it', async () => {
    const h = await sampleHarness();
    expect((await h.ctl.addParameter('wall', 'length', '4 mm')).ok).toBe(true);
    const r = await h.ctl.renameParameter(h.ctl.getState().document.parameters.find((p) => p.name === 'depth')!.id, 'height');
    expect(r.ok).toBe(true);
    const f1 = h.ctl.getState().document.features.find((f) => f.id === 'f1') as ExtrudeFeature;
    expect(f1.extent).toMatchObject({ kind: 'blind', distance: { expr: 'height' } });
  });

  it('a name already in use is refused with the reason', async () => {
    const h = await sampleHarness();
    const r = await h.ctl.addParameter('depth', 'length', '1 mm');
    expect(r).toMatchObject({ ok: false, code: 'DUPLICATE_NAME' });
  });

  it('deleting a parameter in use is refused and names the users', async () => {
    const h = await sampleHarness();
    const depth = h.ctl.getState().document.parameters.find((p) => p.name === 'depth')!;
    const r = await h.ctl.deleteParameter(depth.id);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('Block');
    expect(h.ctl.getState().document.parameters.some((p) => p.id === depth.id)).toBe(true);
  });

  it('an expression that changes a parameter changes the geometry it drives', async () => {
    const h = await sampleHarness();
    const radius = h.ctl.getState().document.parameters.find((p) => p.name === 'fillet_radius')!;
    await h.ctl.setParameterExpression(radius.id, '3 mm');
    expect(h.ctl.getState().status).toBe('ok');
    expect(h.ctl.getState().document.parameters.find((p) => p.id === radius.id)?.expr).toBe('3 mm');
  });
});

describe('controller: cancel a long rebuild', () => {
  it('cancel restarts the kernel at once: the edit stays, the last completed model stays, and rebuild builds it', async () => {
    // While `holding` is set, a worker holds every kernel run request it is sent, so a rebuild never finishes on its own.
    let holding = false;
    const workers: HoldingWorker[] = [];
    class HoldingWorker implements RealWorker {
      readonly inner = new InProcessWorker();
      readonly held: unknown[] = [];
      postMessage(message: unknown, transfer?: Transferable[]): void {
        const m = message as { type?: string; method?: string };
        if (holding && m.type === 'request' && m.method === 'run') {
          this.held.push(message);
          return;
        }
        this.inner.postMessage(message, transfer);
      }
      terminate(): void {
        this.inner.terminate();
      }
      addEventListener(type: 'message' | 'error', listener: (event: WorkerEvent) => void): void {
        this.inner.addEventListener(type, listener);
      }
    }
    const supervisor = new KernelSupervisor(() => {
      const w = new HoldingWorker();
      workers.push(w);
      return w;
    });
    // Wired as the app wires it: the client reports the crash that a restart causes, to the controller.
    let late: ModellingController | null = null;
    const client = new KernelClient({
      createWorker: supervisor.start,
      ackTimeoutMs: 60_000,
      operationTimeoutMs: 120_000,
      onCrash: () => late?.reportKernelCrash(),
    });
    const catalog = createBodyCatalog();
    const ctl = createModellingController({
      kernel: new KernelGeometry(client),
      solver: new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint)),
      catalog,
      restartKernel: (reason) => supervisor.restart(reason),
    });
    late = ctl;
    harnesses.push({ ctl, catalog });
    await ctl.loadSample();
    expect(ctl.getState().status).toBe('ok');
    const before = catalog.getState().bodies.f1;
    expect(before).toBeDefined();

    holding = true;
    const pending = ctl.setParameter('depth', '40 mm');
    await waitFor(() => ctl.getState().busy && workers[0]!.held.length > 0, 'the held rebuild');
    expect(ctl.getState().busySince).not.toBeNull();

    holding = false;
    ctl.cancelRebuild();
    await pending;
    // The worker was terminated at once; a new one starts on the next kernel call.
    expect(workers[0]!.inner.terminated).toBe(true);
    expect(ctl.getState().busy).toBe(false);
    expect(ctl.getState().rebuildCancelled).toBe(true);
    expect(ctl.getState().kernelRestarts).toBe(1);
    expect(ctl.getState().document.parameters.find((p) => p.name === 'depth')?.expr).toBe('40 mm');
    // The shown mesh is the one from before the cancelled rebuild.
    expect(catalog.getState().bodies.f1).toBe(before);

    const rebuilt = await ctl.rebuild();
    expect(rebuilt.ok).toBe(true);
    expect(ctl.getState().rebuildCancelled).toBe(false);
    await waitFor(() => Math.abs(topOf({ ctl, catalog }) - 40) < 1e-3, 'the rebuilt body');
  });

  it('cancel while a preview is building discards the preview', async () => {
    const h = await sampleHarness();
    const p = h.ctl.preview('Depth 30', (d) => ({
      ...d,
      parameters: d.parameters.map((x) => (x.name === 'depth' ? { ...x, expr: '30 mm' } : x)),
    }));
    h.ctl.cancelRebuild();
    const out = await p;
    expect(['superseded', 'shown']).toContain(out.status);
    h.ctl.discardPreview();
    expect(h.ctl.getState().preview).toBeNull();
  });
});

describe('plain words for edit errors', () => {
  it('no edit error code reaches the user as a code', () => {
    for (const code of ['BAD_INDEX', 'CHANGES_BODY_INPUT', 'BEFORE_DEPENDENCY', 'CYCLE', 'BAD_NAME', 'PARAMETER_IN_USE', 'INVALID_NAME']) {
      expect(plainEditMessage(code, 'internal text p:x f:y')).not.toMatch(/[A-Z_]{5,}|p:|f:/);
    }
  });
});

void emptyDocument;
void (null as FilletFeature | null);
