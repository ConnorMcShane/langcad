// P7-00: strict validation of the new step kinds, in plain words. Each case takes the valid example and breaks one thing.
import { describe, expect, it } from 'vitest';
import { addFeature, editFeature } from '../src/edit/commands';
import { EditError } from '../src/core/diagnostics';
import { kindProblems, KIND_LABELS, NEW_KINDS } from '../src/schema/kinds';
import { migrateDocument, SchemaError } from '../src/schema/migrate';
import type { Feature } from '../src/schema/types';
import { SHA, allKindsDocument, newKindFeatures, profile } from './step-kinds-fixture';

const example = (id: string): Feature => {
  const f = newKindFeatures().find((x) => x.id === id);
  if (!f) throw new Error(`no example ${id}`);
  return f;
};

/** The problems of a broken copy of an example. Each one is one sentence in plain words. */
function problemsOf(id: string, change: (f: Feature) => object): string[] {
  return kindProblems({ ...example(id), ...change(example(id)) });
}

describe('validation: the valid examples', () => {
  it('every new kind has a valid example, and a default name', () => {
    for (const f of newKindFeatures()) expect(kindProblems(f), f.id).toEqual([]);
    expect(new Set(newKindFeatures().map((f) => f.kind))).toEqual(new Set(['split', 'helix', 'sweep', 'loft', 'thread', 'deleteBody', 'import', 'extrude']));
    // P8-00 added seven more kinds to the registry (see p8-00-contract.test.ts), ADR-023 added standardPart, ADR-024 place, and ADR-042 cable and channel. This list is exact, so a kind cannot appear unnoticed.
    expect(KIND_LABELS).toEqual({
      split: 'Split',
      deleteBody: 'Delete body',
      sweep: 'Sweep',
      loft: 'Loft',
      helix: 'Helix',
      thread: 'Thread',
      import: 'Import',
      move: 'Move',
      rotate: 'Rotate',
      scale: 'Scale',
      rib: 'Rib',
      draft: 'Draft',
      thicken: 'Thicken',
      surface: 'Surface',
      standardPart: 'Standard part',
      place: 'Place',
      cable: 'Cable',
      channel: 'Channel',
    });
    expect([...NEW_KINDS].sort()).toEqual(['cable', 'channel', 'deleteBody', 'draft', 'helix', 'import', 'loft', 'move', 'place', 'rib', 'rotate', 'scale', 'split', 'standardPart', 'surface', 'sweep', 'thicken', 'thread']);
  });

  it('a kind outside the list, and a value that is not a feature, give no problems here (they are kept as unknown)', () => {
    expect(kindProblems({ id: 'x', kind: 'spin', suppressed: false })).toEqual([]);
    expect(kindProblems(null)).toEqual([]);
    expect(kindProblems('split')).toEqual([]);
  });
});

describe('validation: cable', () => {
  const place = (x: number) => [{ expr: `${x} mm` }, { expr: '0 mm' }, { expr: '0 mm' }];
  const cable = (more: object) => ({ id: 'c', name: 'Cable 1', kind: 'cable', suppressed: false, route: [place(0), place(50)], diameter: { expr: '3 mm' }, ...more });
  it('takes two places or more and a diameter, and refuses anything less', () => {
    expect(kindProblems(cable({}))).toEqual([]);
    expect(kindProblems(cable({ route: [place(0)] }))).toHaveLength(1);
    expect(kindProblems(cable({ route: [place(0), [{ expr: '1 mm' }]] }))).toEqual(['A place needs three numbers: x, y and z.']);
    expect(kindProblems(cable({ diameter: undefined }))).toHaveLength(1);
    expect(kindProblems(cable({ bend: 'wide' }))).toHaveLength(1);
    expect(kindProblems(cable({ pins: ['a'] }))).toHaveLength(1);
  });
});

