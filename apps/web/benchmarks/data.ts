// The stored runs (benchmarks/runs), read when the page is built. Summaries come at once; a whole run only when it is opened.

import type { Run, RunHead } from '@cad/benchmark/types';
import { byTime } from '@cad/benchmark/analysis';
import type { Assets } from '@cad/benchmark/view/ui';

const heads = import.meta.glob<RunHead>('../../../benchmarks/runs/*/head.json', { eager: true, import: 'default' });
const full = import.meta.glob<Run>('../../../benchmarks/runs/*/run.json', { import: 'default' });
const pictures = import.meta.glob<string>('../../../benchmarks/runs/*/*.png', { eager: true, query: '?url', import: 'default' });
const references = import.meta.glob<string>('../../../benchmarks/references/*.png', { eager: true, query: '?url', import: 'default' });
const drawings = import.meta.glob<string>('../../../packages/benchmark/drawings/*.png', { eager: true, query: '?url', import: 'default' });

/** Newest first. */
export const RUNS: readonly RunHead[] = Object.values(heads).sort((a, b) => byTime(b, a));

export const loadRun = (id: string): Promise<Run> | undefined => full[`../../../benchmarks/runs/${id}/run.json`]?.();

export const ASSETS: Assets = {
  picture: (id, file) => pictures[`../../../benchmarks/runs/${id}/${file}`],
  reference: (hash) => references[`../../../benchmarks/references/${hash}.png`],
  drawing: (file) => drawings[`../../../packages/benchmark/drawings/${file}`],
};
