import { describe, expect, it } from 'vitest';
import type { DetectedRegion, SketchOutput } from '@cad/document';
import type { SketchEntity } from '../sketch/model/types';
import { buildDisplaySketch, pickRegion, regionAt } from './finished-sketch';

const line = (id: string, a: [number, number], b: [number, number]) => ({ id, kind: 'line' as const, pieces: { kind: 'line' as const, start: a, end: b } });
const piece = (entity: string, curve: DetectedRegion['outer']['pieces'][number]['curve']) => ({ entity, id: entity, index: 0, count: 1, curve });

function plateWithHole(): { entities: SketchEntity[]; output: SketchOutput } {
  const pts = [[0, 0], [60, 0], [60, 40], [0, 40]] as const;
  const entities: SketchEntity[] = [
    ...pts.map(([x, y], i) => ({ id: `p${i}`, kind: 'point' as const, x, y })),
    ...[0, 1, 2, 3].map((i) => ({ id: `l${i}`, kind: 'line' as const, start: `p${i}`, end: `p${(i + 1) % 4}` })),
    { id: 'c', kind: 'circle' as const, center: 'pc', radius: 5 },
    { id: 'pc', kind: 'point' as const, x: 30, y: 20 },
  ];
  const outerPieces = [0, 1, 2, 3].map((i) => piece(`l${i}`, { kind: 'line', start: [pts[i]![0], pts[i]![1]], end: [pts[(i + 1) % 4]![0], pts[(i + 1) % 4]![1]] }));
  const circle = piece('c', { kind: 'circle', center: [30, 20], radius: 5 });
  const plate: DetectedRegion = {
    key: 'plate',
    outer: { entities: ['l0', 'l1', 'l2', 'l3'], pieces: outerPieces },
    holes: [{ entities: ['c'], pieces: [circle] }],
    area: 60 * 40 - Math.PI * 25,
    ambiguous: false,
  };
  const disc: DetectedRegion = { key: 'disc', outer: { entities: ['c'], pieces: [circle] }, holes: [], area: Math.PI * 25, ambiguous: false };
  const output = { frame: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, regions: [plate, disc] } as unknown as SketchOutput;
  return { entities, output };
}

describe('finished sketch display', () => {
  it('a point in the open part of a plate picks the plate; in the hole it picks the disc; outside, nothing', () => {
    const { entities, output } = plateWithHole();
    const s = buildDisplaySketch({ sketchId: 'sk', name: 'Sketch 1', entities, output });
    expect(regionAt(s, { x: 5, y: 5 })?.key).toBe('plate');
    expect(regionAt(s, { x: 30, y: 20 })?.key).toBe('disc');
    expect(regionAt(s, { x: 70, y: 5 })).toBeNull();
  });

  it('keeps the document region keys and the entity ids a ProfileRef needs', () => {
    const { entities, output } = plateWithHole();
    const s = buildDisplaySketch({ sketchId: 'sk', name: 'Sketch 1', entities, output });
    const plate = s.regions.find((r) => r.key === 'plate')!;
    expect(plate.outerIds).toEqual(['l0', 'l1', 'l2', 'l3']);
    expect(plate.holeIds).toEqual([['c']]);
  });

  it('a ray from above picks the plate in the XY plane, and the drawn curves exclude nothing visible', () => {
    const { entities, output } = plateWithHole();
    const s = buildDisplaySketch({ sketchId: 'sk', name: 'Sketch 1', entities, output });
    const hit = pickRegion([s], [5, 5, 100], [0, 0, -1]);
    expect(hit?.region.key).toBe('plate');
    expect(pickRegion([s], [70, 5, 100], [0, 0, -1])).toBeNull();
    expect(s.curves.length).toBeGreaterThan(0);
  });
});