describe('validation: split', () => {
  it('names the body, the plane, the keep choice and the flip', () => {
    expect(problemsOf('f7', () => ({ target: '' }))).toEqual(['The body to split is not named.']);
    expect(problemsOf('f7', () => ({ plane: { kind: 'origin', plane: 'AB' } }))).toEqual(['The split plane must be the XY, YZ or XZ plane.']);
    expect(problemsOf('f7', () => ({ plane: { kind: 'sketchy' } }))).toEqual(['The split plane must be an origin plane, a reference plane or a face.']);
    expect(problemsOf('f7', () => ({ keep: 'two' }))).toEqual(["Keep must be 'both' or 'one'."]);
    expect(problemsOf('f7', () => ({ flip: 'yes' }))).toEqual(['Flip must be yes or no.']);
  });

  it('a face plane needs its body and a valid face reference', () => {
    const p = problemsOf('f7', () => ({ plane: { kind: 'face', target: 'f2', face: { featureId: 'f2', type: 'face' } } }));
    expect(p.length).toBe(1);
    expect(p[0]).toMatch(/face: its provenance name is missing/);
  });
});

describe('validation: deleteBody', () => {
  it('needs at least one body, named, and none twice', () => {
    expect(problemsOf('f12', () => ({ bodies: [] }))).toEqual(['The bodies to delete needs at least one entry.']);
    expect(problemsOf('f12', () => ({ bodies: ['f9', 'f9'] }))).toEqual(['The bodies to delete lists the same entry twice.']);
    expect(problemsOf('f12', () => ({ bodies: ['f9', ''] }))).toEqual(['The bodies to delete must hold only named entries.']);
  });
});

describe('validation: sweep', () => {
  it('needs a profile, a path, a corner and an orientation', () => {
    expect(problemsOf('f9', () => ({ profiles: [] }))).toEqual(['The profiles needs at least one entry.']);
    expect(problemsOf('f9', () => ({ path: { kind: 'edges', edges: [] } }))).toEqual(['The sweep path needs at least one edge.']);
    expect(problemsOf('f9', () => ({ path: undefined }))).toEqual(['The sweep path is missing.']);
    expect(problemsOf('f9', () => ({ corner: 'sharp' }))).toEqual(["The corner must be 'mitre' or 'round'."]);
    expect(problemsOf('f9', () => ({ orientation: 'loose', twist: undefined }))).toEqual(["The orientation must be 'follow', 'upright' or 'fixed'."]);
  });

  it('a twist is an angle, and needs the fixed orientation', () => {
    expect(problemsOf('f9', () => ({ twist: { expr: '5 mm' } }))).toEqual(['The twist must be an angle, such as 30 deg, not a length.']);
    expect(problemsOf('f9', () => ({ orientation: 'follow' }))).toEqual(['A twist needs the fixed orientation.']);
  });

  it('a sketch path names its sketch and its curves; a helix path names the helix', () => {
    expect(problemsOf('f9', () => ({ path: { kind: 'sketchCurves', sketchId: 's1', curves: [] } }))).toEqual(['The path curves needs at least one entry.']);
    expect(problemsOf('f9', () => ({ path: { kind: 'sketchCurves', sketchId: '', curves: ['e1'] } }))).toEqual(['The sketch of the path is not named.']);
    expect(problemsOf('f9', () => ({ path: { kind: 'helix', featureId: '' } }))).toEqual(['The helix of the path is not named.']);
  });

  it('an operation other than new needs a target body, as for an extrude', () => {
    expect(problemsOf('f9', () => ({ operation: 'join', target: undefined }))).toEqual(['A join, cut or intersect needs the body it acts on.']);
    expect(problemsOf('f9', () => ({ operation: 'merge' }))).toEqual(["The operation must be 'newBody', 'join', 'cut' or 'intersect'."]);
  });
});

describe('validation: loft', () => {
  it('needs at least two sections, in order', () => {
    expect(problemsOf('f10', () => ({ profiles: [profile('s1', 'e')], endPoint: undefined }))).toEqual(['The sections needs at least 2 entries.']);
    // One section and an end point make a cone or a pyramid.
    expect(problemsOf('f10', () => ({ profiles: [profile('s1', 'e')], endPoint: { kind: 'sketchPoint', sketchId: 's1', point: 'p' } }))).toEqual([]);
    expect(problemsOf('f10', () => ({ profiles: [] }))).toEqual(['The sections needs at least one entry.']);
  });

  it('an end point is a vertex or a sketch point', () => {
    expect(problemsOf('f10', () => ({ endPoint: { kind: 'sketchPoint', sketchId: 's4', point: '' } }))).toEqual(['The end point is not named.']);
    expect(problemsOf('f10', () => ({ endPoint: { kind: 'corner' } }))).toEqual(['The end point must be a vertex or a sketch point.']);
    expect(problemsOf('f10', () => ({ ruled: 'yes' }))).toEqual(['Ruled must be yes or no.']);
  });
});

