# Bidirectional AI CAD modelling language

**Status:** architecture direction accepted; the v1 contract is drafted for prototype review; implementation has not started.
**Updated:** 2026-12-21.

This design supersedes the earlier proposal in this repository where the native CAD document was authoritative and an IR was only a transient instruction/patch format. The intended architecture is a bidirectional, application-independent parametric geometry language. Its complete graph is the canonical persisted model. The application compiles it for editing and display, serializes models back into it, and routes manual edits through it.

The current v1 contract draft, including an example graph and prototype gates, is [`CAD_GEOMETRY_IR_V1_DRAFT.md`](CAD_GEOMETRY_IR_V1_DRAFT.md). This document remains the overall architecture and migration plan.

## Goal and boundary

1. **Create:** the model generates a complete language program; a compiler builds the CAD application's model.
2. **Inspect:** a serializer converts the current model into the language so the model can reason about its geometry, parameters and dependencies.
3. **Edit:** the model changes the program; the compiler rebuilds the application's model.
4. **Manual edit:** UI changes become language graph edits; recompilation updates the displayed model.

The language is not a collection of application-specific assistant tools, and it is not a JSON copy of the existing feature tree. It is also not arbitrary JavaScript/Python or a direct transcription of OCCT's C++ API. It defines stable geometric meaning independently of this CAD application's object model or kernel binding.

## Review: current architecture conflicts

The repository has useful foundations, but this direction requires a substantial shift:

| Current design/implementation | Conflict | Required direction |
|---|---|---|
| `ModelDocument` is persistent source of truth in `packages/document` | IR would be a second, transient representation | Persist canonical IR. Treat compiled document/model as derived runtime data/cache |
| Native schema is an ordered union of app feature kinds in `packages/document/src/schema/types.ts` | Serializing those records would make the language mirror this app's feature tree | Define a geometric operation graph with stable semantics; map to current features only as backend lowering where possible |
| Document store, history and project persistence commit native snapshots | UI edits and undo could bypass or diverge from IR | Make IR revisions authoritative for transactions, history and persistence |
| UI commands call document-specific feature edits and preview APIs | Manual edits would not update a separately persisted IR | Route every accepted UI edit through a typed IR graph edit, then compile |
| AI bridge validates separate calls (`create_extruded_*`, hole, revolve, `set_parameter`) | AI authoring is shaped by tool schemas and app feature semantics | Use one model/program exchange contract; transport calls may read/write IR and schemas, but are not shape-specific modeling vocabulary |
| Existing inspector summarizes feature records and sketch entities | It does not serialize a complete language representation | Add deterministic serialization with complete access and lossless partitioning for large graphs |
| Current path is AI tool → `CadToolBridge` → document change/preview | No reverse serializer or round-trip guarantee exists | Add a bidirectional compiler/serializer with stable identity mapping |
| `TopoRef` and feature refs are app/document abstractions | Reuse would leak current app semantics into the language | Define abstract geometry references/selectors and backend resolution |
| Project files persist native schema and blobs | Saving compiled cache alone loses canonical source | Persist versioned IR projects and explicitly migrate existing files |
| Undo/redo reverts native document history | IR could fall out of sync | Undo/redo canonical IR revisions, then rebuild or restore verified derived caches |

Relevant code includes `packages/document/src/schema/types.ts`, `packages/document/src/store/document-store.ts`, document persistence, `apps/web/src/assistant/cad/tool-bridge.ts`, `apps/web/src/assistant/cad/inspect-model.ts`, assistant/conversation stores, modelling runtime and UI edit commands. This is an architecture map to verify in Phase 0, not an exhaustive code audit.

## Recommended abstraction: a parametric geometry operation graph

Use a typed, versioned, declarative directed graph. Nodes express geometric constructions and modelling operations; edges express dependencies. It is not an ordered list of application features.

### Stable language vocabulary

The portable core should define semantics for:

- **Values and parameters:** length, angle, scalar, integer, boolean, vector and frame; typed expressions with units.
- **Curves and points:** point, line, circle, arc, ellipse, spline and curve composition; construction geometry where relevant.
- **Constraints:** geometric relations between graph entities, with requested constraints kept distinct from solver status/results.
- **Regions and surfaces:** closed wires/regions, planar surfaces and supported surface constructions.
- **Geometry operations:** primitive construction, transforms, extrude, revolve, sweep, loft, boolean union/cut/intersection, fillet, chamfer, shell/offset, draft and further operations as semantics and backend support are defined.
- **References and results:** stable node/entity IDs, typed inputs/outputs, coordinate frames and explicit result selection.
- **Imported geometry:** opaque B-rep payload references with provenance, units and hash when construction intent is unavailable.

