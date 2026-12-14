// Minimal reproduction of why brepjs's FinalizationRegistry safety net does not reclaim
// undeleted shape handles on V8 (checked on Node 25.9.0).
//
// Pattern A mirrors brepjs src/core/disposal.ts createHandle: `dispose` closes over `handle`,
// and the held value `{ delete: () => kernel.dispose(ocShape) }` is created in the same
// function scope. V8 shares one closure context per scope, so the held value keeps `handle`
// alive and the registry never fires.
//
// Pattern B builds the held value in its own function, so it captures no `handle`.
//
// Run with: node --expose-gc scripts/06-finalizer-repro.mjs
import { record } from './lib.mjs';

const SEC = 'finalizer-repro';

if (!globalThis.gc) {
  record(SEC, 'needs --expose-gc', false, { note: 'run with node --expose-gc' });
} else {
  const fr = new FinalizationRegistry(() => {});
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function makeA(kernel, id) {
    let disposed = false;
    const dispose = () => {
      if (!disposed) {
        disposed = true;
        fr.unregister(handle);
      }
    };
    const handle = { get wrapped() { return id; }, delete: dispose };
    fr.register(handle, { delete: () => kernel.release(id) }, handle);
    return handle;
  }

  function heldFor(kernel, id) {
    return { delete: () => kernel.release(id) };
  }
  function makeB(kernel, id) {
    let disposed = false;
    const dispose = () => {
      if (!disposed) {
        disposed = true;
        fr.unregister(handle);
      }
    };
    const handle = { get wrapped() { return id; }, delete: dispose };
    fr.register(handle, heldFor(kernel, id), handle);
    return handle;
  }

  async function countAlive(make) {
    const kernel = { release() {} };
    const refs = [];
    (() => {
      for (let i = 0; i < 100; i++) refs.push(new WeakRef(make(kernel, i)));
    })();
    for (let k = 0; k < 10; k++) {
      globalThis.gc();
      await sleep(40);
    }
    return refs.filter((r) => r.deref() !== undefined).length;
  }

  const aliveA = await countAlive(makeA);
  const aliveB = await countAlive(makeB);
  record(SEC, 'pattern A (held value shares scope with handle-capturing closure)', aliveA === 0, {
    aliveAfterGc: aliveA,
    of: 100,
    note: 'brepjs createHandle pattern: handles are never reclaimed',
  });
  record(SEC, 'pattern B (held value built in its own scope)', aliveB === 0, {
    aliveAfterGc: aliveB,
    of: 100,
    note: 'same finalizer, handles reclaimed',
  });
}
