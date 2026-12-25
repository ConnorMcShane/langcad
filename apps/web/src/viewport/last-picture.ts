// A design that takes a while to build is empty on screen until then. So its last picture is kept in this browser, and shown meanwhile.
// It goes by the exact text of the design, so that a picture is never shown for another version. It is only a picture: when it is
// missing or the browser keeps nothing, the part appears when it is built, as before.
import { sha256Hex } from '@cad/document';
import type { StoreApi } from 'zustand/vanilla';
import type { ModellingState } from '../modelling/modelling-types';

const DATABASE = 'langcad-pictures';
const STORE = 'pictures';
/** Builds shorter than this need no picture (ms). */
const LONG = 1500;
/** Time for the camera to come to rest (ms). */
const REST = 1200;
export const KEPT = 30;

interface Row {
  readonly key: string;
  readonly at: number;
  readonly image: Blob;
}

const result = <T>(r: IDBRequest<T>): Promise<T> => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

async function inStore<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => Promise<T>): Promise<T> {
  const open = indexedDB.open(DATABASE, 1);
  open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'key' }).createIndex('at', 'at');
  const db = await result(open);
  try {
    return await work(db.transaction(STORE, mode).objectStore(STORE));
  } finally {
    db.close();
  }
}

export const pictureOf = (program: string): Promise<Blob | undefined> =>
  inStore('readonly', async (s) => ((await result(s.get(sha256Hex(program)))) as Row | undefined)?.image).catch(() => undefined);

export const keepPicture = (program: string, image: Blob): Promise<void> =>
  inStore('readwrite', async (s) => {
    await result(s.put({ key: sha256Hex(program), at: Date.now(), image } satisfies Row));
    const oldest = await result(s.index('at').getAllKeys());
    await Promise.all(oldest.slice(0, Math.max(0, oldest.length - KEPT)).map((key) => result(s.delete(key))));
  }).catch(() => undefined);

/** Calls `take` when a long build is done and the view is at rest. */
export function watchLongBuilds(store: Pick<StoreApi<ModellingState>, 'getState' | 'subscribe'>, take: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let long = false;
  const stop = store.subscribe((s, before) => {
    if (s.busy === before.busy) return;
    clearTimeout(timer);
    if (s.busy) return;
    // A short task just after the long one (a check, a save) must not lose the picture.
    long ||= before.busySince !== null && Date.now() - before.busySince >= LONG;
    if (!long) return;
    timer = setTimeout(() => {
      long = false;
      const now = store.getState();
      if (now.status === 'ok' && now.preview === null && Object.keys(now.bodies).length > 0) take();
    }, REST);
  });
  return () => {
    clearTimeout(timer);
    stop();
  };
}
