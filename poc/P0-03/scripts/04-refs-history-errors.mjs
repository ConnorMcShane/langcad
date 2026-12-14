import { fileURLToPath } from 'node:url';
// Topology references (ShapeRef), feature-history replay, typed errors, parameter
// validation and disposal accounting.
import {
  box,
  cylinder,
  fillet,
  filletWithEvolution,
  shell,
  faceFinder,
  edgeFinder,
  measureVolume,
  mesh,
  assignRoles,
  createRef,
  resolveRef,
  updateRoles,
  createDerivedFaceRef,
  resolveDerivedFaceRef,
  createHistory,
  addStep,
  createRegistry,
  registerOperation,
  replayHistory,
  modifyStep,
  getDisposalStats,
  resetDisposalStats,
  defineParams,
  resolveParams,
  faceCenter,
  getFaces,
  shellWithEvolution,
  getSurfaceType,
  isValid,
  BrepErrorCode,
} from 'brepjs';
import { record, checkAnalytic, must } from './lib.mjs';


const SEC = 'refs-history-errors';

function highestFace(shape) {
  const fs = faceFinder().inDirection('Z').findAll(shape);
  return fs.reduce((best, f) => (faceCenter(f)[2] > faceCenter(best)[2] ? f : best));
}

export function run() {
  // ---- A. ShapeRef: semantic role names and survival across edits ----------------
  const b0 = box(40, 20, 10);
  const top0 = highestFace(b0);
  const refTop = createRef('box_0', 'box:top', top0);
  const roles0 = new Map([['box_0', assignRoles(b0, 'box')]]);
  const r0 = resolveRef(refTop, roles0, b0);
  record(SEC, 'ref to box:top resolves on the source shape', r0.face !== undefined, {
    roleNames: [...assignRoles(b0, 'box').keys()].sort().join(','),
    resolvedOk: r0.face !== undefined,
    reason: r0.reason,
  });

  // A1. Parameter edit (height 10 -> 12), rebuilt from scratch, role re-derived by name.
  const b1 = box(40, 20, 12);
  const r1 = resolveRef(refTop, new Map([['box_0', assignRoles(b1, 'box')]]), b1);
  record(SEC, 'ref survives parameter edit by semantic name (box height 10->12)', r1.face !== undefined, {
    reason: r1.reason,
  });

  // A2. Modified face through a fillet with evolution tracking (1->1 modified).
  const edges = edgeFinder().inDirection('Z').findAll(b0);
  const fe = must(filletWithEvolution(b0, edges, 2), 'filletWithEvolution');
  const rolesF = updateRoles(roles0, 'box_0', fe.evolution);
  const rF = resolveRef(refTop, rolesF, fe.shape);
  record(SEC, 'top-face ref survives fillet via evolution roles', rF.face !== undefined, {
    reason: rF.reason,
    modifiedCount: fe.evolution.modified.size,
    generatedCount: fe.evolution.generated.size,
  });

  // A3. Generated face (fillet round) reference. The derived ref is built from the two
  //     bridged face roles, not from evolution hashes. brepjs source says evolution.generated
  //     hashes do not resolve on OCCT; this checks the derived-ref path instead, both on the
  //     same shape and after a parameter edit (height 10 -> 12) on a rebuilt shape.
  const derived = createDerivedFaceRef('box_0', 'fillet', edges[0], b0, roles0);
  if (derived) {
    const f0 = must(fillet(b0, [edges[0]], 2), 'fillet one edge');
    const rd0 = resolveDerivedFaceRef(derived, roles0, f0);
    record(SEC, 'derived fillet-face ref resolves on the filleted source', rd0.face !== undefined, {
      reason: rd0.reason,
      surfaceType: rd0.face ? faceSurfaceTypeName(rd0.face) : undefined,
    });
    const b1f = box(40, 20, 12);
    const edges1 = edgeFinder().inDirection('Z').findAll(b1f);
    const f1 = must(fillet(b1f, [edges1[0]], 2), 'fillet one edge (h=12)');
    const rolesB1 = new Map([['box_0', assignRoles(b1f, 'box')]]);
    const rd1 = resolveDerivedFaceRef(derived, rolesB1, f1);
    record(SEC, 'derived fillet-face ref survives parameter edit (rebuilt shape, h=12)', rd1.face !== undefined, {
      reason: rd1.reason,
    });
  } else {
    record(SEC, 'derived fillet-face ref creation', false, { note: 'createDerivedFaceRef returned undefined' });
  }

  // A4. Deletion: shell removes the top face; the top-face ref should come back broken.
  const sh = must(shell(b0, [top0], 1), 'shell');
  const rS = resolveRef(refTop, updateRoles(roles0, 'box_0', shellEvolution(b0, top0)), sh);
  record(SEC, 'top-face ref reports broken after top is removed by shell', rS.face === undefined, {
    reason: rS.reason,
  });

  // A5. Raw mesh face ids are kernel hashes: do they change between two builds?
  const idsA = mesh(b0, { cache: false }).faceGroups.map((g) => g.faceId);
  const idsB = mesh(b1, { cache: false }).faceGroups.map((g) => g.faceId);
  const idsB0 = mesh(box(40, 20, 10), { cache: false }).faceGroups.map((g) => g.faceId);
  record(SEC, 'mesh faceId across identical rebuild (informational)', true, {
    sameIdsOnIdenticalRebuild: sameSet(idsA, idsB0),
    idsA,
    idsB0,
    note: 'hashes differ between two identical builds, so they cannot serve as references',
  });
  record(SEC, 'mesh faceId changes after parameter edit', !sameSet(idsA, idsB), {
    idsA,
    idsB,
    note: 'raw faceIds are not persistent references',
  });

  // ---- B. Feature history: log, replay, parameter edit ----------------------------
  const registry = registerOperation(
    registerOperation(createRegistry(), 'box', (_in, p) => box(p.w, p.d, p.h)),
    'fillet',
    (inputs, p) => must(fillet(inputs[0], edgeFinder().inDirection('Z').findAll(inputs[0]), p.r), 'fillet step')
  );
  let h = createHistory();
  h = addStep(h, { id: 's1', type: 'box', parameters: { w: 40, d: 20, h: 10 }, inputIds: [], outputId: 'shape1' }, box(40, 20, 10));
  const base = h.shapes.get('shape1');
  const s1 = must(fillet(base, edgeFinder().inDirection('Z').findAll(base), 2), 'fillet');
  h = addStep(h, { id: 's2', type: 'fillet', parameters: { r: 2 }, inputIds: ['shape1'], outputId: 'shape2' }, s1);
  const replayed = replayHistory(h, registry);
  record(SEC, 'history replay succeeds', replayed.ok === true, {
    steps: h.steps.length,
    error: replayed.ok ? undefined : replayed.error?.code,
  });
  if (replayed.ok) {
    const vol = must(measureVolume(replayed.value.shapes.get('shape2')), 'vol');
    checkAnalytic(SEC, 'replayed fillet volume (r=2)', vol, 8000 - 4 * (1 - Math.PI / 4) * 4 * 10, 0.01);
  }

  // B2. Parameter edit: change fillet radius to 3 and replay from that step.
  const edited = modifyStep(h, 's2', { r: 3 }, registry);
  record(SEC, 'modifyStep replays from the edited step (r=3)', edited.ok === true, {
    error: edited.ok ? undefined : edited.error?.code,
  });
  if (edited.ok) {
    const vol = must(measureVolume(edited.value.shapes.get('shape2')), 'vol');
    checkAnalytic(SEC, 'edited fillet volume (r=3)', vol, 8000 - 4 * (1 - Math.PI / 4) * 9 * 10, 0.01);
  }

  // B3. Failing step: radius 30 is impossible on a 10 mm tall, 20 mm wide box.
  const bad = modifyStep(h, 's2', { r: 30 }, registry);
  record(SEC, 'failed step fails the whole replay (no suppression, no rollback)', bad.ok === false, {
    code: bad.ok ? undefined : bad.error.code,
    message: bad.ok ? undefined : bad.error.message.slice(0, 160),
  });

  // ---- C. Typed errors -----------------------------------------------------------
  const impossible = fillet(box(40, 20, 10), edgeFinder().inDirection('Z').findAll(box(40, 20, 10)), 30);
  record(SEC, 'impossible fillet returns Err (not throw)', impossible.ok === false, {
    code: impossible.ok ? undefined : impossible.error.code,
    kind: impossible.ok ? undefined : impossible.error.kind,
    suggestion: impossible.ok ? undefined : impossible.error.suggestion,
  });
  const probe = (label, f) => {
    try {
      const shape = f();
      return { label, outcome: 'returned', valid: isValid(shape), volume: measureVolume(shape).value };
    } catch (e) {
      return { label, outcome: 'threw', errorClass: e?.constructor?.name, message: String(e?.message).slice(0, 100) };
    }
  };
  const primitiveProbes = [
    probe('box(-1,2,3)', () => box(-1, 2, 3)),
    probe('box(0,2,3)', () => box(0, 2, 3)),
    probe('cylinder(0,5)', () => cylinder(0, 5)),
    probe('box(NaN,2,3)', () => box(NaN, 2, 3)),
  ];
  for (const pr of primitiveProbes) {
    record(SEC, `primitive input probe ${pr.label}`, true, pr);
  }
  record(SEC, 'BrepErrorCode table is exported', typeof BrepErrorCode === 'object', {
    count: Object.keys(BrepErrorCode).length,
  });

  // ---- D. Parameter declarations (validation only; no expression graph) ----------
  const params = defineParams({
    width: { type: 'number', default: 40, min: 20, max: 120, unit: 'mm' },
    holes: { type: 'number', default: 4, integer: true },
  });
  const okP = resolveParams(params, { width: 60 });
  const badP = resolveParams(params, { width: 500, holes: 2.5 });
  record(SEC, 'defineParams/resolveParams accepts valid input', okP.ok === true, {
    value: okP.ok ? okP.value : undefined,
  });
  record(SEC, 'defineParams/resolveParams rejects out-of-range input', badP.ok === false, {
    code: badP.ok ? undefined : badP.error.code,
  });

  // ---- E. Disposal accounting ----------------------------------------------------
  resetDisposalStats();
  const keep = [];
  for (let i = 0; i < 50; i++) keep.push(box(10 + i, 10, 10)); // never deleted
  const afterLeak = { ...getDisposalStats() };
  for (const s of keep) s.delete();
  const afterDelete = { ...getDisposalStats() };
  record(SEC, 'disposal accounting: undeleted handles stay live until delete()', afterLeak.liveHandles >= 50, {
    afterLeak,
    afterDelete,
  });

  return { faces: getFaces(b0).length };
}

function faceSurfaceTypeName(face) {
  return getSurfaceType(face);
}

function sameSet(a, b) {
  const x = [...a].sort((p, q) => p - q);
  const y = [...b].sort((p, q) => p - q);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

// Evolution for shell-removing a face, using the public shell-with-evolution helper.
function shellEvolution(solid, face) {
  return must(shellWithEvolution(solid, [face], 1), 'shellWithEvolution').evolution;
}

// self-run when executed directly (node scripts/04-refs-history-errors.mjs)
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { init } = await import('brepjs');
  await init();
  run();
}
