// GLB and OBJ export over the real kernel (P7-05): the sample and a two-body model are exported, each file is read back, and
// its triangles, size and volume are compared with the kernel's own numbers for the same bodies.
import { afterEach, describe, expect, it } from 'vitest';
import { addFeature, type ExtrudeFeature } from '@cad/document';
import { PRODUCT_NAME } from '@cad/config';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { createInProcessClient, type InProcessClient } from '@cad/kernel/testing';
import { KernelGeometry } from '../modelling/kernel-adapter';
import { createBodyCatalog } from '../viewport/body-catalog';
import { createModellingController, type ModellingController } from '../modelling/modelling-controller';
import { SketchSolverAdapter } from '../modelling/sketch-solver-adapter';
import { exportFileName, exportPart, readBuiltModel, type ExportChoice, type ExportInput } from './export-part';
import { MeshFormatCancelled } from './mesh-formats/run-mesh-format';
import { readGlb } from './mesh-formats/glb';
import { readObj } from './mesh-formats/obj';
import { signedVolume, boundsOf } from './mesh-formats/mesh';
import { writeMeshFormat } from './mesh-formats/mesh-formats.worker';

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

async function inputOf(h: Harness, hidden: string[] = []): Promise<ExportInput> {
  return { model: await readBuiltModel(h.ctl), projectName: h.ctl.getState().document.name, hiddenBodies: hidden };
}

/** The writers run here, in this thread, in place of the worker. */
const inThread = { meshFormatRunner: (request: Parameters<typeof writeMeshFormat>[0]) => Promise.resolve(writeMeshFormat(request)) };

/** The number of triangles in a binary STL, read from its header. */
const stlTriangles = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true);

