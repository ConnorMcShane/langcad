import type { Task } from '../task';
import { ASSEMBLY_TASKS } from './assembly';
import { COMPLEX_TASKS } from './complex';
import { EDIT_TASKS } from './edit';
import { EVERYDAY_TASKS } from './everyday';
import { IMAGE_TASKS } from './image';
import { MACHINE_TASKS } from './machines';
import { ROUGH_TASKS } from './rough';
import { TEXT_TASKS } from './text';

/**
 * The version of the suite. Raise the first number when tasks, checks or marks change in a way that moves scores: only runs of one
 * version are ranked together. Old runs keep their own copy of what they were judged by.
 */
export const BENCHMARK_VERSION = '2.0';

export const TASKS: readonly Task[] = [...TEXT_TASKS, ...IMAGE_TASKS, ...EDIT_TASKS, ...ROUGH_TASKS, ...COMPLEX_TASKS];

/** Tasks on trial. They run by name or with --trial, and do not count in the score of a run. */
export const TRIAL_TASKS: readonly Task[] = [...ASSEMBLY_TASKS, ...EVERYDAY_TASKS, ...MACHINE_TASKS];
export const ALL_TASKS: readonly Task[] = [...TASKS, ...TRIAL_TASKS];
