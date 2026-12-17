// The Measure tool's behaviour: start and stop, the picks, the kernel's exact readings, and the relation between two picks.
// Geometry comes from the kernel worker (exact, not the display mesh). The values and relations are computed by the
// document layer. Picks are cleared whenever the part changes, so a shown value is never the value of an old model.
import { describeItem, relate, type RawMeasure } from '@cad/document';
import { modelling } from '../modelling/runtime';
import { workspaceStore, type RightTab } from '../state/workspace-store';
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
  showPropertiesForMeasure();
  patch({ active: true });
}

/** The tab open when Measure started, to return to when it stops (unless the user changed the tab meanwhile). */
let tabBefore: RightTab | null = null;
let tabChangedByUser = false;
let unsubscribeTab: (() => void) | null = null;

/** Measure's results show in Properties: open the right panel if it is folded, and switch to Properties. */
function showPropertiesForMeasure(): void {
  const ws = workspaceStore.getState();
  tabBefore = ws.rightPanel.tab;
  tabChangedByUser = false;
  if (ws.rightPanel.collapsed) ws.setPanelCollapsed('right', false);
  ws.setRightTab('properties');
  unsubscribeTab?.();
  unsubscribeTab = workspaceStore.subscribe((next, prev) => {
    if (next.rightPanel.tab !== prev.rightPanel.tab && next.rightPanel.tab !== 'properties') tabChangedByUser = true;
  });
}

/** Returns to the tab that was open before Measure, if the user did not choose another tab since. */
function restoreTabAfterMeasure(): void {
  unsubscribeTab?.();
  unsubscribeTab = null;
  const ws = workspaceStore.getState();
  if (tabBefore !== null && !tabChangedByUser && ws.rightPanel.tab === 'properties') ws.setRightTab(tabBefore);
  tabBefore = null;
}

/** Leaves Measure and forgets the picks. */
export function stopMeasure(): void {
  generation++;
  restoreTabAfterMeasure();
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

/**
 * With two ready picks, the relation between them. The kernel's exact shortest distance between the two shapes is asked
 * first; its answer is kept only if the same two picks are still the picks when it arrives (and nothing was cleared).
 */
function settleRelation(): void {
  const picks = measureStore.getState().picks;
  if (picks.length !== MAX_PICKS || picks.some((p) => p.status !== 'ready' || p.geometry === null)) return;
  const [a, b] = picks as [MeasurePick, MeasurePick];
  const gen = generation;
  void shortestOf(a, b).then(({ value, error }) => {
    if (gen !== generation) return;
    const now = measureStore.getState().picks;
    if (now.length !== MAX_PICKS || now[0]?.id !== a.id || now[1]?.id !== b.id) return;
    const relation = relate(a.geometry!, b.geometry!, value);
    const message = error ?? (relation.readouts.length === 0 ? 'These two have no distance or angle to show.' : null);
    patch({ relation: relation.readouts.length > 0 ? relation : null, relationMessage: message });
  });
}

/** The kernel's exact shortest distance between two picks, or the reason it is not known. Read-only. */
export async function shortestOf(a: MeasurePick, b: MeasurePick): Promise<{ value: number | null; error: string | null }> {
  const built = modelling.builtModel();
  const ba = built.bodies.find((x) => x.bodyId === a.bodyId);
  const bb = built.bodies.find((x) => x.bodyId === b.bodyId);
  if (!ba || !bb) return { value: null, error: 'A body of these picks is not shown any more. Pick again.' };
  if (!built.kernel.distance) return { value: null, error: 'The kernel cannot give the shortest distance.' };
  if (ba.sessionId !== bb.sessionId) return { value: null, error: 'These two bodies cannot be measured together yet.' };
  try {
    const value = await built.kernel.distance(ba.token, a.kind, a.index, bb.token, b.kind, b.index);
    return { value, error: null };
  } catch (err) {
    return { value: null, error: err instanceof Error ? err.message : 'The kernel could not give the shortest distance.' };
  }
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
