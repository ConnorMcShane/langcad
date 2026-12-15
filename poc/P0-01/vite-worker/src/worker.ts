// Module worker: loads occt-wasm and replicad, runs a box minus cylinder, returns volumes.
import { OcctKernel } from 'occt-wasm';
import occtWasmUrl from 'occt-wasm/dist/occt-wasm.wasm?url';
import initReplicadOC from 'replicad-opencascadejs';
import replicadWasmUrl from 'replicad-opencascadejs/wasm?url';
import * as r from 'replicad';
import type { KernelResult, RunRequest } from './messages';

const EXPECTED = 20 * 20 * 10 - Math.PI * 4 * 4 * 10; // box minus through-hole r=4, h=10

function rel(a: number, b: number) {
  return Math.abs(a - b) / Math.abs(b);
}

async function runOcct(mode: RunRequest['wasmMode']) {
  const t0 = performance.now();
  const k = await OcctKernel.init(mode === 'vite-url' ? { wasm: occtWasmUrl } : undefined);
  const initMs = performance.now() - t0;
  const box = k.makeBox(20, 20, 10);
  const cyl = k.translate(k.makeCylinder(4, 12), 10, 10, -1);
  const cut = k.cut(box, cyl);
  const solid = k.isSolid(cut) ? cut : k.getSubShapes(cut, 'solid')[0];
  const cutVolume = k.getVolume(solid);
  k[Symbol.dispose]();
  return { initMs, cutVolume, expectedVolume: EXPECTED, relErr: rel(cutVolume, EXPECTED) };
}

async function runReplicad(mode: RunRequest['wasmMode']) {
  const t0 = performance.now();
  const oc = await initReplicadOC(mode === 'vite-url' ? { locateFile: () => replicadWasmUrl } : undefined);
  r.setOC(oc);
  const initMs = performance.now() - t0;
  const box = r.makeBaseBox(20, 20, 10);
  const cyl = r.makeCylinder(4, 12, [0, 0, -1], [0, 0, 1]);
  const cutVolume = r.measureVolume(box.cut(cyl));
  return { initMs, cutVolume, expectedVolume: EXPECTED, relErr: rel(cutVolume, EXPECTED) };
}

self.onmessage = async (ev: MessageEvent<RunRequest>) => {
  if (ev.data.type !== 'run') return;
  const base = {
    type: 'result' as const,
    crossOriginIsolated: self.crossOriginIsolated === true,
    hasSharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
  };
  try {
    const occt = await runOcct(ev.data.wasmMode);
    const rep = await runReplicad(ev.data.wasmMode);
    const msg: KernelResult = { ...base, ok: true, occt, replicad: rep };
    self.postMessage(msg);
  } catch (e) {
    const msg: KernelResult = { ...base, ok: false, error: String((e as Error)?.stack ?? e) };
    self.postMessage(msg);
  }
};
