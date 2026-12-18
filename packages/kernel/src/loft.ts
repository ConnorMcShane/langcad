/**
 * Lofts: the kernel operation `loft` (contract.ts). Research: docs/RESEARCH/R6_SWEEP_LOFT_THREAD_IMPORT.md section 3.
 *
 * A loft joins two or more section profiles (outer loops, no holes). Each lateral face is named by the section edge it
 * came from and the span it covers: `lat:<label>@<s>-<s+1>` between two sections, or `lat:<label>@apex-0` and
 * `lat:<label>@<n>-apex` next to an apex. A smooth loft has one face per edge across all sections, named `lat:<label>`.
 * The span is read from the face's own vertices, matched to the section vertices, so a face whose span does not match
 * a rule is left unnamed rather than guessed.
 *
 * The engine has no tangent or guide conditions at the ends (occt-wasm does not expose them). A loft meets each end
 * section normal to it, or stops at a point.
 */
import { KernelError } from './errors.js';
import type { Handle } from './occt/adapter.js';
import type { Kernel, Scope, SweepResult } from './kernel.js';
import type { HistoryMapping, OutAddr } from './contract.js';
import { MIN_VOLUME, checkProfile, degenerate, invalid, vec3 } from './validate.js';
import { buildLoops, positionsIn, profileFrame, profileLabels, solidOfRaw, type ProfileInput } from './sweep.js';
import type { PlanarProfile, Vec3 } from './types.js';

export interface LoftSpec {
  ruled: boolean;
  startPoint?: Vec3;
  endPoint?: Vec3;
}

const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The 3D corner points of a section: its start and each segment end (a circle has its seam point). */
function sectionVertices(planar: PlanarProfile): Vec3[] {
  const f = profileFrame(planar);
  const loop = planar.outer;
  if (loop.kind === 'ellipse') throw invalid('loft', 'A loft cannot use an ellipse yet. Extrude the ellipse, or use a circle or a path.');
  if (loop.kind === 'circle') return [f.to3([loop.center[0] + loop.radius, loop.center[1]])];
  const pts: Vec3[] = [f.to3(loop.start)];
  for (const seg of loop.segments) pts.push(f.to3(seg.kind === 'spline' ? seg.through[seg.through.length - 1]! : seg.to));
  return pts;
}

