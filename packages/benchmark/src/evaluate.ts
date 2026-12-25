// Marks one program against one task. Only the compiler, the solver, the kernel and arithmetic take part.

import { buildProgram, type BuildEngine } from '@cad/engine';
import type { CheckContext, Part } from './checks';
import { bestTurn, overlap, Solid } from './solid';
import type { Task } from './task';
import type { CheckResult } from './types';

export interface Marks {
  readonly checks: readonly CheckResult[];
  readonly score: number;
  readonly overlap: number | null;
  /** The right shape, but turned another way. */
  readonly turned: boolean;
}

export async function measure(engine: BuildEngine, source: string): Promise<Part> {
  const built = await buildProgram(engine, source);
  return { source, built, solid: Solid.of(built.meshes.values()), bodies: built.report.bodies.filter((b) => b.visible) };
}

export class Evaluator {
  private readonly known = new Map<string, Promise<{ readonly reference: Part; readonly start: Part | null; readonly floor: number }>>();

  constructor(private readonly engine: BuildEngine) {}

  private ready(task: Task) {
    let r = this.known.get(task.id);
    if (!r) {
      r = (async () => {
        const reference = await measure(this.engine, task.reference);
        if (!reference.built.report.ok || !reference.solid) throw new Error(`the reference of ${task.id} does not build: ${reference.built.report.diagnostics.map((d) => d.message).join('; ')}`);
        const start = task.start === undefined ? null : await measure(this.engine, task.start);
        if (start && (!start.built.report.ok || !start.solid)) throw new Error(`the start part of ${task.id} does not build: ${start.built.report.diagnostics.map((d) => d.message).join('; ')}`);
        // What the untouched part would get. An edit is marked from there, so that doing nothing scores 0.
        const floor = start ? share((await this.run(task, start, reference, start)).checks) : 0;
        return { reference, start, floor };
      })();
      this.known.set(task.id, r);
    }
    return r;
  }

  /** `program`: its text, or what was measured of it already. */
  async mark(task: Task, program: string | Part | null): Promise<Marks> {
    const { reference, start, floor } = await this.ready(task);
    const part = typeof program === 'string' ? await measure(this.engine, program) : program;
    if (!part || !part.built.report.ok || !part.solid) {
      return { checks: task.checks.map((c) => ({ id: c.id, group: c.group, label: c.label, weight: c.weight, pass: false, expected: '', actual: part ? 'the program does not build' : 'there is no program' })), score: 0, overlap: null, turned: false };
    }
    const { checks, shared } = await this.run(task, part, reference, start);
    const score = Math.max(0, (share(checks) - floor) / (1 - floor));
    return { checks, score, overlap: shared, turned: shared < 0.9 && bestTurn(part.solid, reference.solid!) >= 0.96 };
  }

  private async run(task: Task, part: Part, reference: Part, start: Part | null): Promise<{ readonly checks: CheckResult[]; readonly shared: number }> {
    const shared = overlap(part.solid!, reference.solid!);
    const context: CheckContext = { part, reference, start, overlap: shared, build: (s) => measure(this.engine, s) };
    const checks: CheckResult[] = [];
    for (const { id, group, label, weight, run } of task.checks) checks.push({ id, group, label, weight, ...(await run(context)) });
    return { checks, shared };
  }
}

/** The share of the marks, 0 to 1. */
function share(checks: readonly CheckResult[]): number {
  const all = checks.reduce((s, c) => s + c.weight, 0);
  return checks.reduce((s, c) => s + (c.pass ? c.weight : 0), 0) / all;
}
