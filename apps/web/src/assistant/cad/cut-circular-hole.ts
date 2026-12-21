// DEPRECATED (2026-12-21): shape-specific assistant tool. It stays working until the intermediate representation
// language covers this operation (docs/architecture/AI_CAD_INSTRUCTION_SYSTEM.md, Phase 3). Do not add new tools of
// this kind, and do not extend this one. Remove it once the IR path has equivalent coverage and tests.
import { addFeature, type ExtrudeFeature, type ModelDocument, type SketchFeature } from '@cad/document';
import type { CadToolBridge } from './tool-bridge';

/** Cuts a through hole from an XY sketch into one named body. */
export function registerCutCircularHole(bridge: CadToolBridge): void {
  bridge.register({
    definition: {
      name: 'cut_circular_hole',
      description: 'Cut a circular through-hole into a named body from the XY plane. Provide the exact body name, hole centre X/Y, and diameter in millimetres. Ask if the target, centre or diameter is missing. The app previews the cut and waits for confirmation.',
      inputSchema: {
        type: 'object',
        properties: {
          body_name: { type: 'string', minLength: 1, maxLength: 128 },
          center_x_mm: { type: 'number', minimum: -10000, maximum: 10000 },
          center_y_mm: { type: 'number', minimum: -10000, maximum: 10000 },
          diameter_mm: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
        },
        required: ['body_name', 'center_x_mm', 'center_y_mm', 'diameter_mm'],
        additionalProperties: false,
      },
      strict: true,
    },
    prepare: (input, document) => {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected body_name, centre coordinates and diameter.');
      const bodyName = input.body_name;
      const x = input.center_x_mm;
      const y = input.center_y_mm;
      const diameter = input.diameter_mm;
      if (typeof bodyName !== 'string' || !bodyName.trim()
        || typeof x !== 'number' || typeof y !== 'number' || typeof diameter !== 'number'
        || ![x, y, diameter].every(Number.isFinite) || diameter <= 0 || diameter > 1000) {
        throw new Error('Use a named body, finite centre coordinates and a diameter greater than 0 mm.');
      }
      const matches = document.bodies.filter((body) => body.name.toLowerCase() === bodyName.trim().toLowerCase());
      if (matches.length === 0) throw new Error(`There is no body named "${bodyName}". Inspect the model and choose an existing body.`);
      if (matches.length > 1) throw new Error(`More than one body is named "${bodyName}". Rename one first so the cut target is clear.`);
      const body = matches[0]!;
      const tag = globalThis.crypto?.randomUUID?.().replaceAll('-', '') ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
      const sketchId = `ai_hole_sketch_${tag}`;
      const extrudeId = `ai_hole_cut_${tag}`;
      const centreId = `ai_hole_c_${tag}`;
      const circleId = `ai_hole_${tag}`;
      const sketch: SketchFeature = {
        id: sketchId,
        name: nextName(document, 'Sketch'),
        kind: 'sketch',
        suppressed: false,
        plane: { kind: 'origin', plane: 'XY' },
        entities: [
          { id: centreId, kind: 'point', x, y },
          { id: circleId, kind: 'circle', center: centreId, radius: diameter / 2 },
        ],
        constraints: [],
      };
      const cut: ExtrudeFeature = {
        id: extrudeId,
        name: nextName(document, 'Cut'),
        kind: 'extrude',
        suppressed: false,
        profiles: [{ sketchId, outer: [circleId], holes: [] }],
        direction: { kind: 'oneSide', flip: false },
        extent: { kind: 'throughAll' },
        operation: 'cut',
        target: body.id,
      };
      return {
        label: `Cut ${body.name}`,
        summary: `Through-hole, diameter ${formatMm(diameter)} mm at (${formatMm(x)}, ${formatMm(y)}) mm in ${body.name}.`,
        change: (doc: ModelDocument) => addFeature(addFeature(doc, sketch), cut),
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
