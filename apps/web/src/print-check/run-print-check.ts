// Runs the print check off the main thread (P7-05). A new worker is made for each check and ends when it answers, or at once
// when the check is cancelled. Where there is no Worker (tests), the same checks run in place, cancelled by the signal.
import { PrintCheckCancelled, runPrintCheck, type PartPrintReport, type PrintOptions } from './print-checks';
import { partsFromSerialized, transferListOf, type PrintReply, type SerializedPart } from './print-check.protocol';

export interface PrintCheckRun {
  readonly parts: readonly SerializedPart[];
  readonly options: PrintOptions;
  readonly signal?: AbortSignal;
  readonly onProgress?: (fraction: number, stage: string) => void;
}

/** Raised when the check is cancelled before its reports are ready. */
export class PrintCheckAborted extends Error {
  constructor() {
    super('cancelled');
    this.name = 'PrintCheckAborted';
  }
}

export type PrintCheckRunner = (run: PrintCheckRun) => Promise<PartPrintReport[]>;

let nextRequest = 1;

export const runPrintCheckInWorker: PrintCheckRunner = (run) => {
  if (typeof Worker === 'undefined') return runInPlace(run);
  return new Promise<PartPrintReport[]>((resolve, reject) => {
    if (run.signal?.aborted) {
      reject(new PrintCheckAborted());
      return;
    }
    const id = nextRequest++;
    const worker = new Worker(new URL('./print-check.worker.ts', import.meta.url), { type: 'module' });
    const finish = () => {
      worker.terminate();
      run.signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      finish();
      reject(new PrintCheckAborted());
    };
    run.signal?.addEventListener('abort', onAbort);
    worker.onmessage = (event: MessageEvent<PrintReply>) => {
      const r = event.data;
      if (r.id !== id) return;
      if (r.type === 'progress') run.onProgress?.(r.fraction, r.stage);
      else if (r.type === 'done') {
        finish();
        resolve([...r.reports]);
      } else if (r.type === 'cancelled') {
        finish();
        reject(new PrintCheckAborted());
      } else {
        finish();
        reject(new Error(r.message));
      }
    };
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message || 'the print check worker stopped'));
    };
    worker.postMessage({ type: 'run', id, parts: run.parts, options: run.options }, transferListOf(run.parts));
  });
};

async function runInPlace(run: PrintCheckRun): Promise<PartPrintReport[]> {
  try {
    return await runPrintCheck(partsFromSerialized(run.parts), run.options, {
      progress: (fraction, stage) => run.onProgress?.(fraction, stage),
      cancelled: () => run.signal?.aborted === true,
      pause: () => new Promise((resolve) => setTimeout(resolve, 0)),
    });
  } catch (e) {
    if (e instanceof PrintCheckCancelled) throw new PrintCheckAborted();
    throw e;
  }
}
