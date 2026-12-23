import { expect, it } from 'vitest';
import { summarize } from '../src/analysis';
import { reportHtml } from '../src/report-html';
import type { Run, TaskResult } from '../src/types';

const base: TaskResult = {
  taskId: 'open', title: 'Open task', category: 'text', level: 1, heldOut: false, taskHash: 'h', prompt: 'Make <b>it</b>', drawing: null, start: null, status: 'partial', score: 0.5, completed: true,
  checks: [{ id: 'size', group: 'size', label: 'Overall size', weight: 1, pass: false, expected: '10 mm', actual: '12 mm' }], overlap: 0.5, program: 'model("</pre><script>alert(1)</script>")', end: 'answered', answer: '',
  failures: ['size'], errors: {}, builds: 1, rounds: 2, ms: 1000, usage: null, steps: [], picture: 'open.png',
};

it('the report stands on its own, shows the failed check, and treats what a model wrote as text', () => {
  const tasks = [base, { ...base, taskId: 'secret', title: 'Held-out task', heldOut: true }];
  const run: Run = {
    schema: 1, id: 'r', startedAt: '2026-01-01T10:00:00Z', finishedAt: '', note: 'A note', model: { key: 'm', label: 'Model M', provider: 'p', resolved: 'm-1', where: 'local', images: true }, config: { temperature: '0' },
    versions: { benchmark: '1.0', language: '1.0', guide: 'g', app: '0', commit: 'c', dirty: false }, whole: true, summary: summarize(tasks), tasks,
  };
  const html = reportHtml(run, { css: '', product: 'P', assets: { picture: () => 'data:image/png;base64,AA', reference: () => undefined, drawing: () => undefined } });
  expect(html).toContain('Model M');
  expect(html).toContain('12 mm');
  expect(html).toContain('data:image/png;base64,AA');
  expect(html).not.toContain('<script>alert');
  expect(html).not.toMatch(/(src|href)="https?:/);
  expect(html).toContain('Show what happened in this held-out task');
});