describe('validation: helix', () => {
  it('the start, pitch and size are sized in their own units', () => {
    expect(problemsOf('f8', () => ({ start: { kind: 'radius', radius: { expr: '0 mm' }, axis: { kind: 'originAxis', axis: 'Z' } } }))).toEqual([
      'The start radius must be greater than zero.',
    ]);
    expect(problemsOf('f8', () => ({ pitch: { expr: '2' } }))).toEqual(['The pitch needs a unit, such as 10 mm.']);
    expect(problemsOf('f8', () => ({ size: { kind: 'turns', turns: { expr: '3 mm' } } }))).toEqual(['The number of turns must be a plain number, such as 3, not a length.']);
    expect(problemsOf('f8', () => ({ size: { kind: 'spin' } }))).toEqual(['The helix size must be a number of turns or a height.']);
  });

  it('starts on a radius about an axis, or on a circular edge', () => {
    expect(problemsOf('f8', () => ({ start: { kind: 'circularEdge', edge: { featureId: 'f2' } } }))[0]).toMatch(/circular edge to start on: its provenance name is missing/);
    expect(problemsOf('f8', () => ({ start: { kind: 'radius', radius: { expr: '4 mm' }, axis: { kind: 'originAxis', axis: 'W' } } }))).toEqual([
      'The helix axis must be the X, Y or Z axis.',
    ]);
    expect(problemsOf('f8', () => ({ hand: 'up' }))).toEqual(["The hand must be 'right' or 'left'."]);
  });
});

describe('validation: thread', () => {
  it('a hole is internal only, and the subject must exist', () => {
    const hole = { kind: 'hole', featureId: 'f2', point: 'p1' };
    expect(problemsOf('f11', () => ({ subject: hole }))).toEqual(['A thread in a hole must be internal.']);
    expect(problemsOf('f11', () => ({ subject: hole, threadType: 'internal' }))).toEqual([]);
    expect(problemsOf('f11', () => ({ subject: { kind: 'boss' } }))).toEqual(['The thread must sit on a cylindrical face or a hole.']);
  });

  it('the standard, size, pitch, length, clearance and representation are each checked', () => {
    expect(problemsOf('f11', () => ({ standard: 'M' }))[0]).toMatch(/^The standard must be/);
    expect(problemsOf('f11', () => ({ size: '  ' }))).toEqual(['The thread size is not given, such as M6.']);
    // A unit the language does not know is reported by the expression reader itself.
    expect(problemsOf('f11', () => ({ length: { kind: 'length', value: { expr: '5 kg' } } }))[0]).toMatch(/^The thread length: /);
    expect(problemsOf('f11', () => ({ length: { kind: 'length', value: { expr: '5 deg' } } }))).toEqual([
      'The thread length must be a length, such as 10 mm, not an angle.',
    ]);
    expect(problemsOf('f11', () => ({ length: { kind: 'full' } }))).toEqual([]);
    expect(problemsOf('f11', () => ({ clearance: { expr: '-0.1 mm' } }))).toEqual(['The clearance cannot be negative.']);
    expect(problemsOf('f11', () => ({ clearance: { expr: '0 mm' } }))).toEqual([]);
    expect(problemsOf('f11', () => ({ representation: 'virtual' }))).toEqual(["The representation must be 'drawn' or 'real'."]);
  });
});

