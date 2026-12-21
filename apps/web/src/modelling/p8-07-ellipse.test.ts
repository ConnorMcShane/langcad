// P8-07 web: an ellipse in the editor. The stored sketch keeps its ellipses in extraEntities; the editor reads and writes them at
// the document boundary (sketch-parts), the solver mapping carries them both ways, the tool's geometry and the picking of its
// outline are exact, and a profile of an ellipse reaches the kernel as a whole ellipse loop.
import { describe, expect, it } from 'vitest';
import type { ExtraSketchEntity, SketchFeature } from '@cad/document';
import type { SolveRequest, SolveResult as ContractSolveResult } from '@cad/document';
import type { SolveResult as SolverResult } from '@cad/solver';
import { editorEntitiesOf, storedPartsOf, withEditorModel } from './sketch-parts';
import { fromSolverResult, toSolverSketch } from './sketch-solver-mapping';
import { profileOf } from './kernel-adapter';
import { ellipseFromPicks } from '../sketch/tools/ellipse';
import { ellipseOutline } from '../sketch/geometry/ellipse';
import { pickSketch } from '../sketch/render/picking';
import type { ResolvedSketch } from '../sketch/geometry/resolve';
import type { SketchEntity } from '../sketch/model/types';

const el: ExtraSketchEntity = { id: 'el1', kind: 'ellipse', center: 'cp', majorRadius: 12, minorRadius: 5, rotation: 0.4 };
const text: ExtraSketchEntity = { id: 'tx1', kind: 'text', anchor: 'cp', value: 'Hi', height: 5, font: 'Sans', rotation: 0 };

function sketch(extra?: ExtraSketchEntity[]): SketchFeature {
  return {
    id: 's1',
    kind: 'sketch',
    name: 'S',
    suppressed: false,
    plane: { kind: 'origin', plane: 'XY' },
    entities: [{ id: 'cp', kind: 'point', x: 0, y: 0 }],
    constraints: [],
    ...(extra ? { extraEntities: extra } : {}),
  } as SketchFeature;
}

describe('the editor sees a stored ellipse among its entities', () => {
  it('editorEntitiesOf lists the entities, then the ellipses and text; other extras are not shown', () => {
    const out = editorEntitiesOf(sketch([el, text]));
    expect(out.map((e) => e.id)).toEqual(['cp', 'el1', 'tx1']);
    expect(out[1]).toEqual(el);
  });

  it('storedPartsOf puts the ellipses and text back in extraEntities; text the editor removed is removed', () => {
    const model = { entities: [{ id: 'cp', kind: 'point', x: 0, y: 0 } as SketchEntity, el as unknown as SketchEntity, text as unknown as SketchEntity] };
    const parts = storedPartsOf(model, [text]);
    expect(parts.entities).toEqual([{ id: 'cp', kind: 'point', x: 0, y: 0 }]);
    expect(parts.extraEntities).toEqual([el, text]);
    expect(storedPartsOf({ entities: [{ id: 'cp', kind: 'point', x: 0, y: 0 } as SketchEntity, el as unknown as SketchEntity] }, [text]).extraEntities).toEqual([el]);
  });

  it('a sketch with no ellipses gets no extraEntities key, so it saves to the same bytes as before', () => {
    const f = withEditorModel(sketch(), { entities: [{ id: 'cp', kind: 'point', x: 0, y: 0 }], constraints: [] });
    expect('extraEntities' in f).toBe(false);
  });

  it('withEditorModel keeps text the editor shows and writes the ellipse once', () => {
    const f = withEditorModel(sketch([text]), { entities: [{ id: 'cp', kind: 'point', x: 1, y: 2 } as SketchEntity, el as unknown as SketchEntity, text as unknown as SketchEntity], constraints: [] });
    expect(f.entities).toEqual([{ id: 'cp', kind: 'point', x: 1, y: 2 }]);
    expect(f.extraEntities).toEqual([el, text]);
  });

  it('deleting the ellipse from the editor model removes it from the stored sketch', () => {
    const f = withEditorModel(sketch([el]), { entities: [{ id: 'cp', kind: 'point', x: 0, y: 0 } as SketchEntity], constraints: [] });
    expect('extraEntities' in f).toBe(false);
  });
});

describe('the ellipse tool: centre, major axis, minor radius', () => {
  it('a minor point nearer than the major radius keeps the axis as the major axis', () => {
    const r = ellipseFromPicks({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 4, y: 3 });
    expect(r.major).toBeCloseTo(10, 12);
    expect(r.minor).toBeCloseTo(3, 12);
    expect(r.rotation).toBeCloseTo(0, 12);
  });

  it('a minor point farther than the major radius swaps the roles and turns the axis a quarter turn', () => {
    const r = ellipseFromPicks({ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 1, y: 9 });
    expect(r.major).toBeCloseTo(9, 12);
    expect(r.minor).toBeCloseTo(4, 12);
    expect(r.rotation).toBeCloseTo(Math.PI / 2, 12);
  });

  it('the minor radius is measured across the axis, on either side', () => {
    const a = ellipseFromPicks({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 2, y: -2 });
    expect(a.minor).toBeCloseTo(2, 12);
  });
});

