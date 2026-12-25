// Per-feature evaluators. Each one reads its inputs from an EvalContext, asks the kernel or the
// solver for work through that context, and returns a state plus an optional output. Nothing here
// stores anything: caching, ordering and commits belong to the regenerator.

import { bodyFacts, type Feature, type Id } from '@cad/language';
import { evalHole } from './holes';
import { evalPattern } from './patterns';
import { evalMirror } from './mirror';
import { evalSplit } from './kinds/split';
import { evalDeleteBody } from './kinds/delete-body';
import { evalSweep } from './kinds/sweep';
import { evalLoft } from './kinds/loft';
import { evalHelix } from './kinds/helix';
import { evalThread } from './kinds/thread';
import { evalImport } from './kinds/import';
import { evalMove } from './kinds/move';
import { evalCable, evalChannel } from './kinds/cable';
import { evalPlace } from './kinds/place';
import { evalRotate } from './kinds/rotate';
import { evalScale } from './kinds/scale';
import { evalRib } from './kinds/rib';
import { evalDraft } from './kinds/draft';
import { evalThicken } from './kinds/thicken';
import { evalStandardPart } from './kinds/standard-part';
import { evalSurface } from './kinds/surface';
import { type EvalContext, type FeatureOutput, type Outcome, outputOf, unsupported } from './step-context';
import { evalSketch } from './sketch-step';
import { evalReferencePlane } from './planes';
import { evalExtrude, evalRevolve } from './extrude-revolve';
import { evalEdgeOp, evalShell } from './edge-steps';
import { evalBoolean } from './solids';

// ---------- dispatch ----------

/** Pass-through for suppressed writers: the body they would write is the input body, unchanged. */
export function passThrough(f: Feature, ctx: EvalContext): FeatureOutput | undefined {
  // A suppressed delete part removes nothing, and writes no body, so it is transparent: it outputs no body and blocks nothing.
  if (f.kind === 'deleteBody') return outputOf([]);
  const target = writesTarget(f);
  if (target === undefined) return undefined;
  const input = ctx.bodyFor(target);
  return input ? outputOf([input]) : undefined;
}

function writesTarget(f: Feature): Id | undefined {
  const facts = bodyFacts(f);
  if (facts) return facts.writes;
  if (f.kind === 'pattern') return f.target;
  if (f.kind === 'fillet' || f.kind === 'chamfer' || f.kind === 'shell' || f.kind === 'boolean' || f.kind === 'hole') return f.target;
  if ((f.kind === 'extrude' || f.kind === 'revolve') && f.operation !== 'newBody') return f.target;
  return undefined;
}

/** Evaluates one feature that is not suppressed. Suppression is decided by the regenerator. */
export async function evaluateActive(f: Feature, ctx: EvalContext): Promise<Outcome> {
  switch (f.kind) {
    case 'sketch':
      return evalSketch(f, ctx);
    case 'referencePlane':
      return evalReferencePlane(f, ctx);
    case 'extrude':
      return evalExtrude(f, ctx);
    case 'revolve':
      return evalRevolve(f, ctx);
    case 'fillet':
    case 'chamfer':
      return evalEdgeOp(f, ctx);
    case 'shell':
      return evalShell(f, ctx);
    case 'boolean':
      return evalBoolean(f, ctx);
    case 'hole':
      return evalHole(f, ctx);
    case 'pattern':
      return f.spec.type === 'mirror' ? evalMirror(f, ctx) : evalPattern(f, ctx);
    case 'split':
      return evalSplit(f, ctx);
    case 'deleteBody':
      return evalDeleteBody(f, ctx);
    case 'sweep':
      return evalSweep(f, ctx);
    case 'loft':
      return evalLoft(f, ctx);
    case 'helix':
      return evalHelix(f, ctx);
    case 'thread':
      return evalThread(f, ctx);
    case 'import':
      return evalImport(f, ctx);
    case 'move':
      return evalMove(f, ctx);
    case 'rotate':
      return evalRotate(f, ctx);
    case 'place':
      return evalPlace(f, ctx);
    case 'cable':
      return evalCable(f, ctx);
    case 'channel':
      return evalChannel(f, ctx);
    case 'scale':
      return evalScale(f, ctx);
    case 'rib':
      return evalRib(f, ctx);
    case 'draft':
      return evalDraft(f, ctx);
    case 'thicken':
      return evalThicken(f, ctx);
    case 'surface':
      return evalSurface(f, ctx);
    case 'standardPart':
      return evalStandardPart(f, ctx);
    case 'unknown':
      throw unsupported(f.originalKind);
  }
}
