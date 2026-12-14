// Escape hatch to raw OCCT: how far can a brepjs user reach past the wrapper?
// (1) the wrapper's raw handle (shape.wrapped) is an occt-wasm u32 arena id;
// (2) the adapter exposes the raw Embind/occt-wasm kernel as `oc`;
// (3) a standalone OcctKernel can be driven directly without brepjs.
import { init, box, getKernel, measureVolume } from 'brepjs';
import { OcctKernel } from 'occt-wasm';
import { record } from './lib.mjs';

const SEC = 'escape-hatch';
await init();

const adapter = getKernel();
record(SEC, 'default kernel adapter id', adapter.kernelId === 'occt-wasm', { kernelId: adapter.kernelId });

const b = box(40, 20, 10);
record(SEC, 'shape.wrapped is a raw occt-wasm handle object', b.wrapped && b.wrapped.__occtWasm === true, {
  wrapped: b.wrapped,
});

// `.oc` is the Emscripten module; the kernel instance is the adapter's private `k`.
record(SEC, 'adapter.oc is the Emscripten module (not the kernel)', typeof adapter.oc?.getExceptionMessage === 'function', {
  hasGetExceptionMessage: typeof adapter.oc?.getExceptionMessage === 'function',
  hasMakeBoxOnModule: typeof adapter.oc?.makeBox === 'function',
});
const raw = adapter.k; // TypeScript-private in brepjs; reachable at runtime
record(SEC, 'adapter.k (private) is the occt-wasm kernel', typeof raw?.makeBox === 'function', {
  methodCount: raw ? Object.getOwnPropertyNames(Object.getPrototypeOf(raw)).filter((n) => n !== 'constructor').length : 0,
});
try {
  const rawId = raw.makeBox(40, 20, 10);
  const rawVol = raw.getVolume(rawId);
  record(SEC, 'raw makeBox/getVolume through adapter.k', Math.abs(rawVol - 8000) < 1e-6, { rawVol, rawId });
  raw.release(rawId);
} catch (e) {
  record(SEC, 'raw makeBox/getVolume through adapter.k', false, { error: String(e?.message ?? e).slice(0, 160) });
}

// Standalone raw kernel, independent of brepjs.
const standalone = await OcctKernel.init();
const id = standalone.makeBox(40, 20, 10);
const v = standalone.getVolume(id);
record(SEC, 'standalone OcctKernel (no brepjs) makes a box with the same volume', Math.abs(v - 8000) < 1e-6, {
  volume: v,
  methodCount: Object.getOwnPropertyNames(Object.getPrototypeOf(standalone)).filter((n) => n !== 'constructor').length,
});
standalone.release?.(id);
standalone.dispose?.();

record(SEC, 'brepjs volume unaffected by raw calls', Math.abs(measureVolume(b).value - 8000) < 1e-6, {});
