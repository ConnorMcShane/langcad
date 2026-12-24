// Shared test data for the P7-00 step kinds: one well-formed example of each kind, added to the sample part.
import type { Feature, ModelDocument, ProfileRef, TopoRef } from '../src/schema/types';
import { sampleDocument } from '../src/testing/fixtures';

export const SHA = 'ab'.repeat(32);

export function faceRef(featureId: string, key: string, centroid: [number, number, number] = [20, 10, 10]): TopoRef {
  return {
    featureId,
    type: 'face',
    key,
    fingerprint: { type: 'face', geom: 'cylinder', area: 100, centroid, axis: [0, 0, 1], radius: 3 },
    cardinality: 'one',
  };
}

export function profile(sketchId: string, prefix: string): ProfileRef {
  return { sketchId, outer: [1, 2, 3, 4].map((i) => `${prefix}${i}`), holes: [] };
}

/** One well-formed feature of each new kind, all of them valid against the sample part (features s1, f2, f3, s4, f5, f6). */
export function newKindFeatures(): Feature[] {
  return [
    {
      id: 'f7',
      name: 'Split 1',
      kind: 'split',
      suppressed: false,
      target: 'f2',
      plane: { kind: 'origin', plane: 'XY' },
      keep: 'both',
      flip: false,
    },
    {
      id: 'f8',
      name: 'Helix 1',
      kind: 'helix',
      suppressed: false,
      start: { kind: 'radius', radius: { expr: 'width / 8' }, axis: { kind: 'originAxis', axis: 'Z' } },
      pitch: { expr: '2 mm' },
      size: { kind: 'turns', turns: { expr: '4' } },
      hand: 'right',
    },
    {
      id: 'f9',
      name: 'Sweep 1',
      kind: 'sweep',
      suppressed: false,
      profiles: [profile('s1', 'e')],
      path: { kind: 'helix', featureId: 'f8' },
      corner: 'mitre',
      orientation: 'fixed',
      twist: { expr: '15 deg' },
      operation: 'newBody',
    },
    {
      id: 'f10',
      name: 'Loft 1',
      kind: 'loft',
      suppressed: false,
      profiles: [profile('s1', 'e'), profile('s4', 'q')],
      endPoint: { kind: 'sketchPoint', sketchId: 's4', point: 'qp1' },
      ruled: true,
      operation: 'join',
      target: 'f2',
    },
    {
      id: 'f11',
      name: 'Thread 1',
      kind: 'thread',
      suppressed: false,
      target: 'f2',
      threadType: 'external',
      subject: { kind: 'face', face: faceRef('f2', 'f2/lat:e1') },
      standard: 'ISO-metric',
      size: 'M6',
      pitch: { expr: '1 mm' },
      length: { kind: 'length', value: { expr: '8 mm' } },
      hand: 'right',
      clearance: { expr: '0.2 mm' },
      representation: 'drawn',
    },
    {
      id: 'f12',
      name: 'Delete body 1',
      kind: 'deleteBody',
      suppressed: false,
      bodies: ['f9'],
    },
    {
      id: 'f13',
      name: 'Import 1',
      kind: 'import',
      suppressed: false,
      source: { fileName: 'bracket.step', format: 'step', units: 'mm', sha256: SHA, bytes: 4_800_000, storage: 'blob' },
    },
    {
      id: 'f14',
      name: 'Extrude 3',
      kind: 'extrude',
      suppressed: false,
      profiles: [profile('s4', 'q')],
      direction: { kind: 'oneSide', flip: false },
      extent: { kind: 'toPlane', plane: { kind: 'origin', plane: 'XY' }, offset: { expr: '2 mm' } },
      operation: 'join',
      target: 'f13',
    },
  ];
}

/** The sample part with one of each new kind after it. */
export function allKindsDocument(): ModelDocument {
  const base = sampleDocument();
  return { ...base, features: [...base.features, ...newKindFeatures()] };
}

/** The feature with this id, typed as the caller expects. */
export function featureOf<K extends Feature['kind']>(doc: ModelDocument, id: string, kind: K): Extract<Feature, { kind: K }> {
  const f = doc.features.find((x) => x.id === id);
  if (!f || f.kind !== kind) throw new Error(`no ${kind} feature ${id}`);
  return f as Extract<Feature, { kind: K }>;
}
