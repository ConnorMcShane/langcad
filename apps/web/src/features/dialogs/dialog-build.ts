// From the fields and picks of the feature window to the steps it adds.

import { addFeature, addHole, addMirror, addPattern, editFeature, type Feature, type Id, type ModelDocument } from '@cad/document';
import { modelling } from '../../modelling/runtime';
import {
  type BuildContext,
  buildEdgeOp,
  buildExtrude,
  type BuildResult,
  buildRevolve,
  buildShell,
  type FeatureDraft,
  type Pick,
} from '../../modelling/feature-forms';
import { buildHole, holeFieldOf } from '../../modelling/hole-forms';
import { type AxisChoice, buildMirror, buildPattern, mirrorFieldOf, patternFieldOf, type PlaneChoice } from '../../modelling/pattern-forms';
import { buildCombine } from '../../modelling/combine-forms';
import { buildSplit } from '../../modelling/split-forms';
import { buildThread, diameterOfSubject, type ThreadDraft } from '../../modelling/thread-forms';
import {
  anySeatOfPick,
  buildMotor,
  buildStandardPart,
  type MotorWall,
  openingsFor,
  placesFor,
  type Seat,
  sitsOnFace,
  wallOfPick,
} from '../../modelling/standard-part-forms';
import { buildCable, roomFor } from '../../modelling/cable-forms';
import { buildText, flatOfPick, wordsFor, type Flat } from '../../modelling/text-forms';
import { buildPlace } from '../../modelling/place-forms';
import { buildThicken, buildTilt } from '../../modelling/thicken-draft-forms';
import { buildRib, buildSurface } from '../../modelling/rib-surface-forms';
import { buildMove, buildRotate, buildScale } from '../../modelling/transform-forms';
import type { EngineIssue } from './HoleFields';
import { buildSweep } from '../../modelling/sweep-forms';
import { buildLoft } from '../../modelling/loft-forms';
import { buildHelix } from '../../modelling/helix-forms';
import { bodyCatalog } from '../../viewport/body-catalog';
import type { TopoPick } from '../../model/selection';
import type { Session } from './dialog-start';

/** The diameter a thread's cylinder has: a face picked in the view, or the chosen hole. */
export function threadDiameter(draft: ThreadDraft, picks: readonly TopoPick[], ctx: BuildContext, doc: ModelDocument, env: BuildContext['env']): number | undefined {
  const pick = picks[picks.length - 1];
  if (pick) {
    const ref = ctx.refOf(pick, 'face');
    return ref?.fingerprint.radius === undefined ? undefined : 2 * ref.fingerprint.radius;
  }
  return diameterOfSubject(draft.subject, doc, env);
}

/** The document change that makes the feature: added at the end of the tree, or replacing the edited feature. */
export function changeFor(session: Session, feature: Feature, before: readonly Feature[] = [], after: readonly Feature[] = []): (doc: ReturnType<typeof modelling.getState>['document']) => ReturnType<typeof modelling.getState>['document'] {
  if (session.editing) return (d) => editFeature(d, session.featureId, () => feature);
  if (feature.kind === 'hole') return (d) => addHole(d, feature);
  if (feature.kind === 'pattern') return (d) => (feature.spec.type === 'mirror' ? addMirror(d, feature) : addPattern(d, feature));
  return (d) => [...before, feature, ...after].reduce((doc, f) => addFeature(doc, f), d);
}

/** What a repeat is built from, read from the dialog's picks: the seed features, and the axis or plane. */
export interface RepeatInputs {
  readonly seedIds: readonly Id[];
  readonly axis: AxisChoice;
  readonly plane: PlaneChoice;
  /** The face an up-to-face extrusion goes to, picked in the view (P4-05). */
  readonly extent: TopoPick | undefined;
}

/** The field an engine failure belongs to, for the kind of feature being edited. */
export function engineFieldOf(draft: FeatureDraft, code: string, message: string): EngineIssue['field'] {
  if (draft.kind === 'hole') return holeFieldOf(code, draft.head, message);
  if (draft.kind === 'pattern') return patternFieldOf(code);
  if (draft.kind === 'mirror') return mirrorFieldOf(code);
  return undefined;
}

