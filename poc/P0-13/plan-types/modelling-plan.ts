// P0-13 proposal: typed intermediate "modelling plan" for image-to-CAD.
// The LLM emits this JSON; deterministic code validates it, the user reviews it,
// and only then is it compiled into the typed modelling API (spec 9.1 tool names).

export type ImageRole =
  | 'photo'
  | 'hand_sketch'
  | 'dimensioned_drawing'
  | 'orthographic_view'
  | 'cad_screenshot'
  | 'mesh_file';

export interface SourceImage {
  id: string;
  role: ImageRole;
  /** Hash of the original bytes, so a plan can be checked against its input. */
  sha256: string;
  widthPx: number;
  heightPx: number;
  /** Camera metadata when present. Treat as a hint, never as a calibration. */
  exif?: { focalLengthMm?: number; focalLength35mmEquiv?: number };
  viewLabel?: 'front' | 'top' | 'right' | 'iso' | 'section' | 'unknown';
}

/** Units are fixed to millimetres inside the plan; angles are degrees. */
export type Unit = 'mm' | 'deg' | 'count';

export type ConfidenceLevel =
  | 'confirmed'   // user typed or accepted the value
  | 'read'        // printed text read by OCR and matched to a feature; user has not yet confirmed
  | 'measured'    // computed from image geometry with a calibration whose error is bounded
  | 'estimated'   // model or heuristic guess with no calibrated error
  | 'assumed';    // default or placeholder

export interface Confidence {
  level: ConfidenceLevel;
  /** One-sigma uncertainty in the same unit as the value, when it is known. */
  sigma?: number;
  /** Explicit interval when the method gives one. */
  interval?: [number, number];
}

export type Provenance =
  | { kind: 'user_entered'; at: string }
  | { kind: 'ocr'; imageId: string; bboxPx: [number, number, number, number]; engine: string; engineVersion: string; rawText: string }
  | { kind: 'cv_measure'; imageId: string; method: 'two_point' | 'homography' | 'circle_fit' | 'ellipse_fit' | 'primitive_fit' | 'mesh_bounds'; calibrationId: string | null; inputRefs: string[] }
  | { kind: 'llm_estimate'; provider: string; model: string; promptHash: string; evidenceText?: string }
  | { kind: 'default'; reason: string };

export interface Measurement {
  id: string;
  /** Human name, for example "handlebar_bore_diameter". */
  name: string;
  quantity: 'length' | 'diameter' | 'radius' | 'angle' | 'thickness' | 'spacing' | 'count';
  value: number;
  unit: Unit;
  confidence: Confidence;
  /** Ordered: provenance[0] is the primary source. Several entries are allowed when sources agree. */
  provenance: [Provenance, ...Provenance[]];
  status: 'proposed' | 'needs_confirmation' | 'confirmed' | 'rejected';
  tolerance?: { plus: number; minus: number; source: 'user' | 'drawing' | 'default' };
}

export type CalibrationMethod =
  | 'two_point'          // user marks two points at a known distance on the same depth plane
  | 'known_diameter'     // user marks a circle of known diameter on the same depth plane
  | 'planar_homography'  // four or more points on a measured planar reference
  | 'drawing_dimensions' // scale comes from printed dimensions, not from pixels
  | 'mesh_native';       // mesh coordinates are already in mm

export interface Calibration {
  id: string;
  imageId: string;
  method: CalibrationMethod;
  /** Used for same-depth planes: mm per pixel at the reference. */
  mmPerPx?: number;
  /** Row-major 3x3 map from plane millimetres (x, y, 1) to image pixels (u, v, w). */
  homography?: [number, number, number, number, number, number, number, number, number];
  references: Array<{ imagePx: [number, number]; worldMm?: [number, number]; knownMm?: number; sigmaPx: number }>;
  /** Mean reprojection residual in px, when a fit was done. */
  residualPx?: number;
  /** Propagated one-sigma scale error in percent, computed by code, never by the model. */
  scaleErrorPct: number;
  /** Where the calibration is valid. Two-point is only valid for features at the reference depth. */
  validFor: 'reference_plane' | 'same_depth_as_reference' | 'drawing_sheet';
  /** The user must have confirmed the physical size of the reference. */
  referenceSizeConfirmed: boolean;
}

export interface EvidenceRef {
  imageId: string;
  kind: 'bbox' | 'polygon' | 'line' | 'circle' | 'point';
  /** Flat pixel coordinates appropriate to kind. */
  coordsPx: number[];
}

export interface PlanElement {
  id: string;
  label: string;
  role: 'profile' | 'base' | 'boss' | 'cut' | 'hole' | 'hole_pattern' | 'fillet' | 'chamfer' | 'reference_geometry';
  evidence: EvidenceRef[];
}

export type ParamRef = { measurementId: string } | { literal: number | string | boolean };

/** Each kind maps to a tool name in spec section 9.1. */
export type PlanStepKind =
  | 'create_sketch'
  | 'add_sketch_geometry'
  | 'add_constraint'
  | 'create_extrusion'
  | 'create_revolve'
  | 'create_hole'
  | 'create_fillet'
  | 'create_chamfer'
  | 'pattern'
  | 'mirror';

export interface PlanStep {
  id: string;
  kind: PlanStepKind;
  elementId: string;
  dependsOn: string[];
  params: Record<string, ParamRef>;
  rationale: string;
}

export interface ClarificationQuestion {
  id: string;
  priority: 'blocking' | 'important' | 'optional';
  text: string;
  /** Measurement or step ids that cannot be finalised until this is answered. */
  affects: string[];
  answer:
    | { kind: 'number'; unit: 'mm' | 'deg' | 'count'; min?: number; max?: number }
    | { kind: 'choice'; options: string[] }
    | { kind: 'boolean' }
    | { kind: 'image_region'; imageId: string };
}

export interface ValidationResult {
  check: string;
  ok: boolean;
  detail?: string;
}

export interface ModellingPlan {
  schema: 'sketch-studio.modelling-plan';
  version: 1;
  id: string;
  createdAt: string;
  sourceImages: SourceImage[];
  calibrations: Calibration[];
  measurements: Measurement[];
  elements: PlanElement[];
  steps: PlanStep[];
  questions: ClarificationQuestion[];
  validation: ValidationResult[];
  generator: { provider: string; model: string; promptHash: string };
}

/**
 * Compile gate. A step may be executed only when every measurement it reads is confirmed,
 * or measured with a bounded sigma and the user has accepted the plan. Anything else is blocked.
 */
export function blockedMeasurementIds(plan: ModellingPlan): string[] {
  const readsOf = (step: PlanStep): string[] =>
    Object.values(step.params).flatMap((p) => ('measurementId' in p ? [p.measurementId] : []));
  const needsUser = new Set(
    plan.measurements
      .filter((m) => m.status !== 'confirmed' && (m.confidence.level === 'estimated' || m.confidence.level === 'assumed' || m.confidence.level === 'read'))
      .map((m) => m.id),
  );
  return [...new Set(plan.steps.flatMap(readsOf))].filter((id) => needsUser.has(id));
}
