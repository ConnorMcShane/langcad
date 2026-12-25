// The chain of sketch curves a rib or a surface is made of (P8-02). The curves are ordered and joined end to end, open or
// closed, and become kernel segments in model coordinates, as a sweep path does. The sign rule for the side of a rib is here.
//
// Kernel rule (packages/kernel/src/sheet.ts): a sheet made from a chain with depth vector d grows toward T x d when its
// thickness is positive, where T is the direction of the chain. With d = s * depth * N (N the sketch normal, s = -1 when the
// feature is flipped), the left of the chain (N x T) is -s * (T x d) direction, so the thickness sign that puts the material
// on the left is -s, and on the right +s.

import { type Id, localToModel, type PlaneFrame, type SketchEntity, type V3 } from '@cad/language';
import type { SweepSegmentSpec } from '../../contracts/kernel';
import { fail, outputOf, type EvalContext, type FeatureOutput } from '../step-context';
import type { Solid } from '../solids';
import type { SketchOutput } from '../types';
import { arcMidpoint } from './sweep';

type V2 = { readonly x: number; readonly y: number };

/** One curve of a chain in sketch coordinates. `pts` runs from its start to its end (a spline's control points, in order). */
interface Piece {
  readonly id: Id;
  readonly kind: 'line' | 'arc' | 'spline';
  readonly pts: readonly V2[];
  /** An arc's point halfway along it, from its start to its end. */
  readonly via?: V2;
}

const JOIN_TOL = 1e-5;

function same(p: V2, q: V2): boolean {
  return Math.hypot(p.x - q.x, p.y - q.y) <= JOIN_TOL;
}

function reversed(p: Piece): Piece {
  return { ...p, pts: [...p.pts].reverse() };
}

const startOf = (p: Piece): V2 => p.pts[0]!;
const endOf = (p: Piece): V2 => p.pts[p.pts.length - 1]!;

/** The sketch a chain is drawn on: its entities, its solved points and radii, and its frame. */
export interface ChainSketch {
  readonly frame: PlaneFrame;
  readonly entities: readonly SketchEntity[];
  readonly out: SketchOutput;
}

/** The sketch the curves are on. Refused by name when the sketch is gone or has not solved. */
export function chainSketchOf(sketchId: Id, ctx: EvalContext, owner: string): ChainSketch {
  const feature = ctx.features.get(sketchId);
  const out = ctx.upstream(sketchId)?.sketch;
  if (!feature || feature.kind !== 'sketch' || !out) throw fail('PATH_LOST', `${owner}: the sketch of its curves is not in the model any more.`);
  return { frame: out.frame, entities: feature.entities, out };
}

/** The pieces of the sketch curves, in sketch coordinates, in the order given. */
function piecesOf(ids: readonly Id[], sketch: ChainSketch, owner: string): Piece[] {
  const out: Piece[] = [];
  for (const id of ids) {
    const e = sketch.entities.find((x) => x.id === id);
    if (!e) throw fail('PATH_LOST', `${owner}: a curve is not in its sketch any more. Pick the curves again.`);
    if (e.construction) throw fail('PATH_CONSTRUCTION', `${owner}: a construction curve cannot make a sheet. Pick a solid curve.`);
    const pt = (pid: Id): V2 => {
      const p = sketch.out.points[pid];
      if (!p) throw fail('PATH_UNSOLVED', `${owner}: the sketch has no solved point for one of its curves`);
      return { x: p.x, y: p.y };
    };
    switch (e.kind) {
      case 'line': {
        const pts = [pt(e.start), pt(e.end)];
        if (same(pts[0]!, pts[1]!)) throw fail('PATH_DEGENERATE', `${owner}: a line of the chain has no length. Give it a length, or leave it out.`);
        out.push({ id, kind: 'line', pts });
        break;
      }
      case 'arc': {
        const r = sketch.out.radii?.[id];
        if (r === undefined) throw fail('PATH_UNSOLVED', `${owner}: the sketch has no solved radius for an arc of the chain`);
        const c = pt(e.center);
        const s = pt(e.start);
        const t = pt(e.end);
        if (same(s, t)) throw fail('PATH_DEGENERATE', `${owner}: an arc of the chain has no length. Give it a sweep.`);
        out.push({ id, kind: 'arc', pts: [s, t], via: arcMidpoint(c, r, s, t) });
        break;
      }
      case 'spline':
        out.push({ id, kind: 'spline', pts: e.controlPoints.map(pt) });
        break;
      case 'circle':
        // A full circle is a closed chain on its own: it is not joined from pieces, so it is refused here in words.
        throw fail('CHAIN_CIRCLE', `${owner}: a full circle is not a chain of curves. Use arcs or lines that join end to end.`);
      default:
        throw fail('PATH_NOT_CURVE', `${owner}: a point cannot be part of a chain. Pick curves.`);
    }
  }
  return out;
}

