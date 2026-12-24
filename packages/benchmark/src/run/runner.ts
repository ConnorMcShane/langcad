// What every model looks like to the benchmark. A new provider is one more file that fulfils `ModelRunner`.

import type { CadWorkbench } from '@cad/engine';
import type { ModelInfo, Usage } from '../types';
import type { Recorder } from './recorder';

export interface TaskInput {
  /** The same words, tools and pictures for every model. */
  readonly system: string;
  readonly prompt: string;
  readonly image: { readonly mediaType: 'image/png'; readonly data: string } | null;
  /** The workbench of this task: a new one, with the start part open. */
  readonly bench: CadWorkbench;
  readonly recorder: Recorder;
  /** Aborts when the time of the task is over, or when the run is stopped by hand. */
  readonly signal: AbortSignal;
}

export interface TaskOutcome {
  readonly end: 'answered' | 'stopped' | 'rounds' | 'failed' | 'time';
  readonly answer: string;
  readonly rounds: number;
  readonly usage: Usage | null;
  /** What went wrong at the service. */
  readonly error?: string;
  readonly contextFull?: boolean;
}

export interface ModelRunner {
  /** The recipe that fits the request is put in the guide, in place of the tool to look recipes up. As in the app with a local model. */
  readonly recipeInGuide?: boolean;
  /** Known after `open`. */
  readonly info: ModelInfo;
  /** Every setting that can move a result. */
  readonly config: Readonly<Record<string, string>>;
  open(): Promise<void>;
  run(input: TaskInput): Promise<TaskOutcome>;
  close(): Promise<void>;
}

/** The run must pause: the plan or the service has no room now. What is done is kept, and `--resume` goes on from there. */
export class PauseRun extends Error {}

/** One task may use this much. The same for every model. */
export const LIMITS = { rounds: 30, minutes: 15 } as const;