export function loftSolid(kernel: Kernel, sections: readonly ProfileInput[], spec: LoftSpec, s: Scope): SweepResult {
  const occt = kernel.occt;
  if (sections.length < 2) throw invalid('loft', 'a loft needs at least two sections');
  if (typeof spec.ruled !== 'boolean') throw invalid('loft', 'ruled must be true or false');
  sections.forEach((sec, i) => {
    if ((sec.planar.holes ?? []).length > 0) {
      throw new KernelError({ reason: 'UNSUPPORTED_OPERATION', feature: 'loft', message: `section ${i} has holes: a loft takes profiles without holes (a sweep takes holes)` });
    }
    checkProfile(sec.planar, 'loft');
  });
  const n = sections.length;
  const frames = sections.map((sec) => profileFrame(sec.planar));
  const apexOf = (name: 'startPoint' | 'endPoint', section: number): Vec3 | undefined => {
    const p = spec[name];
    if (p === undefined) return undefined;
    const v = vec3('loft', name, p);
    const f = frames[section]!;
    const d = Math.abs(f.n[0] * (v[0] - f.o[0]) + f.n[1] * (v[1] - f.o[1]) + f.n[2] * (v[2] - f.o[2]));
    if (d < 1e-6) throw degenerate('loft', `${name} lies in the plane of its neighbouring section, so the loft would have no height there`);
    return v;
  };
  const apexStart = apexOf('startPoint', 0);
  const apexEnd = apexOf('endPoint', n - 1);

  // Each section's wire, its construction-edge labels and its positions in the wire.
  const wires = sections.map((sec) => buildLoops(occt, s, sec.planar)[0]!);
  const labels = sections.map((sec) => profileLabels(sec.planar));
  const positions = wires.map((w) => positionsIn(occt, s, w.wire, w.edges));
  const vertices3 = sections.map((sec) => sectionVertices(sec.planar));
  const apexHandles: { start?: Handle; end?: Handle } = {};
  if (apexStart !== undefined) apexHandles.start = s.own(occt.vertex(apexStart));
  if (apexEnd !== undefined) apexHandles.end = s.own(occt.vertex(apexEnd));

  const raw = occt.loftWithHistory(
    wires.map((w) => w.wire),
    spec.ruled,
    apexHandles,
  );
  const { solid, faceMap } = solidOfRaw(occt, s, raw.result);
  const faces = occt.subShapes(solid, 'face').map((f) => s.own(f));

  // Which (section, edge) each lateral face came from. The library lists each section edge with the faces it made.
  const columns = new Map<number, { section: number; wireEdge: number }[]>();
  const arr = raw.edgeGeneratedIndexed;
  for (let i = 0; i < arr.length; ) {
    const section = arr[i]!;
    const wireEdge = arr[i + 1]!;
    const count = arr[i + 2]!;
    for (let g = 0; g < count; g++) {
      const kind = arr[i + 3 + 2 * g]!;
      const pos = arr[i + 4 + 2 * g]!;
      if (kind !== 4) continue;
      const p = faceMap(pos);
      if (p < 0) continue;
      columns.set(p, [...(columns.get(p) ?? []), { section, wireEdge }]);
    }
    i += 3 + 2 * count;
  }

  const startCaps = raw.firstShapeIndexed.map(faceMap).filter((p) => p >= 0);
  const endCaps = raw.lastShapeIndexed.map(faceMap).filter((p) => p >= 0);
  const origins: { face: number; origin: string }[] = [];
  const mappings = new Map<string, HistoryMapping>();
  const add = (relation: HistoryMapping['relation'], input: number, kind: 'edge' | 'face', index: number, to: OutAddr[]) => {
    const key = `${relation}:${input}:${kind}:${index}`;
    const existing = mappings.get(key);
    if (existing) existing.to.push(...to);
    else mappings.set(key, { relation, from: { input, kind, index }, to: [...to] });
  };

  // Lateral faces.
  faces.forEach((f, p) => {
    if (startCaps.includes(p) || endCaps.includes(p)) return;
    const cols = columns.get(p) ?? [];
    if (cols.length === 0) return;
    // The history records the source edges whether or not the face can be named: a split section keeps its relations.
    for (const c of cols) add('generated', c.section, 'edge', c.wireEdge, [{ kind: 'face', index: p }]);
    // Span: the sections the face's own vertices sit on. An apex adds no section.
    const onSection = new Set<number>();
    let apexHit = false;
    for (const v of occt.subShapes(f, 'vertex')) {
      const pt = occt.vertexPoint(s.own(v));
      sections.forEach((_sec, i) => {
        if (vertices3[i]!.some((q) => dist(q, pt) < 1e-6)) onSection.add(i);
      });
      if ((apexStart && dist(apexStart, pt) < 1e-6) || (apexEnd && dist(apexEnd, pt) < 1e-6)) apexHit = true;
    }
    const list = [...onSection].sort((a, b) => a - b);
    let span: string | undefined;
    if (apexHit) {
      // A face to an apex touches one section, the one at that end.
      if (list.length === 1 && list[0] === 0 && apexStart) span = 'apex-0';
      else if (list.length === 1 && list[0] === n - 1 && apexEnd) span = `${n - 1}-apex`;
    } else if (!spec.ruled) {
      // A smooth face runs from the first section to the last, through the middle ones: one face per edge, no span.
      if (list.length >= 2 && list[0] === 0 && list[list.length - 1] === n - 1) span = '';
    } else if (list.length === 2 && list[1] === list[0]! + 1) {
      span = `${list[0]}-${list[1]}`;
    }
    if (span === undefined) return;
    const names = [...new Set(cols.map((c) => labels[c.section]![positions[c.section]!.indexOf(c.wireEdge)] ?? '?'))];
    if (names.includes('?')) return;
    origins.push({ face: p, origin: `lat:${names.join('|')}${span ? `@${span}` : ''}` });
  });
  // Caps: the first section's face and the last section's face.
  for (const p of startCaps) {
    origins.push({ face: p, origin: 'cap:start' });
    add('modified', 0, 'face', 0, [{ kind: 'face', index: p }]);
  }
  for (const p of endCaps) {
    origins.push({ face: p, origin: 'cap:end' });
    add('modified', n - 1, 'face', 0, [{ kind: 'face', index: p }]);
  }
  // The caps of a section that is not an end of the loft (or an end with an apex) are not in the result: deleted.
  sections.forEach((_sec, i) => {
    const isStartCap = i === 0 && apexStart === undefined;
    const isEndCap = i === n - 1 && apexEnd === undefined;
    if (!isStartCap && !isEndCap) add('deleted', i, 'face', 0, []);
  });
  sections.forEach((_sec, i) => {
    for (const pos of positions[i]!) {
      if (!mappings.has(`generated:${i}:edge:${pos}`)) {
        throw new KernelError({ reason: 'INVALID_RESULT', feature: 'history', message: `section ${i} edge ${pos} has no face after the loft` });
      }
    }
  });

  const solids = occt.subShapeCount(solid, 'solid');
  if (solids !== 1) throw new KernelError({ reason: 'LOFT_FAILED', feature: 'loft', message: `the loft gave ${solids} solids, expected 1` });
  if (!occt.isValid(solid)) throw new KernelError({ reason: 'INVALID_RESULT', feature: 'loft', message: 'the loft fails validity' });
  if (!occt.edgeFaces(solid).every((f) => f.length === 2)) {
    throw new KernelError({ reason: 'INVALID_RESULT', feature: 'loft', message: 'the loft is open: an edge has no second face' });
  }
  if (!(occt.volume(solid) > MIN_VOLUME)) throw new KernelError({ reason: 'LOFT_FAILED', feature: 'loft', message: 'the loft has no volume' });
  return { body: s.keep(solid), history: [...mappings.values()], origins };
}
