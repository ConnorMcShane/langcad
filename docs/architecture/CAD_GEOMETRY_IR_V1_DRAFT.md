# CAD geometry IR v1 — language contract draft

**Status:** contract draft plus isolated kernel-backed prototype and opt-in editor preview. The preview lives in `apps/web/src/app/IrPreview.tsx`; it is not wired into persistence or assistant editing.
**Date:** 2026-12-21.

This draft makes the language concrete enough to test. It follows the accepted direction: canonical persistent IR, geometry-first operations, direct execution through the app's kernel/solver contracts, reverse serialization and UI edits through the same graph. It does not claim that the operation list or file format is final.

## 1. Decisions for the first prototype

### Implemented vertical slice (2026-12-21)

The new package defines a versioned, millimetre-based graph, numeric parameter references, canonical ordering/hash, dependency and reference validation, stale-base graph deltas, and an executor that lowers a deliberately small vocabulary (rectangular prism, cylinder, translation, subtraction) to the existing kernel contract. The sample program compiles a 60 × 30 × 8 plate with two 3 mm radius holes through the real in-process OCCT worker. The compiled result retains its source graph, output properties and tessellation; releasing a compilation releases its runtime kernel tokens.

The package prototype exercises graph edits and kernel regeneration. The editor's `IR` button serializes the current committed document for a limited subset: solved sketches with line/circle/ellipse regions, followed by one-sided blind new-body extrusions and cuts. It emits `solid.extrude_profile` and `solid.subtract` nodes, compiles them in a separate browser kernel worker and overlays all visible bodies. Existing extrusion-depth and constrained circular-radius parameter IDs encode stable source feature IDs. A new-profile action adds a radius/depth parameter pair and circle extrusion; cut mode also adds a subtract node and replaces the selected output, while new-body mode adds a model output. The new circle uses the source body's native sketch frame, and promotion reuses the associated native `PlaneRef` (origin, reference, or face plane), preserving orientation and placement. Explicit Apply checks the source revision, output mapping, frame and operation shape. New circles promote to a native sketch with a radius constraint and either a cut or new-body extrusion. The re-serializer reads the resulting features again. Each Apply is one undoable transaction. Non-circular new profiles and arbitrary frames with no native source plane mapping remain unsupported. This path does not recover old sketch constraints or dimension expressions from solved profile geometry, save/reopen canonical IR, or handle imported STEP/B-rep geometry; the app's native document remains authoritative.

1. **Canonical shape:** a typed, immutable, directed acyclic graph (DAG) of value, construction, constraint, geometry-operation and asset nodes. All edges are explicit ID references. One graph may have multiple named outputs/bodies.
2. **Persistent authority:** save the graph, language version and content-addressed source assets. The existing `ModelDocument` and kernel handles are not canonical. Compiled geometry and render meshes are disposable caches.
3. **Execution:** add an IR graph executor that topologically evaluates nodes through `@cad/kernel`'s `GeometryKernel` operation contract and `@cad/solver` where constraints need solving. Keep `packages/document` for current projects and legacy migration while the UI is adapted. Do not serialize the IR into the existing `Feature` union as the primary execution format.
4. **Semantics:** define stable app-independent operation names, arguments, units, reference rules, outcomes and versions. The first backend is OCCT through `occt-wasm`; raw C++ names, overloads, handles and positional indexes are excluded from the language.
5. **Editing:** every accepted UI or AI change creates an IR revision. Candidate revisions compile in isolation for preview. Apply commits the graph revision; Discard preserves the previous canonical graph.
6. **Legacy/import:** convert legacy document features into portable graph nodes where their semantics are known. For arbitrary source B-rep or a feature that cannot honestly be reconstructed, use an opaque asset node with provenance and an explicit editability/fidelity state.

This is more substantial than an assistant integration. It replaces `DocumentStore<ModelDocument>` as the project's canonical transaction/persistence boundary over time. The first prototype should prove that this is practical before broad migration starts.

## 2. Language shape

