// How much memory the computer has left. macOS only: elsewhere the guard is off.

import { execFile } from 'node:child_process';
import { totalmem } from 'node:os';

export interface Memory {
  /** Free, or given back by the system when it is asked for. */
  readonly freeGiB: number;
  /** The system is about to run out: it slows to a halt or ends programs. */
  readonly critical: boolean;
}

/** Below this share the system has nothing left to give back. */
const CRITICAL_PERCENT = 5;

/** `freePercent` and `pressure` as macOS reports them; its pressure is 1 normal, 2 warning, 4 critical. */
export function toMemory(output: string, totalBytes: number): Memory | undefined {
  const [freePercent, pressure] = output.trim().split(/\s+/).map(Number);
  if (freePercent === undefined || pressure === undefined || !Number.isFinite(freePercent) || !Number.isFinite(pressure)) return undefined;
  return { freeGiB: ((freePercent / 100) * totalBytes) / 1024 ** 3, critical: pressure >= 4 || freePercent < CRITICAL_PERCENT };
}

export function readMemory(): Promise<Memory | undefined> {
  if (process.platform !== 'darwin') return Promise.resolve(undefined);
  return new Promise((done) => {
    execFile('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_level', 'kern.memorystatus_vm_pressure_level'], { timeout: 2000 }, (err, stdout) => done(err ? undefined : toMemory(stdout, totalmem())));
  });
}
