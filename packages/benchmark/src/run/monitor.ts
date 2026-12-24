// Watches the computer while a local model runs: memory, swap, and what the disk reads and writes. macOS only.
// It also protects the computer. A model that is larger than the memory can push macOS into heavy swapping, which wears the disk and has
// restarted a 16 GB Mac before. So the model is stopped long before that, by limits that are stricter than the app's own guard.

import { execFile } from 'node:child_process';
import { statfsSync } from 'node:fs';
import { homedir } from 'node:os';

export interface Sample {
  readonly at: number;
  /** Share of the memory that is free or can be given back, 0 to 100. */
  readonly free: number;
  /** 1 normal, 2 warning, 4 critical. */
  readonly pressure: number;
  readonly swapMB: number;
  /** Since the computer started. */
  readonly swapoutMB: number;
  readonly readMB: number;
  readonly writtenMB: number;
}

export interface Resources {
  readonly seconds: number;
  readonly lowestFree: number;
  readonly highestPressure: number;
  readonly swapStartMB: number;
  readonly swapPeakMB: number;
  readonly swapoutMB: number;
  /** Of the whole computer: other programs are in it. */
  readonly readGB: number;
  readonly writtenMB: number;
  readonly stopped: string | null;
}

export interface Limits {
  readonly minFree: number;
  /** MB a second written to the swap file, all through a minute. */
  readonly maxSwapRate: number;
  /** MB written to the swap file within an hour. */
  readonly maxSwapHourMB: number;
  readonly minDiskGB: number;
}

// The size of the swap file is no limit: macOS puts idle programs there once, which does no harm. Writing to it all the time does.
export const SAFE: Limits = { minFree: 10, maxSwapRate: 10, maxSwapHourMB: 8000, minDiskGB: 15 };

const run = (file: string, args: readonly string[]): Promise<string> => new Promise((done, fail) => execFile(file, args, { timeout: 5000, maxBuffer: 16 << 20 }, (e, out) => (e ? fail(e) : done(out))));

/** Reads the texts of sysctl, vm_stat and ioreg. */
export function parseSample(at: number, sysctl: string, vmstat: string, ioreg: string): Sample {
  const [free, pressure, swap = ''] = sysctl.trim().split('\n');
  const page = Number(/page size of (\d+)/.exec(vmstat)?.[1] ?? 16384);
  const total = (name: string): number => [...ioreg.matchAll(new RegExp(`"Bytes \\(${name}\\)"=(\\d+)`, 'g'))].reduce((n, m) => n + Number(m[1]), 0) / 1e6;
  return {
    at,
    free: Number(free),
    pressure: Number(pressure),
    swapMB: Number(/used = ([\d.]+)M/.exec(swap)?.[1] ?? Number.NaN),
    swapoutMB: (Number(/Swapouts:\s+(\d+)/.exec(vmstat)?.[1] ?? 0) * page) / 1e6,
    readMB: total('Read'),
    writtenMB: total('Write'),
  };
}

export async function sample(): Promise<Sample> {
  const [a, b, c] = await Promise.all([
    run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_level', 'kern.memorystatus_vm_pressure_level', 'vm.swapusage']),
    run('/usr/bin/vm_stat', []),
    run('/usr/sbin/ioreg', ['-c', 'IOBlockStorageDriver', '-r', '-w0']),
  ]);
  return parseSample(Date.now(), a, b, c);
}

/** The MB written to the swap file between two times, or null when the samples do not go back that far. */
function swappedOut(samples: readonly Sample[], from: number, to: number): number | null {
  if (samples[0]!.at > from) return null;
  const upTo = (at: number): number => samples.findLast((s) => s.at <= at)!.swapoutMB;
  return upTo(to) - upTo(from);
}

/** Every third of the last minute must be over the rate, so one burst is no reason to stop. */
function keepsSwapping(samples: readonly Sample[], rate: number): boolean {
  const end = samples.at(-1)!.at;
  return [60, 40, 20].every((s) => (swappedOut(samples, end - s * 1000, end - (s - 20) * 1000) ?? 0) > rate * 20);
}

/** Why the model must stop now, or null. Low memory must show twice in a row: a short dip is normal while a model loads. */
export function danger(samples: readonly Sample[], limits: Limits, diskGB: number): string | null {
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last) return null;
  if (last.pressure >= 4) return 'macOS reports critical memory pressure';
  const two = samples.slice(-2);
  if (two.length === 2 && two.every((s) => s.free < limits.minFree)) return `less than ${limits.minFree}% of the memory is free`;
  if (keepsSwapping(samples, limits.maxSwapRate)) return `more than ${limits.maxSwapRate} MB a second went to the swap file for a minute`;
  if ((swappedOut(samples, Math.max(first.at, last.at - 3_600_000), last.at) ?? 0) > limits.maxSwapHourMB) return `more than ${limits.maxSwapHourMB} MB went to the swap file within an hour`;
  if (diskGB < limits.minDiskGB) return `less than ${limits.minDiskGB} GB is free on the disk`;
  return null;
}

export class Monitor {
  private readonly samples: Sample[] = [];
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private why: string | null = null;
  /** Where the present start of the model begins: the limits count from there. */
  private from = 0;

  constructor(
    private readonly onDanger: (reason: string) => void,
    private readonly limits: Limits | null = SAFE,
  ) {}

  get stopped(): string | null {
    return this.why;
  }

  async start(everyMs = 1000): Promise<void> {
    this.stop();
    this.why = null;
    this.from = this.samples.length;
    this.samples.push(await sample());
    this.timer = setInterval(() => void this.tick(), everyMs);
  }

  private async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      this.samples.push(await sample());
      const disk = statfsSync(homedir());
      const reason = this.why === null && this.limits !== null ? danger(this.samples.slice(this.from), this.limits, (disk.bavail * disk.bsize) / 1e9) : null;
      if (reason !== null) this.onDanger((this.why = reason));
    } catch {
      // One reading that failed. The next one is a second away.
    } finally {
      this.busy = false;
    }
  }

  /** From the given time on, or from the start. */
  report(since = 0): Resources {
    const s = this.samples.filter((x) => x.at >= since);
    const all = s.length > 0 ? s : this.samples.slice(-1);
    const [a, b] = [all[0]!, all.at(-1)!];
    return {
      seconds: Math.round((b.at - a.at) / 1000),
      lowestFree: Math.min(...all.map((x) => x.free)),
      highestPressure: Math.max(...all.map((x) => x.pressure)),
      swapStartMB: Math.round(a.swapMB),
      swapPeakMB: Math.round(Math.max(...all.map((x) => x.swapMB))),
      swapoutMB: Math.round(b.swapoutMB - a.swapoutMB),
      readGB: Math.round((b.readMB - a.readMB) / 100) / 10,
      writtenMB: Math.round(b.writtenMB - a.writtenMB),
      stopped: this.why,
    };
  }

  stop(): void {
    clearInterval(this.timer);
  }
}