describe('GLB export over the real kernel', () => {
  const GLB: ExportChoice = { format: 'glb', quality: 'normal', part: { kind: 'visible' } };

  it('the sample reads back as one named part: its volume is the kernel volume (within 0.1% at Normal), in metres', async () => {
    const h = await sample();
    const input = await inputOf(h);
    const body = input.model.bodies[0]!;
    const props = await h.live.client.properties(body.token);
    const file = await exportPart(input, GLB, inThread);
    expect(file.name).toBe(exportFileName(h.ctl.getState().document.name, 'glb'));
    expect(file.type).toBe('model/gltf-binary');
    const read = readGlb(file.bytes);
    expect(read.generator).toBe(PRODUCT_NAME);
    expect(read.parts.map((p) => p.name)).toEqual([body.name]);
    const p = read.parts[0]!;
    // Metres: the volume in mm3 is the metre volume times 1e9.
    const volumeMm3 = signedVolume(p.positions, p.indices) * 1e9;
    expect(Math.abs(volumeMm3 - props.volume) / props.volume).toBeLessThan(0.001);
  });

  it('the triangles are the kernel triangles at the same quality, and the STL file has the same count', async () => {
    const h = await sample();
    const input = await inputOf(h);
    // The viewport meshes the body at its own deflection first; the export must not reuse that mesh.
    await h.live.client.tessellate(input.model.bodies[0]!.token, 0.05, 0.25);
    const stl = await exportPart(input, { format: 'stl', quality: 'normal', part: { kind: 'visible' } });
    const glb = readGlb((await exportPart(input, GLB, inThread)).bytes);
    expect(glb.parts[0]!.indices.length / 3).toBe(stlTriangles(stl.bytes));
  });

  it('the size is the body box, in mm, read back in metres, Y up: X is X, the model Z is Y and the model Y is -Z', async () => {
    const h = await sample();
    const input = await inputOf(h);
    const body = input.model.bodies[0]!;
    const p = readGlb((await exportPart(input, GLB, inThread)).bytes).parts[0]!;
    const box = boundsOf(p.positions);
    // The file's box, converted back to mm, against the kernel's body box in the model's frame.
    const mmX = [box.min[0]! * 1000, box.max[0]! * 1000];
    const mmY = [-box.max[2]! * 1000, -box.min[2]! * 1000];
    const mmZ = [box.min[1]! * 1000, box.max[1]! * 1000];
    expect(mmX[0]).toBeCloseTo(body.bounds.min[0]!, 2);
    expect(mmX[1]).toBeCloseTo(body.bounds.max[0]!, 2);
    expect(mmY[0]).toBeCloseTo(body.bounds.min[1]!, 2);
    expect(mmY[1]).toBeCloseTo(body.bounds.max[1]!, 2);
    expect(mmZ[0]).toBeCloseTo(body.bounds.min[2]!, 2);
    expect(mmZ[1]).toBeCloseTo(body.bounds.max[2]!, 2);
  });

  it('two bodies with names that need care (&, quotes, accents, an emoji) keep their names exactly', async () => {
    const h = await twoBodies();
    const input = await inputOf(h);
    const byName = new Map(input.model.bodies.map((b) => [b.name, b]));
    const read = readGlb((await exportPart(input, GLB, inThread)).bytes);
    expect(read.parts.map((p) => p.name).sort()).toEqual([...byName.keys()].sort());
    for (const p of read.parts) {
      const body = byName.get(p.name)!;
      const props = await h.live.client.properties(body.token);
      expect(Math.abs(signedVolume(p.positions, p.indices) * 1e9 - props.volume) / props.volume).toBeLessThan(0.001);
    }
  });

  it('a hidden body is not in the file', async () => {
    const h = await twoBodies();
    const input = await inputOf(h, [(await inputOf(h)).model.bodies.find((b) => b.name === 'Block')!.bodyId]);
    const read = readGlb((await exportPart(input, GLB, inThread)).bytes);
    expect(read.parts.map((p) => p.name)).not.toContain('Block');
    expect(read.parts.length).toBe(1);
  });

  it('a cancel before the file is written writes nothing; a runner that reports cancel gives a CANCELLED error', async () => {
    const h = await sample();
    const input = await inputOf(h);
    const controller = new AbortController();
    controller.abort();
    await expect(exportPart(input, GLB, { ...inThread, signal: controller.signal })).rejects.toMatchObject({ code: 'CANCELLED' });
    await expect(
      exportPart(input, GLB, { meshFormatRunner: () => Promise.reject(new MeshFormatCancelled()) }),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('repeated exports keep the kernel handle count where it was', async () => {
    const h = await sample();
    const input = await inputOf(h);
    await exportPart(input, GLB, inThread);
    const before = await h.live.client.stats();
    for (let i = 0; i < 5; i++) await exportPart(input, GLB, inThread);
    expect((await h.live.client.stats()).liveHandles).toBe(before.liveHandles);
  });
});

describe('OBJ export over the real kernel', () => {
  const OBJ: ExportChoice = { format: 'obj', quality: 'normal', part: { kind: 'visible' } };

  it('the sample reads back as one named object in millimetres: its volume and size are the kernel numbers', async () => {
    const h = await sample();
    const input = await inputOf(h);
    const body = input.model.bodies[0]!;
    const props = await h.live.client.properties(body.token);
    const file = await exportPart(input, OBJ, inThread);
    expect(file.name).toBe(exportFileName(h.ctl.getState().document.name, 'obj'));
    expect(file.type).toBe('model/obj');
    const read = readObj(file.bytes);
    expect(read.unitNote).toContain('millimetres');
    expect(read.parts.map((p) => p.name)).toEqual([body.name]);
    const p = read.parts[0]!;
    expect(Math.abs(signedVolume(p.positions, p.indices) - props.volume) / props.volume).toBeLessThan(0.001);
    const box = boundsOf(p.positions);
    for (let k = 0; k < 3; k++) {
      expect(box.min[k]).toBeCloseTo(body.bounds.min[k]!, 2);
      expect(box.max[k]).toBeCloseTo(body.bounds.max[k]!, 2);
    }
  });

  it('the triangles match the kernel and the STL file', async () => {
    const h = await sample();
    const input = await inputOf(h);
    const stl = await exportPart(input, { format: 'stl', quality: 'normal', part: { kind: 'visible' } });
    const obj = readObj((await exportPart(input, OBJ, inThread)).bytes);
    expect(obj.parts[0]!.indices.length / 3).toBe(stlTriangles(stl.bytes));
  });

  it('two bodies are two objects with their names and their own volumes', async () => {
    const h = await twoBodies();
    const input = await inputOf(h);
    const byName = new Map(input.model.bodies.map((b) => [b.name, b]));
    const read = readObj((await exportPart(input, OBJ, inThread)).bytes);
    expect(read.parts.map((p) => p.name).sort()).toEqual([...byName.keys()].sort());
    for (const p of read.parts) {
      const props = await h.live.client.properties(byName.get(p.name)!.token);
      expect(Math.abs(signedVolume(p.positions, p.indices) - props.volume) / props.volume).toBeLessThan(0.001);
    }
  });

  it('the file says in its header that the numbers are millimetres, Z up', async () => {
    const h = await sample();
    const text = new TextDecoder().decode((await exportPart(await inputOf(h), { ...OBJ, quality: 'draft' }, inThread)).bytes);
    expect(text).toMatch(/^# Sketch Studio 3D export: Wavefront OBJ\n/);
    expect(text).toContain('Units: millimetres');
    expect(text).toContain('Up axis: Z');
  });
});

/** A model of two bodies: the sample's Block, and a Bolt & "nut" <é> 🔩 pad that adds a second body. */
async function twoBodies(): Promise<Harness> {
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
  return h;
}
