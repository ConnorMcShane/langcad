// The profile list: the closed regions of sketches, chosen by clicking them in the view or by their checkboxes (moved out of
// FeatureDialog in P7-02 so the sweep fields can share it).

import { regionKey, type DetectedRegion, type Feature, type Id, type ProfileRef } from '@cad/document';
import { modelling } from '../../modelling/runtime';
import { useRegionPick, useRegionsHover, workspaceHover } from '../../sketch-regions';

/** An area in mm² to two decimals, without trailing zeros. A tiny area reads as "under 0.01", never as an exponent. */
export function formatArea(mm2: number): string {
  if (mm2 > 0 && mm2 < 0.005) return '< 0.01';
  return (Math.round(mm2 * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/** Describes a region in words the list can show: what it bounds, and how many holes it has. */
export function describeRegion(r: DetectedRegion, index: number): string {
  const holes = r.holes.length;
  const shape = holes === 0 ? 'closed shape' : `outer boundary, ${holes === 1 ? '1 hole' : `${holes} holes`} left open`;
  return `Region ${index + 1}: ${shape}`;
}

/**
 * Profiles: the closed regions of sketches. A region is picked by clicking it in the 3D view (click again to remove
 * it), or by its checkbox here. Hovering a row highlights its region in the view, and the other way round. The list
 * owns its choice: the viewport reaches it through the region pick.
 */
export function ProfileList({
  label,
  profiles,
  error,
  doc,
  sketches,
  onChange,
}: {
  label: string;
  profiles: readonly ProfileRef[];
  error?: string | undefined;
  doc: ReturnType<typeof modelling.getState>['document'];
  sketches: ReturnType<typeof modelling.getState>['sketches'];
  onChange: (profiles: ProfileRef[]) => void;
}) {
  // Entity ids are local to a sketch, so two sketches can have regions with the same key: a choice is the sketch and key.
  const choiceKey = (sketchId: Id, key: string) => `${sketchId}|${key}`;
  const chosen = new Set(profiles.map((p) => choiceKey(p.sketchId, regionKey(p.outer, p.holes))));
  const sketchFeatures = doc.features.filter((f): f is Extract<Feature, { kind: 'sketch' }> => f.kind === 'sketch');
  const toggle = (sketchId: Id, region: DetectedRegion) => {
    const key = region.key;
    const ref: ProfileRef = { sketchId, outer: [...region.outer.entities], holes: region.holes.map((h) => [...h.entities]) };
    if (chosen.has(choiceKey(sketchId, key))) {
      onChange(profiles.filter((p) => !(p.sketchId === sketchId && regionKey(p.outer, p.holes) === key)));
      return;
    }
    // One sketch per feature: picking a region of another sketch starts the selection again.
    const base = profiles.length > 0 && profiles[0]!.sketchId !== sketchId ? [] : [...profiles];
    onChange([...base, ref]);
  };
  // The viewport's region pick calls back here with a sketch and a region key.
  const toggleByKey = (sketchId: Id, key: string) => {
    const region = sketches.get(sketchId)?.regions.find((r) => r.key === key);
    if (region) toggle(sketchId, region);
  };
  const chosenRegions = profiles.map((p) => ({ sketchId: p.sketchId, key: regionKey(p.outer, p.holes) }));
  useRegionPick(chosenRegions, toggleByKey);
  const any = sketchFeatures.some((s) => (sketches.get(s.id)?.regions.length ?? 0) > 0);
  const hover = useRegionsHover();
  // The sketch in use is listed first: the sketch of the first profile, else the most recent sketch with regions (the
  // dialog's own default). Regions of the other sketches sit behind one line, so the list stays short.
  const withRegions = (id: Id) => (sketches.get(id)?.regions.length ?? 0) > 0;
  const inUse = profiles[0]?.sketchId ?? [...sketchFeatures].reverse().find((f) => withRegions(f.id))?.id ?? null;
  const first = sketchFeatures.filter((s) => s.id === inUse);
  const others = sketchFeatures.filter((s) => s.id !== inUse && withRegions(s.id));
  // One row per region of a sketch: a checkbox that toggles the region, and its size.
  const regionRows = (s: Extract<Feature, { kind: 'sketch' }>) =>
    (sketches.get(s.id)?.regions ?? []).map((r, i) => {
      const on = chosen.has(choiceKey(s.id, r.key));
      const id = `region-${s.id}-${i}`;
      const lit = hover !== null && hover.sketchId === s.id && hover.key === r.key;
      return (
        <li key={id} className={lit ? 'is-hovered' : undefined}>
          <label className="check-row" onMouseEnter={() => workspaceHover(s.id, r.key)} onMouseLeave={() => workspaceHover(null, null)}>
            <input type="checkbox" id={id} checked={on} data-testid={id} onChange={() => toggle(s.id, r)} />
            <span>
              {s.name}, {describeRegion(r, i)}
              <span className="muted"> · {formatArea(r.area)} mm²{r.ambiguous ? ' · ambiguous' : ''}</span>
            </span>
          </label>
        </li>
      );
    });
  return (
    <fieldset className="dialog-fieldset" aria-describedby={error ? 'profile-error' : undefined}>
      <legend>{label}</legend>
      {!any ? (
        <p className="field-hint" data-testid="profile-empty">
          No closed sketch regions yet. Finish a sketch with a closed shape to use it here.
        </p>
      ) : (
        <>
          <p className="field-hint" data-testid="profile-hint">
            Click a region in the view to choose it. Click it again to remove it.
          </p>
          <ul className="region-list" aria-label="Sketch regions">
            {first.flatMap((s) => regionRows(s))}
          </ul>
          {others.length > 0 ? (
            <details className="region-others" data-testid="region-others">
              <summary>Other sketches ({others.length})</summary>
              <ul className="region-list" aria-label="Regions of other sketches">
                {others.flatMap((s) => regionRows(s))}
              </ul>
            </details>
          ) : null}
        </>
      )}
      {error ? (
        <p className="field-error" id="profile-error" role="alert">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