This is a graph of mathematical and geometric operations, not a forced sketch → feature → body UI tree. A sketch-like construction may be a frame plus curves and constraints; an extrusion consumes a region/wire value. Named groups and semantic annotations can retain useful intent (for example, a mounting hole) without making the core depend on this application's feature classes.

### Kernel-facing, but not raw OCCT calls

The language should be closer to kernel geometry operations than to this app's feature tree. The model should be able to compose the broad geometric constructions and B-rep operations the backend exposes, subject to the language's stable capability catalog. Do not expose C++ class names, handles, numeric enums, internal topology indices, build-specific defaults or overloads. Define portable units, coordinate conventions, argument meaning, precision policy, failure semantics and operation versioning. The OCCT adapter lowers those semantics to `occt-wasm`; a future kernel backend can implement the same contract. Backend metadata states supported operations and limits.

This preserves directness without binding the model to one library's unstable API. Stable operations should cover kernel capabilities, not only the small set of traditional CAD features currently in the app. Keep unstable algorithm knobs out of the portable core; version backend-specific extensions and mark them nonportable. Do not claim support for a kernel operation until the app adapter exposes it and its behavior is verified.

### Geometry-first authoring and model-driven checking

A geometry-first language may lose conventional feature intent. The user prefers to let the model inspect what it actually built—through rendered views and model data—and adjust the program when the result does not match the intended design. Support that as an explicit build/inspect/adjust loop:

1. Compile the current IR draft in isolation.
2. Return errors, warnings and structured measurements (validity, body count, bounds, volume, surface/curve kinds, dimensions, selected references and changed nodes).
3. Return a consistent multi-view render and allow the model to inspect it.
4. Let the model revise the IR using that evidence, then repeat within a bounded budget.
5. Show the final geometry and change report to the user; commit the IR only after confirmation.

Visual checking is useful but cannot prove hidden dimensions, constraints, dependency quality or exact geometry. The model should compare the render with structured CAD measurements and the requested dimensions. Tests must separately score geometry and parametric editability.

To retain useful editability without making traditional feature names the core language:

- Keep parameters and expressions as first-class nodes with dimensions and dependencies.
- Keep geometric constraints and construction relations as first-class graph relations.
- Give every node/entity a stable identity and every operation explicit inputs/outputs.
- Permit semantic annotations and optional named reusable subgraphs, but do not require a traditional `HoleFeature`/`ExtrudeFeature` tree.
- Keep editable inputs/operation dependencies alongside the resulting B-rep. Use opaque geometry only when the source really is opaque (such as arbitrary imported geometry) or when an operation cannot be serialized more deeply.
- Let the model choose between geometry-level operations and semantic annotations as needed. It may inspect and adjust, but the application must still report the representation's editability limits honestly.

The exact vocabulary is open. Test it against parametric models and imported geometry before freezing it.

The current `ModelDocument` may not represent every proposed graph operation. Do not force every language node into a traditional feature record merely to preserve the current runtime design. Phase 0 must prove whether the document/regenerator can be a complete derived execution plan, or whether an IR graph executor is needed with the document model reduced to a UI compatibility adapter. Either way, only canonical IR is persisted as design truth.

## Canonical persistence and one source of truth

Persist the canonical language graph, its version and referenced immutable assets. The application model is a compiled projection used for viewport, selection and kernel computation. It may be cached, but must be disposable and rebuildable from IR plus assets and compiler/backend versions.

All mutations—including toolbar edits, drag edits, constraints and assistant edits—become operations on the canonical graph. A UI controller may use an ephemeral native representation, but it must translate accepted changes back into an IR revision before commit. Never commit a native-only edit that cannot be represented; show a clear limitation instead.

Undo/redo records IR revisions. Saving writes IR and content-addressed imports; optional compiled caches are disposable. The compiler can emit a native feature/history view for existing UI components where possible, but that view is not an independent editable or persistent model.

## Bidirectional architecture

```text
                         model capabilities + complete IR
                      +------------------------------------+
                      |                                    v
User / UI edits -> canonical IR store <-> AI IR exchange and edit
                      |
                      v
              validate + dependency analysis
                      |
                      v
          compile / execute graph operations
                      |
                      v
     derived app model + OCCT worker geometry
                      |
        inspect/serialize back to canonical IR
                      |
       preview + impact report + confirmation
```

