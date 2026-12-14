import { describe, expect, it } from 'vitest';
import { buildHighlights } from './highlight';
import type { SelectionItem } from '../model/selection';

const noVerts = () => false;

describe('buildHighlights', () => {
  it('marks a selected face and a hovered edge with their states', () => {
    const sel: SelectionItem[] = [{ kind: 'face', bodyId: 'b', index: 2 }];
    const hover: SelectionItem = { kind: 'edge', bodyId: 'b', index: 5 };
    const r = buildHighlights(sel, hover, noVerts);
    expect(r.bodies.get('b')!.faces.get(2)).toBe('selected');
    expect(r.bodies.get('b')!.edges.get(5)).toBe('hover');
    expect(r.keys['face:b:2']).toBe('selected');
    expect(r.keys['edge:b:5']).toBe('hover');
  });

  it('lets selected win over hover for the same item', () => {
    const item: SelectionItem = { kind: 'face', bodyId: 'b', index: 1 };
    const r = buildHighlights([item], item, noVerts);
    expect(r.bodies.get('b')!.faces.get(1)).toBe('selected');
    expect(r.keys['face:b:1']).toBe('selected');
  });

  it('highlights a whole body as a body state, and reports it per body', () => {
    const r = buildHighlights([{ kind: 'body', bodyId: 'b' }], null, () => true);
    expect(r.bodies.get('b')!.bodyState).toBe('selected');
    expect(r.bodies.get('b')!.showAllVertices).toBe(true);
  });

  it('reports reference items by their id, for the origin and planes', () => {
    const r = buildHighlights([{ kind: 'reference', id: 'plane-xy' }], null, noVerts);
    expect(r.keys['plane-xy']).toBe('selected');
    expect(r.bodies.size).toBe(0);
  });
});
