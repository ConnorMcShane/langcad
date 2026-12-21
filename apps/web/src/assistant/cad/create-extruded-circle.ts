// DEPRECATED (2026-12-21): shape-specific assistant tool. It stays working until the intermediate representation
// language covers this operation (docs/architecture/AI_CAD_INSTRUCTION_SYSTEM.md, Phase 3). Do not add new tools of
// this kind, and do not extend this one. Remove it once the IR path has equivalent coverage and tests.
import { addFeature, type ExtrudeFeature, type ModelDocument, type SketchFeature } from '@cad/document';
import type { CadToolBridge } from './tool-bridge';

/** A circular sketch and one-sided new-body extrusion, made through the same preview confirmation boundary. */
export function registerCreateExtrudedCircle(bridge: CadToolBridge): void {
  bridge.register({
    definition: {
      name: 'create_extruded_circle',
      description: 'Create a circular sketch centred at the XY origin and extrude it as a new solid cylinder. Ask for diameter and height if either is missing; dimensions are in millimetres. The app previews the model and waits for the user to confirm.',
      inputSchema: {
        type: 'object',
        properties: {
          diameter_mm: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
          height_mm: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
        },
        required: ['diameter_mm', 'height_mm'],
        additionalProperties: false,
      },
      strict: true,
    },
    prepare: (input, document) => {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected diameter_mm and height_mm.');
      const diameter = input.diameter_mm;
      const height = input.height_mm;
      if (typeof diameter !== 'number' || typeof height !== 'number'
        || ![diameter, height].every((n) => Number.isFinite(n) && n > 0 && n <= 1000)) {
        throw new Error('Diameter and height must each be greater than 0 and no more than 1000 mm.');
      }
      const tag = globalThis.crypto?.randomUUID?.().replaceAll('-', '') ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
      const sketchId = `ai_circle_sketch_${tag}`;
      const extrudeId = `ai_circle_extrude_${tag}`;
      const centreId = `ai_circle_c_${tag}`;
      const circleId = `ai_circle_${tag}`;
      const sketch: SketchFeature = {
        id: sketchId,
        name: nextName(document, 'Sketch'),
        kind: 'sketch',
        suppressed: false,
        plane: { kind: 'origin', plane: 'XY' },
        entities: [
          { id: centreId, kind: 'point', x: 0, y: 0 },
          { id: circleId, kind: 'circle', center: centreId, radius: diameter / 2 },
        ],
        constraints: [],
      };
      const extrude: ExtrudeFeature = {
        id: extrudeId,
        name: nextName(document, 'Extrude'),
        kind: 'extrude',
        suppressed: false,
        profiles: [{ sketchId, outer: [circleId], holes: [] }],
        direction: { kind: 'oneSide', flip: false },
        extent: { kind: 'blind', distance: { expr: `${formatMm(height)} mm` } },
        operation: 'newBody',
      };
      return {
        label: `Create ${extrude.name}`,
        summary: `Circular sketch, diameter ${formatMm(diameter)} mm; extrude ${formatMm(height)} mm as a new body.`,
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
