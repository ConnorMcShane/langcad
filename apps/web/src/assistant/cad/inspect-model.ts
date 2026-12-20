import type { ModelDocument } from '@cad/document';
import type { CadToolBridge } from './tool-bridge';

/** Register the first assistant tool: a bounded, read-only summary of the current document. */
export function registerInspectModel(bridge: CadToolBridge): void {
  bridge.registerRead({
    definition: {
      name: 'inspect_model',
      description: 'Read the current CAD document: list its features, parameters, sketches, entity counts and profile counts. Use this before answering questions about the user model.',
      inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
      strict: true,
    },
    inspect: (_input, document) => JSON.stringify(modelSummary(document), null, 2),
  });
}

export function modelSummary(document: ModelDocument) {
  const features = document.features.slice(0, 100).map((feature) => {
    const settings: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(feature)) {
      if (['id', 'name', 'kind', 'suppressed', 'comment'].includes(key) || /(?:^id|ids|featureid|bodyid)$/i.test(key)) continue;
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') settings[key] = value;
      else if (value && typeof value === 'object' && 'expr' in value && typeof value.expr === 'string') settings[key] = value.expr;
    }
    if (feature.kind !== 'sketch') return { id: feature.id, name: feature.name, kind: feature.kind, suppressed: feature.suppressed, settings };
    const extras = feature.extraEntities ?? [];
    const kinds: Record<string, number> = {};
    for (const entity of [...feature.entities, ...extras]) kinds[entity.kind] = (kinds[entity.kind] ?? 0) + 1;
    const points = feature.entities.filter((entity) => entity.kind === 'point').slice(0, 50).map((entity) => ({ id: entity.id, x: entity.x, y: entity.y }));
    const circles = feature.entities.filter((entity) => entity.kind === 'circle').slice(0, 50).map((entity) => ({ id: entity.id, center: entity.center, radius_mm: entity.radius }));
    const pointById = new Map(feature.entities.filter((entity) => entity.kind === 'point').map((point) => [point.id, point] as const));
    const lines = feature.entities.filter((entity) => entity.kind === 'line').slice(0, 100).map((line) => {
      const start = pointById.get(line.start);
      const end = pointById.get(line.end);
      return { id: line.id, start: start ? { x: start.x, y: start.y } : line.start, end: end ? { x: end.x, y: end.y } : line.end, construction: line.construction === true };
    });
    return {
      id: feature.id,
      name: feature.name,
      kind: feature.kind,
      suppressed: feature.suppressed,
      settings,
      plane: feature.plane.kind === 'origin' ? feature.plane.plane : feature.plane.kind,
      entities: kinds,
      ...(points.length ? { points } : {}),
      ...(circles.length ? { circles } : {}),
      ...(lines.length ? { lines } : {}),
    };
  });
  return {
    document: document.name,
    bodies: document.bodies.slice(0, 50).map((body) => ({ name: body.name, visible: body.visible })),
    bodyCount: document.bodies.length,
    omittedBodies: Math.max(0, document.bodies.length - 50),
    features,
    featureCount: document.features.length,
    omittedFeatures: Math.max(0, document.features.length - features.length),
    parameters: document.parameters.slice(0, 100).map((parameter) => ({ name: parameter.name, kind: parameter.kind, expression: parameter.expr })),
    parameterCount: document.parameters.length,
    omittedParameters: Math.max(0, document.parameters.length - 100),
  };
}
