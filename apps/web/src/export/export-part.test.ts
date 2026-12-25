// The export of the built part over the real kernel (in-process worker): STL and STEP files read back from their bytes,
// the sample and a two-body model, a size change exported at once, a failed feature, cancel, and repeated exports.
import { afterEach, describe, expect, it } from 'vitest';
import { addFeature, SAMPLE_PARAMETERS, type ExtrudeFeature } from '@cad/document';
import { PRODUCT_NAME } from '@cad/config';
import { closedAndOriented, modelText, objectsOf, readZip, signedVolume } from '@cad/engine/files/testing';
import { writeThreeMf } from '@cad/engine/files/writers';
import { KernelGeometry } from '@cad/engine';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { createInProcessClient, type InProcessClient } from '@cad/kernel/testing';
import { createBodyCatalog } from '../viewport/body-catalog';
import { createModellingController } from '../modelling/modelling-controller';
import type { ModellingController } from '../modelling/modelling-types';
import { SketchSolverAdapter } from '@cad/engine';
import {
  ExportError,
  exportFileName,
  exportPart,
  readBuiltModel,
  stlDeflection,
  type ExportChoice,
  type ExportInput,
} from './export-part';

type V3 = [number, number, number];

/** A binary STL read from its bytes, without any help from the code under test. */
function readStl(bytes: Uint8Array): { triangles: number; volume: number; min: V3; max: V3; badEdges: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = view.getUint32(80, true);
  expect(bytes.byteLength).toBe(84 + 50 * n);
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  let volume = 0;
  const uses = new Map<string, number>();
  const key = (p: V3) => p.map((c) => Math.round(c * 1e4)).join(',');
  for (let t = 0; t < n; t++) {
    const base = 84 + t * 50 + 12;
    const p = [0, 1, 2].map((v): V3 => {
      const o = base + v * 12;
      return [view.getFloat32(o, true), view.getFloat32(o + 4, true), view.getFloat32(o + 8, true)];
    });
    for (const q of p) for (let c = 0; c < 3; c++) {
      min[c] = Math.min(min[c]!, q[c]!);
      max[c] = Math.max(max[c]!, q[c]!);
    }
    const [a, b, c] = p as [V3, V3, V3];
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    const ks = p.map(key);
    for (let e = 0; e < 3; e++) {
      const k1 = ks[e]!;
      const k2 = ks[(e + 1) % 3]!;
      const edge = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
      uses.set(edge, (uses.get(edge) ?? 0) + 1);
    }
  }
  return { triangles: n, volume, min, max, badEdges: [...uses.values()].filter((u) => u !== 2).length };
}

interface Harness {
  readonly ctl: ModellingController;
  readonly live: InProcessClient;
}
const harnesses: Harness[] = [];

afterEach(async () => {
  for (const h of harnesses.splice(0)) await h.ctl.dispose();
});

function harness(): Harness {
  let ctl: ModellingController | null = null;
  const live = createInProcessClient({ onCrash: () => ctl?.reportKernelCrash() });
  ctl = createModellingController({
    kernel: new KernelGeometry(live.client),
    solver: new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint)),
    catalog: createBodyCatalog(),
  });
  const h = { ctl, live };
  harnesses.push(h);
  return h;
}

async function sample(): Promise<Harness> {
  const h = harness();
  await h.ctl.loadSample();
  return h;
}

/** The input the dialog builds: the model after it has settled, the project name, and the hidden bodies. */
async function inputOf(h: Harness, hidden: string[] = []): Promise<ExportInput> {
  return { model: await readBuiltModel(h.ctl), projectName: h.ctl.getState().document.name, hiddenBodies: hidden };
}

const STL_NORMAL: ExportChoice = { format: 'stl', quality: 'normal', part: { kind: 'visible' } };

describe('file names', () => {
  it('take the project name with the format extension', () => {
    expect(exportFileName('Block with hole', 'stl')).toBe('Block with hole.stl');
    expect(exportFileName('Block with hole', 'step')).toBe('Block with hole.step');
  });

  it('are safe on macOS and Windows: unsafe characters, reserved device names, leading dots and blank names', () => {
    expect(exportFileName('Bracket: v2/final?', 'stl')).toBe('Bracket- v2-final-.stl');
    expect(exportFileName('CON', 'stl')).toBe('_CON.stl');
    expect(exportFileName('lpt1', 'step')).toBe('_lpt1.step');
    expect(exportFileName('...hidden', 'stl')).toBe('hidden.stl');
    expect(exportFileName('   ', 'stl')).toBe('Untitled part.stl');
    expect(exportFileName('a'.repeat(300), 'stl').length).toBe(100 + '.stl'.length);
  });
});

