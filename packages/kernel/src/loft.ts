/**
 * Lofts: the kernel operation `loft` (contract.ts). Research: docs/notes/RESEARCH/R6_SWEEP_LOFT_THREAD_IMPORT.md section 3.
 *
 * A loft joins two or more section profiles (outer loops, no holes). Each lateral face is named by the section edge it
 * came from and the span it covers: `lat:<label>@<s>-<s+1>` between two sections, or `lat:<label>@apex-0` and
 * `lat:<label>@<n>-apex` next to an apex. A smooth loft has one face per edge across all sections, named `lat:<label>`.
 * The span is read from the face's own vertices, matched to the section vertices. Where a section is split to match the
 * other one (a circle that meets a square), the face's corners are not the section's, but a loft with no point at an end
 * leaves no choice when it is smooth or has two sections: each side runs from the first to the last. A face whose span
 * is still not known is left unnamed rather than guessed. The pieces of one side are numbered along it: `lat:<label>.1`.
 *
 * The engine has no tangent or guide conditions at the ends (occt-wasm does not expose them). A loft meets each end
 * section normal to it, or stops at a point.
 */
import { KernelError } from './errors.js';
import type { Handle, OcctAdapter } from './occt/adapter.js';
import type { Kernel, Scope, SweepResult } from './kernel.js';
import type { HistoryMapping, OutAddr } from './contract.js';
import { MIN_VOLUME, checkProfile, degenerate, invalid, vec3 } from './validate.js';
import { buildLoops, positionsIn, profileFrame, profileLabels, solidOfRaw, type BuiltLoop, type ProfileInput } from './sweep.js';
import type { PlanarProfile, Vec3 } from './types.js';

export interface LoftSpec {
  ruled: boolean;
  startPoint?: Vec3;
  endPoint?: Vec3;
}

const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The 3D corner points of a section: its start and each segment end. A circle and an ellipse have the one point where they close. */
function sectionVertices(occt: OcctAdapter, planar: PlanarProfile, wire: BuiltLoop): Vec3[] {
  const f = profileFrame(planar);
  const loop = planar.outer;
  if (loop.kind === 'ellipse' || loop.kind === 'circle') return [occt.curvePoint(wire.edges[0]!, occt.curveRange(wire.edges[0]!).first)];
  const pts: Vec3[] = [f.to3(loop.start)];
  for (const seg of loop.segments) pts.push(f.to3(seg.kind === 'spline' ? seg.through[seg.through.length - 1]! : seg.to));
  return pts;
}

/** The long axis of an ellipse may turn this far from one section to the next: beyond it, either way round is as good a guess. */
const MOST_TURN = Math.cos(Math.PI / 4 + 1e-6);

/**
 * The outline of each section. The library joins the starts of the outlines, so where an ellipse starts decides how the loft twists:
 * each starts at the end of its long axis that lies nearest to that of the section before, and a circle between ellipses at that side too.
 */
function sectionLoops(occt: OcctAdapter, s: Scope, sections: readonly ProfileInput[]): BuiltLoop[] {
  const long = (planar: PlanarProfile): Vec3 | undefined => {
    const loop = planar.outer;
    if (loop.kind !== 'ellipse') return undefined;
    const f = profileFrame(planar);
    const [a, b] = [f.to3([Math.cos(loop.rotation), Math.sin(loop.rotation)]), f.to3([0, 0])];
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  };
  let way = sections.map((x) => long(x.planar)).find((x) => x !== undefined);
  if (way === undefined) return sections.map((x) => buildLoops(occt, s, x.planar)[0]!);
  return sections.map(({ planar }) => {
    const loop = planar.outer;
    if (loop.kind !== 'ellipse' && loop.kind !== 'circle') return buildLoops(occt, s, planar)[0]!;
    const f = profileFrame(planar);
    let dir = long(planar);
    // An ellipse that is as wide as it is high has no long axis of its own.
    if (loop.kind === 'ellipse' && loop.majorRadius - loop.minorRadius > 1e-6 * loop.majorRadius) {
      const turn = dir![0] * way![0] + dir![1] * way![1] + dir![2] * way![2];
      if (Math.abs(turn) < MOST_TURN) throw new KernelError({
        reason: 'LOFT_FAILED',
        feature: 'loft',
        message: 'an ellipse turns too far from one section to the next',
        likelyCause: 'The long side of the ellipse turns by more than 45 degrees from one section to the next, so which way it goes is a guess. Put another section between the two.',
      });
      if (turn < 0) dir = [-dir![0], -dir![1], -dir![2]];
      way = dir;
    } else {
      const up = way![0] * f.n[0] + way![1] * f.n[1] + way![2] * f.n[2];
      dir = [way![0] - up * f.n[0], way![1] - up * f.n[1], way![2] - up * f.n[2]];
    }
    const [major, minor] = loop.kind === 'ellipse' ? [loop.majorRadius, loop.minorRadius] : [loop.radius, loop.radius];
    const edge = s.own(occt.ellipseEdge(f.to3(loop.center), f.n, dir!, major, minor));
    return { wire: s.own(occt.wire([edge])), edges: [edge] };
  });
}