Use JSON-compatible typed data as the canonical interchange encoding. A concise textual notation can be added later as a rendering/parser over the same graph. The AI receives operation definitions and graph structure; it never emits executable code.

### Top-level model

```ts
interface CadGeometryProgram {
  format: 'cad-geometry-ir';
  languageVersion: 1;
  units: { length: 'mm'; angle: 'rad'; handedness: 'right'; up: 'Z' };
  modelId: string;
  nodes: readonly GeometryNode[];
  outputs: readonly { id: string; node: NodeId; role?: string }[];
  assets: readonly GeometryAssetRef[];
  annotations?: Readonly<Record<string, JsonValue>>;
}
```

Every node has a unique stable `id`, a versioned `op`, typed input values/references, and optional portable annotations. Canonicalization sorts unordered maps/sets, normalizes units/numbers/expressions and rejects duplicate IDs, unknown references and cycles. Array order is significant only where operation semantics say it is.

### Node categories

These categories describe geometry and computation, not the current app feature list:

| Category | Examples | Meaning |
|---|---|---|
| Scalar/value | `value.length`, `value.angle`, `value.vector3`, `parameter`, `expression` | Typed values and named editable inputs |
| Frame/placement | `frame.world`, `frame.from_axes`, `transform` | Coordinate systems and placements |
| Curve/point | `point`, `curve.line`, `curve.circle`, `curve.arc`, `curve.ellipse`, `curve.spline`, `curve.wire` | Analytic and free-form geometry |
| Constraint | `constraint.coincident`, `constraint.tangent`, `constraint.distance`, etc. | Relations for a declared set of sketch-space entities; evaluated with solver status |
| Region/surface | `region.planar`, `surface.plane`, other defined surface constructions | Closed planar regions and surface geometry |
| Solid/B-rep op | `solid.box`, `solid.cylinder`, `solid.extrude`, `solid.revolve`, `solid.sweep`, `solid.loft`, `brep.boolean`, `brep.fillet`, `brep.chamfer`, `brep.shell`, `geometry.transform` | Stable mathematical/B-rep operations with explicit inputs and results |
| Asset | `geometry.opaque_brep`, `geometry.mesh` | Exact imported geometry or geometry with no honest higher-level reconstruction |

Operation names above are examples, not proof of current backend support. The versioned operation catalog is authoritative, with maturity/support states. Add operations in coherent groups, including kernel-supported operations that are not traditional features. A type declared in the kernel package is not automatically exposed or supported.

### Geometry-first example

Illustrative only; not yet validated against an implementation schema:

```json
{
  "format": "cad-geometry-ir",
  "languageVersion": 1,
  "units": { "length": "mm", "angle": "rad", "handedness": "right", "up": "Z" },
  "modelId": "mounting-plate",
  "nodes": [
    { "id": "width", "op": "parameter.length", "value": 60 },
    { "id": "plateRegion", "op": "region.rectangle", "frame": "world.xy", "width": { "ref": "width" }, "height": 30, "centered": true },
    { "id": "plate", "op": "solid.extrude", "region": { "ref": "plateRegion" }, "vector": [0, 0, 8] },
    { "id": "holeCutter", "op": "solid.cylinder", "radius": 3, "height": 8, "axis": [0, 0, 1] },
    { "id": "placedHole", "op": "geometry.transform", "geometry": { "ref": "holeCutter" }, "translation": [-20, 0, 0] },
    { "id": "plateWithHole", "op": "brep.boolean.subtract", "target": { "ref": "plate" }, "tool": { "ref": "placedHole" } }
  ],
  "outputs": [{ "id": "main", "node": "plateWithHole", "role": "body" }],
  "assets": []
}
```

The cylinder and boolean are explicit geometry operations. The graph retains the named width dependency. An application may display the nodes as a familiar tree, but display order does not define the language or model semantics.

## 3. Parameters, expressions and dependencies