/** The chain in order, turned as needed to join, and whether it closes on its own start. */
function orderChain(pieces: readonly Piece[], owner: string): { chain: Piece[]; closed: boolean } {
  if (pieces.length === 0) throw fail('PATH_EMPTY', `${owner}: pick at least one curve.`);
  const list = [...pieces];
  if (list.length >= 2) {
    const [a, b] = list as [Piece, Piece];
    const joins = same(endOf(a), startOf(b)) || same(endOf(a), endOf(b));
    if (!joins && (same(startOf(a), startOf(b)) || same(startOf(a), endOf(b)))) list[0] = reversed(a);
  }
  const chain: Piece[] = [list[0]!];
  let tip = endOf(chain[0]!);
  for (let i = 1; i < list.length; i++) {
    let p = list[i]!;
    if (same(tip, startOf(p))) {
      // in order
    } else if (same(tip, endOf(p))) {
      p = reversed(p);
    } else {
      throw fail('PATH_NOT_JOINED', `${owner}: the curves do not join end to end. Curve ${i + 1} does not meet the curve before it. Pick curves that form one chain.`);
    }
    chain.push(p);
    tip = endOf(p);
  }
  return { chain, closed: chain.length >= 2 && same(endOf(chain[chain.length - 1]!), startOf(chain[0]!)) };
}

/** A chain of sketch curves in model coordinates: where it starts, its segments, and whether it closes on its start. */
export interface SheetChain {
  readonly start: V3;
  readonly segments: SweepSegmentSpec[];
  readonly closed: boolean;
}

/**
 * The chain of `curves` on `sketchId`, in model coordinates. A rib takes an open chain only (`allowClosed` false); a surface
 * takes either. Each segment is labelled with its curve id, so the faces of the sheet carry the curve's name.
 */
export function sheetChainOf(sketch: ChainSketch, curves: readonly Id[], owner: string, allowClosed: boolean): SheetChain {
  const { chain, closed } = orderChain(piecesOf(curves, sketch, owner), owner);
  if (closed && !allowClosed) {
    throw fail('CHAIN_CLOSED', `${owner}: the curves close on their own start, and a rib needs an open chain. Use a surface for a closed loop, or open the chain.`);
  }
  const toModel = (q: V2): V3 => localToModel(sketch.frame, [q.x, q.y]);
  const segments: SweepSegmentSpec[] = chain.map((piece) => {
    const label = piece.id;
    if (piece.kind === 'line') return { kind: 'line', to: toModel(endOf(piece)), label };
    if (piece.kind === 'arc') return { kind: 'arc', via: toModel(piece.via!), to: toModel(endOf(piece)), label };
    return { kind: 'spline', through: piece.pts.slice(1).map(toModel), label };
  });
  return { start: toModel(startOf(chain[0]!)), segments, closed };
}

/** The depth vector of a sheet: `depth` along the sketch normal, or against it when flipped. */
export function depthVector(normal: V3, depth: number, flip: boolean): V3 {
  const s = flip ? -1 : 1;
  return [normal[0] * depth * s, normal[1] * depth * s, normal[2] * depth * s];
}

/**
 * The thickness sign that puts a rib's material on its placement's side of the chain (see the rule at the top of this file).
 * `oneSide` is the left of the chain as seen from the sketch normal, `otherSide` the right.
 */
export function thicknessSign(placement: 'oneSide' | 'otherSide', flip: boolean): number {
  const s = flip ? -1 : 1;
  return placement === 'oneSide' ? -s : s;
}

/** The output of a step that makes `solid` the body `bodyId` (a thicken, a draft or a rib's target): the body as the kernel left it. */
export function bodyOutput(bodyId: Id, solid: Solid, ctx: EvalContext): FeatureOutput {
  return outputOf([{ bodyId, token: solid.token, sessionId: ctx.sessionId, tracked: solid.tracked, bounds: solid.bounds, solids: solid.solids, volume: solid.volume }]);
}