export function loftSolid(kernel: Kernel, sections: readonly ProfileInput[], spec: LoftSpec, s: Scope): SweepResult {
  const occt = kernel.occt;
  if (sections.length < (spec.startPoint || spec.endPoint ? 1 : 2)) throw invalid('loft', 'a loft needs at least two sections, or one and a point');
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
  const wires = sectionLoops(occt, s, sections);
  const labels = sections.map((sec) => profileLabels(sec.planar));
  const positions = wires.map((w) => positionsIn(occt, s, w.wire, w.edges));
  const vertices3 = sections.map((sec, i) => sectionVertices(occt, sec.planar, wires[i]!));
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
  interface Side { readonly face: number; readonly name: string; readonly span: string; readonly along: number | undefined }
  const sides: Side[] = [];
  // How far along the straight or curved side of an outline a face lies: the pieces of one side are counted in this order.
  const alongSide = (f: Handle, cols: readonly { section: number; wireEdge: number }[]): number | undefined => {
    const c = cols.find((x) => sections[x.section]!.planar.outer.kind === 'path');
    const edge = c && wires[c.section]!.edges[positions[c.section]!.indexOf(c.wireEdge)];
    if (edge === undefined) return undefined;
    const range = occt.curveRange(edge);
    const [a, b, m] = [occt.curvePoint(edge, range.first), occt.curvePoint(edge, range.last), occt.surfaceCenter(f)];
    return (m[0] - a[0]) * (b[0] - a[0]) + (m[1] - a[1]) * (b[1] - a[1]) + (m[2] - a[2]) * (b[2] - a[2]);
  };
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
    if (span === undefined && !apexStart && !apexEnd && (!spec.ruled || n === 2)) span = spec.ruled ? '0-1' : '';
    if (span === undefined) return;
    const names = [...new Set(cols.map((c) => labels[c.section]![positions[c.section]!.indexOf(c.wireEdge)] ?? '?'))];
    if (names.includes('?')) return;
    sides.push({ face: p, name: `lat:${names.join('|')}`, span: span ? `@${span}` : '', along: alongSide(f, cols) });
  });
  // A side that the other section splits (a square's side, where a circle starts) gives several faces: they are numbered.
  for (const a of sides) {
    const same = sides.filter((b) => b.name === a.name && b.span === a.span);
    if (same.length === 1) origins.push({ face: a.face, origin: a.name + a.span });
    else if (same.every((b) => b.along !== undefined && (b === a || Math.abs(b.along - a.along!) > 1e-6))) {
      origins.push({ face: a.face, origin: `${a.name}.${same.filter((b) => b.along! < a.along!).length + 1}${a.span}` });
    }
  }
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
  // A face that goes all the way round meets itself along its seam: that edge has one face, and is no gap.
  const round = sections.some((sec) => sec.planar.outer.kind === 'circle' || sec.planar.outer.kind === 'ellipse');
  const seams = new Set(round ? [...columns].flatMap(([p, cols]) => (cols.some((c) => ['circle', 'ellipse'].includes(sections[c.section]!.planar.outer.kind)) ? [p] : [])) : []);
  if (!occt.edgeFaces(solid).every((f) => f.length === 2 || (f.length === 1 && seams.has(f[0]!)))) {
    throw new KernelError({ reason: 'INVALID_RESULT', feature: 'loft', message: 'the loft is open: an edge has no second face' });
  }
  if (!(occt.volume(solid) > MIN_VOLUME)) throw new KernelError({ reason: 'LOFT_FAILED', feature: 'loft', message: 'the loft has no volume' });
  return { body: s.keep(solid), history: [...mappings.values()], origins };
}
