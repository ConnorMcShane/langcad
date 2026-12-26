// The Check for 3D printing tool's behaviour (P7-05): which parts to check, the kernel's tessellation and faces for them, the
// run in the worker with progress and cancel, and the marks in the view. Plain TypeScript, no React. The geometry is made by
// the kernel worker and checked by the print-check worker; nothing here runs the checks on the main thread.
import { KernelError } from '@cad/kernel';
import { createStore } from 'zustand/vanilla';
import { modelling } from '../modelling/runtime';
import { KernelGeometry } from '@cad/engine';
import { ExportError, readBuiltModel, selectBodies, type PartChoice } from '../export/export-part';
import { workspaceStore } from '../state/workspace-store';
import { activeViewport, runViewportCommand } from '../viewport/viewport-registry';
import type { BuiltBody } from '../modelling/modelling-types';
import type { PartPrintReport, PrintFace, UpAxis } from './print-checks';
import type { SerializedPart } from './print-check.protocol';
import { PrintCheckAborted, runPrintCheckInWorker } from './run-print-check';
import { printSettingsStore } from './print-settings';
import { PrintMarksView, type MarkKind, type PrintMark } from './print-marks-view';

export type PrintScope = { readonly kind: 'visible' } | { readonly kind: 'body'; readonly bodyId: string };

export type PrintStatus = 'idle' | 'running' | 'done' | 'cancelled' | 'failed';

export interface PrintCheckState {
  /** The panel is shown. */
  readonly open: boolean;
  readonly scope: PrintScope;
  readonly up: UpAxis;
  readonly status: PrintStatus;
  readonly progress: { readonly fraction: number; readonly stage: string } | null;
  readonly reports: readonly PartPrintReport[];
  /** The parts the reports were made from (their names and kernel tokens). Compared with the model to say when it changed. */
  readonly checkedKey: string | null;
  /** A problem with the check itself, in words, with its likely cause. */
  readonly failure: { readonly message: string; readonly likelyCause: string | null } | null;
}

export const INITIAL_PRINT_CHECK: PrintCheckState = {
  open: false,
  scope: { kind: 'visible' },
  up: 'z',
  status: 'idle',
  progress: null,
  reports: [],
  checkedKey: null,
  failure: null,
};

export const printCheckStore = createStore<PrintCheckState>(() => INITIAL_PRINT_CHECK);

const marksView = new PrintMarksView();
/** Removes the marks from the viewport it was added to, or null when they are not shown. */
let removeMarks: (() => void) | null = null;
let abort: AbortController | null = null;
/** Bumped on each run, so a result that arrives after a newer run or a close is dropped. */
let run = 0;

function patch(p: Partial<PrintCheckState>): void {
  printCheckStore.setState(p);
}

/** The deflection (mm) for the display mesh the check reads: fine enough for a 0.5 mm wall and a 0.6 mm hole, and bounded. */
export function printDeflection(bounds: readonly { min: readonly number[]; max: readonly number[] }[]): number {
  if (bounds.length === 0) return 0.05;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const b of bounds) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, b.min[i]!);
      max[i] = Math.max(max[i]!, b.max[i]!);
    }
  }
  const diagonal = Math.hypot(max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!);
  return Math.min(0.1, Math.max(0.005, diagonal * 0.0005));
}

/** Opens the panel and checks the chosen parts. `scope` picks one part; the default is every visible part. */
export function openPrintCheck(scope: PrintScope = { kind: 'visible' }): void {
  patch({ open: true, scope, status: 'idle', reports: [], failure: null, checkedKey: null, progress: null });
  attachMarks();
  void runPrintCheckNow();
}

/** Closes the panel, stops a running check and clears the marks. */
export function closePrintCheck(): void {
  cancelPrintCheck();
  run++;
  detachMarks();
  patch({ open: false, status: 'idle', progress: null });
}

export function setPrintScope(scope: PrintScope): void {
  patch({ scope, reports: [], status: 'idle', checkedKey: null, failure: null, progress: null });
  showMarks([]);
}

export function setPrintUp(up: UpAxis): void {
  patch({ up, reports: [], status: 'idle', checkedKey: null, failure: null, progress: null });
  showMarks([]);
}

/** Stops a running check. The reports already made are kept only when the check had finished. */
export function cancelPrintCheck(): void {
  abort?.abort();
  abort = null;
}

/** The bodies a scope checks, read from the model as it is now. Throws an ExportError when there is nothing to check. */
export function bodiesFor(scope: PrintScope, model: { bodies: readonly BuiltBody[] }, hidden: readonly string[]): BuiltBody[] {
  const choice: PartChoice = scope.kind === 'visible' ? { kind: 'visible' } : { kind: 'body', bodyId: scope.bodyId };
  return selectBodies(model as Parameters<typeof selectBodies>[0], hidden, choice);
}

/** Identifies the parts a report was made from. A later model with another key has changed since the check. */
export function checkedKeyOf(bodies: readonly BuiltBody[]): string {
  return bodies.map((b) => `${b.sessionId}:${b.bodyId}:${b.token}`).join('|');
}

/** True when the reports on screen were made from another model than the one now built. */
export function isStale(state: Pick<PrintCheckState, 'checkedKey' | 'scope' | 'reports'>): boolean {
  if (state.checkedKey === null || state.reports.length === 0) return false;
  try {
    const bodies = bodiesFor(state.scope, modelling.builtModel(), workspaceStore.getState().hiddenBodies);
    return checkedKeyOf(bodies) !== state.checkedKey;
  } catch {
    return true;
  }
}

