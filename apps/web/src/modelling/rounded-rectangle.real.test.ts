// The rounded rectangle through the real solver (planegcs, in Node): what the tool commits is consistent, is solved
// to its sizes after the points are moved off them, and one radius size changes all four corners (P3-12).

import { describe, expect, it } from 'vitest';
import type { SolveRequest, SolverConstraint, SolverEntity } from '@cad/document';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { resolveSketch } from '../sketch/geometry/resolve';
import { createIdSource, type SketchBatch, type SketchConstraint, type SketchEntity } from '../sketch/model/types';
import { createTool } from '../sketch/tools/catalog';
import type { PointerSample, SketchTool, ToolResult } from '../sketch/tools/types';
import { freeSnap } from '../sketch/snap/engine';
import { SketchSolverAdapter } from './sketch-solver-adapter';

function sample(x: number, y: number): PointerSample {
  const snap = freeSnap({ x, y });
  return { cursor: { x, y }, point: snap.point, snap, hitEntity: null };
}

/**
 * The batch the tool commits for a rounded rectangle from (0,0) to `corner`, with the radius typed. With `typed`, the
 * width and height are typed as well (they set the corner). Ids are deterministic, so two batches of the same kind
 * have the same ids and can be combined: one's geometry with another's constraints.
 */
function roundedBatch(corner: [number, number], radius: number, typed?: { width: number; height: number }): SketchBatch {
  const tool = createTool('rectangleRounded', { ids: createIdSource(1), sketch: () => resolveSketch([]) });
  tool.handle({ type: 'press', sample: sample(0, 0) });
  if (typed) {
    tool.handle({ type: 'move', sample: sample(corner[0], corner[1]) });
    keys(tool, `${typed.width}\t${typed.height}`);
    tool.handle({ type: 'enter' });
  } else {
    tool.handle({ type: 'press', sample: sample(corner[0], corner[1]) });
  }
  keys(tool, String(radius));
  const result: ToolResult = tool.handle({ type: 'enter' });
  if (result.commit?.kind !== 'add') throw new Error(`no rectangle committed: ${result.error ?? 'nothing'}`);
  return result.commit.batch;
}

function keys(tool: SketchTool, text: string): void {
  for (const ch of text) {
    if (ch === '\t') tool.handle({ type: 'next' });
    else tool.handle({ type: 'char', ch });
  }
}

/**
 * The solver's request for a batch. Its sizes are read as the sketch writes them: 'N mm'. This is the test's own
 * reading of that form; the app reads it through the document's expression parser. `radius` overrides the radius size.
 */
function requestOf(b: SketchBatch, radius?: number): SolveRequest {
  const entities = b.entities as SolverEntity[];
  const constraints: SolverConstraint[] = b.constraints.map((c: SketchConstraint) => {
    const k = c.constraint as { kind: string; value?: { expr: string } } & Record<string, unknown>;
    if (k.value === undefined) return { id: c.id, constraint: k as unknown as SolverConstraint['constraint'] };
    const mm = Number.parseFloat(k.value.expr);
    return { id: c.id, constraint: { ...k, value: k.kind === 'radius' && radius !== undefined ? radius : mm } as unknown as SolverConstraint['constraint'] };
  });
  return { entities, constraints };
}

/** The geometry of one batch with the constraints of another: the sketch as drawn, and the sizes it must keep. */
function drawnWithSizes(drawn: SketchBatch, sized: SketchBatch): SketchBatch {
  return { ...drawn, constraints: sized.constraints };
}

/** The arcs of a batch: the four corners. */
function arcsOf(b: SketchBatch): string[] {
  return b.entities.filter((e): e is Extract<SketchEntity, { kind: 'arc' }> => e.kind === 'arc').map((e) => e.id);
}

function adapter() {
  const client = createSolverClient(createInProcessSolverEndpoint);
  return { adapter: new SketchSolverAdapter(client), client };
}

describe('rounded rectangle: the real solver', () => {
  it('a rounded rectangle with typed sizes is consistent: solved, with no redundant or conflicting relation', async () => {
    const { adapter: solver, client } = adapter();
    const b = roundedBatch([40, 20], 4, { width: 40, height: 20 });
    const r = await solver.solve(requestOf(b));
    expect(r.status).toBe('solved');
    expect(r.redundant).toEqual([]);
    expect(r.conflicting).toEqual([]);
    expect(r.dof).toBe(2);
    for (const arc of arcsOf(b)) expect(r.radii[arc]).toBeCloseTo(4, 6);
    client.dispose();
  });

  it('drawn 43 by 17 with typed sizes 40 by 20, it is solved to those sizes, with all four corners equal', async () => {
    const { adapter: solver, client } = adapter();
    const sized = roundedBatch([40, 20], 4, { width: 40, height: 20 });
    const drawn = roundedBatch([43, 17], 4);
    const r = await solver.solve(requestOf(drawnWithSizes(drawn, sized)));
    expect(r.status).toBe('solved');
    const xs = Object.values(r.points).map((p) => p.x);
    const ys = Object.values(r.points).map((p) => p.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(40, 5);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(20, 5);
    for (const arc of arcsOf(drawn)) expect(r.radii[arc]).toBeCloseTo(4, 5);
    client.dispose();
  });

  it('one radius size changes all four corners: the radius is solved to 6 and every corner follows', async () => {
    const { adapter: solver, client } = adapter();
    const b = roundedBatch([40, 20], 4, { width: 40, height: 20 });
    const r = await solver.solve(requestOf(b, 6));
    expect(r.status).toBe('solved');
    for (const arc of arcsOf(b)) expect(r.radii[arc]).toBeCloseTo(6, 6);
    client.dispose();
  });

  it('with the radius only, drawn 43 by 17, the corners stay equal and nothing conflicts', async () => {
    const { adapter: solver, client } = adapter();
    const sized = roundedBatch([40, 20], 3);
    const drawn = roundedBatch([43, 17], 3);
    const r = await solver.solve(requestOf(drawnWithSizes(drawn, sized)));
    expect(r.conflicting).toEqual([]);
    expect(r.redundant).toEqual([]);
    expect(r.status).toBe('solved');
    for (const arc of arcsOf(drawn)) expect(r.radii[arc]).toBeCloseTo(3, 5);
    client.dispose();
  });
});
