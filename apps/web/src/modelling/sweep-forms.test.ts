// P7-02: the sweep form's draft, its build and its reopening. The document checks the path and the profile (see packages/document).
import { describe, expect, it } from 'vitest';
import { emptyDocument, type ModelDocument, type SweepFeature } from '@cad/document';
import type { BuildContext } from './feature-forms';
import { buildSweep, defaultSweepDraft, draftFromSweep, type SweepDraft } from './sweep-forms';

const ctx = (doc: ModelDocument = emptyDocument()): BuildContext => ({ doc, featureId: 'sw1', env: new Map(), refOf: () => undefined });
const profile = { sketchId: 'pro', outer: ['pc'], holes: [] };

function ready(patch: Partial<SweepDraft> = {}): SweepDraft {
  return { ...defaultSweepDraft('Pipe', 'body1'), profiles: [profile], pathMode: 'curves', pathSketch: 'pth', curves: ['c1', 'c2'], ...patch };
}

describe('buildSweep', () => {
  it('builds a sweep along the curves of one sketch, in order, as a new body', () => {
    const r = buildSweep(ready({ operation: 'newBody' }), ctx());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.feature).toMatchObject({
      kind: 'sweep',
      name: 'Pipe',
      profiles: [profile],
      path: { kind: 'sketchCurves', sketchId: 'pth', curves: ['c1', 'c2'] },
      corner: 'mitre',
      orientation: 'follow',
      operation: 'newBody',
    });
    expect(r.feature.twist).toBeUndefined();
  });

  it('refuses a sweep with no profile, and one with no path, naming the missing field', () => {
    const noProfile = buildSweep(ready({ profiles: [] }), ctx());
    expect(noProfile.ok).toBe(false);
    if (!noProfile.ok) expect(noProfile.errors.profiles).toMatch(/closed region/);
    const noPath = buildSweep(ready({ curves: [] }), ctx());
    expect(noPath.ok).toBe(false);
    if (!noPath.ok) expect(noPath.errors.path).toMatch(/Choose the path/);
  });

  it('refuses a twist unless the orientation is Fixed, and takes a twist of 90 deg when it is', () => {
    const loose = buildSweep(ready({ twist: '90 deg', orientation: 'follow' }), ctx());
    expect(loose.ok).toBe(false);
    if (!loose.ok) expect(loose.errors.twist).toMatch(/Fixed orientation/);
    const fixed = buildSweep(ready({ twist: '90 deg', orientation: 'fixed' }), ctx());
    expect(fixed.ok).toBe(true);
    if (fixed.ok) expect(fixed.feature.twist).toEqual({ expr: '90 deg' });
  });

  it('builds a sweep along a helix feature, and keeps a stored edge path as it is', () => {
    const helix = buildSweep(ready({ pathMode: 'helix', helix: 'hel', curves: [], pathSketch: '' }), ctx());
    expect(helix.ok).toBe(true);
    if (helix.ok) expect((helix.feature as SweepFeature).path).toEqual({ kind: 'helix', featureId: 'hel' });
    const edges = [{ kind: 'edge', feature: 'body', key: 'e1' }] as unknown as SweepDraft['edges'];
    const kept = buildSweep(ready({ pathMode: 'edges', edges }), ctx());
    expect(kept.ok).toBe(true);
    if (kept.ok) expect(kept.feature.path).toEqual({ kind: 'edges', edges });
  });

  it('a join or cut needs a body to work on', () => {
    const r = buildSweep(ready({ operation: 'cut', target: '' }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.target).toMatch(/Choose the body/);
  });
});

describe('draftFromSweep', () => {
  it('reproduces a stored sweep so that editing it changes nothing', () => {
    const r = buildSweep(ready({ corner: 'round', orientation: 'fixed', twist: '45 deg' }), ctx());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const draft = draftFromSweep(r.feature as SweepFeature);
    expect(draft).toMatchObject({ pathMode: 'curves', pathSketch: 'pth', curves: ['c1', 'c2'], corner: 'round', orientation: 'fixed', twist: '45 deg' });
    const again = buildSweep(draft, ctx());
    expect(again.ok && again.feature).toEqual(r.feature);
  });
});
