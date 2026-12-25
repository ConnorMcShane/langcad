// Save to library: takes one part of the model, finds what it needs from the parts round it, and keeps its exact shape. Plain TypeScript,
// no React. The kernel worker turns the part and writes it; the measuring is in part-shape.ts.
import { PART_LIBRARY, type OwnPart } from '@cad/document';
import { KernelGeometry } from '@cad/engine';
import { createStore } from 'zustand/vanilla';
import { readBuiltModel } from '../export/export-part';
import type { BuiltBody } from '../modelling/modelling-types';
import { keepFile, modelling } from '../modelling/runtime';
import { UNTITLED_NAME } from '../projects/format';
import { workspaceStore } from '../state/workspace-store';
import { ownPartsStore, saveOwnPart } from './own-parts';
import { intoOwnAxes, measurePart, seatFace, type PartFace, type PartMesh, type SeatFace, type Shape, type Sits } from './part-shape';

type Opening = NonNullable<OwnPart['openings']>[number];

export interface SavePartState {
  readonly open: boolean;
  readonly body: { readonly id: string; readonly name: string } | null;
  readonly name: string;
  readonly words: string;
  readonly note: string;
  readonly sits: Sits;
  /** The clicked face, once it is known to be flat. */
  readonly seat: SeatFace | null;
  readonly shape: Shape | null;
  /** The user keeps the opening and the screws that were found, or not. */
  readonly withOpening: boolean;
  readonly withScrews: boolean;
  readonly busy: boolean;
  readonly message: string | null;
  /** The name it was saved under. */
  readonly saved: string | null;
}

const START: SavePartState = { open: false, body: null, name: '', words: '', note: '', sits: 'behind', seat: null, shape: null, withOpening: true, withScrews: true, busy: false, message: null, saved: null };
export const savePartStore = createStore<SavePartState>(() => START);
const patch = (p: Partial<SavePartState>): void => savePartStore.setState(p);

/** What was read of the part, for as long as the model stays the same. */
let read: { readonly token: string; readonly mesh: PartMesh; readonly faces: readonly PartFace[] } | null = null;
let picked: { readonly bodyId: string; readonly index: number } | null = null;
let stopWatching: (() => void) | null = null;
let turn = 0;

export async function openSavePart(): Promise<void> {
  closeSavePart();
  patch({ ...START, open: true });
  let last: unknown = null;
  const watch = (): void => {
    const item = workspaceStore.getState().selection.at(-1);
    if (item === last) return;
    last = item;
    if (item?.kind === 'face') void choose(item.bodyId, item.index);
    else if (item?.kind === 'body') void choose(item.bodyId);
  };
  stopWatching = workspaceStore.subscribe(watch);
  watch();
  if (savePartStore.getState().body) return;
  const { bodies } = modelling.builtModel();
  const shown = bodies.filter((b) => !workspaceStore.getState().hiddenBodies.includes(b.bodyId));
  if (shown.length === 1) await choose(shown[0]!.bodyId);
  else if (bodies.length === 0) patch({ message: 'There is no part to save yet. Draw it first, or ask the assistant to draw it from a photo and its sizes.' });
}

export function closeSavePart(): void {
  stopWatching?.();
  stopWatching = null;
  read = null;
  picked = null;
  turn++;
  savePartStore.setState(START);
}

export const setSavePart = (p: Partial<Pick<SavePartState, 'name' | 'words' | 'note' | 'withOpening' | 'withScrews'>>): void => patch({ ...p, message: null });

export function setSits(sits: Sits): void {
  patch({ sits });
  if (picked) void choose(picked.bodyId, picked.index);
}

/** The opening as the user wants it. */
export function setOpening(change: Partial<{ round: number; width: number; height: number }>): void {
  const { shape } = savePartStore.getState();
  const o = shape?.openings?.[0];
  if (!shape || !o) return;
  const next: Opening = 'round' in o ? { ...o, round: change.round ?? o.round } : { ...o, box: [change.width ?? o.box[0], change.height ?? o.box[1]] };
  patch({ shape: { ...shape, openings: [next] } });
}

/** A model of one part is mostly called what the part is, and its body only 'Body'. */
function suggestedName(ofBody: string): string {
  const { name } = modelling.getState().document;
  return modelling.builtModel().bodies.length === 1 && name.trim() && name !== UNTITLED_NAME ? name : ofBody;
}