/** The holes behind the picked faces, as the view shows them. */
export function seatsOf(picks: readonly Pick[], ctx: BuildContext): (Seat | null)[] {
  return picks.map((p) => anySeatOfPick(p, ctx, bodyCatalog.getState().bodies[p.bodyId]));
}

/** The wall that was clicked last. One dialog sets one motor. */
export function wallUnder(picks: readonly Pick[], ctx: BuildContext): MotorWall | null | undefined {
  const pick = picks.at(-1);
  return pick && wallOfPick(pick, ctx, bodyCatalog.getState().bodies[pick.bodyId]);
}

/** The flat face that was clicked last, where the letters go. Null when it is round. */
export function flatUnder(picks: readonly Pick[], ctx: BuildContext): Flat | null | undefined {
  const pick = picks.at(-1);
  return pick && flatOfPick(pick, ctx, bodyCatalog.getState().bodies[pick.bodyId]);
}

/** Steps that go in with a new feature, just after it. */
export function stepsAfter(draft: FeatureDraft, session: Session, feature: Feature): Feature[] {
  const room = draft.kind === 'cable' && feature.kind === 'cable' && !session.editing ? roomFor(draft, feature) : undefined;
  return room ? [room] : [];
}

/** Steps that go in with a new feature, just before it. */
export function stepsBefore(draft: FeatureDraft, session: Session, picks: readonly Pick[], ctx: BuildContext): Feature[] {
  if (draft.kind === 'text') return wordsFor(draft, flatUnder(picks, ctx), ctx);
  return draft.kind === 'standardPart' && !session.editing ? [...openingsFor(draft, wallUnder(picks, ctx), ctx), ...(sitsOnFace(draft.part) ? [] : placesFor(draft, seatsOf(picks, ctx), ctx))] : [];
}

export function buildDraft(draft: FeatureDraft, picks: Pick[], ctx: BuildContext, repeat: RepeatInputs): BuildResult {
  switch (draft.kind) {
    case 'extrude':
      return buildExtrude(draft, ctx, repeat.extent);
    case 'revolve':
      return buildRevolve(draft, ctx);
    case 'fillet':
    case 'chamfer':
      return buildEdgeOp(draft, picks, ctx);
    case 'shell':
      return buildShell(draft, picks, ctx);
    case 'hole':
      return buildHole(draft, ctx);
    case 'pattern':
      return buildPattern(draft, repeat.seedIds, repeat.axis, ctx);
    case 'mirror':
      return buildMirror(draft, repeat.seedIds, repeat.plane, ctx);
    case 'boolean':
      return buildCombine(draft, ctx);
    case 'sweep':
      return buildSweep(draft, ctx);
    case 'loft':
      return buildLoft(draft, ctx);
    case 'helix':
      return buildHelix(draft, ctx);
    case 'split':
      return buildSplit(draft, ctx, picks[picks.length - 1]);
    case 'thread':
      return buildThread(draft, ctx, picks[picks.length - 1], diameterOfSubject(draft.subject, ctx.doc, ctx.env));
    case 'move':
      return buildMove(draft, ctx);
    case 'rotate':
      return buildRotate(draft, ctx);
    case 'scale':
      return buildScale(draft, ctx);
    case 'thicken':
      return buildThicken(draft, picks, ctx);
    case 'draft':
      return buildTilt(draft, picks, ctx);
    case 'rib':
      return buildRib(draft, ctx);
    case 'surface':
      return buildSurface(draft, ctx);
    case 'cable':
      return buildCable(draft, picks, ctx);
    case 'text':
      return buildText(draft, flatUnder(picks, ctx), ctx);
    case 'place':
      return buildPlace(draft, picks, ctx);
    case 'standardPart':
      return sitsOnFace(draft.part) ? buildMotor(draft, wallUnder(picks, ctx), ctx) : buildStandardPart(draft, seatsOf(picks, ctx), ctx);
  }
}
