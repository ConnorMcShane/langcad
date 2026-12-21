# AI CAD current architecture audit

**Reviewed:** 2026-12-21. **Scope:** persistence, edits, preview/history, assistant exchange and geometry kernel boundaries for the bidirectional canonical IR direction. No implementation changes were made.

## Current end-to-end paths

### Model state, regeneration and kernel

```text
UI edit / assistant CAD tool
  -> apps/web/src/modelling/modelling-controller.ts
  -> packages/document/src/store/document-store.ts
  -> DocumentHistory<ModelDocument>
  -> Regenerator (features, parameters, dependencies, solver)
  -> GeometryKernel contract / apps/web KernelGeometry
  -> @cad/kernel client and worker / occt-wasm
  -> BodyState, topology tracking and display mesh
```

- `packages/document/src/schema/types.ts` defines `ModelDocument` version 1. It contains app-defined parameters, an ordered `features` union, body records, rollback position, configurations and other application fields. Its `Feature` union directly includes sketch, extrude, revolve, boolean, fillet, chamfer, import and many other app feature kinds.
- `packages/document/src/store/document-store.ts` is the central read/write model store. `apply`/`transact` edit `ModelDocument`; `preview` runs a dry-run regeneration; `commit` accepts a preview only if its base in-session numeric revision has not changed. `undo`/`redo` restore model history.
- `packages/document/src/store/history.ts` stores Immer forward/inverse patches whose target is `ModelDocument`. Thus transaction history is not language-agnostic.
- `packages/document/src/regen/regenerator.ts` builds dependencies from document parameters/features, evaluates expressions, solves sketches, executes feature regeneration and caches unchanged results. It is not currently an arbitrary typed geometry-graph executor.
- `packages/document/src/expr/` already contains a restricted expression parser/AST, unit-aware evaluation, parameter references, dimension checks and dependency handling. Reuse or adapt this capability; do not add an unsafe evaluator.
- `packages/kernel/src/contract.ts` defines a lower-level `KernelOp` union and `GeometryKernel` contract. It already covers a range of geometric construction/B-rep operations, plus results with bounds, solid count, volume, topology fingerprints and positional operation history. This is a useful starting boundary for the desired operation language, but it is not itself a persistent graph language.
- Kernel shape tokens are session-scoped. Kernel history contains positional `SubshapeAddr` values for one operation. The document layer builds persistent provenance keys and fingerprints (`TopoRef`) across regeneration. IR identity/source-map design must not persist kernel handles or assume positional topology indices are durable.
- `packages/kernel` isolates `occt-wasm`; `apps/web/src/modelling/kernel-adapter.ts` and `kernel-worker-entry.ts` connect the document/kernel contract to the worker. This separation is sound and should remain.

### UI mutations and temporary edit state

- `apps/web/src/modelling/modelling-controller.ts` exposes the main UI modelling API. Its `edit` method accepts a `(doc: ModelDocument) => ModelDocument` callback and calls `DocumentStore.apply`. Feature operations, parameter updates, tree operations, transforms, imports and other commands reach the document through this kind of app-specific edit.
- Feature dialogs call `modelling.preview(...)`, receive a derived `ModelDocument`/regeneration result, then Apply through `commitPreview()` or discard. This is the right interaction pattern to preserve, but preview candidates must become IR revisions and compiled candidates.
- Feature tree operations such as suppression, delete/cascade, reorder and rollback directly target IDs and order in `ModelDocument.features`. UI components and command helpers therefore assume tree semantics.
- Sketch editing is a distinct temporary model in `apps/web/src/modelling/document-sketch-host.ts`. It has local confirmed/current state and local undo/redo while the sketch is open. `SketchMode.finish()` commits the completed sketch into `ModelDocument` as a document transaction after regeneration; cancel drops temporary changes. Project switching has an explicit unfinished-sketch guard. A future IR design must decide whether sketch interaction edits a live IR draft or retains temporary state that is committed as one IR transaction.
- Some UI state is not design geometry: viewport camera, selection, visibility/presentation, open dialog, unfinished sketch and project status. Phase 0 must define which of these belong in canonical IR, are derived, or remain workspace state.

### Save, load, migration and recovery

