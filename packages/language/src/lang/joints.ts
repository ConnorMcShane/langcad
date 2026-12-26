// How the bodies of a program move together, as its joints say it. A joint makes no shape: every body is drawn where it is at rest,
// and the joint says what it may do from there.

import type { AxisRef, Id } from '../schema/types';
import type { SourceSpan } from './syntax';

/** What a body turns about or slides along: a reference, moved to a place when one is given, or the middle of a gear. */
export type JointAxis =
  | { readonly kind: 'ref'; readonly ref: AxisRef; readonly body?: Id; readonly at?: readonly [number, number, number]; /** The other way along it. */ readonly against?: true }
  | { readonly kind: 'gear'; readonly sketchId: Id; readonly pointId: Id };

interface Base {
  readonly id: Id;
  readonly span: SourceSpan;
  /** The body that moves. */
  readonly body: Id;
}

/** A gear that rolls along a rack that stands still, and takes its carriage with it. */
export interface Rolls {
  /** What has the hinge: the gear, or the axle it is fixed to. */
  readonly turns: Id;
  /** What has the slider. */
  readonly carriage: Id;
}

/** The joint that a body rests on: it has one, whatever else drives it or closes a loop with it. */
export const holds = (j: Joint): boolean => j.kind !== 'gears' && j.kind !== 'closes' && j.kind !== 'rests';

/** Angles in radians, lengths in mm. */
export type Joint =
  | (Base & { readonly kind: 'hinge' | 'slider'; readonly on?: Id; readonly axis: JointAxis; readonly from: number; readonly to: number })
  /** A second hinge of a body that another joint holds, as at the far end of a rod. It closes a loop: the joints of the loop go together. */
  | (Base & { readonly kind: 'closes'; readonly on?: Id; readonly axis: JointAxis; readonly from: number; readonly to: number })
  /** `body` is the second gear: it turns by -ratio times the turn of `by`. Or a rack, which slides by ratio mm for each radian; `spare` is what must stay on the gear at its ends (mm). */
  | (Base & { readonly kind: 'gears'; readonly by: Id; readonly ratio: number; readonly axis: JointAxis; readonly byAxis: JointAxis; readonly rack?: { readonly spare: number; readonly rolls?: Rolls }; /** How many teeth `by` and `body` have, for two gears, and which of them is a ring with its teeth inside. */ readonly teeth?: readonly [number, number]; readonly ring?: 'by' | 'body' })
  /** It lies on another part and is pushed by it, along the joint that it has already: a fish on a cam. */
  | (Base & { readonly kind: 'rests'; readonly on: Id })
  | (Base & { readonly kind: 'fixed'; readonly on: Id });
