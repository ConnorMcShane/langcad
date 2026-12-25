// The fields of a revolve, with the choice of its axis.

import { useEffect, useState } from 'react';
import { ANGLE, type Feature } from '@cad/document';
import { modelling } from '../../modelling/runtime';
import { envFromValues, type FieldErrors, type RevolveDraft } from '../../modelling/feature-forms';
import { OperationFields } from './OperationFields';
import { ProfileList } from './ProfileList';
import { ScalarField } from './fields';
import { type AxisLine, axisLinesOf, axisWorldSegment, showSegment } from './axis-highlight';

export function RevolveFields({
  draft,
  update,
  errors,
  env,
  doc,
  sketches,
  bodies,
}: {
  draft: RevolveDraft;
  update: (p: Partial<RevolveDraft>) => void;
  errors: FieldErrors;
  env: ReturnType<typeof envFromValues>;
  doc: ReturnType<typeof modelling.getState>['document'];
  sketches: ReturnType<typeof modelling.getState>['sketches'];
  bodies: ReturnType<typeof modelling.getState>['bodies'];
}) {
  const profileSketch = draft.profiles[0]?.sketchId;
  const sketch = profileSketch ? doc.features.find((f) => f.id === profileSketch) : undefined;
  const lines = sketch && sketch.kind === 'sketch' ? axisLinesOf(sketch.entities) : [];
  return (
    <>
      <ProfileList label="Profile" profiles={draft.profiles} error={errors.profiles} doc={doc} sketches={sketches} onChange={(profiles) => update({ profiles })} />
      <AxisChoice
        lines={lines}
        plane={sketch && sketch.kind === 'sketch' ? sketch.plane : null}
        value={draft.axisLine}
        error={errors.axis}
        disabled={!profileSketch}
        hint={profileSketch ? undefined : 'Choose a profile first.'}
        onChoose={(id) => update({ axisSketch: profileSketch ?? '', axisLine: id })}
      />
      <ScalarField label="Angle" testId="field-angle" text={draft.angle} dim={ANGLE} env={env} error={errors.angle} onChange={(v) => update({ angle: v })} />
      <OperationFields operation={draft.operation} target={draft.target} error={errors.target} doc={doc} bodies={bodies} onChange={(p) => update(p)} />
    </>
  );
}

/**
 * The revolve axis: one of the sketch's lines, each described by number, length and direction. Hovering or focusing a
 * choice highlights that line in the viewport.
 */
function AxisChoice({
  lines,
  plane,
  value,
  error,
  disabled,
  hint,
  onChoose,
}: {
  lines: readonly AxisLine[];
  plane: Extract<Feature, { kind: 'sketch' }>['plane'] | null;
  value: string;
  error?: string | undefined;
  disabled: boolean;
  hint?: string | undefined;
  onChoose: (id: string) => void;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const shown = hovered ?? focused;
  const target = shown === null ? null : (lines.find((l) => l.id === shown) ?? null);
  const segment = target && plane ? axisWorldSegment(plane, target.start, target.end) : null;
  // Keyed by the coordinates, so that a re-render with the same line does not redraw it.
  const segmentKey = segment ? segment.flat().join(',') : '';
  // The highlight is drawn while a choice is hovered or focused, and removed when neither is.
  useEffect(() => {
    if (!segment) return;
    return showSegment(segment) ?? undefined;
    // The segment is identified by segmentKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segmentKey]);

  const message = error ?? hint;
  return (
    <fieldset className={`dialog-fieldset ${error ? 'has-error' : ''}`} disabled={disabled} aria-describedby={message ? 'axis-message' : undefined}>
      <legend>Axis</legend>
      {lines.length === 0 ? (
        <p className="field-hint" data-testid="axis-empty">
          {disabled ? 'Choose a profile first.' : 'The sketch has no lines to revolve around.'}
        </p>
      ) : (
        <div className="axis-list" role="radiogroup" aria-label="Axis line" data-testid="field-axis">
          {lines.map((l) => (
            <label
              key={l.id}
              className={`axis-choice ${value === l.id ? 'is-selected' : ''}`}
              onPointerEnter={() => setHovered(l.id)}
              onPointerLeave={() => setHovered(null)}
            >
              <input
                type="radio"
                name="axis-line"
                value={l.id}
                checked={value === l.id}
                data-testid={`axis-${l.id}`}
                onFocus={() => setFocused(l.id)}
                onBlur={() => setFocused(null)}
                onChange={() => onChoose(l.id)}
              />
              <span>{l.label}</span>
            </label>
          ))}
        </div>
      )}
      {message ? (
        <p className={error ? 'field-error' : 'field-hint'} id="axis-message" role={error ? 'alert' : undefined} data-testid={error ? 'axis-error' : undefined}>
          {message}
        </p>
      ) : null}
    </fieldset>
  );
}
