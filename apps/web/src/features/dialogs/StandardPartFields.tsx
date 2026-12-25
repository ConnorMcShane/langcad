// The fields of the Insert dialog: what to insert, its size, and the holes it goes into, which are clicked in the view.

import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { ANGLE, BALL_BEARINGS, LENGTH, METRIC_SETS, MOTORS, ownPartCall, PART_LIBRARY, searchParts, standardSizes, THREADED_INSERTS, type ModelDocument, type OwnPart, type ScrewHead } from '@cad/document';
import type { envFromValues, FieldErrors } from '../../modelling/feature-forms';
import { INSERT_PARTS, depthOf, fitNote, insertName, insertUnder, motorChoice, oneEach, proposed, shapeOf, sitsOnFace, type InsertPart, type MotorWall, type Seat, type StandardPartDraft } from '../../modelling/standard-part-forms';
import { motorNote, wallAxes, wallThickness } from '../../modelling/motor-forms';
import { LibraryFile } from '../../library/LibraryFile';
import { ownPartsStore, removeOwnPart } from '../../library/own-parts';
import { FieldShell, ScalarField } from './fields';

interface Props {
  readonly draft: StandardPartDraft;
  readonly update: (p: Partial<StandardPartDraft>) => void;
  readonly errors: FieldErrors;
  readonly doc: ModelDocument;
  readonly env: ReturnType<typeof envFromValues>;
  readonly seats: readonly (Seat | null)[];
  /** The face a motor sits on: undefined when none is picked, null when it cannot carry one. */
  readonly wall: MotorWall | null | undefined;
  readonly editing: boolean;
}

const mm = (x: number): string => `${Number(x.toFixed(2))} mm`;

