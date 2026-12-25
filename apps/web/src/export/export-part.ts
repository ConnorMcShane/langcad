// Exporting the built part (P2-03d): STL for 3D printing, STEP for other CAD programs, 3MF for slicers (P2-05). Plain TypeScript, no React.
//
// The kernel does the geometry. The worker tessellates for STL and writes STEP, and the file's bytes come back as a
// transferred buffer, so the main thread only chooses the bodies, the deflection and the file name, checks the model,
// and turns the kernel's failures into ExportErrors that name the part and the likely cause.
//
// Several parts:
//   - STL: every selected body is written into one binary file, with the triangles of all of them. The bodies are not
//     fused, so each keeps its own closed surface. Overlapping bodies stay as separate shells, which slicers accept.
//   - STEP: each body is a named product under one top product named after the project. A single body is one product
//     named after the project.
//   - 3MF: each body is one object named after the body, in millimetres, with the application's name in its metadata. The
//     kernel writes each body as a binary STL (the same tessellation as STL); the 3MF writer welds it and zips it in a worker.
//   - GLB: each body is a named node and mesh. glTF is in metres and Y up, so the writer converts the model's millimetres
//     and Z up. No part colours: the app keeps none per part, only one body colour from the theme.
//   - OBJ: each body is a named object. OBJ has no unit, so the file's header says the numbers are millimetres and Z is up.
// Units: STEP is written in millimetres and says so. STL has no unit field; its numbers are millimetres, as the model's.
//
// The model: export reads the last valid model (the bodies on screen). It never reads a model that is being rebuilt,
// so a caller waits with readBuiltModel() first. A failed feature is not exported unless the caller allows it.

import { KernelError } from '@cad/kernel';
import { safeFileStem } from '@cad/persistence';
import { plainReason, type Bounds, type Id } from '@cad/document';
import { KernelGeometry } from '@cad/engine';
import type { BuiltBody, BuiltModel, ModellingController } from '../modelling/modelling-controller';
import { PRODUCT_NAME } from '@cad/config';
import { runThreeMfInWorker, ThreeMfCancelled, type ThreeMfRunner } from './threemf/run-threemf';
import { runMeshFormatInWorker, MeshFormatCancelled, type MeshFormatRunner } from './mesh-formats/run-mesh-format';
import type { MeshPart } from './mesh-formats/mesh';
import { meshFromBinaryStl } from './mesh-formats/stl-mesh';

export type ExportFormat = 'stl' | 'step' | '3mf' | 'glb' | 'obj';
export type StlQuality = 'draft' | 'normal' | 'fine';
/** One chosen part, or every part that is not hidden. */
export type PartChoice = { readonly kind: 'visible' } | { readonly kind: 'body'; readonly bodyId: Id };

export interface ExportChoice {
  readonly format: ExportFormat;
  readonly part: PartChoice;
  /** Used for STL only. */
  readonly quality: StlQuality;
}

/** What the export is made from: the model as built, the project's name, and the bodies the user hid. */
export interface ExportInput {
  readonly model: BuiltModel;
  readonly projectName: string;
  readonly hiddenBodies: readonly Id[];
  /** The colour of a part, as '#rrggbb', by body. Written to 3MF and GLB files. */
  readonly colours?: ReadonlyMap<Id, string>;
}

export interface ExportOptions {
  /** Cancels the export. A request not yet started is dropped; a running one finishes and its bytes are discarded. */
  readonly signal?: AbortSignal;
  /** Allows exporting the last good shape while a feature has failed. The user has to choose this. */
  readonly allowLastGood?: boolean;
  /** Makes the 3MF bytes. Defaults to the worker; tests pass the writer itself. */
  readonly threeMfRunner?: ThreeMfRunner;
  /** Makes the GLB or OBJ bytes. Defaults to the worker; tests pass the writer itself. */
  readonly meshFormatRunner?: MeshFormatRunner;
}

export interface ExportFile {
  /** A file name that is safe on macOS and Windows, from the project name. */
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

export type ExportErrorCode =
  | 'NOTHING_TO_EXPORT'
  | 'NO_VISIBLE_PART'
  | 'PART_NOT_FOUND'
  | 'FEATURE_FAILED'
  | 'STALE_MODEL'
  | 'EXPORT_FAILED'
  | 'CANCELLED';

/** A problem with the export, in words. `feature` names the part, feature or format it is about. */
export class ExportError extends Error {
  readonly code: ExportErrorCode;
  readonly feature: string;
  readonly likelyCause: string | undefined;