- `packages/document/src/persistence/envelope.ts` writes/checksums a JSON project envelope containing a `ModelDocument`; import assets are referenced by hash and carried in exported project files as blobs. It migrates document schema on load.
- `apps/web/src/projects/project-controller.ts` reads/writes `modelling.documentSource().serialize(...)`, uses `ProjectSession` from `@cad/persistence` for IndexedDB, autosave, snapshots, locks and recovery, and loads saved text through the modelling controller. The emergency journal and saved checksum also use serialized native document text.
- Existing `.cad` project compatibility is therefore an IR migration and fidelity problem, not only a new schema field. An old document can be mapped to graph operations only where semantics are known; unsupported or opaque assets need explicit representation and warnings. Imported file blobs already have content hashes, which can inform IR asset design.

### AI inspection and authoring

- `apps/web/src/assistant/store/index.ts` registers `inspect_model`, `set_parameter`, rectangle/circle/polygon extrusion, circular through-hole and sketch-profile revolve.
- `apps/web/src/assistant/cad/tool-bridge.ts` validates registered app-specific schemas. Read operations inspect `ModelDocument`; write operations prepare a `ModelDocument` edit, call the modelling preview, check the modelling revision before confirmation and commit through the normal document history.
- `apps/web/src/assistant/cad/inspect-model.ts` returns a bounded summary (up to 100 features/parameters, selected sketch details), not a complete serialized model and not kernel measurements or renders.
- `apps/web/src/assistant/store/conversation-store.ts` sends model-specific tool schemas when the provider reports tool support and runs up to five tool/follow-up rounds. A proposed write pauses for Apply/Discard. Provider tool schemas are the current modeling protocol.
- The app viewport can show a user preview, but the assistant does not currently receive a compiled preview render or a structured kernel geometry report for model-driven checking.
- Conversation history is in-memory chat state; it is distinct from model/project persistence.

Current AI operation mapping:

| Tool | Current implementation result | Why it conflicts |
|---|---|---|
| `inspect_model` | Bounded JSON summary of `ModelDocument` features/parameters and selected sketch details | No complete model graph or reverse serializer |
| `set_parameter` | Replaces expression on an existing document parameter | Single app-record edit, not a general graph edit |
| `create_extruded_rectangle`, `create_extruded_circle`, `create_extruded_polygon` | Constructs `SketchFeature` and `ExtrudeFeature` records | Vocabulary and output shape mirror current feature tree |
| `cut_circular_hole` | Adds a circle sketch and an extrude-cut feature against a body resolved by its display name | App-specific sketch/profile/feature and body-name semantics rather than portable operation graph |
| `revolve_sketch_profile` | Adds a `RevolveFeature` referencing an existing native sketch profile and line | Requires current document IDs/profile convention |

Each write tool produces a native document change and then uses the same preview/Apply/Discard pipeline as the UI. This is sound confirmation behavior to preserve, but it is not bidirectional IR behavior.

## Conflict inventory and disposition

| Area | Current source/assumption | Target impact |
|---|---|---|
| Canonical model | `ModelDocument` is committed and persisted | Replace with versioned canonical IR. Native document/regeneration state becomes disposable derived state |
| Graph semantics | Ordered app feature tree and app-specific feature variants | Define application-independent geometric operation graph; do not serialize `Feature` union as the language |
| Preview and commit | Dry-run document change then document-history commit | Preview candidate IR through compiler/executor; Apply commits IR revision; Discard leaves canonical revision unchanged |
| Undo/redo | Immer patches to `ModelDocument` | Store/replay IR revisions or graph patches; invalidate/rebuild compiled state as needed |
| Manual edits | Modelling callbacks mutate a native document | All accepted commands (including sketch Finish, drag, constraints and property edits) update IR first |
| Sketch edit session | Local temporary `SketchModel`, then document on Finish | Decide live graph draft vs temporary IR transaction; preserve solver latency, cancel and single-step Finish behavior |
| Project files | Document checksum/envelope, document schema migration and blob section | Version IR envelope, checksum canonical IR+assets, migrate legacy documents and preserve opaque data |
| Topology refs | Native provenance key/fingerprint/query resolved by regenerator | Map portable IR references to backend refs; fail explicitly on lost/ambiguous resolution |
| Kernel execution | Operation-level typed API; session tokens; positional per-operation history | Potential lowering/execution backend for graph IR; define graph-node-to-kernel-result source map and lifecycle |
| Assistant read | Truncated document summary | Add full IR serialization; for large graphs use lossless content-hashed partitions, not summary substitution |
| Assistant write | Several application-specific tools | One IR program/delta exchange; bounded inspect/adjust requests over candidate graph, then user confirmation |
| Visual verification | Viewport previews are user-facing | Provide stable multi-view render plus structured measurements/diagnostics to model, with explicit limits |
| Capability declaration | Tool registry schemas are bespoke and app-level | Versioned language operation catalog tied to backend support, limitations and verification |

