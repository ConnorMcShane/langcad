import type { KernelResult, PlanarProfile, Properties, ShapeToken, TessellationResult, Vec3 } from '@cad/kernel';

export const GEOMETRY_IR_FORMAT = 'cad-geometry-ir' as const;
export const GEOMETRY_IR_VERSION = 1 as const;
export type NodeId = string;
export type Dimension = 'length' | 'scalar';

export interface CadGeometryProgram {
  readonly format: typeof GEOMETRY_IR_FORMAT;
  readonly languageVersion: typeof GEOMETRY_IR_VERSION;
  readonly units: { readonly length: 'mm'; readonly angle: 'rad'; readonly handedness: 'right'; readonly up: 'Z' };
  readonly modelId: string;
  readonly nodes: readonly GeometryNode[];
  readonly outputs: readonly { readonly id: string; readonly node: NodeId; readonly role?: string }[];
}

export type NumericInput =
  | { readonly kind: 'literal'; readonly value: number; readonly dimension: Dimension }
  | { readonly kind: 'parameter'; readonly node: NodeId; readonly scale?: number; readonly offset?: number };

export interface ParameterNode {
  readonly id: NodeId;
  readonly kind: 'parameter';
  readonly name: string;
  readonly dimension: Dimension;
  readonly value: number;
}

export interface RectangularPrismNode {
  readonly id: NodeId;
  readonly kind: 'operation';
  readonly op: 'solid.rectangular_prism';
  readonly width: NumericInput;
  readonly height: NumericInput;
  readonly depth: NumericInput;
}

export interface CylinderNode {
  readonly id: NodeId;
  readonly kind: 'operation';
  readonly op: 'solid.cylinder';
  readonly radius: NumericInput;
  readonly height: NumericInput;
}

export interface TranslateNode {
  readonly id: NodeId;
  readonly kind: 'operation';
  readonly op: 'geometry.translate';
  readonly geometry: NodeId;
  readonly offset: readonly [NumericInput, NumericInput, NumericInput];
}

export interface SubtractNode {
  readonly id: NodeId;
  readonly kind: 'operation';
  readonly op: 'solid.subtract';
  readonly target: NodeId;
  readonly tool: NodeId;
}

/** Explicit kernel-level extrusion of a closed planar profile, used when serializing solved native sketches. */
export interface ProfileExtrusionNode {
  readonly id: NodeId;
  readonly kind: 'operation';
  readonly op: 'solid.extrude_profile';
  readonly profile: PlanarProfile;
  readonly distance: NumericInput;
  readonly direction: Vec3;
  /** Optional override for a circular outer profile, so radius remains an editable graph value. */
  readonly radius?: NumericInput;
}

/**
 * A feature the language does not build yet. It keeps the feature's full content, so no model is lost when a feature
 * is not in the language. The executor reports it as unsupported and never guesses its geometry.
 */
export interface OpaqueNode {
  readonly id: NodeId;
  readonly kind: 'opaque';
  /** The feature's kind in the document, for example 'hole' or 'fillet'. */
  readonly feature: string;
  /** The feature's content, as plain JSON. */
  readonly payload: unknown;
}

export type GeometryNode = ParameterNode | RectangularPrismNode | CylinderNode | TranslateNode | SubtractNode | ProfileExtrusionNode | OpaqueNode;
export type GraphEdit =
  | { readonly kind: 'set_parameter'; readonly node: NodeId; readonly value: number }
  | { readonly kind: 'add_node'; readonly node: GeometryNode }
  | { readonly kind: 'set_output'; readonly output: string; readonly node: NodeId }
  | { readonly kind: 'add_output'; readonly output: { readonly id: string; readonly node: NodeId; readonly role?: string } };

export interface GeometryGraphDelta { readonly baseHash: string; readonly edits: readonly GraphEdit[] }
export interface GeometryDiagnostic { readonly code: 'INVALID_PROGRAM' | 'STALE_BASE' | 'KERNEL_FAILURE' | 'UNSUPPORTED'; readonly message: string; readonly nodeId?: NodeId }
export interface NodeGeometryResult { readonly nodeId: NodeId; readonly kernel: KernelResult; /** Runtime-only; never persist. */ readonly token: ShapeToken }
export interface CompiledGeometryProgram {
  readonly programHash: string;
  readonly program: CadGeometryProgram;
  readonly nodes: ReadonlyMap<NodeId, NodeGeometryResult>;
  readonly outputProperties: ReadonlyMap<string, Properties>;
  readonly outputMeshes: ReadonlyMap<string, TessellationResult>;
  dispose(): Promise<void>;
}
