// What a benchmark task is.

import type { Check } from './checks';
import type { Category } from './types';

export interface Task {
  readonly id: string;
  readonly category: Category;
  /** 1 is a first part, 3 is hard. */
  readonly level: 1 | 2 | 3;
  readonly title: string;
  /** What the model is asked, word for word. The same for every model. */
  readonly prompt: string;
  /** A drawing in packages/benchmark/drawings, sent with the request. */
  readonly drawing?: string;
  /** The part the model has open, for an edit. */
  readonly start?: string;
  /** Held out: never read its failures while tuning the language, the guide or the tools. */
  readonly heldOut?: boolean;
  /** A right answer. It must get full marks, and the shape is compared with it. No model ever sees it. */
  readonly reference: string;
  /** Wrong answers, and the checks that must catch them. They test the checks. */
  readonly traps: readonly { readonly what: string; readonly change: (reference: string) => string; readonly caughtBy: readonly string[] }[];
  readonly checks: readonly Check[];
}
