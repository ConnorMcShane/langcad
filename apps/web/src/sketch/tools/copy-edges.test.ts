// P4: the Copy edges tool. Pick acceptance is judged on the viewport's item; the projection is the same as the document's.
import { describe, expect, it } from 'vitest';
import type { Fingerprint, TopoRef } from '@cad/document';
import { frameFromReferencePlane } from '../plane/frame';
import { resolveSketch } from '../geometry/resolve';
import { acceptCopyPick, projectCopiedEdge } from './copy-edges';
import { TOOL_CATALOG, TOOL_GROUPS } from './catalog';

const top = frameFromReferencePlane('plane-xy');

function line(centroid: [number, number, number], axis: [number, number, number], length: number): Fingerprint {
  return { type: 'edge', geom: 'line', centroid, axis, length } as Fingerprint;
}

describe('acceptCopyPick', () => {
  it('accepts a body edge and names its body and topology index', () => {
    expect(acceptCopyPick({ kind: 'edge', bodyId: 'b1', index: 4 })).toEqual({ ok: true, bodyId: 'b1', index: 4 });
  });

  it('refuses nothing under the pointer, a corner, a face, a whole body and a plane, each in plain words', () => {
    const refusals = [
      acceptCopyPick(null),
      acceptCopyPick({ kind: 'vertex', bodyId: 'b1', index: 0 }),
      acceptCopyPick({ kind: 'face', bodyId: 'b1', index: 0 }),
      acceptCopyPick({ kind: 'body', bodyId: 'b1' }),
      acceptCopyPick({ kind: 'reference', id: 'plane-xy' }),
    ];
    for (const r of refusals) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message.length).toBeGreaterThan(10);
    }
  });
});

describe('projectCopiedEdge', () => {
  it('projects a straight top edge of a 60 mm block onto the Top sketch, end to end', () => {
    const r = projectCopiedEdge(line([0, -30, 10], [1, 0, 0], 60), top);
    expect(r).toEqual({ ok: true, start: { x: -30, y: -30 }, end: { x: 30, y: -30 } });
  });

  it('projects a slanted edge, keeping only the part of it in the plane', () => {
    const d = Math.SQRT1_2;
    const r = projectCopiedEdge(line([0, 0, 5], [d, 0, d], 10), top);
    expect(r.ok).toBe(true);
    if (r.ok) expect(Math.hypot(r.end.x - r.start.x, r.end.y - r.start.y)).toBeCloseTo(10 * d, 9);
  });

  it('refuses a curved edge in plain words', () => {
    const r = projectCopiedEdge({ ...line([0, 0, 0], [1, 0, 0], 10), geom: 'circle' } as Fingerprint, top);
    expect(r).toEqual({ ok: false, message: 'That edge is curved. Only straight edges can be copied yet.' });
  });

  it('refuses an edge that runs across the plane, since it projects to a point', () => {
    const r = projectCopiedEdge(line([0, 0, 0], [0, 0, 1], 10), top);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('projects to a point');
  });

  it('refuses an edge whose direction or length is not known', () => {
    expect(projectCopiedEdge({ type: 'edge', geom: 'line', centroid: [0, 0, 0] } as Fingerprint, top).ok).toBe(false);
  });
});

describe('copied edges in the editor model', () => {
  it('resolves a projectedEdge to its two points and as a line curve for sketch tools', () => {
    const ref = { featureId: 'f1', type: 'edge', key: 'k', fingerprint: line([0, 0, 0], [1, 0, 0], 10), cardinality: 'one' } as TopoRef;
    const sketch = resolveSketch([
      { id: 'p1', kind: 'point', x: 0, y: 0 },
      { id: 'p2', kind: 'point', x: 10, y: 0 },
      { id: 'ce1', kind: 'projectedEdge', source: ref, start: 'p1', end: 'p2' },
    ]);
    expect(sketch.copiedEdges).toEqual([{ entityId: 'ce1', a: { x: 0, y: 0 }, b: { x: 10, y: 0 } }]);
    expect(sketch.curves).toEqual([{ entityId: 'ce1', curve: { kind: 'line', a: { x: 0, y: 0 }, b: { x: 10, y: 0 } }, construction: false }]);
    expect(sketch.problems).toEqual([]);
  });
});

describe('the Copy edges method in the catalogue', () => {
  it('has a tooltip name, the V key, and a group of its own on the toolbar', () => {
    expect(TOOL_CATALOG.find((t) => t.kind === 'copyEdges')).toMatchObject({ label: 'Copy edges', key: 'v', shortcut: 'V', group: 'copy' });
    expect(TOOL_GROUPS.some((g) => g.id === 'copy' && g.label === 'Copy edges')).toBe(true);
  });
});