async function choose(bodyId: string, face?: number): Promise<void> {
  const mine = ++turn;
  const state = savePartStore.getState();
  const body = modelling.builtModel().bodies.find((b) => b.bodyId === bodyId);
  if (!body) return;
  const other = state.body?.id !== bodyId;
  patch({ body: { id: bodyId, name: body.name }, saved: null, message: null, ...(other ? { name: suggestedName(body.name), seat: null, shape: null } : {}) });
  if (other) picked = null;
  if (face === undefined) return;
  picked = { bodyId, index: face };
  try {
    const { mesh, faces } = await readPart(body);
    if (mine !== turn) return;
    const f = faces[face];
    if (f?.geom !== 'plane' || !f.axis) return patch({ seat: null, shape: null, message: 'That face is not flat. Click a flat face of the part.' });
    const seat = seatFace(mesh, faces, face, f.axis);
    patch({ seat, shape: measurePart(mesh, faces, seat, savePartStore.getState().sits) });
  } catch (e) {
    if (mine === turn) patch({ seat: null, shape: null, message: e instanceof Error ? e.message : String(e) });
  }
}

function clientOf(body: BuiltBody): KernelGeometry['client'] {
  const { kernel } = modelling.builtModel();
  if (!(kernel instanceof KernelGeometry) || kernel.client.sessionId !== body.sessionId) throw new Error('The model has to be built again first. Change something, or load the page again.');
  return kernel.client;
}

async function readPart(body: BuiltBody): Promise<NonNullable<typeof read>> {
  if (read?.token === body.token) return read;
  const client = clientOf(body);
  const [mesh, { faces }] = await Promise.all([client.tessellate(body.token, 0.05, 0.2), client.describe(body.token)]);
  read = { token: body.token, mesh, faces: faces.map(({ index, fingerprint: f }) => ({ index, geom: f.geom, ...(f.axis ? { axis: f.axis } : {}), ...(f.radius !== undefined ? { radius: f.radius } : {}), ...(f.location ? { location: f.location } : {}) })) };
  return read;
}

/** A name that can stand between quotes in a program. */
export const plainName = (name: string): string => name.replace(/["\\\s]+/g, ' ').trim();

export function whyNotYet(s: SavePartState): string | null {
  if (!s.body) return 'Click the part in the view.';
  if (!s.seat || !s.shape) return 'Click the face that it sits with.';
  const name = plainName(s.name);
  if (name === '') return 'Give it a name.';
  if (name in PART_LIBRARY) return 'A part that comes with the app has this name. Choose another.';
  const o = s.withOpening ? s.shape.openings?.[0] : undefined;
  if (o && !('round' in o ? [o.round] : o.box).every((x) => x > 0 && x < 1000)) return 'The opening needs a size.';
  return null;
}

export const replaces = (name: string): boolean => ownPartsStore.getState().parts.some((p) => p.label === plainName(name));

export async function savePart(): Promise<void> {
  const s = savePartStore.getState();
  if (s.busy || whyNotYet(s) || !s.body || !s.seat || !s.shape) return;
  patch({ busy: true, message: null });
  try {
    const built = await readBuiltModel(modelling);
    const body = built.bodies.find((b) => b.bodyId === s.body!.id);
    // The seat was read from the part as it was then.
    if (!body || read?.token !== body.token) throw new Error('The part changed since you clicked its face. Click the face again.');
    const client = clientOf(body);
    const { shape: token } = await client.run({ op: 'transform', matrix: intoOwnAxes(s.seat, s.sits) }, [body.token]);
    let bytes: Uint8Array;
    try {
      bytes = new TextEncoder().encode(await client.exportStep(token));
    } finally {
      void client.release(token);
    }
    const sha256 = await keepFile(bytes);
    const name = plainName(s.name);
    const part: OwnPart = {
      id: crypto.randomUUID(), label: name, words: s.words.trim(), sits: s.sits, solids: s.shape.solids, file: { sha256 },
      ...(s.withOpening && s.shape.openings ? { openings: s.shape.openings } : {}),
      ...(s.withScrews && s.shape.screws ? { screws: s.shape.screws } : {}),
      ...(s.note.trim() ? { note: s.note.trim() } : {}),
    };
    if (!saveOwnPart(part)) throw new Error('This browser does not let the app keep your library. Its storage may be full or switched off.');
    patch({ busy: false, saved: name });
  } catch (e) {
    patch({ busy: false, message: e instanceof Error ? e.message : String(e) });
  }
}