describe('deflection scales with the part and stays within the limits', () => {
  const box = (x: number, y: number, z: number) => [{ min: [0, 0, 0] as V3, max: [x, y, z] as V3 }];

  it('follows the size: the same quality on a part twice as big gives twice the deflection', () => {
    const small = stlDeflection('normal', box(40, 20, 20));
    const big = stlDeflection('normal', box(80, 40, 40));
    expect(big / small).toBeCloseTo(2, 6);
    expect(small).toBeCloseTo(Math.hypot(40, 20, 20) * 0.001, 9);
  });

  it('orders the qualities: Draft is coarser than Normal, and Normal coarser than Fine', () => {
    const b = box(40, 20, 20);
    expect(stlDeflection('draft', b)).toBeGreaterThan(stlDeflection('normal', b));
    expect(stlDeflection('normal', b)).toBeGreaterThan(stlDeflection('fine', b));
  });

  it('is never finer than 1 µm and never coarser than 1 mm', () => {
    expect(stlDeflection('fine', box(0.5, 0.5, 0.5))).toBe(0.001);
    expect(stlDeflection('draft', box(4000, 2000, 2000))).toBe(1);
  });
});

describe('the sample part', () => {
  it('exports STL with its closed surface, its bounds and its volume (Fine within 0.5%)', async () => {
    const h = await sample();
    const input = await inputOf(h);
    const body = input.model.bodies[0]!;
    const props = await h.live.client.properties(body.token);
    const file = await exportPart(input, { ...STL_NORMAL, quality: 'fine' });
    expect(file.name).toBe('Block with hole.stl');
    expect(file.type).toBe('model/stl');
    const r = readStl(file.bytes);
    expect(r.badEdges).toBe(0);
    for (let i = 0; i < 3; i++) {
      expect(r.min[i]).toBeCloseTo(body.bounds.min[i]!, 4);
      expect(r.max[i]).toBeCloseTo(body.bounds.max[i]!, 4);
    }
    expect(Math.abs(r.volume - props.volume) / props.volume).toBeLessThan(0.005);
  });

  it('Fine writes more triangles than Normal, and Normal more than Draft', async () => {
    const h = await sample();
    const input = await inputOf(h);
    const counts = await Promise.all(
      (['draft', 'normal', 'fine'] as const).map(async (q) => readStl((await exportPart(input, { ...STL_NORMAL, quality: q })).bytes).triangles),
    );
    expect(counts[2]).toBeGreaterThan(counts[1]!);
    expect(counts[1]).toBeGreaterThan(counts[0]!);
  });

  it('exports STEP in millimetres, named after the project, that reads back with the same volume', async () => {
    const h = await sample();
    const input = await inputOf(h);
    const body = input.model.bodies[0]!;
    const props = await h.live.client.properties(body.token);
    const file = await exportPart(input, { format: 'step', quality: 'normal', part: { kind: 'visible' } });
    expect(file.name).toBe('Block with hole.step');
    expect(file.type).toBe('application/step');
    const text = new TextDecoder().decode(file.bytes);
    expect(text.startsWith('ISO-10303-21')).toBe(true);
    expect(text).toContain('SI_UNIT(.MILLI.,.METRE.)');
    expect(text).toContain("PRODUCT('Block with hole'");
    const back = await h.live.client.importStep(text);
    const again = await h.live.client.properties(back);
    expect(Math.abs(again.volume - props.volume) / props.volume).toBeLessThan(1e-6);
    await h.live.client.release(back);
  });
});

describe('a size change exported at once', () => {
  it('the file has the new size: the export waits for the rebuild and reads the model after it', async () => {
    const h = await sample();
    // Not awaited: the user changes the width and clicks Export before the rebuild has finished.
    const change = h.ctl.setParameter(SAMPLE_PARAMETERS.width, '60 mm');
    const file = await exportPart(await inputOf(h), { ...STL_NORMAL, quality: 'fine' });
    expect(await change).toBe(true);
    const r = readStl(file.bytes);
    expect(r.max[0]).toBeCloseTo(60, 4);
    expect(r.badEdges).toBe(0);
  });
});

describe('a failed feature', () => {
  it('is not exported unless the user allows the last good shape; then that shape is exported', async () => {
    const h = await sample();
    const before = await inputOf(h);
    const firstBounds = before.model.bodies[0]!.bounds;
    expect(await h.ctl.setParameter(SAMPLE_PARAMETERS.filletRadius, '100 mm')).toBe(true);
    const input = await inputOf(h);
    expect(input.model.status).toBe('failed');
    expect(input.model.failure?.featureName).toBe('Fillet');
    expect(input.model.failure?.likelyCause).toBeTruthy();

    let refused: unknown;
    try {
      await exportPart(input, STL_NORMAL);
    } catch (e) {
      refused = e;
    }
    expect(refused).toBeInstanceOf(ExportError);
    expect((refused as ExportError).code).toBe('FEATURE_FAILED');
    expect((refused as ExportError).feature).toBe('Fillet');
    expect((refused as ExportError).message).toContain('Fillet failed');

    const file = await exportPart(input, STL_NORMAL, { allowLastGood: true });
    const r = readStl(file.bytes);
    expect(r.badEdges).toBe(0);
    for (let i = 0; i < 3; i++) expect(r.max[i]).toBeCloseTo(firstBounds.max[i]!, 4);
  });
});