/** Waits for the model, tessellates each chosen part through the kernel, and runs the check in the worker. */
export async function runPrintCheckNow(): Promise<void> {
  cancelPrintCheck();
  const id = ++run;
  const controller = new AbortController();
  abort = controller;
  const scope = printCheckStore.getState().scope;
  const up = printCheckStore.getState().up;
  patch({ status: 'running', progress: { fraction: 0, stage: 'Waiting for the model' }, reports: [], failure: null, checkedKey: null });
  showMarks([]);
  try {
    const built = await readBuiltModel(modelling);
    if (controller.signal.aborted || id !== run) return;
    const hidden = workspaceStore.getState().hiddenBodies;
    const bodies = bodiesFor(scope, built, hidden);
    const kernel = built.kernel;
    if (!(kernel instanceof KernelGeometry)) throw new ExportError('EXPORT_FAILED', 'This kernel cannot check parts.', 'the print check');
    const client = kernel.client;
    if (bodies.some((b) => b.sessionId !== client.sessionId)) {
      throw new ExportError('STALE_MODEL', 'The part of the app that builds shapes was restarted, so the model has to be built again. Build it, then check.', 'the print check');
    }
    const settings = printSettingsStore.getState().settings;
    const parts: SerializedPart[] = [];
    const deflection = printDeflection(bodies.map((b) => b.bounds));
    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i]!;
      patch({ progress: { fraction: (i / bodies.length) * 0.2, stage: `Reading ${body.name}` } });
      const signal = { signal: controller.signal };
      const tess = await client.tessellate(body.token, deflection, 0.25, signal);
      const desc = await client.describe(body.token, signal);
      const props = await client.properties(body.token, signal);
      const faces: PrintFace[] = desc.faces.map((f) => ({
        index: f.index,
        geom: f.fingerprint.geom,
        centroid: f.fingerprint.centroid,
        ...(f.fingerprint.axis ? { axis: f.fingerprint.axis } : {}),
        ...(f.fingerprint.radius !== undefined ? { radius: f.fingerprint.radius } : {}),
        ...(f.fingerprint.location ? { location: f.fingerprint.location } : {}),
      }));
      parts.push({
        bodyId: body.bodyId,
        name: body.name,
        positions: tess.positions,
        normals: tess.normals,
        indices: tess.indices,
        triangleFace: tess.triangleFace,
        faces,
        kernelValid: props.valid,
      });
    }
    const reports = await runPrintCheckInWorker({
      parts,
      options: { up, settings },
      signal: controller.signal,
      onProgress: (fraction, stage) => {
        if (id === run) patch({ progress: { fraction: 0.2 + 0.8 * fraction, stage } });
      },
    });
    if (id !== run) return;
    const marks = marksOf(reports);
    showMarks(marks);
    patch({ status: 'done', progress: { fraction: 1, stage: 'Done' }, reports, checkedKey: checkedKeyOf(bodies) });
  } catch (e) {
    if (id !== run) return;
    if (e instanceof PrintCheckAborted || controller.signal.aborted) {
      patch({ status: 'cancelled', progress: null });
      return;
    }
    const failure = describeFailure(e);
    patch({ status: 'failed', progress: null, failure });
  } finally {
    if (abort === controller) abort = null;
  }
}

/** The marks a set of reports puts in the view: one per problem that has a place. */
export function marksOf(reports: readonly PartPrintReport[]): PrintMark[] {
  const out: PrintMark[] = [];
  for (const r of reports) {
    for (const p of r.problems) {
      if (!p.at) continue;
      if (p.kind === 'wall') out.push({ kind: 'wall', at: p.at });
      else if (p.kind === 'hole') out.push({ kind: 'hole', at: p.at });
      else if (p.kind === 'overhang') out.push({ kind: 'overhang', at: p.at });
    }
  }
  return out;
}

/** The marks now shown in the view, by kind (for checks of what the user sees). */
export function shownMarkCount(): Record<MarkKind, number> {
  return marksView.count();
}

/** Moves the view to a problem's place. */
export function jumpToPlace(at: readonly [number, number, number]): void {
  runViewportCommand({ type: 'focus', point: at });
}

function describeFailure(e: unknown): { message: string; likelyCause: string | null } {
  if (e instanceof ExportError) return { message: e.message, likelyCause: e.likelyCause ?? null };
  if (e instanceof KernelError) return { message: e.message, likelyCause: e.likelyCause };
  return { message: `The print check could not finish: ${e instanceof Error ? e.message : String(e)}`, likelyCause: 'Check again. If it fails again, report it with the part.' };
}

/** Puts marks in the view and draws it again: the view is only drawn when something asks for it. */
function showMarks(marks: readonly PrintMark[]): void {
  marksView.setMarks(marks);
  activeViewport()?.invalidateFrame();
}

/** Shows the marks in the active viewport. They stay until the panel closes; a viewport made later gets them on the next check. */
function attachMarks(): void {
  if (removeMarks) return;
  const viewport = activeViewport();
  if (!viewport) return;
  removeMarks = viewport.addOverlay(marksView);
}

function detachMarks(): void {
  removeMarks?.();
  removeMarks = null;
  showMarks([]);
}
