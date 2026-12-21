// DEPRECATED (2026-12-21): shape-specific assistant tool. It stays working until the intermediate representation
// language covers this operation (docs/architecture/AI_CAD_INSTRUCTION_SYSTEM.md, Phase 3). Do not add new tools of
// this kind, and do not extend this one. Remove it once the IR path has equivalent coverage and tests.
import { addFeature, type ModelDocument, type RevolveFeature } from '@cad/document';
import type { CadToolBridge } from './tool-bridge';

/** Revolves an explicitly named closed line profile around a line in the same sketch. */
export function registerRevolveSketchProfile(bridge: CadToolBridge): void {
  bridge.register({
    definition: {
      name: 'revolve_sketch_profile',
      description: 'Revolve a closed profile made from sketch lines around a sketch line axis in the same sketch. Inspect first. Supply the exact sketch name, all line IDs forming one closed profile, the axis line ID and an angle from 1 to 360 degrees. Ask if any are ambiguous. The app previews the new body and waits for confirmation.',
      inputSchema: {
        type: 'object',
        properties: {
          sketch_name: { type: 'string', minLength: 1, maxLength: 128 },
          profile_line_ids: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 128 }, minItems: 3, maxItems: 100, uniqueItems: true },
          axis_line_id: { type: 'string', minLength: 1, maxLength: 128 },
          angle_deg: { type: 'number', minimum: 1, maximum: 360 },
        },
        required: ['sketch_name', 'profile_line_ids', 'axis_line_id', 'angle_deg'],
        additionalProperties: false,
      },
      strict: true,
    },
    prepare: (input, document) => {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected sketch, profile lines, axis line and angle.');
      const sketchName = input.sketch_name;
      const profileIds = input.profile_line_ids;
      const axisLineId = input.axis_line_id;
      const angle = input.angle_deg;
      if (typeof sketchName !== 'string' || !sketchName.trim() || !Array.isArray(profileIds)
        || !profileIds.every((id) => typeof id === 'string' && id.length > 0)
        || typeof axisLineId !== 'string' || !axisLineId
        || typeof angle !== 'number' || !Number.isFinite(angle) || angle < 1 || angle > 360) {
        throw new Error('The revolve needs a named sketch, line IDs for one closed profile, an axis line and an angle from 1 to 360 degrees.');
      }
      const profileLineIds = profileIds as string[];
      const sketches = document.features.filter((feature) => feature.kind === 'sketch' && feature.name.toLowerCase() === sketchName.trim().toLowerCase());
      if (sketches.length === 0) throw new Error(`There is no sketch named "${sketchName}". Inspect the model and choose an existing sketch.`);
      if (sketches.length > 1) throw new Error(`More than one sketch is named "${sketchName}". Rename one so the revolve target is clear.`);
      const sketch = sketches[0]!;
      if (sketch.kind !== 'sketch') throw new Error('The selected feature is not a sketch.');
      const lineIds = new Set(sketch.entities.filter((entity) => entity.kind === 'line' && entity.construction !== true).map((line) => line.id));
      if (profileLineIds.length < 3 || profileLineIds.some((id) => !lineIds.has(id))) throw new Error('Every profile ID must be a normal line from the selected sketch. Inspect the sketch and choose a closed profile.');
      if (!lineIds.has(axisLineId)) throw new Error('The revolve axis must be a normal line in the profile sketch.');
      if (!profileLineIds.includes(axisLineId)) throw new Error('For this tool, the axis line must be one of the selected profile lines.');
      const tag = globalThis.crypto?.randomUUID?.().replaceAll('-', '') ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
      const revolve: RevolveFeature = {
        id: `ai_revolve_${tag}`,
        name: nextName(document, 'Revolve'),
        kind: 'revolve',
        suppressed: false,
        profiles: [{ sketchId: sketch.id, outer: [...profileLineIds], holes: [] }],
        axis: { kind: 'sketchLine', sketchId: sketch.id, lineId: axisLineId },
        angle: { expr: `${formatDegrees(angle)} deg` },
        operation: 'newBody',
      };
      return {
        label: `Create ${revolve.name}`,
        summary: `Revolve ${sketch.name} profile ${profileLineIds.join(', ')} around axis ${axisLineId} by ${formatDegrees(angle)}°.`,
        change: (doc: ModelDocument) => addFeature(doc, revolve),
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

function formatDegrees(value: number): string { return Number(value.toFixed(4)).toString(); }