  constructor(code: ExportErrorCode, message: string, feature: string, likelyCause?: string) {
    super(message);
    this.name = 'ExportError';
    this.code = code;
    this.feature = feature;
    this.likelyCause = likelyCause;
  }
}

/**
 * STL tessellation per quality. `fraction` is the chord (linear) deflection as a share of the diagonal of the parts being
 * exported, so it scales with the part. `angular` is the largest angle in radians between neighbouring facets, fixed. Draft
 * is small and quick; Fine keeps a hole's circle within a few hundredths of a percent of its area.
 */
export const QUALITY: Readonly<Record<StlQuality, { readonly label: string; readonly fraction: number; readonly angular: number }>> = {
  draft: { label: 'Draft', fraction: 0.004, angular: 0.5 },
  normal: { label: 'Normal', fraction: 0.001, angular: 0.25 },
  fine: { label: 'Fine', fraction: 0.00025, angular: 0.12 },
};
/** Limits on the chord deflection in mm: finer than 1 µm is wasted, and coarser than 1 mm would show facets on any part. */
export const DEFLECTION_MIN_MM = 0.001;
export const DEFLECTION_MAX_MM = 1;

/** The chord deflection in mm for a quality, scaled to the parts' size and kept within the limits. */
export function stlDeflection(quality: StlQuality, bounds: readonly Bounds[]): number {
  if (bounds.length === 0) throw new ExportError('NOTHING_TO_EXPORT', 'There is nothing to export yet.', 'the model');
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const b of bounds) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, b.min[i]!);
      max[i] = Math.max(max[i]!, b.max[i]!);
    }
  }
  const diagonal = Math.hypot(max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!);
  return Math.min(DEFLECTION_MAX_MM, Math.max(DEFLECTION_MIN_MM, diagonal * QUALITY[quality].fraction));
}

/** The file name for the project: its name made safe for macOS and Windows, with the format's extension. */
export function exportFileName(projectName: string, format: ExportFormat): string {
  // A leading dot would hide the file on macOS, so it is removed before the name is made safe.
  const stem = safeFileStem(projectName.trim().replace(/^\.+/, '') || 'Untitled part');
  return `${stem}.${format}`;
}

export function mimeTypeOf(format: ExportFormat): string {
  if (format === 'stl') return 'model/stl';
  if (format === '3mf') return 'model/3mf';
  if (format === 'glb') return 'model/gltf-binary';
  if (format === 'obj') return 'model/obj';
  return 'application/step';
}

/**
 * The bodies a choice exports, checked against the model. Throws an ExportError that says why there is nothing to
 * export. A failed feature is not checked here: the caller decides about the last good shape.
 */
export function selectBodies(model: BuiltModel, hiddenBodies: readonly Id[], part: PartChoice): BuiltBody[] {
  if (model.bodies.length === 0) {
    if (model.status === 'failed') {
      const name = model.failure?.featureName ?? 'A feature';
      throw new ExportError('NOTHING_TO_EXPORT', `${name} failed before any body was built, so there is no earlier shape to export.`, name, model.failure?.likelyCause);
    }
    throw new ExportError('NOTHING_TO_EXPORT', 'There is nothing to export yet. Add a feature that makes a body, such as an extrude.', 'the model');
  }
  if (part.kind === 'body') {
    const body = model.bodies.find((b) => b.bodyId === part.bodyId);
    if (!body) throw new ExportError('PART_NOT_FOUND', 'That part is not in the model any more. Choose another part.', 'the part');
    return [body];
  }
  const visible = model.bodies.filter((b) => !hiddenBodies.includes(b.bodyId));
  if (visible.length === 0) {
    throw new ExportError('NO_VISIBLE_PART', 'Every part is hidden. Show a part, or choose one part to export.', 'the part');
  }
  return visible;
}

/**
 * Exports the chosen parts of a built model. Resolves with the file, or rejects with an ExportError. The geometry runs
 * in the kernel worker; nothing here blocks the main thread.
 */
