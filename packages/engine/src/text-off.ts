// Letters that run over the edge of their face or into an opening. The build takes away what hangs in the air, or leaves it hanging,
// and says nothing: a name on a panel then ends in the middle of a letter.

import { isTextPiece, textContours, type Compiled, type Diag, type ModelDocument, type RegenResult } from '@cad/document';
import type { Solid, V3 } from './solid';

/** How far from the face, and from the edge of a letter, the part is looked for (mm). */
const NEAR = 0.1;
/** The share of the outline that may lie beside the part, for a letter that just touches an edge. */
const SOME = 0.02;

export function textOff(doc: ModelDocument, compiled: Compiled, result: RegenResult, solids: ReadonlyMap<string, Solid>): Diag[] {
  return doc.features.flatMap((f, i): Diag[] => {
    if (f.kind !== 'extrude' || (f.operation !== 'cut' && f.operation !== 'join') || f.target === undefined || f.direction.kind !== 'oneSide' || f.suppressed) return [];
    const solid = solids.get(f.target);
    // The finished body is looked at. One that was moved after this step lies elsewhere, so nothing can be said.
    if (!solid || doc.features.slice(i + 1).some((x) => (x.kind === 'move' || x.kind === 'rotate' || x.kind === 'scale' || x.kind === 'place') && x.target === f.target && !x.copy)) return [];
    const used = new Set(f.profiles.flatMap((p) => p.outer.filter(isTextPiece).map((id) => `${p.sketchId} ${id.slice(0, id.indexOf(':outline:'))}`)));
    /** The side of the plane on which the part is: a cut goes into it, and raised letters stand on it. */
    const side = (f.direction.flip ? -1 : 1) * (f.operation === 'cut' ? 1 : -1);
    return [...used].flatMap((key): Diag[] => {
      const [sketchId, id] = [key.slice(0, key.indexOf(' ')), key.slice(key.indexOf(' ') + 1)];
      const [sketch, solved] = [doc.features.find((x) => x.id === sketchId), result.sketches.get(sketchId)];
      const text = sketch?.kind === 'sketch' ? sketch.extraEntities?.find((e) => e.id === id) : undefined;
      const anchor = text?.kind === 'text' ? solved?.points[text.anchor] : undefined;
      if (sketch?.kind !== 'sketch' || text?.kind !== 'text' || !solved || !anchor) return [];
      const { normal: m, xDir: u, origin } = solved.frame;
      const v = [m[1] * u[2] - m[2] * u[1], m[2] * u[0] - m[0] * u[2], m[0] * u[1] - m[1] * u[0]];
      const at = (x: number, y: number): V3 => [0, 1, 2].map((k) => origin[k]! + x * u[k]! + y * v[k]! + side * NEAR * m[k]!) as unknown as V3;
      const spots = textContours(text, anchor).flatMap((c) => c.slice(1).flatMap((b, k) => {
        const a = c[k]!;
        const long = Math.hypot(b.x - a.x, b.y - a.y);
        if (long < 1e-6) return [];
        const [nx, ny] = [((b.y - a.y) / long) * NEAR, ((a.x - b.x) / long) * NEAR];
        // A long straight side is looked at along its length.
        return Array.from({ length: Math.ceil(long / 1) }, (_, j) => (j + 0.5) / Math.ceil(long / 1)).map((t) => {
          const [x, y] = [a.x + t * (b.x - a.x), a.y + t * (b.y - a.y)];
          return { x, held: solid.has(at(x + nx, y + ny)) || solid.has(at(x - nx, y - ny)) };
        });
      }));
      const off = spots.filter((s) => !s.held).length / Math.max(1, spots.length);
      // A plane that is not the face may lie above the part, or inside it: then most of the text seems to be off.
      if (off <= SOME || (off > 0.5 && sketch.plane.kind !== 'face')) return [];
      return [{
        severity: 'warning', code: 'TEXT_OFF_FACE', span: compiled.steps.get(f.id)?.span ?? { start: 0, end: 0 },
        message: `the text "${text.value}" is not wholly on '${f.target}': ${off > 0.98 ? 'all' : `about ${Math.max(5, Math.round(off * 20) * 5)}%`} of it runs over an edge or an opening`,
        hint: 'Move it, or make its height smaller. align: center in text(...) puts its middle at at:.',
      }];
    });
  });
}
