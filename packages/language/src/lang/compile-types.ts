// What the compiler gives and takes, and small helpers that all of its parts use.

import { createsBody, writesBody } from '../graph/graph';
import type { Feature, Id, ModelDocument } from '../schema/types';
import type { Joint } from './joints';
import { type GearShape, type PulleyShape, type WormShape, type RackShape, type SizePlace } from './sketch';
import { type Diag, type Program, type SourceSpan, type Statement, type Value } from './syntax';

/** A length as the document stores it, and its value now (mm). */
export interface Len {
  readonly text: string;
  readonly num: number;
}

export interface CompileOptions {
  /** The document's id. It is not part of the language: two files may hold the same program. */
  readonly id?: Id;
}

export interface Compiled {
  /** The feature history. Present even with errors (the steps that compiled), so a report can show how far it got. */
  readonly document: ModelDocument;
  readonly diagnostics: readonly Diag[];
  readonly ok: boolean;
  readonly program: Program;
  /** Feature id to its statement. */
  readonly steps: ReadonlyMap<Id, Statement>;
  readonly params: ReadonlyMap<string, Statement>;
  /** What the finished part must measure, as the program says it (expect). The build report compares them with the part. */
  readonly expected: readonly Expected[];
  /** How the bodies move together. */
  readonly joints: readonly Joint[];
  /** Where the exploded view draws a body, from its own place (mm), when the program says it (explode). */
  readonly exploded: ReadonlyMap<Id, { readonly by: readonly [number, number, number]; readonly span: SourceSpan }>;
  /** The material and the colour of a body, when the program says it (look). The colour is '#rrggbb'. `bought` says in words what it is, for a part that is drawn and not made. */
  readonly looks: ReadonlyMap<Id, { readonly material?: string; readonly color?: string; readonly bought?: string; readonly span: SourceSpan }>;
  /** Sizes and notes that were added to the drawings, in the order of the text. */
  readonly sheet: readonly SheetMark[];
  /** Statements that make no step: they only name a face, an edge or a body for later use. */
  readonly names: readonly Statement[];
  /** The body each `show` line is about. The lines are in `names` too. */
  readonly shows: ReadonlyMap<Statement, Id>;
  /** Per sketch, the points and circles whose place is a guess, with where it stands in the text. A `raw` sketch is not listed. */
  readonly guesses: ReadonlyMap<Id, ReadonlyMap<Id, SourceSpan>>;
  /** Per sketch, its dimensions with where their size stands in the text. */
  readonly sizes: ReadonlyMap<Id, ReadonlyMap<Id, SizePlace>>;
  /** Per sketch, the gears and pulleys it draws, by name. */
  readonly wheels: ReadonlyMap<Id, { readonly gears: ReadonlyMap<string, GearShape>; readonly pulleys: ReadonlyMap<string, PulleyShape> }>;
}

export type SheetView = 'front' | 'top' | 'right';

/** Something added to the drawing of a part. Places are in mm of the part, from the lower left corner of the view. */
export interface SheetMark {
  readonly body: Id;
  readonly view: SheetView;
  /** Where a size begins. A note has none. */
  readonly from?: readonly [number, number];
  /** Where a size ends, or what a note points at. */
  readonly to: readonly [number, number];
  /** Where the number or the words stand. */
  readonly at: readonly [number, number];
  readonly text?: string;
  readonly span: SourceSpan;
}

/** One expectation. Lengths are in mm. */
export interface Expected {
  readonly span: SourceSpan;
  readonly size?: readonly [number, number, number];
  readonly hole?: number;
  readonly at?: readonly [number, number, number];
}

/** The shapes that a joint, or a shape that runs with them, asks for by name. */
export interface Drawn {
  readonly gears: GearShape;
  readonly racks: RackShape;
  readonly pulleys: PulleyShape;
  readonly worms: WormShape;
}

export interface StepBase {
  readonly id: Id;
  readonly name: string;
  readonly suppressed: boolean;
  readonly comment?: string;
}

/** Where the shaft of a motor leaves its face, and the way it points. Without a place: more motors than one. */
export interface MotorShaft {
  readonly facing: 'X' | '-X' | 'Y' | '-Y' | 'Z' | '-Z';
  /** It sits on a sketch, so its line is not known here. */
  readonly drawn?: true;
  readonly at?: readonly [number, number, number];
}

export class CompileFailure extends Error {
  constructor(readonly diag: Diag | null) {
    super(diag?.message ?? 'depends on a step with an error');
  }
}

/** The settings of one call, checked against the catalogue. */
export interface Bound {
  readonly span: SourceSpan;
  get(name: string): Value | undefined;
  need(name: string): Value;
  rest(name: string): readonly Value[];
  flag(name: string): boolean;
}

/** "mounting_holes" to "Mounting holes": the name a step shows when the program gives no title. */
export function titleOf(id: string): string {
  const words = id.replace(/_+/g, ' ').trim();
  return words === '' ? id : words[0]!.toUpperCase() + words.slice(1);
}

/** The body each feature of a history wrote or made: what a feature's name means where a body is expected. */
export function bodyMap(features: readonly Feature[]): Map<Id, Id> {
  const out = new Map<Id, Id>();
  for (const f of features) {
    const b = createsBody(f) ? f.id : writesBody(f);
    if (b !== undefined) out.set(f.id, b);
  }
  return out;
}

/** The number without a unit in a sum such as `depth / 2 + 45`: it is nearly always what is wrong. */
export function unitHint(text: string): string {
  if (/\b(a?tan|a?sin|a?cos)\(/.test(text) && /[+-]/.test(text)) return 'An angle has a unit, and what sin, cos and tan give has none. angle / 1 rad is the plain number: tan(a) - a / 1 rad.';
  const bare = /(?:^|[+-])\s*(\d+(?:\.\d+)?)\s*(?=$|[+)-])/.exec(text)?.[1];
  return `${bare === undefined ? 'Give every number that is added to a length its unit, such as 3 mm.' : `Write ${bare} mm in place of ${bare}.`} A param has its unit already.`;
}

export type Way = readonly [number, number, number];

/** The ways a face can look, as seen by someone in front of the part. The build report uses the same words. */
export const LOOKS: Readonly<Record<string, Way>> = { front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0], up: [0, 0, 1], down: [0, 0, -1] };

export const ORIGINS: readonly string[] = ['XY', 'YZ', 'XZ'];