describe('validation: import', () => {
  const sourceOf = (): Record<string, unknown> => (example('f13') as Extract<Feature, { kind: 'import' }>).source as unknown as Record<string, unknown>;
  const src = (change: Record<string, unknown>) => problemsOf('f13', () => ({ source: { ...sourceOf(), ...change } }));

  it('a file name is a name, not a path', () => {
    expect(src({ fileName: 'parts/bracket.step' })).toEqual(['The file name must be a name, not a path.']);
    expect(src({ fileName: '' })).toEqual(['The file name is not named.']);
  });

  it('the format, units, content hash, size and storage are checked', () => {
    expect(src({ format: 'iges' })).toEqual(["The file format must be 'step', 'stl' or '3mf'."]);
    expect(src({ units: 'ft' })).toEqual(["The units must be 'mm', 'cm', 'm' or 'in'."]);
    expect(src({ sha256: 'abc' })).toEqual(['The file has no valid SHA-256 content hash.']);
    expect(src({ sha256: SHA.toUpperCase() })).toEqual(['The file has no valid SHA-256 content hash.']);
    expect(src({ bytes: -1 })).toEqual(['The file size in bytes is not valid.']);
    expect(src({ storage: 'disk' })).toEqual(["Where the file is kept must be 'blob'."]);
  });
});

describe('validation: units and expressions', () => {
  it('a literal is unit-checked at once, and an expression that names a parameter is checked when it is built', () => {
    expect(problemsOf('f7', () => ({}))).toEqual([]);
    expect(problemsOf('f9', () => ({ twist: { expr: '15 deg * 2' } }))).toEqual([]);
  });

  it('a malformed expression is reported with the parser message, and never evaluated', () => {
    const p = problemsOf('f8', () => ({ pitch: { expr: '2 *' } }));
    expect(p.length).toBe(1);
    expect(p[0]).toMatch(/^The pitch: /);
  });

  it('an empty or missing size is refused', () => {
    expect(problemsOf('f8', () => ({ pitch: { expr: '  ' } }))).toEqual(['The pitch needs a value, such as 10 mm.']);
    expect(problemsOf('f8', () => ({ pitch: undefined }))).toEqual(['The pitch needs a value, such as 10 mm.']);
  });
});

describe('validation: extrude to a plane', () => {
  const ext = (extent: unknown) => kindProblems({ ...example('f14'), extent });

  it('the plane is checked, and the offset is a length', () => {
    expect(ext({ kind: 'toPlane', plane: { kind: 'origin', plane: 'XY' } })).toEqual([]);
    expect(ext({ kind: 'toPlane', plane: { kind: 'origin', plane: 'AB' } })).toEqual(['The plane to extrude to must be the XY, YZ or XZ plane.']);
    expect(ext({ kind: 'toPlane', plane: { kind: 'origin', plane: 'XY' }, offset: { expr: '2 deg' } })).toEqual(['The offset must be a length, such as 10 mm, not an angle.']);
  });

  it('the other extents are not changed by this rule', () => {
    expect(ext({ kind: 'blind', distance: { expr: '10 mm' } })).toEqual([]);
    expect(ext({ kind: 'throughAll' })).toEqual([]);
  });
});

describe('validation: refused at load and at edit', () => {
  it('a document that holds a malformed new feature does not load, and the message names it', () => {
    const doc = allKindsDocument();
    const raw = JSON.parse(JSON.stringify(doc));
    raw.features.find((f: { id: string }) => f.id === 'f11').threadType = 'both';
    let err: unknown;
    try {
      migrateDocument(raw);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(SchemaError);
    expect((err as SchemaError).code).toBe('INVALID_DOCUMENT');
    expect((err as SchemaError).message).toBe("feature Thread 1: The thread type must be 'external' or 'internal'.");
  });

  it('adding or editing a feature of a new kind into an invalid form is refused, with the same words', () => {
    const doc = allKindsDocument();
    expect(() => addFeature(doc, { ...example('f7'), id: 'g1', target: '' } as unknown as Feature)).toThrow(EditError);
    try {
      addFeature(doc, { ...example('f7'), id: 'g1', keep: 'two' } as unknown as Feature);
    } catch (e) {
      expect((e as EditError).code).toBe('INVALID_FEATURE');
      expect((e as EditError).message).toBe("Keep must be 'both' or 'one'.");
    }
    expect(() => editFeature(doc, 'f9', (f) => ({ ...f, corner: 'sharp' }) as unknown as Feature)).toThrow(/mitre/);
    expect(() => editFeature(doc, 'f9', (f) => ({ ...f, orientation: 'follow' }) as unknown as Feature)).toThrow(/fixed orientation/);
  });
});
