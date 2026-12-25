// P8-00 sketch rules. A sketch is not a step kind, so it is checked here, from kindProblems, for what P8-00 adds: the new
// entities in SketchFeature.extraEntities (ellipse, text, copied edge), the spline's control points, and the source of a DXF
// or SVG import (SketchFeature.importedFrom). Entities of the older kinds (point, line, circle, arc) get no check here.

import type { ExtraSketchEntity, SketchEntity, SketchFeature } from '../types';
import { compact, enumProblem, idListProblem, idProblem, isRecord, topoRefProblem, type Problems } from './common';

/** The name each P8-00 entity kind shows in a message (a sketch that holds one fails with NOT_BUILT_YET). */
export const UNBUILT_ENTITY_LABELS: Readonly<Record<ExtraSketchEntity['kind'], string>> = { ellipse: 'Ellipse', text: 'Text', projectedEdge: 'Copied edge' };

const TEXT_LIMIT = 200;
const FONT_LIMIT = 64;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function entityProblems(e: SketchEntity | ExtraSketchEntity): Problems {
  switch (e.kind) {
    case 'spline':
      return compact([idListProblem(e.controlPoints, 'The spline control points', 2)]);
    case 'ellipse': {
      const out = compact([idProblem(e.center, 'The centre of the ellipse')]);
      if (!finite(e.majorRadius) || e.majorRadius <= 0) out.push('The major radius of the ellipse must be greater than zero.');
      if (!finite(e.minorRadius) || e.minorRadius <= 0) out.push('The minor radius of the ellipse must be greater than zero.');
      else if (finite(e.majorRadius) && e.minorRadius > e.majorRadius) out.push('The minor radius of the ellipse cannot be larger than the major radius.');
      if (!finite(e.rotation)) out.push('The rotation of the ellipse must be a number of radians.');
      return out;
    }
    case 'text': {
      const out = compact([idProblem(e.anchor, 'The anchor point of the text')]);
      if (typeof e.value !== 'string' || e.value.trim() === '') out.push('The text is empty.');
      else if (e.value.length > TEXT_LIMIT) out.push(`The text is longer than ${TEXT_LIMIT} characters.`);
      else if (/[\r\n]/.test(e.value)) out.push('The text must be one line.');
      if (!finite(e.height) || e.height <= 0) out.push('The text height must be greater than zero.');
      if (typeof e.font !== 'string' || e.font.trim() === '') out.push('The font name is not given.');
      else if (e.font.length > FONT_LIMIT) out.push(`The font name is longer than ${FONT_LIMIT} characters.`);
      if (e.align !== undefined && e.align !== 'center' && e.align !== 'right') out.push('The text is aligned at its center or its right, or not at all.');
      if (!finite(e.rotation)) out.push('The rotation of the text must be a number of radians.');
      return out;
    }
    case 'projectedEdge': {
      const out: Problems = [];
      const src = topoRefProblem(e.source, 'The copied edge');
      if (src) out.push(src);
      else if ((e.source as { type?: unknown }).type !== 'edge') out.push('The copied edge must be an edge of the body.');
      out.push(...compact([idProblem(e.start, 'The start point of the copied edge'), idProblem(e.end, 'The end point of the copied edge')]));
      if (e.range !== undefined) {
        const range = e.range as { start?: unknown; end?: unknown };
        if (!isRecord(e.range) || !finite(range.start) || !finite(range.end) || range.start < 0 || range.end > 1 || range.end - range.start <= 1e-9) {
          out.push('The copied edge trim range must be an increasing interval within 0 and 1.');
        }
      }
      return out;
    }
    default:
      return [];
  }
}

/** A DXF or SVG import's source: the same reference as a body import, with a 2D format. */
export function sketchImportProblems(s: unknown): Problems {
  if (!isRecord(s)) return ['The imported file is not described.'];
  const out: Problems = [];
  const name = idProblem(s.fileName, 'The file name');
  if (name) out.push(name);
  else if (/[/\\]/.test(s.fileName as string)) out.push('The file name must be a name, not a path.');
  out.push(...compact([enumProblem(s.format, ['dxf', 'svg'], 'The file format'), enumProblem(s.units, ['mm', 'cm', 'm', 'in'], 'The units')]));
  if (typeof s.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(s.sha256)) out.push('The file has no valid SHA-256 content hash.');
  if (typeof s.bytes !== 'number' || !Number.isInteger(s.bytes) || s.bytes < 0) out.push('The file size in bytes is not valid.');
  out.push(...compact([enumProblem(s.storage, ['blob'], 'Where the file is kept')]));
  return out;
}

/** Problems with a sketch's P8-00 parts: its new entity kinds and its import source. Other sketches give none. */
export function sketchProblems(f: SketchFeature): Problems {
  const out: Problems = [];
  if (Array.isArray(f.entities)) {
    for (const e of f.entities) {
      if (isRecord(e) && e.kind === 'spline') out.push(...entityProblems(e as unknown as SketchEntity));
    }
  }
  if (Array.isArray(f.extraEntities)) {
    for (const e of f.extraEntities) if (isRecord(e)) out.push(...entityProblems(e as unknown as ExtraSketchEntity));
  }
  if (f.importedFrom !== undefined) out.push(...sketchImportProblems(f.importedFrom));
  return out;
}
