// The Measure tool's behaviour: start and stop, the picks, the kernel's exact readings, and the relation between two picks.
// Geometry comes from the kernel worker (exact, not the display mesh). The values and relations are computed by the
// document layer. Picks are cleared whenever the part changes, so a shown value is never the value of an old model.
import { describeItem, relate, type RawMeasure } from '@cad/document';
import { modelling } from '../modelling/runtime';
import { workspaceStore } from '../state/workspace-store';
import { measureStore, INITIAL_MEASURE, type MeasureKind, type MeasurePick, type MeasureState } from './measure-store';

/** Bumped whenever the picks are cleared, so the readings still in flight are dropped. */
let generation = 0;
let nextId = 1;

export const MAX_PICKS = 2;

function patch(p: Partial<MeasureState>): void {
  measureStore.setState(p);
}

/** Turns Measure on or off. Only in part modelling: in a sketch the tool is not offered. */
export function toggleMeasure(): void {
  if (measureStore.getState().active) {
    stopMeasure();
    return;
  }
  if (workspaceStore.getState().mode.kind !== 'part') return;
  patch({ active: true });
}

/** Leaves Measure and forgets the picks. */
export function stopMeasure(): void {
  generation++;
  measureStore.setState(INITIAL_MEASURE);
}

/** Forgets the picks but keeps the tool on, for example after the part changed. */
export function clearPicks(): void {
  generation++;
  patch({ picks: [], relation: null, relationMessage: null });
}

/** A face, edge or vertex was clicked while Measure is on. A third pick starts again with this one. */
export function addMeasurePick(target: { kind: MeasureKind; bodyId: string; index: number }): void {
  if (!measureStore.getState().active) return;
  const current = measureStore.getState().picks;
  const kept = current.length >= MAX_PICKS ? [] : current;
  if (kept.length !== current.length) generation++;
  const built = modelling.builtModel();
  const body = built.bodies.find((b) => b.bodyId === target.bodyId);
  const id = nextId++;
  const pick: MeasurePick = {
    id,
    kind: target.kind,
    bodyId: target.bodyId,
    bodyName: body?.name ?? target.bodyId,
    index: target.index,
    status: 'loading',
    readouts: [],
    geometry: null,
    message: null,
  };
  const gen = generation;
  patch({ picks: [...kept, pick], relation: null, relationMessage: null });
  void read(pick, gen);
}

async function read(pick: MeasurePick, gen: number): Promise<void> {
  const fail = (message: string) => {
    if (gen !== generation) return;
    update(pick.id, { status: 'error', message });
  };
  const built = modelling.builtModel();
  const body = built.bodies.find((b) => b.bodyId === pick.bodyId);
  if (!body) return fail('This body is not shown any more. Pick it again.');
  if (!built.kernel.measure) return fail('The kernel cannot read this geometry.');
  try {
    const geometry: RawMeasure = await built.kernel.measure(body.token, pick.kind, pick.index);
    if (gen !== generation) return;
    update(pick.id, { status: 'ready', readouts: describeItem(geometry), geometry, message: null });
    settleRelation();
  } catch (err) {
    fail(err instanceof Error ? err.message : 'The kernel could not measure this.');
  }
}

function update(id: number, p: Partial<MeasurePick>): void {
  const picks = measureStore.getState().picks.map((x) => (x.id === id ? { ...x, ...p } : x));
  patch({ picks });
}

/** With two ready picks, the distance or angle between them (or the reason there is none). */
function settleRelation(): void {
  const picks = measureStore.getState().picks;
  if (picks.length !== MAX_PICKS || picks.some((p) => p.status !== 'ready' || p.geometry === null)) return;
  const relation = relate(picks[0]!.geometry!, picks[1]!.geometry!);
  patch({
    relation,
    relationMessage: relation ? null : 'These two have no distance or angle to show.',
  });
}

/** Clears the picks when the part changes: the displayed values belong to the model that was shown when they were read. */
export function installMeasureWatch(): () => void {
  return modelling.store.subscribe((s, prev) => {
    if (s.bodies !== prev.bodies || s.document !== prev.document) {
      if (measureStore.getState().picks.length > 0) clearPicks();
    }
  });
}

/** Escape leaves Measure. Nothing else is changed. */
export function installMeasureKeys(target: Window): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && measureStore.getState().active) stopMeasure();
  };
  target.addEventListener('keydown', onKey);
  return () => target.removeEventListener('keydown', onKey);
}
