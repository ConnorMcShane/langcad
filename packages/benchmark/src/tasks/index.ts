import type { Task } from '../task';
import { EDIT_TASKS } from './edit';
import { IMAGE_TASKS } from './image';
import { TEXT_TASKS } from './text';

/**
 * The version of the suite. Raise the first number when tasks, checks or marks change in a way that moves scores: only runs of one
 * version are ranked together. Old runs keep their own copy of what they were judged by.
 */
export const BENCHMARK_VERSION = '1.0';

export const TASKS: readonly Task[] = [...TEXT_TASKS, ...IMAGE_TASKS, ...EDIT_TASKS];