Separate, testable components:

1. **Language package:** versioned types, canonical encoding, expression typing, graph validation and migrations. No React or OCCT types.
2. **IR store/history:** canonical revisions, transactions, content hashes, asset references, undo/redo and project persistence.
3. **Compiler/executor:** lowers portable graph nodes to backend operations; tracks source IR IDs through generated geometry and app selection/display objects.
4. **Serializer:** converts supported current application state to canonical graph without inventing intent.
5. **Backend adapter:** maps stable language semantics into `packages/kernel`/OCCT operations and resolves abstract geometry references.
6. **UI adapter:** presents compiled geometry and translates every manual edit into a canonical graph transaction.
7. **AI exchange:** delivers complete IR or lossless graph partitions and accepts a complete revision or typed edit to that same IR. Calls for IR transport are not shape-specific modeling tools.

Do not let `ModelDocument` and IR independently commit changes. During migration the old document may be a compatibility source/cache, never a second authority once a project has canonical IR.

## Parameters, dependencies and references

- Store parameter values as typed quantities and expressions as a restricted AST, never executable strings. Expressions have dimensions, dependency edges, cycle checks and structured errors.
- Operation inputs reference stable node/entity IDs, not names, array indexes or volatile kernel handles.
- Geometry dependencies form a DAG, with explicitly typed constraint subgraphs and solver semantics. Incremental rebuild invalidates downstream nodes only where correctness permits.
- Coordinate frames and transforms are explicit graph values. Units and handedness are declared in the language contract.
- Topological references use portable selectors/intent and provenance. Resolution returns resolved, ambiguous or missing; ambiguity never silently selects another face/edge.
- Kernel-specific history may help a backend resolve references but cannot define portable identity alone.
- Constraint requests and solver outcomes are separate: under-constrained, solved, conflicting, redundant or unsupported status is reported only where the solver can establish it.

## Round-trip and unsupported geometry guarantees

State guarantees by fidelity class:

1. **Canonical language models:** `serialize(compile(canonicalize(IR)))` returns semantically equivalent canonical IR. Stable IDs, typed parameters, graph dependencies and operation intent are preserved. Key ordering/whitespace are not semantic.
2. **Manual edits to supported models:** UI edit → IR revision → compile preserves unaffected IDs and yields equivalent geometry within documented numeric tolerances.
3. **Legacy native documents:** migration serialization preserves known operation semantics. Where intent is unrecoverable, emit a lower-level geometry representation and report the fidelity downgrade; never invent a unique original program.
4. **Imported arbitrary B-rep/STEP:** represent source bytes as an immutable content-addressed geometry asset plus format, units, transform and provenance. IR round-trip preserves the asset exactly. The backend may load it for operations; original feature history is not claimed.
5. **Unsupported or ambiguous geometry:** preserve original asset/payload where possible; add an explicit opaque/uninterpreted node with provenance and capability state; block edits requiring unavailable semantics. Never drop, approximate silently or label inferred reconstruction as original intent.

For generated models, measure geometric equivalence (validity, bodies, volume/bounds and representative surface measures) as well as IR equivalence and targeted editability. Deterministic IDs and canonicalization are required for repeatable round trips. Establish numeric tolerances in tests by backend and operation.

## AI create, inspect and edit

- **Create:** provide the language contract and relevant kernel-backed capabilities; receive a complete program. Validate and compile to an isolated draft, provide measurements and renders, allow bounded inspect/adjust iterations, then commit the canonical IR revision only on Apply.
- **Inspect:** serialize and provide complete IR when within context limits. For large models, provide a lossless manifest and deterministic chunks with stable references. Never claim the assistant saw the complete model when it received only a summary.
- **Edit:** provide current complete IR (or its lossless partitioned view) and base content hash. The model returns a full revised IR or typed delta against that graph. Both canonicalize to a complete new IR revision before compilation; the model can inspect draft renders/measurements and revise again. A delta is a transport optimization, not a separate modeling language.
- **Manual edit:** serialize UI operation into the same IR node/edge/parameter edits, then compile. Users need not see IR syntax for ordinary CAD use.
- **Confirm:** preview derived geometry and actual affected graph/backend outputs; commit only the canonical IR revision after explicit Apply.
- **Correct:** return structured compiler/solver/kernel errors for bounded retries. The application, not the LLM, decides validity.

