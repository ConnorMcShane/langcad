// DEPRECATED (2026-12-21): shape-specific assistant tool. It stays working until the intermediate representation
// language covers this operation (docs/architecture/AI_CAD_INSTRUCTION_SYSTEM.md, Phase 3). Do not add new tools of
// this kind, and do not extend this one. Remove it once the IR path has equivalent coverage and tests.
import { addFeature, type ExtrudeFeature, type ModelDocument, type SketchFeature } from '@cad/document';
import type { CadToolBridge } from './tool-bridge';

/** First geometry operation: a centred-at-origin rectangle sketch and a one-sided new-body extrusion. */
export function registerCreateExtrudedRectangle(bridge: CadToolBridge): void {
  bridge.register({
    definition: {
      name: 'create_extruded_rectangle',
      description: 'Create a rectangular sketch on the XY origin plane and extrude it as a new solid body. Ask for width, depth and height if any are missing; dimensions are in millimetres. The app previews the model and waits for the user to confirm.',
      inputSchema: {
        type: 'object',
        properties: {
          width_mm: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
          depth_mm: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
          height_mm: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
        },
        required: ['width_mm', 'depth_mm', 'height_mm'],
        additionalProperties: false,
      },
      strict: true,
    },
    prepare: (input, document) => {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected width_mm, depth_mm and height_mm.');
      const width = input.width_mm;
      const depth = input.depth_mm;
      const height = input.height_mm;
      if (typeof width !== 'number' || typeof depth !== 'number' || typeof height !== 'number'
        || ![width, depth, height].every((n) => Number.isFinite(n) && n > 0 && n <= 1000)) {
        throw new Error('Width, depth and height must each be greater than 0 and no more than 1000 mm.');
      }
      const tag = globalThis.crypto?.randomUUID?.().replaceAll('-', '') ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
      const sketchId = `ai_sketch_${tag}`;
      const extrudeId = `ai_extrude_${tag}`;
      const p = ['p0', 'p1', 'p2', 'p3'].map((id) => `ai_${tag}_${id}`);
      const l = ['l0', 'l1', 'l2', 'l3'].map((id) => `ai_${tag}_${id}`);
      const sketch: SketchFeature = {
        id: sketchId,
        name: nextName(document, 'Sketch'),
        kind: 'sketch',
        suppressed: false,
        plane: { kind: 'origin', plane: 'XY' },
        entities: [
          { id: p[0]!, kind: 'point', x: 0, y: 0 },
          { id: p[1]!, kind: 'point', x: width, y: 0 },
          { id: p[2]!, kind: 'point', x: width, y: depth },
          { id: p[3]!, kind: 'point', x: 0, y: depth },
          { id: l[0]!, kind: 'line', start: p[0]!, end: p[1]! },
          { id: l[1]!, kind: 'line', start: p[1]!, end: p[2]! },
          { id: l[2]!, kind: 'line', start: p[2]!, end: p[3]! },
          { id: l[3]!, kind: 'line', start: p[3]!, end: p[0]! },
        ],
        constraints: [],
      };
      const extrude: ExtrudeFeature = {
        id: extrudeId,
        name: nextName(document, 'Extrude'),
        kind: 'extrude',
        suppressed: false,
        profiles: [{ sketchId, outer: l, holes: [] }],
        direction: { kind: 'oneSide', flip: false },
        extent: { kind: 'blind', distance: { expr: `${formatMm(height)} mm` } },
        operation: 'newBody',
      };
      return {
        label: `Create ${extrude.name}`,
        summary: `Rectangular sketch ${formatMm(width)} × ${formatMm(depth)} mm; extrude ${formatMm(height)} mm as a new body.`,
        change: (doc: ModelDocument) => addFeature(addFeature(doc, sketch), extrude),
      };
    },
  });
}

function nextName(document: ModelDocument, base: string): string {
  const names = new Set(document.features.map((feature) => feature.name.toLowerCase()));
  for (let n = 1; n < 10_000; n++) {
    const name = `${base} ${n}`;
    if (!names.has(name.toLowerCase())) return name;
  }
  throw new Error(`Could not find an available name for ${base.toLowerCase()}.`);
}

function formatMm(value: number): string { return Number(value.toFixed(4)).toString(); }
