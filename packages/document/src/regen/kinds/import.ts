// Regeneration of Import (P7-04). One feature makes one body. The file's bytes come from the app's blob store by their
// SHA-256 (the document holds only the hash), are checked against the recorded size and hash, and are read by the kernel in
// the worker. A file that is missing, or not the one the feature was made from, is an error in words: never a silent skip.
//
// One body, not one per solid: the format gives one body per feature. A file with several solids keeps them in one body,
// and the body reports its solid count and each part's name and colour (BodyState.parts).
import type { ImportFeature } from '@cad/language';
import { sha256HexBytes } from '../../core/sha256';
import { trackShape } from '../../provenance/provenance';
import { fail, outputOf, type EvalContext, type Outcome } from '../step-context';
import type { BodyState } from '../types';

export async function evalImport(f: ImportFeature, ctx: EvalContext): Promise<Outcome> {
  const src = f.source;
  const bytes = await ctx.blobs(src.sha256);
  if (bytes === undefined) {
    throw fail('BLOB_MISSING', `The file ${src.fileName} is not in this project's file store, so the part cannot be built. Import the file again.`);
  }
  if (bytes.byteLength !== src.bytes || sha256HexBytes(bytes) !== src.sha256) {
    throw fail('BLOB_MISMATCH', `The stored copy of ${src.fileName} is not the file this part was made from. Import the file again.`);
  }
  const r = await ctx.kernel({ op: 'import', format: src.format, units: src.units, bytes }, []);
  const body: BodyState = {
    bodyId: f.id,
    token: r.shape,
    sessionId: ctx.sessionId,
    tracked: trackShape(f.id, r, []),
    bounds: r.bounds,
    solids: r.solids,
    volume: r.volume,
    sewn: r.sewn !== false,
    ...(r.parts ? { parts: r.parts } : {}),
  };
  return { state: { state: 'ok', summary: summaryOf(body) + leftOutWords(r.leftOut) }, out: outputOf([body]) };
}

function leftOutWords(n = 0): string {
  return n === 0 ? '' : `. ${n} loose ${n === 1 ? 'surface' : 'surfaces'} in the file left out`;
}

/** What the tree says about an imported body: its solids and their names, or why it cannot be cut or combined. */
export function summaryOf(body: BodyState): string {
  if (body.sewn === false) {
    return 'A mesh that is not a closed solid. It is shown and measured by its box, and it cannot be cut, combined or filleted.';
  }
  const solids = body.solids ?? 1;
  const names = (body.parts ?? []).map((p) => p.name).filter((n) => n.length > 0);
  const noun = solids === 1 ? 'solid' : 'solids';
  return names.length > 0 ? `${solids} ${noun}: ${names.join(', ')}` : `${solids} ${noun}`;
}
