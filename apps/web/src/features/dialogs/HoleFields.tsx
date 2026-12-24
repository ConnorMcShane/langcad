// The fields of a hole dialog (P4-02): the sketch points to drill at, the size (a screw size with its fit, or a custom
// diameter), the head (simple, counterbore or countersink), the depth (through, or a distance with a drill point) and the
// body. Every number takes an expression or a parameter name. Points are chosen here, or in the 3D view through the point
// pick (sketch-points/point-pick.ts), which the dialog registers while this part is mounted.

import { useEffect } from 'react';
import { ANGLE, ISO_METRIC_HOLES, LENGTH, type Env, type Id, type ModelDocument, type SketchOutput } from '@cad/document';
import { HOLE_FITS, CUSTOM_SIZE, headValuesFor, insertDepth, screwDiameter, type HoleDraft, type HoleFit, type HoleHeadKind } from '../../modelling/hole-forms';
import { countersinkOf, counterboreOf, socketHeadWidthOf } from '../../modelling/screw-heads';
import type { FieldErrors } from '../../modelling/feature-forms';
import { pointPickStore, type PointRef } from '../../sketch-points/point-pick';
import { separatePoints } from '../../sketch-points/separate-points';
import { FieldShell, ScalarField, bodyName } from './fields';

/** A sketch point that a hole can take: its sketch, its id and its position as the solve placed it. */
interface PointChoice {
  readonly sketchId: Id;
  readonly sketchName: string;
  readonly pointId: Id;
  readonly x: number;
  readonly y: number;
}

/** The sketch points of every finished sketch, in document order. Construction points are not offered. */
export function pointChoicesOf(doc: ModelDocument, sketches: ReadonlyMap<Id, SketchOutput>): PointChoice[] {
  const out: PointChoice[] = [];
  for (const f of doc.features) {
    if (f.kind !== 'sketch') continue;
    const output = sketches.get(f.id);
    if (!output) continue;
    for (const e of separatePoints(f.entities)) {
      const at = output.points[e.id];
      if (at) out.push({ sketchId: f.id, sketchName: f.name, pointId: e.id, x: at.x, y: at.y });
    }
  }
  return out;
}

/** A number as the points list shows it: up to two decimals, no trailing zeros. */
function coord(v: number): string {
  return (Math.round(v * 100) / 100).toString();
}

/** The field's engine problem, if the engine named this field. */
export interface EngineIssue {
  readonly field?: keyof FieldErrors | undefined;
  readonly message: string;
}

export interface HoleFieldsProps {
  readonly draft: HoleDraft;
  readonly update: (patch: Partial<HoleDraft>) => void;
  /** The checks a field shows once the user has tried to finish. */
  readonly errors: FieldErrors;
  /** The engine's failure, placed beside its field when it has one. */
  readonly issue: EngineIssue | null;
  readonly env: Env;
  readonly doc: ModelDocument;
  readonly sketches: ReadonlyMap<Id, SketchOutput>;
  readonly bodies: Readonly<Record<Id, unknown>>;
  /** A click on a point in the view, or a row of the list: the dialog decides what it means. */
  readonly onTogglePoint: (sketchId: Id, pointId: Id) => void;
  /** Takes every point of a sketch, or nothing when they are all taken already. */
  readonly onTakeSketch: (sketchId: Id) => void;
  readonly notice: string | null;
}

/** The point pick: registered while the hole's points part is mounted, so clicks in the view choose points. */
function usePointPick(chosen: readonly PointRef[], toggle: (sketchId: Id, pointId: Id) => void): void {
  // Kept current on every render: the toggle and the chosen set read the latest draft.
  useEffect(() => {
    pointPickStore.getState().setPick({ active: true, chosen, toggle });
  });
  // Unmounting gives the points back to the view.
  useEffect(() => () => pointPickStore.getState().setPick({ active: false, chosen: [], toggle: null }), []);
}

