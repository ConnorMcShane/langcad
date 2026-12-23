// Writes down everything that happens in one task, so that a failure can be explained afterwards.

import type { Built, CadWorkbench, ToolAnswer } from '@cad/engine';
import type { JsonValue } from '@cad/ai';
import type { Step } from '../types';

const LONGEST = 6000;
const cut = (s: string, n = LONGEST): string => (s.length > n ? `${s.slice(0, n)}\n... (${s.length - n} more characters)` : s);

export class Recorder {
  readonly steps: Step[] = [];
  readonly errors: Record<string, number> = {};
  private readonly from = Date.now();
  private fresh: string[] = [];

  private get at(): number {
    return Date.now() - this.from;
  }
  say(text: string): void {
    if (text.trim() !== '') this.steps.push({ t: 'say', at: this.at, text: cut(text.trim()) });
  }
  note(text: string): void {
    this.steps.push({ t: 'note', at: this.at, text });
  }
  built(b: Built): void {
    this.fresh = b.report.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
    for (const code of this.fresh) this.errors[code] = (this.errors[code] ?? 0) + 1;
  }

  /** Every call of a tool passes here, whoever makes it. */
  watch(bench: CadWorkbench): void {
    const run = bench.run.bind(bench);
    bench.run = async (name: string, input: JsonValue, images: boolean): Promise<ToolAnswer> => {
      this.fresh = [];
      const answer = await run(name, input, images);
      const text = answer.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
      const program = typeof input === 'object' && input !== null && !Array.isArray(input) && typeof input.program === 'string' ? input.program : null;
      this.steps.push({ t: 'call', at: this.at, tool: name, input: cut(program ?? JSON.stringify(input, null, 1)), ok: answer.ok, answer: cut(text, name === 'language_reference' ? 200 : LONGEST), picture: answer.content.some((p) => p.type === 'image'), errors: [...new Set(this.fresh)] });
      return answer;
    };
  }
}
