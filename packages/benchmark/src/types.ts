// What a benchmark run stores (ADR-020). Plain data with no imports, so the page, the report and the runner share it. A run holds a
// copy of everything it was judged by: it stays readable when the tasks change later.

export type Category = 'text' | 'image' | 'edit' | 'rough' | 'complex' | 'assembly' | 'everyday' | 'machine';
export const CATEGORIES: readonly Category[] = ['text', 'image', 'edit', 'rough', 'complex', 'assembly', 'everyday', 'machine'];
export const CATEGORY_LABEL: Record<Category, string> = { text: 'Text to CAD', image: 'Drawing to CAD', edit: 'Editing a part', rough: 'Photo or sketch to CAD', complex: 'Complex geometry', assembly: 'Assemblies', everyday: 'Everyday requests', machine: 'Machines' };

/** What a check looks at. The group of a failed check says why a model lost points. */
export type CheckGroup = 'valid' | 'size' | 'shape' | 'holes' | 'structure' | 'parametric' | 'preserved';
export const GROUP_LABEL: Record<CheckGroup, string> = {
  valid: 'Valid solid',
  size: 'Overall size',
  shape: 'Shape',
  holes: 'Holes and rounds',
  structure: 'Feature history',
  parametric: 'Changes with its params',
  preserved: 'Left the rest alone',
};

export interface CheckResult {
  readonly id: string;
  readonly group: CheckGroup;
  readonly label: string;
  readonly weight: number;
  readonly pass: boolean;
  readonly expected: string;
  readonly actual: string;
}

/** Why a task did not get full marks, from facts only. */
export type FailureKind =
  | 'noProgram' // it never wrote a program
  | 'neverBuilt' // it wrote programs, and none built
  | 'lastBuildFailed' // an earlier version was judged, because the last one had errors
  | 'stuck' // the same errors several times
  | 'outOfBuilds'
  | 'outOfTime'
  | 'outOfRounds'
  | 'contextFull'
  | 'providerError'
  | 'wrongWayRound' // the right shape, turned
  | 'falseClaim' // it finished on its own with failed checks
  | CheckGroup;

export const FAILURE_LABEL: Record<FailureKind, string> = {
  noProgram: 'Wrote no program',
  neverBuilt: 'No version built',
  lastBuildFailed: 'Ended on a version with errors',
  stuck: 'Repeated the same errors',
  outOfBuilds: 'Used all its builds',
  outOfTime: 'Ran out of time',
  outOfRounds: 'Used all its steps',
  contextFull: 'Ran out of memory for the conversation',
  providerError: 'The model service failed',
  wrongWayRound: 'Right shape, turned the wrong way',
  falseClaim: 'Finished with checks still failing',
  valid: 'Not one valid solid',
  size: 'Wrong overall size',
  shape: 'Wrong shape',
  holes: 'Wrong holes or rounds',
  structure: 'Wrong feature history',
  parametric: 'Does not follow its params',
  preserved: 'Changed something it should not',
};

/** One thing that happened while the model worked. */
export type Step =
  | { readonly t: 'say'; readonly at: number; readonly text: string }
  | { readonly t: 'call'; readonly at: number; readonly tool: string; readonly input: string; readonly ok: boolean; readonly answer: string; readonly picture: boolean; readonly errors: readonly string[] }
  | { readonly t: 'note'; readonly at: number; readonly text: string };

export interface Usage {
  /** Tokens the model read, cached ones included. */
  readonly input: number;
  readonly cached: number;
  readonly output: number;
}

export type TaskStatus = 'passed' | 'partial' | 'failed' | 'unavailable';

export interface TaskResult {
  readonly taskId: string;
  readonly title: string;
  readonly category: Category;
  readonly level: 1 | 2 | 3;
  readonly heldOut: boolean;
  /** Changes when the task or its checks change, so two results can be compared only when it is the same. */
  readonly taskHash: string;
  readonly prompt: string;
  /** The drawing that was sent, by file name. */
  readonly drawing: string | null;
  /** The program the task started from, for an edit. */
  readonly start: string | null;
  readonly status: TaskStatus;
  /** Why the model could not take the task at all. */
  readonly unavailable?: string;
  /** 0 to 1. For an edit, the untouched part scores 0. */
  readonly score: number;
  /** It gave a program that builds. */
  readonly completed: boolean;
  readonly checks: readonly CheckResult[];
  /** The share of the space both shapes fill that they fill together, 0 to 1. */
  readonly overlap: number | null;
  readonly program: string | null;
  readonly end: string;
  readonly answer: string;
  readonly failures: readonly FailureKind[];
  /** Compiler and kernel error codes over all its builds, with how often each came. */
  readonly errors: Readonly<Record<string, number>>;
  readonly builds: number;
  readonly rounds: number;
  readonly ms: number;
  readonly usage: Usage | null;
  readonly steps: readonly Step[];
  /** File names in the folder of the run. */
  readonly picture: string | null;
}

export interface ModelInfo {
  /** Stable key for the leaderboard, such as claude-haiku-5-5. */
  readonly key: string;
  readonly label: string;
  readonly provider: string;
  /** What the service said it ran. */
  readonly resolved: string;
  readonly where: 'local' | 'cloud';
  readonly images: boolean;
}

export interface Versions {
  readonly benchmark: string;
  readonly language: string;
  /** Hash of the instructions and tools every model gets. */
  readonly guide: string;
  readonly app: string;
  readonly commit: string;
  /** True when the code had changes that were not committed. */
  readonly dirty: boolean;
}

export interface Tally {
  readonly score: number;
  readonly taken: number;
  readonly total: number;
  readonly passed: number;
  readonly completed: number;
}

export interface RunSummary {
  readonly score: number;
  readonly byCategory: Readonly<Partial<Record<Category, Tally>>>;
  readonly open: Tally | null;
  readonly heldOut: Tally | null;
  readonly all: Tally;
  readonly ms: number;
  readonly usage: Usage | null;
  readonly failures: Readonly<Partial<Record<FailureKind, number>>>;
  readonly errors: Readonly<Record<string, number>>;
}

export interface RunHead {
  readonly schema: 1;
  readonly id: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly note: string;
  readonly model: ModelInfo;
  /** Every setting of the run, as text, for the record. */
  readonly config: Readonly<Record<string, string>>;
  readonly versions: Versions;
  /** False when only some of the tasks were run. Only whole runs are ranked. */
  readonly whole: boolean;
  readonly summary: RunSummary;
  readonly tasks: readonly TaskHead[];
}

export type TaskHead = Pick<TaskResult, 'taskId' | 'title' | 'category' | 'level' | 'heldOut' | 'taskHash' | 'status' | 'score' | 'completed' | 'ms' | 'builds' | 'failures' | 'picture'>;

/** Every check right, and only one version was built: nobody had to wait for a repair. */
export const rightFirstTime = (t: Pick<TaskResult, 'status' | 'builds'>): boolean => t.status === 'passed' && t.builds === 1;

export interface Run extends Omit<RunHead, 'tasks'> {
  readonly tasks: readonly TaskResult[];
}
