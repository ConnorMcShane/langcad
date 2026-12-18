// The fields of the Rib and Surface dialogs (P8-04). Both take a chain of sketch curves, chosen as the sweep path is: the curves of
// one sketch in order, from a sketch in the list, a sketch row of the feature list, or a click on a curve in the view. Rib also
// takes the body it joins (the body list Move uses) and the side of the curve; Surface takes only the depth and the flip. These
// components only show the draft and ask for changes; the draft is built and checked in modelling/rib-surface-forms.ts.

import { useCallback, useState } from 'react';
import { LENGTH, type Feature, type Id, type ModelDocument } from '@cad/document';
import { envFromValues, type FieldErrors } from '../../modelling/feature-forms';
import { RIB_PLACEMENTS, ribSummary, surfaceSummary, type RibDraft, type RibPlacement, type SurfaceDraft } from '../../modelling/rib-surface-forms';
import { useCurvePick } from '../../sketch-regions';
import type { CurveTarget } from '../../sketch-regions/curve-pick';
import { bodyName, FieldShell, ScalarField } from './fields';
import { BodyChoice } from './TransformFields';
import { curveKindOf, pathCurvesOf } from './sweep-loft-offers';

type Env = ReturnType<typeof envFromValues>;
type Doc = ModelDocument;

/** The sketches that have a curve the chain can use: a line, an arc or a spline. */
function sketchesWithCurves(doc: Doc): Extract<Feature, { kind: 'sketch' }>[] {
  return doc.features.filter((f): f is Extract<Feature, { kind: 'sketch' }> => f.kind === 'sketch' && pathCurvesOf(doc, f.id).length > 0);
}

interface ChainProps {
  doc: Doc;
  sketch: Id | '';
  curves: readonly Id[];
  error: string | undefined;
  onChoose: (sketch: Id | '', curves: readonly Id[]) => void;
  /** Dialog-specific words: "rib" or "surface". */
  noun: string;
}

/**
 * The curve chain: a sketch, a pick in the view, and the curves in order with Up, Down and Remove. A click on a curve takes its
 * connected chain (the same rule the sweep path uses); a click on anything else is ignored while picking.
 */