export async function exportPart(input: ExportInput, choice: ExportChoice, options: ExportOptions = {}): Promise<ExportFile> {
  const { model } = input;
  const bodies = selectBodies(model, input.hiddenBodies, choice.part);
  const partNames = bodies.map((b) => b.name).join(', ');

  if (model.status === 'failed' && options.allowLastGood !== true) {
    const name = model.failure?.featureName ?? 'A feature';
    throw new ExportError(
      'FEATURE_FAILED',
      `${name} failed, so the shape on screen is the last good one, from before it. Export that shape?`,
      name,
      model.failure?.likelyCause,
    );
  }

  const kernel = model.kernel;
  if (!(kernel instanceof KernelGeometry)) {
    throw new ExportError('EXPORT_FAILED', 'This kernel cannot write files.', partNames, 'The model was built with a kernel that has no file writer.');
  }
  const client = kernel.client;
  // A body's token is valid only in the kernel session that made it. After a restart the bodies are gone.
  if (bodies.some((b) => b.sessionId !== client.sessionId)) {
    throw new ExportError(
      'STALE_MODEL',
      'The kernel was restarted, so the model has to be built again. Build it, then export.',
      partNames,
      'The geometry worker stopped and its bodies were lost.',
    );
  }

  const signal = options.signal;
  if (signal?.aborted) throw cancelled(partNames);
  const format = choice.format;
  const fileName = exportFileName(input.projectName, format);
  const colourOf = (id: Id): { color?: string } => {
    const color = input.colours?.get(id);
    return color ? { color } : {};
  };
  try {
    let bytes: Uint8Array<ArrayBuffer>;
    if (format === 'stl') {
      const deflection = stlDeflection(choice.quality, bodies.map((b) => b.bounds));
      bytes = (await client.exportStlParts(
        bodies.map((b) => b.token),
        deflection,
        QUALITY[choice.quality].angular,
        signal ? { signal } : {},
      )) as Uint8Array<ArrayBuffer>;
    } else if (format === '3mf') {
      // One binary STL per body, at the STL tessellation of the chosen quality; the writer keeps each body as its own object.
      const deflection = stlDeflection(choice.quality, bodies.map((b) => b.bounds));
      const stls: { name: string; stl: ArrayBuffer; color?: string }[] = [];
      for (const body of bodies) {
        const stl = (await client.exportStlParts([body.token], deflection, QUALITY[choice.quality].angular, signal ? { signal } : {})) as Uint8Array<ArrayBuffer>;
        if (signal?.aborted) throw cancelled(partNames);
        stls.push({ name: body.name, ...colourOf(body.bodyId), stl: stl.buffer.slice(stl.byteOffset, stl.byteOffset + stl.byteLength) as ArrayBuffer });
      }
      const run = options.threeMfRunner ?? runThreeMfInWorker;
      bytes = (await run({ parts: stls, application: PRODUCT_NAME, title: input.projectName.trim() || 'Untitled part' }, signal)) as Uint8Array<ArrayBuffer>;
    } else if (format === 'glb' || format === 'obj') {
      // Each body's triangles are the STL's: the kernel meshes a copy of the body for the export, so the file matches the STL
      // and 3MF of the same quality. The writer does the units and axes.
      const deflection = stlDeflection(choice.quality, bodies.map((b) => b.bounds));
      const parts: MeshPart[] = [];
      for (const body of bodies) {
        const stl = (await client.exportStlParts([body.token], deflection, QUALITY[choice.quality].angular, signal ? { signal } : {})) as Uint8Array;
        if (signal?.aborted) throw cancelled(partNames);
        const mesh = meshFromBinaryStl(stl);
        parts.push({ name: body.name, ...colourOf(body.bodyId), positions: mesh.positions, normals: mesh.normals, indices: mesh.indices });
      }
      const run = options.meshFormatRunner ?? runMeshFormatInWorker;
      bytes = (await run({ format, parts, generator: PRODUCT_NAME, title: input.projectName.trim() || 'Untitled part' }, signal)) as Uint8Array<ArrayBuffer>;
    } else {
      const productName = input.projectName.trim() || 'Untitled part';
      const text = await client.exportStepParts(
        bodies.map((b) => ({ token: b.token, name: b.name })),
        productName,
        signal ? { signal } : {},
      );
      bytes = new TextEncoder().encode(text);
    }
    if (signal?.aborted) throw cancelled(partNames);
    return { name: fileName, type: mimeTypeOf(format), bytes };
  } catch (e) {
    if (e instanceof ThreeMfCancelled || e instanceof MeshFormatCancelled) throw cancelled(partNames);
    throw toExportError(e, format, partNames);
  }
}

/** Waits until no edit, regeneration or tessellation is running, then reads the model. Export always reads through this. */
export async function readBuiltModel(controller: Pick<ModellingController, 'settled' | 'builtModel'>): Promise<BuiltModel> {
  await controller.settled();
  return controller.builtModel();
}

function cancelled(feature: string): ExportError {
  return new ExportError('CANCELLED', 'The export was cancelled. Nothing was downloaded.', feature);
}

/** Turns a kernel or client failure into an ExportError that names the part and the likely cause. */
function toExportError(e: unknown, format: ExportFormat, partNames: string): ExportError {
  if (e instanceof ExportError) return e;
  const label = format === 'stl' ? 'STL' : format === '3mf' ? '3MF' : format === 'glb' ? 'GLB' : format === 'obj' ? 'OBJ' : 'STEP';
  if (e instanceof KernelError) {
    if (e.code === 'CANCELLED') return cancelled(partNames);
    if (e.code === 'UNKNOWN_TOKEN') {
      return new ExportError('STALE_MODEL', 'The model changed while it was being exported. Export again.', partNames, e.likelyCause);
    }
    if (e.code === 'WORKER_CRASHED') {
      return new ExportError('EXPORT_FAILED', `The geometry worker stopped while the ${label} file was written. Export again.`, partNames, e.likelyCause);
    }
    return new ExportError('EXPORT_FAILED', `The ${label} file for ${partNames} could not be written. ${plainReason(e.reason)}`, partNames, e.likelyCause);
  }
  const detail = e instanceof Error ? e.message : String(e);
  return new ExportError('EXPORT_FAILED', `The ${label} file for ${partNames} could not be written: ${detail}`, partNames, 'Export again. If it fails again, report it with the part.');
}