The model does not manipulate an unbounded raw kernel API. Capability discovery describes stable language operations, backend support, limits and examples.

## Migration and delivery plan

### Phase 0 — audit and language contract

The major current paths are mapped in [`AI_CAD_CURRENT_STATE_AUDIT.md`](AI_CAD_CURRENT_STATE_AUDIT.md); complete its listed unresolved design points. Existing kernel/brepjs research is in `docs/RESEARCH/GEOMETRY_KERNEL_COMPARISON.md`, `docs/RESEARCH/notes/P0-03-brepjs.md` and ADR-002; do not repeat it absent new evidence. Define graph vocabulary, canonicalization, fidelity classes, ID mapping, asset format, UI transaction contract and migration policy.

**Exit:** architecture map and language v1 design are reviewed; each existing project/edit path has a disposition; a parametric example and STEP asset can be represented without app feature names.

### Phase 1 — language core and round-trip prototype

After Phase 0, validate/serialize a graph of parameters, frames, curves, constraints, closed regions, primitive/transform, boolean cut and imported opaque geometry. Compile a plate with holes to the current OCCT backend and serialize it back. Test whether the graph retains useful parametric intent and whether current document/runtime APIs can serve as derived backend.

**Exit:** deterministic canonicalization; IR → OCCT → IR preserves graph semantics and IDs; UI can inspect/select generated geometry through source maps; invalid input fails safely; model can inspect structured geometry and multi-view preview then adjust the draft; projects persist IR.

### Phase 2 — bidirectional edit transaction

Route one manual edit (e.g. parameter/geometry drag) and one assistant edit through the IR store. Compile previews from candidate IR; undo/redo and save/reopen operate on IR revisions. Add content-aware revision tokens and impact reporting.

**Exit:** manual and AI changes make equivalent canonical graph edits for equivalent intent; discard does not change persisted IR; unrelated nodes retain IDs; legacy migration preserves geometry or marks explicit fallback nodes.

### Phase 3 — replace the AI modeling interface

Provide complete/losslessly partitioned IR and capabilities to the model. Accept complete programs and graph deltas. Migrate legacy tools behind compiler operations, compare outputs, then deprecate tools only after equivalent IR coverage.

**Exit:** AI creates, inspects and revises through one language; no shape-specific authoring tool is required for covered operations; preview, confirmation, undo and history are canonical IR transactions.

### Phase 4 — broaden geometry, references and benchmarks

Expand portable operations based on product needs and backend support. Test dependency changes, topology references, imported geometry, ambiguity and manual edits. Build a mounting-bracket benchmark after ribs/fillets and references are representable.

### Later

Image-to-CAD, inferred feature reconstruction, large external datasets and fine-tuning are separate projects. Inferred intent is labelled; imported B-rep remains valid if reconstruction fails. Fine-tuning follows measured prompting baselines.

## Risks and open questions

- Geometry-first models may be visually convincing but weakly parametric. The observe/adjust loop can help shape correctness, but cannot substitute for parameter, dependency and editability checks.
- Canonical IR persistence changes saves, history, preview and every manual edit path. This is larger than adding an AI compiler; plan explicit migration from existing projects.
- Current UI may deeply rely on ordered feature-tree semantics. Determine which controls can become graph views/adapters and which need redesign.
- The existing `ModelDocument` may be unable to lower some graph operations without loss. Verify scope; a derived runtime representation is allowed to evolve and must not constrain the language back to the current feature union.
- Some kernel algorithms are not reversible to unique construction intent. Serializer emits the lowest-level honest representation and marks fidelity.
- Exact B-rep portability across kernels is not guaranteed. Preserve source assets and define semantic equivalence separately.
- Generic operations alone may be awkward for people and models. Use names/annotations and optional domain operators without making the core app-specific.
- Full-model prompting can exceed context limits. Chunking must remain lossless and revision-bound.
- Operation changes need language versions, migrations and backend conformance tests.

## Review of the previous design

The previous brief correctly rejected arbitrary model-executed code, raw OCCT exposure, silent reference guessing and unverified capability claims. It also proposed typed programs, capability metadata and real geometry verification. Its central premise—native document as source of truth and IR as transient input/change format—is superseded because it conflicts with the requested complete bidirectional language. Its app-specific starter set (`rectangle`, `circle`, `extrude`, `through-hole`) also risks reproducing the current feature tree; those are useful test cases/backend lowerings, not the portable vocabulary by themselves.