export function StandardPartFields({ draft, update, errors, doc, env, seats, wall, editing }: Props) {
  const holes = oneEach(seats.filter((s) => s !== null));
  const first = holes[0];
  const under = first && draft.part === 'screw' ? insertUnder(doc, env, first) : undefined;
  const next = proposed(draft, holes, under);
  const motor = draft.part === 'motor';
  const onFace = sitsOnFace(draft.part);
  // The size and the length follow the holes until the user chooses them.
  useEffect(() => {
    if (next.size !== draft.size || next.length !== draft.length) update({ size: next.size, length: next.length });
  });
  const note = first ? fitNote(draft, first) : null;
  const sizeText = (size: string): string => {
    const b = draft.part === 'bearing' ? BALL_BEARINGS[size] : undefined;
    const s = draft.part === 'insert' ? THREADED_INSERTS[size] : undefined;
    if (s) return `${size} (${s.length} mm long, hole ${s.hole} mm)`;
    return b ? `${size} (${b.bore} x ${b.outside} x ${b.width} mm)` : draft.part === 'motor' ? (MOTORS[size]?.label ?? size) : size;
  };
  return (
    <>
      {editing ? null : (
        <FieldShell id="insert-part" label="Part">
          <select
            id="insert-part"
            className="dialog-input"
            value={draft.part}
            data-testid="field-insert-part"
            onChange={(e) => {
              const part = e.target.value as InsertPart;
              const fits = standardSizes(part).includes(draft.size);
              // A name that the user typed stays.
              const size = fits ? draft.size : standardSizes(part)[0]!;
              const named = draft.name === insertName(doc, draft.part, draft.size) ? { name: insertName(doc, part, size) } : {};
              update({ part, ...named, size, own: undefined, file: undefined, autoSize: true, autoLength: true, ...(part === 'screw' ? { length: '10 mm' } : part === 'motor' ? { length: '' } : {}) });
            }}
          >
            {INSERT_PARTS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </FieldShell>
      )}
      {draft.part === 'part' ? <LibraryList draft={draft} update={update} errors={errors} doc={doc} /> : <FieldShell id="insert-size" label="Size" error={errors.size}>
        <select id="insert-size" className="dialog-input" value={draft.size} data-testid="field-insert-size" onChange={(e) => update({ size: e.target.value, autoSize: false, ...(motor ? { length: '' } : {}) })}>
          {standardSizes(draft.part).map((s) => <option key={s} value={s}>{sizeText(s)}</option>)}
        </select>
      </FieldShell>}
      {draft.part === 'screw' ? (
        <>
          <FieldShell id="insert-head" label="Head">
            <select id="insert-head" className="dialog-input" value={draft.head} data-testid="field-insert-head" onChange={(e) => update({ head: e.target.value as ScrewHead })}>
              <option value="socket">Socket</option>
              <option value="hex">Hex</option>
              <option value="countersunk">Countersunk</option>
            </select>
          </FieldShell>
          <ScalarField label="Length" testId="field-insert-length" text={draft.length} dim={LENGTH} env={env} error={errors.length} onChange={(length) => update({ length, autoLength: false })} />
        </>
      ) : null}

      {onFace ? <MotorFields {...{ draft, update, errors, env, wall, editing }} /> : (
        <fieldset className="dialog-fieldset">
          <legend>Holes <span className="muted" data-testid="insert-count">({holes.length} picked)</span></legend>
          {holes.length === 0 ? (
            <p className="field-hint">{draft.stored ? 'It stays where it is. Click the wall of a hole to move it there.' : 'Click the wall of each hole in the view. Click it again to take it out.'}</p>
          ) : (
            <>
              <ul className="pick-list" aria-label="Picked holes" data-testid="insert-holes">
                {holes.map((h, i) => <li key={i} className="pick-item"><span>{`${mm(h.diameter)} wide, ${mm(depthOf(h))} deep`}</span></li>)}
              </ul>
              <label className="check-row">
                <input type="checkbox" checked={draft.otherEnd} data-testid="field-insert-other-end" onChange={(e) => update({ otherEnd: e.target.checked })} />
                On the other end of the hole
              </label>
            </>
          )}
          {errors.faces ? <p className="field-error" role="alert" data-testid="insert-holes-error">{errors.faces}</p> : null}
          {note ? <p className="field-note" data-testid="insert-note">{note}</p> : null}
          {under && under === draft.size ? <p className="field-note" data-testid="insert-under">{`It goes into the brass ${under} insert behind this hole.`}</p> : null}
          {draft.part === 'insert' ? <p className="field-note">It is wider than its hole on purpose. Press it in with a soldering iron: the plastic melts round it and holds it.</p> : null}
          {draft.part === 'nut' && METRIC_SETS[draft.size] ? <p className="field-note">{`A pocket for it is ${mm(METRIC_SETS[draft.size]!.nut.across)} across the flats, and a little more.`}</p> : null}
        </fieldset>
      )}
    </>
  );
}

function MotorFields({ draft, update, errors, env, wall, editing }: Pick<Props, 'draft' | 'update' | 'errors' | 'env' | 'wall' | 'editing'>) {
  const { choice } = motorChoice(draft, { env });
  const sits = shapeOf(draft)?.sits;
  const board = sits === 'on';
  const thickness = wall ? wallThickness(choice, wall, wall.mesh) : undefined;
  const [a, b] = wall ? wallAxes(wall).map((k) => 'XYZ'[k]) : ['', ''];
  return (
    <fieldset className="dialog-fieldset">
      <legend>Place</legend>
      {!wall ? <p className="field-hint">{draft.stored ? 'It stays where it is. Click a flat face to move it there.' : draft.part === 'motor' ? 'Click the flat face in the view that the motor sits on.' : 'Click a flat face in the view: a panel for a control or a screen, a floor for a board.'}</p> : (
        <>
          <p className="field-hint">It sits in the middle of the face. Shift it from there:</p>
          <div className="dialog-row">
            <ScalarField label={`Along ${a}`} testId="field-motor-a" text={draft.shiftA} dim={LENGTH} env={env} error={errors.offset} onChange={(shiftA) => update({ shiftA })} />
            <ScalarField label={`Along ${b}`} testId="field-motor-b" text={draft.shiftB} dim={LENGTH} env={env} onChange={(shiftB) => update({ shiftB })} />
          </div>
        </>
      )}
      <ScalarField label="Turned by" testId="field-motor-turn" text={draft.turn} dim={ANGLE} env={env} error={errors.angle} onChange={(turn) => update({ turn })} />
      {board ? <ScalarField label="Above the face" testId="field-library-posts" text={draft.posts} dim={LENGTH} env={env} error={errors.length} onChange={(posts) => update({ posts })} /> : null}
      {wall && sits === 'behind' ? (
        <label className="check-row">
          <input type="checkbox" checked={draft.front} data-testid="field-library-front" onChange={(e) => update({ front: e.target.checked })} />
          I clicked the front: it sits behind and looks out
        </label>
      ) : null}
      {wall && !editing ? (
        <label className="check-row">
          <input type="checkbox" checked={draft.openings} data-testid="field-motor-openings" onChange={(e) => update({ openings: e.target.checked })} />
          {board ? 'Make posts for it' : 'Cut the holes for it in the wall'}
        </label>
      ) : null}
      {wall ? <p className="field-note" data-testid="motor-note">{motorNote(choice, thickness)}</p> : null}
      {wall && editing ? <p className="field-note">The {board ? 'posts' : 'holes in the wall'} are steps of their own and do not move with it.</p> : null}
      {errors.faces ? <p className="field-error" role="alert" data-testid="motor-face-error">{errors.faces}</p> : null}
    </fieldset>
  );
}

/** The library, narrowed down by a few words. The user's own parts come first. */
function LibraryList({ draft, update, errors, doc }: Pick<Props, 'draft' | 'update' | 'errors' | 'doc'>) {
  const [words, setWords] = useState('');
  const own = useStore(ownPartsStore, (s) => s.parts);
  const calls = searchParts(words, own).map((p) => p.call);
  const mine = own.filter((p) => calls.includes(ownPartCall(p)));
  const found = calls.flatMap((call) => { const id = /^part\("([^"]*)"\)$/.exec(call)?.[1]; return id ? [id] : []; });
  const chosen = draft.file ? undefined : PART_LIBRARY[draft.size];
  const chosenOwn = own.find((p) => p.file.sha256 === draft.file?.sha256);
  const groups = [...new Set(found.map((id) => PART_LIBRARY[id]!.group))];
  const choose = (size: string, part?: OwnPart): void =>
    update({ size, own: part, file: part?.file, ...(draft.name === insertName(doc, 'part', draft.size) ? { name: insertName(doc, 'part', size) } : {}) });
  return (
    <>
      <FieldShell id="insert-search" label="Find" error={errors.size}>
        <input id="insert-search" className="dialog-input" value={words} placeholder="fader, knob, screen, Raspberry Pi" autoComplete="off" data-testid="field-insert-search" onChange={(e) => setWords(e.target.value)} />
      </FieldShell>
      <FieldShell id="insert-library" label="In the library">
        <select
          id="insert-library"
          className="dialog-input"
          size={7}
          style={{ height: 'auto', minHeight: 132, backgroundImage: 'none', padding: 4 }}
          value={draft.file ? `own:${draft.file.sha256}` : draft.size}
          data-testid="field-insert-library"
          onChange={(e) => {
            const part = own.find((p) => `own:${p.file.sha256}` === e.target.value);
            choose(part?.label ?? e.target.value, part);
          }}
        >
          {mine.length > 0 ? <optgroup label="Your own">{mine.map((p) => <option key={p.id} value={`own:${p.file.sha256}`}>{p.label}</option>)}</optgroup> : null}
          {groups.map((g) => <optgroup key={g} label={g}>{found.filter((id) => PART_LIBRARY[id]!.group === g).map((id) => <option key={id} value={id}>{PART_LIBRARY[id]!.label}</option>)}</optgroup>)}
        </select>
      </FieldShell>
      {found.length + mine.length === 0 ? <p className="field-hint">Nothing in the library fits these words. Clear them to see all of it.</p> : null}
      {chosen ? <p className="field-note" data-testid="library-note">{chosen.label}{chosen.note ? `: ${chosen.note}` : ''}. <a href={chosen.source} target="_blank" rel="noreferrer">Where its sizes come from</a>{chosen.guessed ? ` (not in there: ${chosen.guessed})` : ''}.</p> : null}
      {chosenOwn ? (
        <p className="field-note" data-testid="library-note">
          Your own part{chosenOwn.note ? `: ${chosenOwn.note}` : ''}.{' '}
          <button type="button" className="btn" data-testid="library-remove" onClick={() => { if (window.confirm(`Take ${chosenOwn.label} out of your library? Projects that use it keep it.`) && removeOwnPart(chosenOwn.id)) choose(standardSizes('part')[0]!); }}>Remove from library</button>
        </p>
      ) : null}
      <p className="field-hint">To add a part of your own, draw it, right-click it in the list of parts and choose <b>Save to library</b>.</p>
      <LibraryFile />
    </>
  );
}
