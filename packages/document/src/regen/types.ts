import type { ThreadDrawing } from './thread-drawing';
// Result types of a regeneration. Everything here is plain data that a UI or an AI assistant
// can read. Kernel tokens appear only inside BodyState, and only while their result is held.

import type { Diagnostic } from '../core/diagnostics';
import type { Bounds, PlaneFrame, ShapeToken } from '../contracts/kernel';
import type { SolveDiagnostic, SolveRequest, SolveStatus } from '../contracts/solver';
import type { GraphIssue } from '../graph/graph';
import type { DetectedRegion, ProfileIssue } from '../sketch/profiles';
import type { TrackedShape } from '../provenance/provenance';
import type { Value } from '../expr';
import type { Id } from '../schema/types';
import type { HelixCurve } from './kinds/helix';
import type { ImportedPart } from '../contracts/kernel';

export interface BodyState {
  readonly bodyId: Id;
  readonly token: ShapeToken;
  readonly sessionId: string;
  readonly tracked: TrackedShape;
  /** Bounds of the body as the kernel reported them, in model coordinates (mm). */
  readonly bounds: Bounds;
  /** Solids in the body and its volume, as the kernel reported them. Absent when the kernel did not report them. */
  readonly solids?: number;
  readonly volume?: number;
  /** Imported bodies only: false when the body is a mesh that does not close. Such a body can be shown and measured by its box only. */
  readonly sewn?: boolean;
  /** Imported bodies only: the parts of the file (name, colour, solids), in file order. */
  readonly parts?: readonly ImportedPart[];
}

/** What a sketch produced: its plane, the solved coordinates and the regions found. */
export interface SketchOutput {
  readonly frame: PlaneFrame;
  /** The solver request this output came from. The next regeneration uses it to find the constraints that changed. */
  readonly request?: SolveRequest;
  readonly status: SolveStatus;
  readonly dof: number;
  readonly redundant: readonly Id[];
  /** Solver findings, kept for the interface. Redundancy is a finding, not a failure. */
  readonly diagnostics: readonly SolveDiagnostic[];
  /** Remaining degrees of freedom per entity. */
  readonly mobility: Readonly<Record<Id, number>>;
  readonly points: Readonly<Record<Id, { readonly x: number; readonly y: number }>>;
  /** Solved radius of every circle and arc (added in P3-02, so the sketch can draw what the solver moved). */
  readonly radii?: Readonly<Record<Id, number>>;
  /** Solved shape of every ellipse (P8-07). The centre is in `points`. */
  readonly ellipses?: Readonly<Record<Id, { readonly majorRadius: number; readonly minorRadius: number; readonly rotation: number }>>;
  readonly regions: readonly DetectedRegion[];
  readonly issues: readonly ProfileIssue[];
}

export interface RefIssue {
  readonly ref: string;
  readonly state: 'lost' | 'ambiguous';
  readonly candidates?: readonly number[];
}

export type FeatureState =
  /** `summary`: a sentence about the result for the tree, when the feature has one (an import's solids). */
  | {
      readonly state: 'ok';
      readonly summary?: string;
      /** A fillet or chamfer that had to leave edges sharp: out of how many, and each by the steps that made the faces beside it. */
      readonly leftSharp?: { readonly of: number; readonly beside: readonly (readonly string[])[] };
    }
  | {
      readonly state: 'error';
      readonly code: string;
      readonly message: string;
      /** Technical detail (residuals, time limits, the solver's wording), kept apart from the sentence in `message`. */
      readonly detail?: string;
      readonly span?: { readonly start: number; readonly end: number };
      /** Constraint ids for a sketch conflict, so the UI can highlight them. */
      readonly constraintIds?: readonly Id[];
      /** For a kernel failure: the kernel error code (FAILED_OPERATION, WORKER_CRASHED, ...). */
      readonly kernelCode?: string;
      /** What most likely caused the failure, in plain words: the kernel's cause for a kernel failure, or the feature's own. */
      readonly likelyCause?: string;
    }
  | { readonly state: 'referenceIssue'; readonly issues: readonly RefIssue[] }
  /** `because` lists the nodes (`p:<id>` or `f:<id>`) whose failure or absence blocks this feature. */
  | { readonly state: 'blocked'; readonly because: readonly string[] }
  | { readonly state: 'suppressed' }
  | { readonly state: 'rolledBack' }
  /** `cycle` lists the graph nodes (`p:<id>` or `f:<id>`) on the cycle. */
  | { readonly state: 'cycle'; readonly cycle: readonly string[] }
  | { readonly state: 'unsupported'; readonly kind: string };

export interface RegenStats {
  /** Nodes whose definition changed, plus everything downstream of them. */
  readonly dirty: number;
  /** Features that went through an evaluator in this run (kernel, solver or pass-through). */
  readonly evaluated: number;
  readonly reused: number;
  readonly kernelCalls: number;
  readonly solverCalls: number;
  /** Feature ids evaluated in this run, in evaluation order. */
  readonly recomputed: readonly Id[];
}

export interface RegenResult {
  readonly generation: number;
  readonly status: 'ok' | 'failed' | 'superseded';
  /** True when the run was a preview that did not commit. */
  readonly dryRun: boolean;
  readonly features: ReadonlyMap<Id, FeatureState>;
  readonly outputs: ReadonlyMap<Id, { readonly bodies: readonly Id[] }>;
  readonly paramIssues: ReadonlyMap<Id, Diagnostic>;
  /** Keyed by parameter id. */
  readonly paramValues: ReadonlyMap<Id, Value>;
  readonly graphIssues: readonly GraphIssue[];
  readonly bodies: ReadonlyMap<Id, BodyState>;
  readonly sketches: ReadonlyMap<Id, SketchOutput>;
  /** The frame of every reference plane that built, by feature id. A plane has no body; this is where it lies. */
  readonly planes: ReadonlyMap<Id, PlaneFrame>;
  /** The curve of every helix that built, by feature id (P7-02). A helix has no body; this is where it lies. */
  readonly helices: ReadonlyMap<Id, HelixCurve>;
  /** Drawn threads: each helix line, by the thread's feature id (P7-03). */
  readonly threads: ReadonlyMap<Id, ThreadDrawing>;
  readonly cycles: readonly (readonly string[])[];
  readonly stats: RegenStats;
}

export interface RegenRun {
  /** This run. May contain errors. */
  readonly current: RegenResult;
  /** The most recent run that was fully valid and committed. Null until one exists. */
  readonly viewport: RegenResult | null;
}