- Quantities carry dimensions. Canonical internal values are mm/radians, but serialized values use explicit quantity types and may be rendered with units.
- Expressions use an AST or a safely parsed expression string with an AST as its normalized form. Allowed constructs are bounded: numeric literals, references, arithmetic, approved functions and unit constructors. No language runtime execution.
- A parameter is an identified graph node and can feed any compatible operation input. Expressions add dependency edges. Type/dimension mismatch, unknown references and cycles fail before kernel execution.
- Sketch-space constraints link stable curve/point IDs and can be evaluated by the existing solver. Solved geometry is a result/cache; requested constraints remain in canonical IR.
- Dependencies are derived from references, not a second manually maintained graph. Static graph cycles are rejected; solver subgraphs have explicit semantics and solver diagnostics.
- Repeating geometry must be represented by explicit instances or a bounded, versioned repeat/pattern operation. Do not add arbitrary loops or general programming constructs to v1.

## 4. Geometry references and identity

- IR IDs identify program nodes and sub-entities, not kernel shapes. They survive recompilation, save/reopen and edits unless the corresponding object is explicitly removed.
- A kernel call consumes runtime shape tokens. The executor maintains `NodeId -> runtime result/token` maps only for the current kernel session; these maps are never persisted.
- Operations that create named sub-geometry may assign stable semantic labels (for example, extrusion cap or a labelled source curve). A language reference targets an operation output plus a selector/intent, not an OCCT topology index.
- The backend resolves selectors using operation provenance/history and geometric evidence. `KernelResult.history` provides useful positional mapping during one execution; translate it into runtime source maps. If recompilation loses or ambiguously splits a target, return an explicit unresolved diagnostic.
- Geometry chosen from arbitrary imported B-rep needs a portable selector that may use surface/curve kind, adjacency, measurements and location. A selector is evidence, not a universal identity guarantee.
- UI selections carry IR output/entity references back into edit commands. Display triangles, face list positions and kernel handles never enter saved IR.

## 5. Compiler/executor and serializer

### Executor candidate

Create a headless graph executor separate from React and the `ModelDocument` feature union. It validates the graph, evaluates values and constraints, traverses in dependency order, calls the kernel contract, records geometry/source maps and produces a `CompiledModel` for the viewport/selection UI. It may use the solver contract for sketch constraints.

The current `GeometryKernel` has typed operation dispatch, shape tokens, bounds/properties, topology fingerprints and operation history. This is a strong starting point. It does not yet cover every OCCT function and some operations are represented only through current higher-level document regeneration. Audit and expose missing kernel operations in grouped increments. The compiler must not reach around the contract into `occt-wasm`.

The executor should report per-node state: valid, warning, failed, blocked, unsupported, plus structured diagnostic references. Cache keys include canonical node/input hashes and backend/compiler version; caches may be dropped and rebuilt.

### Reverse serialization

- For an IR-created model, canonical IR remains available and is the exact source for inspection. Re-serialize from that canonical graph plus any accepted UI graph edits, not by trying to reverse-engineer its B-rep after each build.
- For an imported B-rep, serialize an opaque asset reference and provenance, not a fabricated feature sequence.
- For a legacy `ModelDocument`, use a migration/serializer with explicit mappings. Preserve parameters, dependencies and operation semantics when possible. If only geometry can be guaranteed, emit an opaque B-rep asset and disclose loss of feature-level editability; preserve an original project backup during migration.
- The `ModelDocument` result may be used temporarily for UI compatibility only for operations it can represent losslessly. It cannot define the v1 language or silently omit nodes.

### Source of truth and UI

Canonical project storage, dirty state, transaction history and undo/redo operate on IR. `ModelDocument`, if still required by some widgets, is a rebuilt projection. It is never independently committed. Camera, panel state and selection are workspace state; geometry, parameters, constraints, body names/roles, and persistent display properties must be classified explicitly in the contract.

Every UI action calls an IR command. Sketch edit sessions may edit a temporary IR draft with local undo, matching today's Finish/Cancel flow; Finish submits one canonical IR transaction and recompiles, Cancel discards it. Other actions create candidate graph revisions and use the existing preview interaction concept. Reconcile the modeling controller with the IR executor before changing individual UI components to avoid a dual-store period.