## What is reusable

- Kernel adapter and worker boundary, and likely much of `GeometryKernel`'s operation/result contract.
- Unit-aware expression parser/evaluator and dependency validation after separating it from document-only parameter records.
- Solver worker and constraint solving, subject to an IR-level sketch/constraint representation and source mapping.
- Import blob store, content addressing and STEP/STL import/export paths; canonical IR should reference exact assets with provenance.
- Preview isolation, user confirmation, cancellation, worker lifecycle, viewport geometry display and error presentation patterns.
- Existing typed kernel diagnostics, body properties, bounds, topology fingerprints/history, and geometry regression fixtures.
- The successful design rule that kernel tokens and positional topology indices are runtime-only.

These parts are reusable concepts/services, not evidence that the current `DocumentStore` can remain canonical or that all current app features map losslessly to portable IR.

## Main architectural findings

1. **This is not an AI-only layer change.** Canonical persistence, undo/redo, project migration and every model-writing UI path must change their authority boundary.
2. **A lower-level kernel contract exists already.** `KernelOp` is closer to the requested kernel-facing semantics than `Feature`, but it uses transient shape tokens and operation-local positional subshape addresses; it needs a persistent graph layer, stable identities, dependency semantics and serialization.
3. **The current document engine composes kernel operations.** It has strong cache, feature-state, rollback and provenance behavior that should be preserved where useful, but its ordered feature schema may not represent every portable graph operation. A prototype must determine whether to evolve the regenerator or introduce a graph executor.
4. **There is no reverse serializer.** Current inspection is a bounded feature summary. Canonical models can round-trip by preserving source IR and stable IDs; legacy model serialization must state when intent is inferred or downgraded to geometry.
5. **Manual editing is the broadest migration surface.** Feature dialogs, feature tree commands, parameter tables, project rename, face references, in-progress sketch edits and keyboard undo/redo all currently flow through native state or local native-shaped state.
6. **Preview is a proven interaction, not yet a language transaction.** Candidate IR needs base-content revision checks and isolation. Only Apply should replace the saved canonical graph.
7. **The model cannot yet inspect what it creates visually or metrically.** Add rendering and kernel-property evidence to an observe/adjust loop, with a clear distinction between verified geometry and model judgement.

## Phase 0 status and prototype gates

The major paths and boundaries are mapped. The proposed operation vocabulary, executor split, persistence, edit protocol and round-trip levels are drafted in [`CAD_GEOMETRY_IR_V1_DRAFT.md`](CAD_GEOMETRY_IR_V1_DRAFT.md). They are design candidates, not implementation evidence. The prototype still needs to answer:

- which operations in the proposed vocabulary can be expressed directly by the current kernel/solver contracts and which contracts need extension;
- whether a separate graph executor can serve the viewport/selection UI without a hidden `ModelDocument` authority;
- graph IDs, geometry source maps, topology selector semantics and operation result identity;
- which UI/presentation state belongs in the persisted model;
- how full IR and lossless partitions are delivered to model contexts;
- project migration, opaque unsupported nodes/assets and fidelity warnings;
- canonical IR transaction/preview/undo and sketch-session draft semantics;
- visual render/measurement payload and bounded revise loop;
- round-trip acceptance criteria for canonical IR, legacy documents and imported B-reps.

Kernel/library selection is not reopened here. The existing evidence is recorded in ADR-002, `docs/RESEARCH/GEOMETRY_KERNEL_COMPARISON.md` and `docs/RESEARCH/notes/P0-03-brepjs.md`.

