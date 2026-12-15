// Compile-time and runtime smoke check of the modelling-plan types. Not a test suite.
import { blockedMeasurementIds, type ModellingPlan } from './modelling-plan.ts';

const plan: ModellingPlan = {
  schema: 'sketch-studio.modelling-plan',
  version: 1,
  id: 'plan-demo',
  createdAt: '2026-12-14T00:00:00Z',
  sourceImages: [{ id: 'img1', role: 'photo', sha256: 'x', widthPx: 4032, heightPx: 3024, viewLabel: 'front' }],
  calibrations: [
    {
      id: 'cal1', imageId: 'img1', method: 'planar_homography',
      references: [{ imagePx: [100, 100], worldMm: [-105, -148.5], sigmaPx: 1 }],
      scaleErrorPct: 0.9, validFor: 'reference_plane', referenceSizeConfirmed: true,
    },
  ],
  measurements: [
    {
      id: 'm_bore', name: 'handlebar_bore_diameter', quantity: 'diameter', value: 31.8, unit: 'mm',
      confidence: { level: 'measured', sigma: 0.25 },
      provenance: [{ kind: 'cv_measure', imageId: 'img1', method: 'circle_fit', calibrationId: 'cal1', inputRefs: [] }],
      status: 'needs_confirmation',
    },
    {
      id: 'm_thick', name: 'plate_thickness', quantity: 'thickness', value: 5, unit: 'mm',
      confidence: { level: 'assumed' },
      provenance: [{ kind: 'default', reason: 'not visible in a flat photo' }],
      status: 'proposed',
    },
  ],
  elements: [{ id: 'e1', label: 'plate', role: 'base', evidence: [{ imageId: 'img1', kind: 'polygon', coordsPx: [0, 0, 10, 0, 10, 10] }] }],
  steps: [
    { id: 's1', kind: 'create_sketch', elementId: 'e1', dependsOn: [], params: {}, rationale: 'profile on front view' },
    { id: 's2', kind: 'create_hole', elementId: 'e1', dependsOn: ['s1'], params: { diameter: { measurementId: 'm_bore' } }, rationale: 'bore' },
    { id: 's3', kind: 'create_extrusion', elementId: 'e1', dependsOn: ['s2'], params: { distance: { measurementId: 'm_thick' } }, rationale: 'thickness' },
  ],
  questions: [
    { id: 'q1', priority: 'blocking', text: 'How thick is the plate? It is not visible in the photo.', affects: ['m_thick'], answer: { kind: 'number', unit: 'mm', min: 0.1 } },
  ],
  validation: [{ check: 'closed_profile', ok: true }],
  generator: { provider: 'llama.cpp', model: 'example-vlm', promptHash: 'x' },
};

// m_bore is needs_confirmation with a measured sigma, so it is not blocked; m_thick is assumed, so blocked.
const blocked = blockedMeasurementIds(plan);
if (JSON.stringify(blocked) !== JSON.stringify(['m_thick'])) {
  throw new Error(`unexpected blocked set ${JSON.stringify(blocked)}`);
}
console.log('plan ok; blocked:', blocked.join(','));