export function HoleFields(props: HoleFieldsProps) {
  const { draft, update, errors, issue, env, doc, sketches, bodies, onTogglePoint, onTakeSketch, notice } = props;
  const choices = pointChoicesOf(doc, sketches);
  const chosenRefs: PointRef[] = draft.points.map((pointId) => ({ sketchId: draft.sketchId as Id, pointId }));
  usePointPick(chosenRefs, onTogglePoint);

  const issueFor = (field: keyof FieldErrors): string | undefined => (issue?.field === field ? issue.message : undefined);
  const pointsMessage = errors.points ?? issueFor('points');

  const bySketch = new Map<Id, { name: string; points: PointChoice[] }>();
  for (const c of choices) {
    const row = bySketch.get(c.sketchId) ?? { name: c.sketchId, points: [] };
    row.name = c.sketchName;
    row.points.push(c);
    bySketch.set(c.sketchId, row);
  }
  const chosen = new Set(draft.points);
  const bodyIds = Object.keys(bodies);

  const screw = draft.size !== CUSTOM_SIZE;
  // A screw size sets the diameter from the clearance table and, unless the user typed a head by hand, the head too.
  const headPatch = (size: string, head: HoleHeadKind): Partial<HoleDraft> => {
    if (draft.headByHand) return {};
    return headValuesFor(size, head) ?? {};
  };
  const setSize = (size: string) => {
    if (size === CUSTOM_SIZE) {
      update({ size });
      return;
    }
    // Not every size has an insert.
    const fit = draft.fit === 'insert' && !insertDepth(size) ? 'normal' : draft.fit;
    const dia = screwDiameter(size, fit);
    update({ size, fit, ...(fit === 'insert' && draft.depth === 'blind' ? { depthValue: insertDepth(size)! } : {}), ...(dia !== undefined ? { diameter: dia } : {}), ...headPatch(size, draft.head) });
  };
  const setHead = (head: HoleHeadKind) => update({ head, ...headPatch(draft.size, head) });
  // Typing a head value keeps it: a later screw size does not overwrite it, and the note says so.
  const typeHead = (patch: Partial<HoleDraft>) => update({ ...patch, headByHand: true });
  const resetHead = () => update({ ...(headValuesFor(draft.size, draft.head) ?? {}), headByHand: false });
  // A countersink and a counterbore take their values from the table for the screw size. Whatever has no table value is typed.
  const tableHead = screw && draft.head === 'countersink' ? countersinkOf(draft.size) : undefined;
  const tableCounterbore = screw && draft.head === 'counterbore' ? counterboreOf(draft.size) : undefined;
  const headWidth = screw ? socketHeadWidthOf(draft.size) : undefined;
  const counterboreNote = !screw
    ? 'Custom size: type the counterbore diameter and depth.'
    : tableCounterbore
      ? `The ${draft.size} counterbore is ${tableCounterbore.diameter} across and ${tableCounterbore.depth} deep, flush with the head.`
      : `No table gives the ${draft.size} counterbore: type its diameter and depth. ${headWidth !== undefined ? `The socket head is ${headWidth} mm across, so the counterbore must be wider.` : ''}`.trim();
  const setFit = (fit: HoleFit) => {
    const dia = screwDiameter(draft.size, fit);
    // An insert needs a hole with a bottom, a little deeper than it is long.
    update({ fit, ...(fit === 'insert' ? { depth: 'blind' as const, depthValue: insertDepth(draft.size)! } : {}), ...(dia !== undefined ? { diameter: dia } : {}) });
  };
  const setDiameter = (text: string) => {
    // Typing a diameter that is not the size's own value makes it a custom diameter, so the size reads true.
    const keeps = screw && screwDiameter(draft.size, draft.fit) === text.trim();
    update({ diameter: text, ...(keeps ? {} : { size: CUSTOM_SIZE }) });
  };

  return (
    <>
      <fieldset className="dialog-fieldset" aria-describedby={pointsMessage ? 'hole-points-error' : undefined}>
        <legend>
          Points <span className="muted" data-testid="hole-points-count">({draft.points.length} picked)</span>
        </legend>
        {choices.length === 0 ? (
          <p className="field-hint" data-testid="hole-no-points">
            No sketch points yet. Sketch points with the Point tool, finish the sketch, then come back here.
          </p>
        ) : (
          <>
            <p className="field-hint" data-testid="hole-points-hint">
              Click points in the view, or a sketch in the list, to drill them. Click a point again to remove it.
            </p>
            {notice ? (
              <p className="dialog-list-note" role="status" data-testid="hole-points-notice">
                {notice}
              </p>
            ) : null}
            <div className="hole-point-groups">
              {[...bySketch.entries()].map(([sketchId, row]) => {
                const taken = row.points.filter((p) => chosen.has(p.pointId) && draft.sketchId === sketchId).length;
                return (
                  <div key={sketchId} className="hole-point-group" data-testid={`hole-sketch-${sketchId}`}>
                    <div className="hole-point-head">
                      <span>
                        {row.name} <span className="muted">({taken} of {row.points.length})</span>
                      </span>
                      <button type="button" className="link-button" data-testid={`hole-take-${sketchId}`} onClick={() => onTakeSketch(sketchId)} disabled={taken === row.points.length}>
                        All points
                      </button>
                    </div>
                    <ul className="pick-list" aria-label={`Points of ${row.name}`}>
                      {row.points.map((p, i) => {
                        const on = draft.sketchId === sketchId && chosen.has(p.pointId);
                        return (
                          <li key={p.pointId} className="pick-item">
                            <label className="check-row">
                              <input
                                type="checkbox"
                                checked={on}
                                data-testid={`hole-point-${p.pointId}`}
                                onChange={() => onTogglePoint(sketchId, p.pointId)}
                              />
                              <span>
                                Point {i + 1} <span className="muted">· {coord(p.x)}, {coord(p.y)} mm</span>
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>
          </>
        )}
        {pointsMessage ? (
          <p className="field-error" id="hole-points-error" role="alert" data-testid="hole-points-error">
            {pointsMessage}
          </p>
        ) : null}
      </fieldset>

      <fieldset className="dialog-fieldset">
        <legend>Size</legend>
        <div className="dialog-row">
          <FieldShell id="hole-size-select" label="Screw size">
            <select id="hole-size-select" className="dialog-input" value={draft.size} data-testid="field-hole-size" onChange={(e) => setSize(e.target.value)}>
              <option value={CUSTOM_SIZE}>Custom diameter</option>
              {ISO_METRIC_HOLES.map((h) => (
                <option key={h.designation} value={h.designation}>
                  {h.designation}
                </option>
              ))}
            </select>
          </FieldShell>
          {screw ? (
            <FieldShell id="hole-fit-select" label="Fit">
              <select id="hole-fit-select" className="dialog-input" value={draft.fit} data-testid="field-hole-fit" onChange={(e) => setFit(e.target.value as HoleFit)}>
                {HOLE_FITS.filter((f) => f.value !== 'insert' || insertDepth(draft.size)).map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </FieldShell>
          ) : null}
        </div>
        <ScalarField
          label="Diameter"
          testId="field-diameter"
          text={draft.diameter}
          dim={LENGTH}
          env={env}
          error={errors.diameter ?? issueFor('diameter')}
          onChange={setDiameter}
        />
        {screw ? (
          <p className="field-hint" data-testid="hole-size-note">
            {draft.fit === 'tapped'
              ? `Tapping drill for ${draft.size}, for a thread to be cut in the hole.`
              : draft.fit === 'insert'
                ? `For a brass ${draft.size} insert: a little too narrow on purpose, so that the hot insert melts its way in and holds.`
                : `Clearance for a ${draft.size} screw, ${HOLE_FITS.find((f) => f.value === draft.fit)?.label.toLowerCase()} fit.`}
          </p>
        ) : null}
      </fieldset>

      <fieldset className="dialog-fieldset">
        <legend>Head</legend>
        <FieldShell id="hole-head-select" label="Type">
          <select id="hole-head-select" className="dialog-input" value={draft.head} data-testid="field-hole-head" onChange={(e) => setHead(e.target.value as HoleHeadKind)}>
            <option value="simple">Simple</option>
            <option value="counterbore">Counterbore</option>
            <option value="countersink">Countersink</option>
          </select>
        </FieldShell>
        {draft.head === 'counterbore' ? (
          <>
            <ScalarField label="Counterbore diameter" testId="field-head-diameter" text={draft.headDiameter} dim={LENGTH} env={env} error={errors.headDiameter ?? issueFor('headDiameter')} onChange={(v) => typeHead({ headDiameter: v })} />
            <ScalarField label="Counterbore depth" testId="field-head-depth" text={draft.headDepth} dim={LENGTH} env={env} error={errors.headDepth ?? issueFor('headDepth')} onChange={(v) => typeHead({ headDepth: v })} />
            <p className="field-hint" data-testid="hole-head-counterbore-note">
              {counterboreNote}
            </p>
          </>
        ) : null}
        {draft.head === 'countersink' ? (
          <>
            <ScalarField label="Countersink diameter" testId="field-head-diameter" text={draft.headDiameter} dim={LENGTH} env={env} error={errors.headDiameter ?? issueFor('headDiameter')} onChange={(v) => typeHead({ headDiameter: v })} />
            <ScalarField label="Countersink angle" testId="field-head-angle" text={draft.headAngle} dim={ANGLE} env={env} error={errors.headAngle ?? issueFor('headAngle')} onChange={(v) => typeHead({ headAngle: v })} />
          </>
        ) : null}
        {draft.head !== 'simple' && draft.size === CUSTOM_SIZE ? (
          <p className="field-hint" data-testid="hole-head-custom">
            Custom diameter: type the head sizes. A screw size fills them in from its table.
          </p>
        ) : null}
        {draft.head === 'countersink' && draft.size !== CUSTOM_SIZE && !tableHead ? (
          <p className="field-hint" data-testid="hole-head-no-table">
            No reference gives the countersink for {draft.size}: type its diameter.
          </p>
        ) : null}
        {draft.head === 'counterbore' && draft.headByHand && tableCounterbore ? (
          <div className="hole-head-note" data-testid="hole-head-by-hand">
            <p className="field-hint">
              Head typed by hand. {draft.size} would give {tableCounterbore.diameter} by {tableCounterbore.depth}, and the screw size does not change what you typed.
            </p>
            <button type="button" className="link-button" data-testid="hole-head-reset" onClick={resetHead}>
              Use the {draft.size} head
            </button>
          </div>
        ) : null}
        {draft.head === 'countersink' && draft.headByHand && tableHead ? (
          <div className="hole-head-note" data-testid="hole-head-by-hand">
            <p className="field-hint">
              Head typed by hand. {draft.size} would give {tableHead.diameter} at {tableHead.angle}, and the screw size does not change what you typed.
            </p>
            <button type="button" className="link-button" data-testid="hole-head-reset" onClick={resetHead}>
              Use the {draft.size} head
            </button>
          </div>
        ) : null}
        {draft.head === 'counterbore' && !draft.headByHand && tableCounterbore ? (
          <p className="field-hint" data-testid="hole-head-table">
            From the {draft.size} row of the Ames and Unbrako counterbore tables. Type a value to set it by hand.
          </p>
        ) : null}
        {draft.head === 'countersink' && !draft.headByHand && tableHead ? (
          <p className="field-hint" data-testid="hole-head-table">
            From the {draft.size} countersink in ISO 10642 (maximum cone diameter): 90 deg. Type a value to set it by hand.
          </p>
        ) : null}
      </fieldset>

      <fieldset className="dialog-fieldset">
        <legend>Depth</legend>
        <FieldShell id="hole-depth-select" label="End">
          <select id="hole-depth-select" className="dialog-input" value={draft.depth} data-testid="field-hole-depth" onChange={(e) => update({ depth: e.target.value as HoleDraft['depth'] })}>
            <option value="through">Through all</option>
            <option value="blind">Distance</option>
          </select>
        </FieldShell>
        {draft.depth === 'blind' ? (
          <>
            <ScalarField label="Depth" testId="field-hole-depth-value" text={draft.depthValue} dim={LENGTH} env={env} error={errors.depth ?? issueFor('depth')} onChange={(v) => update({ depthValue: v })} />
            <label className="check-row">
              <input type="checkbox" checked={draft.drillPoint} data-testid="field-drill-point" onChange={(e) => update({ drillPoint: e.target.checked })} />
              Drill point
            </label>
            {draft.drillPoint ? (
              <ScalarField label="Drill point angle" testId="field-drill-angle" text={draft.drillAngle} dim={ANGLE} env={env} error={errors.drillAngle ?? issueFor('drillAngle')} onChange={(v) => update({ drillAngle: v })} />
            ) : null}
          </>
        ) : null}
        {draft.depth === 'through' ? <p className="field-hint">Goes through every material the hole meets, so it still reaches through when the part changes thickness.</p> : null}
      </fieldset>

      <fieldset className="dialog-fieldset">
        <legend>Body</legend>
        <FieldShell id="hole-target-select" label="Body to drill" error={errors.target ?? issueFor('target')}>
          <select id="hole-target-select" className="dialog-input" value={draft.target} data-testid="field-hole-target" onChange={(e) => update({ target: e.target.value })}>
            <option value="">Choose a body</option>
            {bodyIds.map((id) => (
              <option key={id} value={id}>
                {bodyName(doc, id)}
              </option>
            ))}
          </select>
        </FieldShell>
        <label className="check-row">
          <input type="checkbox" checked={draft.reverse} data-testid="field-hole-reverse" onChange={(e) => update({ reverse: e.target.checked })} />
          Reverse direction
        </label>
      </fieldset>
    </>
  );
}
