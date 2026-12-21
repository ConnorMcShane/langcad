// DEPRECATED (2026-12-21): shape-specific assistant tool. It stays working until the intermediate representation
// language covers this operation (docs/architecture/AI_CAD_INSTRUCTION_SYSTEM.md, Phase 3). Do not add new tools of
// this kind, and do not extend this one. Remove it once the IR path has equivalent coverage and tests.
import { addFeature, type ExtrudeFeature, type ModelDocument, type SketchFeature } from '@cad/document';
import type { CadToolBridge } from './tool-bridge';

/** A regular polygon sketch and one-sided new-body extrusion, created through the normal preview boundary. */
export function registerCreateExtrudedPolygon(bridge: CadToolBridge): void {
  bridge.register({
    definition: {
      name: 'create_extruded_polygon',
      description: 'Create a regular polygon sketch centred at the XY origin and extrude it as a new solid body. Ask for the number of sides, circumradius and height if any are missing; use 3–32 sides and millimetres. The app previews the model and waits for the user to confirm.',
      inputSchema: {
        type: 'object',
        properties: {
          sides: { type: 'integer', minimum: 3, maximum: 32 },
          circumradius_mm: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
          height_mm: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
        },
        required: ['sides', 'circumradius_mm', 'height_mm'],
        additionalProperties: false,
      },
      strict: true,
    },
    prepare: (input, document) => {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected sides, circumradius_mm and height_mm.');
      const sides = input.sides;
      const radius = input.circumradius_mm;
      const height = input.height_mm;
      if (typeof sides !== 'number' || !Number.isInteger(sides) || sides < 3 || sides > 32
        || typeof radius !== 'number' || !Number.isFinite(radius) || radius <= 0 || radius > 1000
        || typeof height !== 'number' || !Number.isFinite(height) || height <= 0 || height > 1000) {
        throw new Error('Sides must be an integer from 3 to 32; circumradius and height must each be greater than 0 and no more than 1000 mm.');
      }
      const tag = globalThis.crypto?.randomUUID?.().replaceAll('-', '') ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
      const sketchId = `ai_polygon_sketch_${tag}`;
      const extrudeId = `ai_polygon_extrude_${tag}`;
      const points = Array.from({ length: sides }, (_, i) => `ai_polygon_${tag}_p${i}`);
      const lines = Array.from({ length: sides }, (_, i) => `ai_polygon_${tag}_l${i}`);
      const sketch: SketchFeature = {
        id: sketchId,
        name: nextName(document, 'Sketch'),
        kind: 'sketch',
        suppressed: false,
        plane: { kind: 'origin', plane: 'XY' },
        entities: [
          ...points.map((id, i) => {
            const angle = (2 * Math.PI * i) / sides - Math.PI / 2;
            return { id, kind: 'point' as const, x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
          }),
          ...lines.map((id, i) => ({ id, kind: 'line' as const, start: points[i]!, end: points[(i + 1) % sides]! })),
        ],
        constraints: [],
      };
      const extrude: ExtrudeFeature = {
        id: extrudeId,
        name: nextName(document, 'Extrude'),
        kind: 'extrude',
        suppressed: false,
        profiles: [{ sketchId, outer: lines, holes: [] }],
        direction: { kind: 'oneSide', flip: false },
        extent: { kind: 'blind', distance: { expr: `${formatMm(height)} mm` } },
        operation: 'newBody',
      };
      return {
        label: `Create ${extrude.name}`,
        summary: `Regular ${sides}-sided polygon, circumradius ${formatMm(radius)} mm; extrude ${formatMm(height)} mm as a new body.`,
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
