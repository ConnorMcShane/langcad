// The print check's worker (P7-05). It runs the checks off the main thread and answers with progress, the reports or a
// failure. A cancel is read between chunks of work (a yield to the event loop), so a long check stops within a fraction of a
// second. The meshes arrive as transferred buffers, so nothing is copied.
import { PrintCheckCancelled, runPrintCheck } from './print-checks';
import { partsFromSerialized, type PrintMessage, type PrintReply } from './print-check.protocol';

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const cancelled = new Set<number>();

self.onmessage = (event: MessageEvent<PrintMessage>) => {
  const msg = event.data;
  if (msg.type === 'cancel') {
    cancelled.add(msg.id);
    return;
  }
  const id = msg.id;
  const reply = (r: PrintReply) => self.postMessage(r);
  runPrintCheck(partsFromSerialized(msg.parts), msg.options, {
    progress: (fraction, stage) => reply({ type: 'progress', id, fraction, stage }),
    cancelled: () => cancelled.has(id),
    pause,
  })
    .then((reports) => reply({ type: 'done', id, reports }))
    .catch((e: unknown) => {
      if (e instanceof PrintCheckCancelled) reply({ type: 'cancelled', id });
      else reply({ type: 'failed', id, message: e instanceof Error ? e.message : String(e) });
    })
    .finally(() => cancelled.delete(id));
};