## 6. Project persistence and migration

- Define a new versioned IR project envelope. Its checksum covers canonical IR and asset manifest; referenced assets are immutable/content-addressed by hash.
- Compiled model caches are optional, versioned by compiler/backend and excluded from canonical checksums. On mismatch or absence, rebuild from IR.
- Existing project envelopes remain readable. Migration maps known `Feature` kinds to language ops. Preserve unknown feature JSON and/or exact exported geometry as explicit opaque nodes, never silently drop it.
- Migration must report which features retained editable semantics and which became opaque. Do not overwrite the only copy of a legacy project until its migrated IR opens and rebuilds successfully.
- Project autosave, recovery journal, snapshots, checksums and multi-tab revision/lock behavior move to IR content/revisions. A content hash guards AI edits from stale project state; the current `DocumentStore.revision` is only a monotonically increasing in-session number.

## 7. AI build/inspect/adjust and edit protocol

Model interaction uses one graph protocol (full graph or a delta against it), not per-shape modeling tools:

1. Send operation catalog/schema fragments appropriate to this task plus a complete IR snapshot or lossless graph partition manifest and base content hash.
2. Receive a complete candidate program or a typed graph delta. Validate and canonicalize it; reject unknown operations, unsafe values, reference errors and stale base hashes.
3. Compile to an isolated draft and return structured per-node errors/warnings, body count, B-rep validity, bounding boxes, volume/area, selected surface/curve measurements and stable source references.
4. Produce consistent isometric and orthographic renders of candidate geometry for the model. The model can request/receive those assets, compare to the task and send a revised graph, within a bounded retry/compute budget.
5. Present the final draft plus graph change summary to the user. Apply commits the IR revision; Discard leaves the prior IR untouched. All AI and manual revisions participate in the same undo/redo history.

Visual judgment is evidence, not proof. The application verifies valid geometry and dimensions it can evaluate. UI must distinguish model-estimated design quality from programmatically checked invariants.

For large graphs, partitions must be content-hashed, deterministic and revision-bound; references that cross a partition are explicit. Never send an abbreviated summary as if it were complete IR.

## 8. Round-trip levels and acceptance

| Path | Guarantee |
|---|---|
| Canonical IR → execute → inspect/serialize | Canonical graph-equivalent: same node IDs, operation semantics, parameter expressions, dependencies, assets and outputs. Runtime B-rep may differ within declared backend numerical tolerance |
| UI edit → IR revision → execute | Unchanged IDs and graph portions remain stable; edited outputs rebuild and satisfy geometric checks |
| Legacy project → migrate → execute | Exact preservation only where a semantics mapping is verified; otherwise opaque geometry plus explicit fidelity/editability warning and retained original project backup |
| STEP/B-rep asset → load → serialize/export | Source asset hash/bytes and metadata preserved. No original design intent guarantee |
| Ambiguous topology reference | Explicit ambiguity/lost error and blocked dependent operations; never silent substitution |

Measure graph equivalence, body/solid validity, bounding boxes, volume, representative geometric distances, operation success, targeted edit locality and editability independently. Do not require one canonical feature sequence for equivalent geometry.

## 9. Prototype and design gates

Build a plate with a parameterized width and two offset circular cuts from a small graph. Round-trip IR → executor/kernel → IR. Then test:

- change width in the UI through IR and verify stable unaffected IDs;
- add/move a hole through an AI IR edit and inspect the returned render plus measurements;
- discard and verify canonical hash unchanged; apply and verify undo/redo;
- save/reopen IR with assets and rebuild without a compiled cache;
- feed one legacy `ModelDocument` and one STEP asset through serialization/migration;
- deliberately create a failed/ambiguous reference and verify no kernel call silently chooses a different subshape.

Do not begin broad IR or UI implementation until the prototype answers whether the current kernel contract can express the chosen vocabulary and whether the UI can consume graph-executed geometry without `ModelDocument` as hidden authority.

