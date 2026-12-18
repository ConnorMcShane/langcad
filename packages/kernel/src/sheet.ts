/**
 * Sheets from a chain of segments (P8-02): the wall of a rib, and a surface. The chain is built as one wire (buildPath), copied
 * by `depth`, and the two wires are joined by a ruled face per segment. That is a shell with no caps and no volume, so it is
 * a sheet body, never a solid.
 *
 * Sign rule, measured in the kernel (packages/kernel/test/p8-02-sheet.test.ts): a positive thickness of this sheet
 * (thickenSheet) grows it toward T x depth, where T is the direction of the chain. A depth along the sketch normal N makes
 * the left of the chain (N x T) the negative side. The regeneration uses this to place a rib on a named side.
 *
 * Each lateral face is labelled `lat:<segment label>`, as a sweep labels its sides, so a face of a surface has a stable name.
 */
import { KernelError } from './errors.js';
import type { Kernel, Scope, SweepResult } from './kernel.js';
import { buildPath } from './sweep.js';
import { degenerate, vec3 } from './validate.js';
import type { PathSegment3, Vec3 } from './types.js';

/** Smallest area (mm^2) a sheet may have. Below it the segments are a line, not a surface. */
const MIN_SHEET_AREA = 1e-6;

/** The library's ShapeKind code for a face in the flat edge-generated list (the same code the lofts read). */
const FACE_CODE = 4;

export function chainSheet(kernel: Kernel, start: Vec3, segments: readonly PathSegment3[], depth: Vec3, s: Scope, closed = false): SweepResult {
  const occt = kernel.occt;
  const d = vec3('chainSheet', 'depth', depth);
  if (Math.hypot(d[0], d[1], d[2]) < 1e-6) throw degenerate('chainSheet', 'the depth is zero, so the sheet has no height');
  const built = buildPath(occt, s, start, segments, { closed });
  const copy = s.own(occt.translate(built.wire, d));
  const raw = occt.sheetWithHistory([built.wire, copy]);
  const sheet = s.own(raw.result);
  if (occt.shapeType(sheet) !== 'shell') {
    throw new KernelError({ reason: 'SHEET_FAILED', feature: 'chainSheet', message: `the sheet came out as a ${occt.shapeType(sheet)}, not a shell` });
  }
  const faceCount = occt.subShapeCount(sheet, 'face');
  if (faceCount !== segments.length) {
    throw new KernelError({ reason: 'SHEET_FAILED', feature: 'chainSheet', message: `the sheet has ${faceCount} faces for ${segments.length} segments` });
  }
  if (!occt.isValid(sheet)) throw new KernelError({ reason: 'INVALID_RESULT', feature: 'chainSheet', message: 'the sheet fails validity' });
  if (!(occt.area(sheet) > MIN_SHEET_AREA)) throw new KernelError({ reason: 'SHEET_FAILED', feature: 'chainSheet', message: 'the sheet has no area' });

  // Which segments each lateral face came from: the library lists each first-wire edge with the faces it made.
  const labels = built.record.labels;
  const segmentOfEdge = (wireEdge: number): number => built.record.positions.indexOf(wireEdge);
  const columns = new Map<number, Set<number>>();
  const arr = raw.edgeGeneratedIndexed;
  for (let i = 0; i < arr.length; ) {
    const section = arr[i]!;
    const wireEdge = arr[i + 1]!;
    const count = arr[i + 2]!;
    for (let g = 0; g < count; g++) {
      const kind = arr[i + 3 + 2 * g]!;
      const pos = arr[i + 4 + 2 * g]!;
      if (kind !== FACE_CODE || section !== 0) continue;
      const seg = segmentOfEdge(wireEdge);
      if (seg < 0) continue;
      const set = columns.get(pos) ?? new Set<number>();
      set.add(seg);
      columns.set(pos, set);
    }
    i += 3 + 2 * count;
  }
  const origins: { face: number; origin: string }[] = [];
  for (let p = 0; p < faceCount; p++) {
    const segs = columns.get(p);
    if (!segs || segs.size === 0) {
      throw new KernelError({ reason: 'INVALID_RESULT', feature: 'chainSheet', message: `face ${p} of the sheet has no segment` });
    }
    const names = [...segs].sort((a, b) => a - b).map((i) => labels[i] ?? `seg${i}`);
    origins.push({ face: p, origin: `lat:${names.join('|')}` });
  }
  // The chain wire was kept for this call (buildPath keeps what it returns), so it is freed here: the sheet does not hold it.
  s.drop(built.wire);
  return { body: s.keep(sheet), history: [], origins };
}