describe('the ellipse outline, picking and the solver mapping', () => {
  it('the outline starts at the end of the major axis and turns with the rotation', () => {
    const pts = ellipseOutline({ centre: { x: 2, y: 3 }, majorRadius: 5, minorRadius: 2, rotation: Math.PI / 2 }, 8);
    expect(pts).toHaveLength(8);
    expect(pts[0]!.x).toBeCloseTo(2, 9);
    expect(pts[0]!.y).toBeCloseTo(8, 9);
  });

  it('picking finds an ellipse by its outline, and not by its inside', () => {
    const resolved = {
      points: new Map(),
      pointEntities: new Map(),
      curves: [],
      curveById: new Map(),
      entities: new Map(),
      problems: [],
      ellipses: [{ entityId: 'el1', centre: { x: 0, y: 0 }, majorRadius: 12, minorRadius: 5, rotation: 0, construction: false }],
      splines: [],
      texts: [],
    } as unknown as ResolvedSketch;
    const project = (p: { x: number; y: number }) => ({ x: p.x, y: p.y });
    expect(pickSketch(resolved, project, { x: 12, y: 0.5 }, 7, 2)?.entityId).toBe('el1');
    expect(pickSketch(resolved, project, { x: 0, y: 0 }, 7, 2)).toBeNull();
  });

  it('the solver sees the ellipse as an ellipse, and its solved shape comes back under its id', () => {
    const entities: SketchEntity[] = [{ id: 'cp', kind: 'point', x: 0, y: 0 }, el as unknown as SketchEntity];
    const request: SolveRequest = { entities: entities as unknown as SolveRequest['entities'], constraints: [] };
    const sent = toSolverSketch(request);
    expect(sent.entities[1]).toEqual({ id: 'el1', kind: 'ellipse', center: 'cp', majorRadius: 12, minorRadius: 5, rotation: 0.4 });
    const answer = {
      status: 'under',
      solved: true,
      dof: 5,
      consistent: true,
      redundant: [],
      partlyRedundant: [],
      conflicting: [],
      suspects: [],
      inactive: [],
      points: { cp: { x: 1, y: 2 } },
      radii: {},
      ellipses: { el1: { majorRadius: 12, minorRadius: 5, rotation: 0.4 } },
      mobility: [{ entityId: 'el1', movable: true, freeDof: 5 }],
      residualMax: 0,
      diagnostics: [],
      timings: { lowerMs: 0, solveMs: 0, analyzeMs: 0, totalMs: 0 },
    } as unknown as SolverResult;
    const out: ContractSolveResult = fromSolverResult(answer, request);
    expect(out.ellipses).toEqual({ el1: { majorRadius: 12, minorRadius: 5, rotation: 0.4 } });
    expect(out.mobility).toEqual({ el1: 5 });
  });

  it('a solved ellipse that names an id the request did not send is refused, not dropped', () => {
    const request: SolveRequest = { entities: [{ id: 'cp', kind: 'point', x: 0, y: 0 }] as unknown as SolveRequest['entities'], constraints: [] };
    const answer = {
      status: 'under', solved: true, dof: 0, consistent: true, redundant: [], partlyRedundant: [], conflicting: [], suspects: [], inactive: [],
      points: {}, radii: {}, ellipses: { ghost: { majorRadius: 1, minorRadius: 1, rotation: 0 } }, mobility: [], residualMax: 0, diagnostics: [],
      timings: { lowerMs: 0, solveMs: 0, analyzeMs: 0, totalMs: 0 },
    } as unknown as SolverResult;
    expect(() => fromSolverResult(answer, request)).toThrow(/ghost/);
  });
});

describe('a profile of an ellipse reaches the kernel as one ellipse loop', () => {
  it('the kernel profile of an ellipse region is an ellipse loop with its radii and rotation', () => {
    const frame = { origin: [0, 0, 0] as [number, number, number], xDir: [1, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number] };
    const region = {
      outer: [{ kind: 'ellipse' as const, label: 'lat:el1', center: [3, 4] as [number, number], majorRadius: 12, minorRadius: 5, rotation: 0.4 }],
      holes: [],
    };
    const p = profileOf(frame, region as never, 0);
    expect(p.outer).toEqual({ kind: 'ellipse', center: [3, 4], majorRadius: 12, minorRadius: 5, rotation: 0.4, label: 'el1' });
  });
});