export function SketchChainFields({ doc, sketch, curves, error, onChoose, noun }: ChainProps) {
  const [picking, setPicking] = useState(false);
  const sketchName = (id: Id) => doc.features.find((f) => f.id === id)?.name ?? 'sketch';
  const onCurvePick = useCallback(
    (t: CurveTarget) => {
      if (t.kind !== 'sketch') return;
      onChoose(t.sketchId, [...t.chain]);
      setPicking(false);
    },
    [onChoose],
  );
  useCurvePick(picking ? onCurvePick : null);

  const move = (index: number, by: -1 | 1) => {
    const to = index + by;
    if (to < 0 || to >= curves.length) return;
    const next = [...curves];
    const [moved] = next.splice(index, 1);
    next.splice(to, 0, moved!);
    onChoose(sketch, next);
  };
  const remove = (index: number) => onChoose(sketch, curves.filter((_, i) => i !== index));
  const options = sketchesWithCurves(doc);

  return (
    <fieldset className="dialog-fieldset" aria-describedby={error ? 'chain-error' : undefined}>
      <legend>Curves</legend>
      <div className="op-row">
        <button type="button" className="btn btn-quiet" data-testid="pick-chain" aria-pressed={picking} onClick={() => setPicking((p) => !p)}>
          {picking ? 'Stop picking' : 'Pick the curves in the view'}
        </button>
      </div>
      {picking ? (
        <p className="field-hint" data-testid="pick-chain-hint">
          Click a sketch curve in the view. Its connected chain is taken.
        </p>
      ) : null}
      <FieldShell id="chain-sketch" label="Sketch">
        <select id="chain-sketch" className="dialog-input" value={sketch} data-testid="field-chain-sketch" onChange={(e) => onChoose(e.target.value as Id | '', e.target.value === '' ? [] : pathCurvesOf(doc, e.target.value as Id))}>
          <option value="">Choose a sketch</option>
          {options.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </FieldShell>
      {curves.length > 0 ? (
        <ol className="region-list" aria-label={`${noun} curves, in order`} data-testid="chain-curve-list">
          {curves.map((c, i) => (
            <li key={c}>
              <span>
                Curve {i + 1}: {curveKindOf(doc, sketch as Id, c)} of {sketchName(sketch as Id)}
              </span>{' '}
              <button type="button" className="btn btn-quiet" onClick={() => move(i, -1)} aria-label={`Move curve ${i + 1} up`} disabled={i === 0}>
                Up
              </button>{' '}
              <button type="button" className="btn btn-quiet" onClick={() => move(i, 1)} aria-label={`Move curve ${i + 1} down`} disabled={i === curves.length - 1}>
                Down
              </button>{' '}
              <button type="button" className="btn btn-quiet" onClick={() => remove(i)} aria-label={`Remove curve ${i + 1}`}>
                Remove
              </button>
            </li>
          ))}
        </ol>
      ) : null}
      <p className="field-hint">The curves run in this order, and each must start where the one before ends. A sketch row in the feature list takes all its curves.</p>
      {error ? (
        <p className="field-error" id="chain-error" role="alert" data-testid="chain-error">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

interface RibProps {
  draft: RibDraft;
  update: (p: Partial<RibDraft>) => void;
  errors: FieldErrors;
  env: Env;
  doc: Doc;
  bodies: Readonly<Record<string, unknown>>;
}

export function RibFields({ draft, update, errors, env, doc, bodies }: RibProps) {
  const target = draft.target === '' ? '' : bodyName(doc, draft.target);
  const chainReady = draft.sketch !== '' && draft.curves.length > 0;
  return (
    <>
      <BodyChoice doc={doc} bodies={bodies} target={draft.target} error={errors.target} onChoose={(id) => update({ target: id })} verb="Join" />
      <SketchChainFields
        doc={doc}
        sketch={draft.sketch}
        curves={draft.curves}
        error={errors.path}
        noun="Rib"
        onChoose={(sketch, curves) => update({ sketch, curves: [...curves] })}
      />
      <fieldset className="dialog-fieldset">
        <legend>Wall</legend>
        <ScalarField label="Thickness" testId="field-rib-thickness" text={draft.thickness} dim={LENGTH} env={env} error={errors.thickness} onChange={(v) => update({ thickness: v })} />
        <FieldShell id="rib-placement" label="Side of the curve">
          <div className="view-toggle" role="radiogroup" aria-label="Side of the curve">
            {RIB_PLACEMENTS.map((p) => (
              <label key={p.value} className={`view-choice ${draft.placement === p.value ? 'is-selected' : ''}`} title={p.help}>
                <input type="radio" name="rib-placement" checked={draft.placement === p.value} onChange={() => update({ placement: p.value as RibPlacement })} data-testid={`field-placement-${p.value}`} />
                {p.label}
              </label>
            ))}
          </div>
        </FieldShell>
        <p className="field-hint">{RIB_PLACEMENTS.find((p) => p.value === draft.placement)?.help}</p>
      </fieldset>
      <fieldset className="dialog-fieldset">
        <legend>Extent</legend>
        <ScalarField label="Depth" testId="field-rib-depth" text={draft.depth} dim={LENGTH} env={env} error={errors.depth} onChange={(v) => update({ depth: v })} />
        <label className="check-row">
          <input type="checkbox" checked={draft.flip} data-testid="field-flip" onChange={(e) => update({ flip: e.target.checked })} />
          Flip: make the rib on the other side of the sketch
        </label>
      </fieldset>
      <p className="field-hint" data-testid="rib-summary">
        {target === '' ? 'Choose a body to join to see the result.' : !chainReady ? 'Choose the curves to see the result.' : ribSummary(draft, target)}
      </p>
    </>
  );
}

interface SurfaceProps {
  draft: SurfaceDraft;
  update: (p: Partial<SurfaceDraft>) => void;
  errors: FieldErrors;
  env: Env;
  doc: Doc;
}

export function SurfaceFields({ draft, update, errors, env, doc }: SurfaceProps) {
  const chainReady = draft.sketch !== '' && draft.curves.length > 0;
  return (
    <>
      <SketchChainFields
        doc={doc}
        sketch={draft.sketch}
        curves={draft.curves}
        error={errors.path}
        noun="Surface"
        onChoose={(sketch, curves) => update({ sketch, curves: [...curves] })}
      />
      <fieldset className="dialog-fieldset">
        <legend>Extent</legend>
        <ScalarField label="Depth" testId="field-surface-depth" text={draft.depth} dim={LENGTH} env={env} error={errors.depth} onChange={(v) => update({ depth: v })} />
        <label className="check-row">
          <input type="checkbox" checked={draft.flip} data-testid="field-flip" onChange={(e) => update({ flip: e.target.checked })} />
          Flip: extrude to the other side of the sketch
        </label>
        <p className="field-hint">The surface is a sheet body of its own: it has no thickness, and it does not join the other bodies.</p>
      </fieldset>
      <p className="field-hint" data-testid="surface-summary">
        {chainReady ? surfaceSummary(draft) : 'Choose the curves to see the result.'}
      </p>
    </>
  );
}