describe('nothing to export, and the other refusals', () => {
  it('an empty model says there is nothing to export yet', async () => {
    const h = harness();
    const input: ExportInput = { model: await readBuiltModel(h.ctl), projectName: 'Empty', hiddenBodies: [] };
    let caught: unknown;
    try {
      await exportPart(input, { format: 'step', quality: 'normal', part: { kind: 'visible' } });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(ExportError);
    expect((caught as ExportError).code).toBe('NOTHING_TO_EXPORT');
    expect((caught as ExportError).message).toContain('nothing to export yet');
  });

  it('all parts hidden is NO_VISIBLE_PART; a hidden part chosen by name still exports', async () => {
    const h = await sample();
    const hidden = await inputOf(h, ['f1']);
    await expect(exportPart(hidden, STL_NORMAL)).rejects.toMatchObject({ code: 'NO_VISIBLE_PART' });
    const chosen = await exportPart(hidden, { ...STL_NORMAL, part: { kind: 'body', bodyId: 'f1' } });
    expect(readStl(chosen.bytes).badEdges).toBe(0);
  });

  it('a part that is not in the model is PART_NOT_FOUND', async () => {
    const h = await sample();
    await expect(exportPart(await inputOf(h), { ...STL_NORMAL, part: { kind: 'body', bodyId: 'nope' } })).rejects.toMatchObject({
      code: 'PART_NOT_FOUND',
    });
  });

  it('a body from a kernel session that has ended is STALE_MODEL, not a crash', async () => {
    const h = await sample();
    const input = await inputOf(h);
    const stale: ExportInput = { ...input, model: { ...input.model, bodies: input.model.bodies.map((b) => ({ ...b, sessionId: 'gone' })) } };
    await expect(exportPart(stale, STL_NORMAL)).rejects.toMatchObject({ code: 'STALE_MODEL' });
  });

  it('a cancelled export is CANCELLED and writes nothing', async () => {
    const h = await sample();
    const input = await inputOf(h);
    const already = new AbortController();
    already.abort();
    await expect(exportPart(input, STL_NORMAL, { signal: already.signal })).rejects.toMatchObject({ code: 'CANCELLED' });
    const queued = new AbortController();
    const pending = exportPart(input, STL_NORMAL, { signal: queued.signal });
    queued.abort();
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
  });
});

describe('two bodies', () => {
  it('STL keeps both bodies (their volumes add up), and STEP names each one under the project', async () => {
    const h = await sample();
    const sketch = h.ctl.getState().document.features.find((f) => f.id === 's1')!;
    expect(sketch.kind).toBe('sketch');
    const extrude: ExtrudeFeature = {
      id: 'f9',
      name: 'Pad',
      kind: 'extrude',
      suppressed: false,
      profiles: [{ sketchId: 's1', outer: ['e1', 'e2', 'e3', 'e4'], holes: [] }],
      direction: { kind: 'oneSide', flip: false },
      extent: { kind: 'blind', distance: { expr: '5 mm' } },
      operation: 'newBody',
    };
    expect(await h.ctl.edit('Pad', (d) => addFeature(d, extrude))).toBe(true);
    const input = await inputOf(h);
    expect(input.model.bodies.map((b) => b.name).sort()).toEqual(['Block', 'Pad']);
    const volumes = await Promise.all(input.model.bodies.map(async (b) => (await h.live.client.properties(b.token)).volume));
    const file = await exportPart(input, { ...STL_NORMAL, quality: 'fine' });
    const r = readStl(file.bytes);
    expect(Math.abs(r.volume - (volumes[0]! + volumes[1]!)) / (volumes[0]! + volumes[1]!)).toBeLessThan(0.005);

    const step = new TextDecoder().decode((await exportPart(input, { format: 'step', quality: 'normal', part: { kind: 'visible' } })).bytes);
    expect(step).toContain("PRODUCT('Block with hole'");
    expect(step).toContain("PRODUCT('Block'");
    expect(step).toContain("PRODUCT('Pad'");
    const back = await h.live.client.importStep(step);
    const p = await h.live.client.properties(back);
    expect(p.volume).toBeGreaterThan(0);
    await h.live.client.release(back);
  });
});

describe('repeated exports', () => {
  it('ten STL and STEP exports leave the kernel with the same tokens and live handles', async () => {
    const h = await sample();
    const input = await inputOf(h);
    const step: ExportChoice = { format: 'step', quality: 'normal', part: { kind: 'visible' } };
    await exportPart(input, STL_NORMAL);
    await exportPart(input, step);
    const base = await h.live.client.stats();
    for (let i = 0; i < 10; i++) {
      await exportPart(input, STL_NORMAL);
      await exportPart(input, step);
    }
    expect(await h.live.client.stats()).toEqual(base);
  });
});

describe('3MF export over the real kernel', () => {
  const THREE_MF: ExportChoice = { format: '3mf', quality: 'fine', part: { kind: 'visible' } };
  /** The writer itself stands in for the worker: the same code, in this thread. */
  const inThread = { threeMfRunner: (request: Parameters<typeof writeThreeMf>[0]) => writeThreeMf(request) };

  it('the sample is one closed, oriented object named after the body, in a package that reads back, with its volume (Fine within 0.05%)', async () => {
    const h = await sample();
    const input = await inputOf(h);
    const body = input.model.bodies[0]!;
    const props = await h.live.client.properties(body.token);
    const file = await exportPart(input, THREE_MF, inThread);
    expect(file.name).toBe('Block with hole.3mf');
    expect(file.type).toBe('model/3mf');
    const files = readZip(file.bytes);
    expect(files.every((f) => f.crcOk)).toBe(true);
    const objects = objectsOf(modelText(files));
    expect(objects.map((o) => o.name)).toEqual([body.name]);
    expect(closedAndOriented(objects[0]!.mesh)).toBe(true);
    expect(Math.abs(signedVolume(objects[0]!.mesh) - props.volume) / props.volume).toBeLessThan(0.0005);
    const xml = modelText(files);
    expect(xml).toContain(`<metadata name="Application">${PRODUCT_NAME}</metadata>`);
    expect(xml).toContain('unit="millimeter"');
  });

  it('each quality keeps its own tolerance: Normal within 0.1%, Draft within 0.5% of the exact volume (measured: 0.026% and 0.099%)', async () => {
    const h = await sample();
    const input = await inputOf(h);
    const props = await h.live.client.properties(input.model.bodies[0]!.token);
    for (const [quality, limit] of [
      ['normal', 0.001],
      ['draft', 0.005],
    ] as const) {
      const file = await exportPart(input, { ...THREE_MF, quality }, inThread);
      const mesh = objectsOf(modelText(readZip(file.bytes)))[0]!.mesh;
      expect(closedAndOriented(mesh)).toBe(true);
      expect(Math.abs(signedVolume(mesh) - props.volume) / props.volume).toBeLessThan(limit);
    }
  });

  it('two bodies are two named objects, each with its own volume and its own place in the model', async () => {
    const h = await sample();
    const sketch = h.ctl.getState().document.features.find((f) => f.id === 's1')!;
    expect(sketch.kind).toBe('sketch');
    const extrude: ExtrudeFeature = {
      id: 'f9',
      name: 'Bolt & "nut" <é> 🔩',
      kind: 'extrude',
      suppressed: false,
      profiles: [{ sketchId: 's1', outer: ['e1', 'e2', 'e3', 'e4'], holes: [] }],
      direction: { kind: 'oneSide', flip: false },
      extent: { kind: 'blind', distance: { expr: '5 mm' } },
      operation: 'newBody',
    };
    expect(await h.ctl.edit('Pad', (d) => addFeature(d, extrude))).toBe(true);
    const input = await inputOf(h);
    const byName = new Map(input.model.bodies.map((b) => [b.name, b]));
    const file = await exportPart(input, THREE_MF, inThread);
    const objects = objectsOf(modelText(readZip(file.bytes)));
    expect(objects.map((o) => o.name).sort()).toEqual(['Block', 'Bolt & "nut" <é> 🔩'].sort());
    for (const o of objects) {
      const body = byName.get(o.name)!;
      const props = await h.live.client.properties(body.token);
      expect(closedAndOriented(o.mesh)).toBe(true);
      expect(Math.abs(signedVolume(o.mesh) - props.volume) / props.volume).toBeLessThan(0.0005);
      const p = o.mesh.positions;
      for (let i = 0; i < 3; i++) {
        let lo = Infinity;
        let hi = -Infinity;
        for (let v = i; v < p.length; v += 3) {
          lo = Math.min(lo, p[v]!);
          hi = Math.max(hi, p[v]!);
        }
        expect(lo).toBeCloseTo(body.bounds.min[i]!, 3);
        expect(hi).toBeCloseTo(body.bounds.max[i]!, 3);
      }
    }
  });

  it('a cancelled 3MF export is CANCELLED and writes nothing', async () => {
    const h = await sample();
    const input = await inputOf(h);
    const controller = new AbortController();
    controller.abort();
    await expect(exportPart(input, THREE_MF, { ...inThread, signal: controller.signal })).rejects.toMatchObject({ code: 'CANCELLED' });
  });
});
