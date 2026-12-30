# Architecture decisions

## ADR-016: canonical bidirectional AI CAD language

**Date:** 2026-12-21. **Status:** accepted direction; language contract remains to be designed before implementation.

**Decision:** the long-term canonical persistent model is a versioned, application-independent parametric geometry operation graph (CAD IR). The IR is the one source of truth. Creation compiles IR to the application's derived runtime model; inspection serializes the model to IR; assistant and manual edits update IR and then recompile. Persist IR revisions and make compiled native state disposable/rebuildable. Imported arbitrary B-rep geometry is represented by an opaque, content-addressed geometry asset with provenance when original construction intent is unavailable.

The language describes stable geometric constructions and operations, parameters, constraints, dependencies, transforms and references. It must not mirror the current app feature-tree record types or expose raw OCCT calls. The OCCT adapter implements language semantics. Existing feature-specific AI tools are transitional and may be retired after equivalent IR coverage.

**Why:** the user wants the model and the assistant to share a complete editable language representation, including reverse serialization and manual UI edits. A transient instruction layer over a separately authoritative native document cannot satisfy that workflow.

**Open before implementation:** exact operation vocabulary and abstraction level; IR-to-geometry identity/source maps; IR history and project migration; serializer fidelity classes; how the existing document/runtime and UI become derived adapters; and how graph edits preserve parametric intent. These belong to Phase 0 in `architecture/AI_CAD_INSTRUCTION_SYSTEM.md`.

**User refinement (2026-12-21):** prefer a geometry-first, kernel-facing operation vocabulary over traditional feature-tree intent. The assistant may inspect rendered geometry and structured model measurements and revise its IR draft to improve the result. This does not authorize arbitrary raw OCCT calls: operation semantics remain stable and versioned, and the UI reports editability/fidelity limits. Visual inspection supplements geometry data; it does not prove dimensions or dependencies.

**Contract draft (2026-12-21):** `architecture/CAD_GEOMETRY_IR_V1_DRAFT.md` recommends a separate headless DAG executor over the current `GeometryKernel` and solver contracts. Whether those contracts cover the first portable operation set is gated by the round-trip prototype; the app's `ModelDocument` feature union must not constrain the IR vocabulary.

## ADR-001: planegcs is the sketch solver

**Date:** 2026-12-14. **Status:** accepted.

**Decision:** use `@salusoft89/planegcs` (the FreeCAD solver compiled to WASM), in a worker, behind our own `SketchSolver` interface.

**Why:** in our tests it solved a 100-line chain in 4.4 ms against 86 ms for a custom TypeScript solver, reported correct degrees of freedom, and named the redundant and conflicting constraints. Details are in `notes/RESEARCH/SKETCH_SOLVER_COMPARISON.md`.

**Consequences:**
- It is LGPL. Ship it as a separate, replaceable WASM file with its licence text. The licence audit (P0-14) must confirm the obligations.
- Dragging needs driving pins where possible: 7 ms per frame against 58 ms with temporary constraints on a 100-line chain.
- Angles are in radians at the solver boundary.
- It still has to be proven in a browser worker under Vite.

**Rejected:** SolveSpace, because GPL-3.0 would apply to the whole distributed app. A custom solver remains the fallback.

## ADR-002: occt-wasm is the geometry kernel binding

**Date:** 2026-12-14. **Status:** accepted, subject to the P0-23 proof of concept.

**Decision:** build on `occt-wasm`, pinned to exactly 5.27.0, inside a dedicated module worker and behind our own kernel adapter. `brepjs` 20.32.2 may be used inside the adapter where it clearly saves work (for example threads and 3MF). Neither library's types may appear outside `packages/kernel`.

**Why:** it passed all volume, STEP, tessellation and browser-worker checks; needs no special cross-origin headers; has TypeScript types; and is the only candidate exposing typed OCCT operation history, which persistent face and edge references need. Details are in `notes/RESEARCH/GEOMETRY_KERNEL_COMPARISON.md` and `notes/RESEARCH/notes/P0-03-brepjs.md`.

**Risks:**
- One effective maintainer and frequent breaking releases. The adapter and exact pin contain this. replicad is the fallback.
- The operation-history output was unclear in the first tests. P0-23 has since decoded it from the library source, including booleans and split faces; its automated tests are still to pass.
- Kernel handles must be freed explicitly.
- It contains OCCT under LGPL-2.1 with the OCCT exception. Load the WASM from its own URL and ship the notices. P0-14 confirms.

**Rejected:** opencascade.js (last release March 2023, no types) and chili3d (AGPL-3.0). A direct OCCT compile is a last resort.

## ADR-003: one internal AI schema, adapters in a local backend

**Date:** 2026-12-14. **Status:** accepted.

**Decision:** messages, tools, stream events, errors and capabilities use our own types. Adapters for Anthropic, OpenAI and llama.cpp translate them inside a small Node backend on 127.0.0.1, which also holds the API keys. The browser never holds keys or calls a model server directly.

**Changes from the spec's example interface (5.5):** `getCapabilities(model)` is asynchronous and per model, because providers report capabilities that way. `generate()` is built on `stream()`.

**Consequences:**
- llama.cpp cannot combine a JSON schema with tools, so plans are submitted through a `submit_plan` tool.
- Default local model since 2026-12-23: Qwen4 35B in 2-bit, the choice of the user after a test on this Mac (16 GB): 74% on three benchmark tasks, against 18% for Qwen3.5 9B. It needs 9.5 GB of free memory. The backend does not start it with less, and stops it when memory is nearly gone. Qwen3.5 9B is the smaller choice.
- Earlier: Gemma 4 E4B, pending the P0-11b benchmark against Qwen3.5 9B and 4B. All three are in `~/models`.
- llama.cpp is the official release build b13269, at `~/models/llama.cpp/llama-server`. Homebrew cannot install it on macOS 14.
- First check on 2026-12-14: Gemma turned "Make the wall thickness 3mm" into the correct `modify_parameter` call at 25 tokens per second, with other agents running.

Details: `notes/RESEARCH/LLM_PROVIDER_ARCHITECTURE.md` and `notes/RESEARCH/LOCAL_AI_MODELS.md`.

## ADR-004: parametric document design

**Date:** 2026-12-14. **Status:** accepted, subject to P0-27.

**Decision:** follow `notes/RESEARCH/PARAMETRIC_ARCHITECTURE.md`: a plain JSON document, our own expression parser with units, a dependency graph with cached incremental regeneration, patch-based undo in which one AI request is one step, and provenance keys with a fingerprint fallback for faces and edges.

**Open risks:** boolean history from occt-wasm is undecoded (P0-23), and the fingerprint thresholds are untested on real geometry.

## ADR-005: first version of image-to-CAD

**Date:** 2026-12-14. **Status:** accepted for Phase 7.

**Decision:** a language model proposes a typed modelling plan; code measures, validates and builds it. No dimension enters the model unless the user confirms it or code measures it with a known error. Version one covers dimensioned drawings and one calibrated photo of a flat profile. Mesh fitting follows.

**Not in version one:** 3D from uncalibrated photos, multi-photo reconstruction and freeform shapes. These remain requirements in the spec and are deferred, not dropped.

**Excluded for licensing:** CAD-Recode and cadrille (non-commercial).

## ADR-006: the boundary between the document engine and the geometry kernel

**Date:** 2026-12-15. **Status:** accepted.

**Decision:** the kernel offers small, single-step operations. The document engine composes them and carries face and edge keys through each step.

- **Profiles:** one region per sweep. A feature using several regions runs several sweeps, then joins them.
- **Booleans:** two bodies at a time, chained by the document engine.
- **Through-all:** the document engine computes a finite distance from the body's bounds, so every kernel result includes bounds. No fixed large number.
- **Frames:** origin, x direction and normal. The y direction is always normal × x.
- **Shell:** inward only for now. Outward shell is reported as unsupported until the kernel has it.
- **Whole-body unify** replaces the split and pairwise-unify operations.
- **Display meshes:** the kernel interface includes tessellation by position. The document engine supplies the stable key for each position.
- **Errors:** recognised by name and code, never by class, because the packages do not share classes. Codes include `WORKER_CRASHED` and `UNKNOWN_TOKEN`.
- **Sessions:** a new kernel session makes every earlier result stale. Releasing an unknown handle is harmless.
- **Solver:** harmless redundancy is not an error state. The document keeps the solver's diagnostics and mobility for the interface.

**Why:** key tracking already exists in the document engine, so composing there avoids a second implementation of history inside the kernel.

## ADR-007: licence obligations before distribution

**Date:** 2026-12-15. **Status:** accepted. These apply before the app is shared in any form. Local development is unaffected.

Full audit: `notes/RESEARCH/LICENCE_AUDIT.md`.

**Required before release:**
- Serve the kernel and solver WASM files, with their loader scripts, from configurable URLs so a user can replace them.
- Ship the LGPL texts, the OCCT exception and notice, and links to the exact source versions.
- Find out which Eigen and Boost versions are inside planegcs 1.3.0, which omits their notices. Rebuild it ourselves if its maintainer cannot say.
- Generate `THIRD_PARTY_NOTICES` from the production dependencies, keep licence comments in the build (`comments.legal: true`), and check licences automatically.

**Open for the user:** the app's own licence. The audit's reading is that the LGPL parts allow any choice, including closed source, if the duties above are met. A lawyer should confirm before a commercial release.

## ADR-008: how sketch mode talks to the document and solver

**Date:** 2026-12-15. **Status:** accepted.

**Decision:** sketch edits are optimistic. `SketchHost` checks ids and references at once, and later reports whether the solver and document accepted the change.

- **Edits:** a call that passes the checks returns a ticket and updates the snapshot immediately. One tool action is one ticket and one undo step.
- **Outcomes:** each ticket settles exactly once, as accepted, or as rejected with a message. Before a rejection is reported, the host has already rolled its snapshot back. A tool that was building on a rejected ticket returns to its start state.
- **Dragging:** frames are temporary solver results and never enter the document. Only the end of the drag makes a transaction, with one ticket.
- **Solver results in the snapshot:** points, radii, degrees of freedom, per-entity mobility and diagnostics. The sketch status has a separate "not converged" value. It is never shown as a conflict.
- **Horizontal and vertical dimensions** are positive. The tool orders the two points so that the second is further along the positive axis.
- **Units** are stored in a form the document's expression parser accepts: `mm` and `deg`, not `°`.
- **Relations the schema cannot hold yet** (point on curve, origin reference) are shown to the user as not kept. They are never dropped silently. Mission P3-03 adds them.

**Why:** solving and regeneration run in workers, so the final answer is always late. Waiting for it on every click would make drawing feel slow, and ignoring it would let the sketch and document drift apart.

## ADR-009: only report a sketch conflict that can be proved

**Date:** 2026-12-15. **Status:** accepted. Replaces the evidence search built in P0-25 rounds 1 to 3.

**Decision:** failure to converge is never treated as proof of a conflict.

- **Proved conflict (status `over`):** found by exact rules, with no numerical search. The rules cover contradictory directions (parallel, perpendicular, angle, horizontal, vertical), contradictory values for one size, contradictory horizontal and vertical offsets, and distances that break the triangle inequality. The named constraints are the ones the rule used.
- **Everything else (status `failed`, not converged):** the sketch keeps its last solved geometry. The solver may list suspects, starting with the constraint that was just added or changed. They are labelled as likely, never as proved.
- **Time:** both steps are bounded, and a newer request can interrupt them.

**Why:** restarts with a stationarity test passed the author's 300 random sketches but reported false conflicts in about 12% of 1,705 new ones. Blaming correct constraints is worse than admitting uncertainty. In normal use the sketch was solved before the last edit, so that edit is the best lead.

## ADR-010: earlier chat messages do not follow a switch to a cloud model

**Date:** 2026-12-15. **Status:** accepted.

**Decision:** a message is sent only to the provider it was written for, unless the user chooses otherwise.

- Switching from a local model to a cloud provider, or between cloud providers, starts a fresh context. Earlier messages stay visible and are marked as not shared.
- The user can include them through a deliberate action that names the company and states how many messages and images would be sent.
- An unsent draft follows the same rule. Text and attachments keep the provider they were created under; after a switch, the first Send asks, naming the company and what would be shared, before anything leaves.
- Once earlier messages are included, the interface keeps saying so and offers a way to stop.
- The conversation store enforces this. The interface only presents it.
- The same rule will apply to model data once the assistant can see the design.

**Why:** local models are offered as private. Forwarding that conversation because a menu changed would break the promise without the user noticing.

## ADR-011: unsaved copies are identified by session and content, not by revision number

**Date:** 2026-12-15. **Status:** accepted.

**Decision:** every writer session has its own id. Autosaves, emergency journal entries and saved files carry the session id, revision and checksum.

- A revision number orders work only within one session.
- Each session has its own journal slot, so leftovers from a crashed session never block the current one.
- A copy is removed only when the same content is stored elsewhere, the same session stored newer work, the user discards or recovers it, or the documented limit on kept versions prunes it.
- The limit on kept autosaves applies within one session. Another session's newest unsaved copy stays until the user recovers or discards it; at most 10 such copies are kept per project. Beyond that the least recently stored are removed, by storage order and not by clock time, and the removal is reported.
- Saving over a file with different content keeps the replaced file as a history copy. If there is no room for it, the app asks, and the user can save anyway; a save is never impossible only because history cannot be kept. An autosave with the same content does not count as history, because autosaves are pruned.
- Opening a project offers every unsaved copy that differs from the saved file, newest first. Times affect the order shown, never what is kept.

**Why:** revision numbers from two sessions can be equal while the content differs. Review found a sequence in which the user's latest edits were discarded because an older session had reached the same number.

## ADR-012: a sketch on a face names the face exactly and never moves to another one

**Date:** 2026-12-16. **Status:** accepted.

**Decision:** a sketch on a face stores the body, the exact provenance name of the face, and the world axis chosen for its x direction when it was placed.

- The normal points out of the solid. The origin is the foot of the model origin on the plane, so it does not move when the part is resized, and it is not the centre of the face.
- The x direction is the stored world axis projected onto the face. It is chosen once, as the axis with the longest projection, so a change of slope cannot spin the sketch.
- A face that is gone, split, not flat or turned round gives an error in plain words. Unlike fillet and shell, there is no fallback to a similar-looking face.
- A feature cannot be placed before one that it refers to. This holds for the interface and the AI.

**Why:** a sketch that silently moves to another face gives a wrong part that looks right.

## ADR-013: an offset is one relation with one distance

**Date:** 2026-12-16. **Status:** accepted.

**Decision:** the sketch model gets one new constraint kind, `offset`. It holds a list of pairs (original curve, copied curve, and the side of the copy) and one value, which can be a number, a name or a formula.

- The user sees and edits one distance for the whole offset. It is never shown as one size per side.
- The sketch model, the document schema and the modelling API carry the `offset` relation as it is. Only the mapping to the solver expands it: parallel lines at a distance, and arcs or circles with the same centre whose radius follows the distance.
- Originals are the reference. When the distance changes, the copies move and the originals stay.
- If an original is deleted or cut, its pair leaves the relation. The copies that remain keep the relation, and the user is told.
- The change only adds a kind. Files saved earlier open unchanged.

**Why:** separate distances per side would let one side of a ring be changed by itself, so the wall would no longer have one thickness.

## ADR-014: new step kinds are added to the stored format without a new version

**Date:** 2026-12-17. **Status:** accepted. The user approved the list of additions in the chat on this date.

**Decision:** the document format gains the kinds `split`, `deleteBody`, `sweep`, `loft`, `helix`, `thread` and `import`, and the extrude extent `toPlane`. Details and file ownership: `docs/notes/RESEARCH/P7_FORMAT_PROPOSAL.md`.

- The schema version stays 1. Nothing existing changes, and a file saved earlier saves back to the same bytes.
- An older app version does not know the new kinds: it keeps them unread and says so.
- Split: the side the plane's normal points away from keeps the body's id; the other side takes the feature's id.
- A helix is a step of its own and can be the path of a sweep. A loft can end in one point.
- Threads are drawn by default and cut as a real solid on request.
- Imported files are not in the document. It holds a name, a size and a SHA-256 hash. The bytes live once in a blob store in the browser; an exported project file carries them in a section of its own, up to 50 MB.

**Why:** one change for all kinds lets several agents build side by side, and autosave never rewrites megabytes.

## ADR-015: the stored form of the remaining tools (P8-00)

**Date:** 2026-12-18. **Status:** accepted, as the contract for the feature missions. The additions were approved by the user on 2026-12-17 (see ADR-014). Code: `packages/document/src/schema/types.ts`, `schema/kinds/`, `regen/kinds/`.

**Decision:** the format gains seven step kinds, three sketch entity kinds, one optional sketch field for DXF and SVG, and one optional parameter field. The schema version stays 1, and a file saved before P8-00 saves back to the same bytes (ADR-014).

**Step kinds.** Each is in the feature list, validated on load and on edit, and built by its own regen file, which fails with NOT_BUILT_YET until its mission lands. Every size is an expression with a unit (ADR-004).
- `move`: `target` (body), `offset` ({x, y, z}: lengths, any sign), `copy` (yes or no). Writes `target`. With `copy`, creates a body with this feature's id and leaves the original.
- `rotate`: `target`, `axis` (AxisRef: origin X, Y or Z, an edge, or a cylinder), `angle` (angle, any sign), `copy`. Same body rules as `move`.
- `scale`: `target`, `factor` (plain number above zero), `copy`. Uniform, about the model origin. Same body rules.
- `rib`: `target` (body joined to), `sketchId`, `curves` (ordered open chain of sketch curve ids, at least one), `thickness` (length above zero), `placement` (`centred`, `oneSide` or `otherSide`), `depth` (length above zero), `flip`. Writes `target`.
- `draft`: `target`, `faces` (face TopoRefs, at least one), `pull` (AxisRef), `neutral` (PlaneRef), `angle` (angle above zero). Writes `target`.
- `thicken`: `target`, `faces` (face TopoRefs, at least one), `thickness` (length above zero), `direction` (`outward` or `inward`). Writes `target`. Works on a solid's faces or a sheet body's.
- `surface`: `sketchId`, `curves` (ordered chain, open or closed, at least one), `depth` (length above zero), `flip`. Creates a sheet body with this feature's id. Further surface tools are later additive kinds.

**Sketch entities.** These sit in `SketchFeature.extraEntities`, not in `entities`, so the solver and sketch-editor contracts are unchanged:
- `ellipse`: `center` (point of the sketch), `majorRadius`, `minorRadius` (mm, above zero; the minor at most the major), `rotation` (radians), `construction`.
- `text`: `anchor` (point), `value` (one line, 1 to 200 characters), `height` (mm, above zero), `font` (name, up to 64 characters), `rotation` (radians). Outlines are made by the kernel, never stored.
- `projectedEdge` (copied edge): `source` (TopoRef, type edge), `start` and `end` (points of the sketch; the same point for a closed edge), `construction`. The curve is read from the body on each build, never stored.
- `spline` already existed and is unchanged. It is now checked: at least two different control points.
- A sketch holding any `extraEntities` fails with NOT_BUILT_YET, naming the first one ("Ellipse in "<sketch>" is not built yet."). Nothing is dropped silently.

**DXF and SVG import.** A 2D import makes an ordinary sketch, and the sketch's curves are stored as entities. The file is recorded as `SketchFeature.importedFrom`: name, format (`dxf` or `svg`), units, SHA-256, size, and `storage: 'blob'`. It has the same rules as a body import (ADR-014): the bytes live in the blob store, never in the document. Body imports stay `step`, `stl` and `3mf`.

**Design variants.** No new kind. The v1 format already holds them: `configurations` (parameter and suppression overrides) and `activeConfigurationId`. Sliders need one new field: `Parameter.step` (canonical units, above zero, optional). Limits already exist as `min` and `max`.

**Rules for the feature missions:**
1. A kind's mission replaces only its own `regen/kinds/<kind>.ts`, its tests, and (only if a rule changes) its `schema/kinds/<kind>.ts`. Changes are additive: no existing field changes its meaning.
2. The `copy` flag decides the body facts: `writes` is `target` unless `copy`, and `creates` is `copy`. Do not override them in the regenerator.
3. Faces and edges are TopoRefs by provenance name. A missing one is reported and never replaced by another face or edge (ADR-012).
4. Building a sketch entity kind means a contract change first: the sketch model, the solver mapping and the sketch editor must carry it. Until then the sketch fails with NOT_BUILT_YET, as above.

**Why:** the user approved the list as "step kinds". Ellipse, text and copied edges are sketch entities, though. Putting them in the feature list would split one sketch across features, and putting them in the sketch's union would break the sketch editor's type, which has its own copy of the union. The side list keeps the format additive and the build green. The cost is that `extraEntities` is a second list until the sketch contract merges it.

**Open:** an older build ignores `extraEntities` and `importedFrom` silently, because it has no code for them. ADR-014's "keeps them unread and says so" applies to step kinds, which an older build already wraps as unknown, but not yet to sketch entities. The first build that writes `extraEntities` should refuse older builds in a way they can show, or the sketch contract mission should decide how.

**Amendment (P8-06, 2026-12-18).** `AxisRef` gains one additive variant, `sketchLine` (`sketchId`, `lineId`: the sketch and the entity id of a straight line in its `entities`). It is the same type Revolve's `axis` already used, now named `SketchLineAxis`. Rotate takes it, and so does any AxisRef user (a pattern or a draft pull) through the one resolver in `regen/axis.ts`. The line's direction is its own (start to end) and a point on it is its start point, both mapped by the sketch's placement; nothing is stored but the two ids. The user approved the rotate line in the D3 answer: "I want later to draw a line and use it from a sketch as the rotate axis." Schema version stays 1, and a file without the variant saves to the same bytes.

## Decisions of 2026-12-18

The user's answers to the open items on the plan page (D1 to D4 and D6). Each line gives the user's words.

- **Scale (was D1):** "Scale is uniform (factor 2 = 8x volume): yes."
- **Ellipse, text and copied edges (was D2):** "Ellipse, text and copied edges stored as sketch items: yes."
- **Rotate axis (was D3):** "X, Y and Z through the origin for now, but I want later to draw a line and use it from a sketch as the rotate axis." The sketch-line axis is planned as a row under Sketch shapes, release R5.
- **Licence (was D4):** "The app's own licence: MIT." Recorded in the LICENSE file at the repo root.
- **Commit credit (was D6):** "Commit credit: Haiku."

- The LGPL library must be replaceable at run time before release (ADR-007). Decided by the user: "go with the before release recommendation".

## ADR-016: the AI assistant is built on the intermediate representation language; shape-specific tools are deprecated

**Replaced by ADR-019.**

**Date:** 2026-12-21. **Status:** accepted by the user, with the plan in `docs/architecture/AI_CAD_INSTRUCTION_SYSTEM.md`.

**Decision:** the assistant's modelling interface is the canonical IR. The per-feature write tools (`create_extruded_rectangle`, `create_extruded_circle`, `create_extruded_polygon`, `cut_circular_hole`, `revolve_sketch_profile`, `set_parameter`) were deprecated on 2026-12-21 and then removed the same day, at the user's request (X1): there are no users yet, and the IR path replaces them. They return through the IR language with equivalent tests. `inspect_model` stays as the read-only path until an IR inspector replaces it.

**Why:** a tool per shape mirrors this app's feature tree and cannot express the geometry-first, inspect-and-adjust loop the user wants.

## ADR-017: work runs sequentially in one session, without sub-agents

**Date:** 2026-12-21. **Status:** accepted by the user.

**Decision:** the project no longer uses sub-agents, worktree agents, or the orchestrator guard hook. The agent definitions in `.claude/agents/` and the hook in `.claude/hooks/` were removed. The working method is `docs/notes/AGENT_WORKFLOW.md`, and `CLAUDE.md` is rewritten to match. The project default model is Haiku.

**Why:** the user has limited tokens for the week. Sub-agents and worktrees spent much of it on merging, re-running tests and reports.


## Decisions of 2026-12-21 (loop setup)

- The autonomous loop is restarted by hand when the credits run out (D6). A scheduled cloud task was not set up.
- The loop always kills and restarts the app on port 5173 from the main checkout, without asking (D7). Port 5174 is never touched. There are no users yet.
- Eight unit tests that broke with Codex's text and spline work were fixed (I1). Text is editor-owned: text the editor model still shows is kept, and text it removes is removed. The tests were updated to that rule, and the picking fixture gained the `splines` and `texts` fields that the picker reads.

## ADR-018: the IR is the source of truth for models in its scope (phased)

**Replaced by ADR-019.**

**Decision (user, 2026-12-22):** for a model the IR can express, the IR is the source. A manual edit to such a model is written as an IR edit, and the document is derived from the edited IR. Models outside the IR's scope keep the document as their source, as now.

**Scope, phase A.** The IR covers sketch rectangles, circles and polygons, one-sided blind extrusions and circular cuts. Phase A routes one class of manual edit through the IR: changing a parameter that drives an extrusion's depth or radius. The edit is applied as an IR transaction (base IR, edited IR, checked against the document). It is one undo step, and the project is saved from the result. Other manual edits (feature dialogs, sketch edits) stay document-authored until a later phase.

**Mechanism.** The existing IR promotion (`promoteIrEditToDocument`) turns an IR edit into a document change with source mappings and refuses what it cannot map. Phase A reuses it, so manual and file-borne IR edits share one rule.

**Phase B.** Widen the IR's coverage feature by feature. Each feature that joins the IR moves its manual edits to the IR path, in the same way.

**Why:** the design doc describes one canonical IR. Two copies (document and IR) that can drift are the risk this avoids. The cost is that the IR serializer's scope limits which models get the IR path, so phase A covers only part of the app.

**Consequences:** out-of-scope models are unchanged. The document stays the saved form until phase B, so a save still writes both (the document and the IR text).

## ADR-019: the model is a program in a CAD language, and that text is the only source

**Date:** 2026-12-23. **Status:** accepted; the user asked for a rebuild from first principles and left the design to the architect. **Replaces** ADR-016 and ADR-018. The geometry IR (`packages/geometry-ir`) and its side files are removed.

**Decision.** A model is a text in a small, purpose-built CAD language: parameters, sketches with constraints, and steps that name each other. That text is what a project file holds. The feature history (`ModelDocument`) is compiled from it and is never stored. The feature tools, the sketch editor, the Program pane and the assistant all change the same text.

**What the language is.** Statements such as `plate = extrude(base, distance: thick)`. There are no loops, functions, imports or conditions, and nothing in it is executed: a program is data that `packages/document/src/lang` parses, checks and turns into features. Counts and sizes are expressions, and repetition is a pattern step. The price is that a program cannot compute new steps. The gain is that every program can be edited with the ordinary tools, and that a text written by any model is safe to open.

**How a change in the app reaches the text.** The tools still edit the compiled history. `reconcile` then rewrites only the statements that differ, compiles the result and compares it with the history before it is accepted. Comments and untouched lines stay as they were. A point whose place is only a first guess has its numbers updated in place. A step the language cannot write is kept as `raw("...")`. If a model cannot be written at all, the file falls back to the older JSON form, so no work is lost.

**Errors.** Every finding has a place in the text, a sentence, and a hint where one is known (near names, the faces a body has). Compiler, solver and kernel errors use one report, with the measured part below it. A model never decides whether its own program is right.

**The assistant.** Six tools: `read_model`, `write_model`, `edit_model`, `view_model`, `language_reference`, `recipe` (short example programs, added 2026-12-24). They run on a draft with its own kernel workers. A task ends after 14 builds, after the same errors four times in a row, or when the model is satisfied. The last version that built goes in the open model as one undo step. If the model changed meanwhile, the app asks first. The tools do not know which provider is used, and "Copy AI guide" gives the same guide to a model outside the app.

**Alternatives considered.**

| Option | Why not |
|---|---|
| Python or JavaScript (CadQuery, build123d, JSCAD) | Runs arbitrary code from a model, and the tools cannot edit a program that computes its steps |
| OpenSCAD | Meshes, no sketch constraints, no history to edit, GPL |
| Zoo KCL | Closest to this design. It is tied to a hosted engine, so it could not use the local kernel |
| FeatureScript | The model to follow for "the part is a program", but it exists only inside Onshape |
| STEP (ISO 10303) | An exchange form for finished shapes. The part for construction history (10303-55) is hardly implemented |
| JSON tree | Costs a model many more tokens, has no comments, and gives poor error places |
| Keep the document and an IR side by side | Two sources that drift. This is what ADR-018 had become |

**References to faces and edges** are names built from the step that made them (`plate.top`, `body.side(outline_4)`), never kernel ids or triangle numbers. **Known limit:** the text does not hold the measurements the app also keeps for a picked face. During a session they help to find a face again after its name changed. After a reload only the name is used.

**Imported geometry** has no history. It is one `import` step that names the file, and later steps can cut and extend it.

**Also given up:** the list of earlier IR texts inside a project file. Version history in the project menu covers it.

## ADR-020: a benchmark with fixed checks measures how well a model can use the app

**Date:** 2026-12-23. **Status:** accepted; asked for by the user. How to use it: `docs/BENCHMARK.md`.

**Decision.** `packages/benchmark` holds 21 design tasks in five categories (text, drawing, edit, photo or sketch, complex geometry), an evaluator, runners for models, and the record of every run. A task is open or held out. Every mark comes from a check that a program computes from the built solid, the feature history and the program text. No AI judges anything, and the same program always gets the same marks (`--recheck` proves it on a stored run).

**What is judged** is the last version that built, because that is what the app would give the user. A score is the weighted share of passed checks. For an edit it is rescaled, so that handing back the untouched part scores 0. A program that never builds scores 0. A model that cannot take a task, such as a drawing without picture input, scores 0 there and the reason is shown. The overall score is the mean of the categories.

**Shape is compared by volume overlap** with a reference part, after both are moved to a common corner. A part that is right but turned another way is reported as such, and still loses the marks. "Follows its params" rebuilds the program with other values and compares again, so a part with typed-in numbers is found out.

**One loop.** The assistant's loop moved to `packages/engine/src/design-loop.ts`, and the app and the local runner both use it. Every model gets the same guide, tools, limits (30 replies, 14 builds, 15 minutes) and pictures.

**Claude models run through Claude Code** (`claude -p`), the official program, unchanged, with the sign-in the user already made. It gets the CAD tools from a server inside the benchmark (Model Context Protocol, this computer only) and none of its own. [Anthropic's terms](https://code.claude.com/docs/en/legal-and-compliance) allow ordinary, individual use this way. They do not allow a product to send its users' requests through a plan, so this stays a command for the developer and is not a provider in the app. The app's assistant still needs an API key for Claude. The runner never reads the sign-in, removes API keys from the environment, stops if Claude Code would use a key, and pauses at 85% of the plan's limit.

**Differences that remain between services,** and are written into each run: Claude Code runs its own loop around the model, so older tool answers stay in the conversation, while the local loop keeps only the newest. Claude models think at the set effort and their temperature is not ours to choose; local models run without thinking.

**The record** is plain JSON and pictures in `benchmarks/runs`, in the repository. Each run holds a copy of what it was asked and judged by, so old runs stay readable. Only runs of the same benchmark version are ranked together. Raise `BENCHMARK_VERSION` when a task or check changes.

**Trial tasks.** A new task can run by name or with `--trial` first, and counts neither in a whole run nor on the leaderboard until the user takes it in with a new `BENCHMARK_VERSION`. Nine tasks came in this way with version 2.0 (2026-12-24): a photo or hand sketch with few sizes, and complex geometry. Parts that must work together are checked by moving them: a nut is turned along its screw, a gear drives the other, a hinge opens. One of each category is held out. Version 2.0 also has a new held-out text task, because the failure details of the old one (pipe clamp) were read by mistake.

**Held-out tasks** guard against fitting the guide to the test. The command prints only their scores, and the page keeps their details closed. There is one for each category, so they can show a large effect and not a small one.

**Alternatives considered.** An AI judge: not repeatable, and the user ruled it out. The Anthropic API: exact, but needs a key and costs money for each run; it can be added as one more runner. Comparing program text: many programs make the same part.

## ADR-021: Claude Code works on the open part through the app's own backend

**Date:** 2026-12-23. **Status:** accepted; asked for by the user (D9).

**Decision.** The backend on this computer answers the Model Context Protocol at `POST /mcp`. The user adds it once to their own Claude Code (`claude mcp add`). Claude Code then has the six CAD tools of the app's assistant and `design_guide`, which holds the language. The user chats in Claude Code, and the part changes in the open app.

**Why this way round.** A Claude plan covers Claude Code as the user runs it. It does not cover an app that sends requests with the plan's sign-in. So the app does not call Claude, start Claude Code or read its sign-in. It only offers tools, which is what the protocol is for. Any other program that speaks the protocol can use them too.

**The backend is only a relay** (`apps/server/src/connector.ts`). The open app listens on a stream, runs each call and posts the answer. So the part is built by the same workbench, kernel and rules as in the app's own assistant, and there is one source of truth: the open model.

**When the model changes.** An outside assistant never says that it has finished. So each version that builds without errors goes in the model at once, as one undo step. A version with errors never does. If the user changed the model since the last call, an edit is not made, and the answer shows the model as it is now. There is no limit on builds, because the outside program decides when to stop.

**Who may connect.** The backend listens on 127.0.0.1 only and checks the Host header as before. `/mcp` refuses every request with an Origin header, so a web page cannot use it. The routes for the app need the app's own origin. The connection is off until the user turns it on in the assistant panel, and the panel says what leaves the computer. Any program that runs on this computer as the user can call the tools while it is on; they can change the open part and nothing else.

**Alternatives considered.** Starting `claude -p` from the backend, as the benchmark does: that is a developer's own command there, but in the app it would make the plan's sign-in the app's engine. A separate server without the app: the user would not see the part, and two copies of the model would drift apart.

## ADR-022: an assembly is bodies in one program, with joints that say how they move

**Date:** 2026-12-24. **Status:** accepted by the assistant in autonomous mode; the user can change it.

**Decision.** A part is a body. All parts of an assembly are drawn in one program, each in the place it has when everything is put together. Joints are lines of their own: `hinge`, `slider`, `gears` and `attach`. A joint makes no shape and no step in the feature history. It names the body that moves, what holds it, an axis and a range.

**Why.** Haiku already places two parts in one program well (screw and nut, gear pair: 100%). Files that include other files, part templates and mates between coordinate frames would give a model more to learn and more ways to be wrong. One flat list of `name = step(value, setting: value)` stays the whole grammar, for every model.

**A gear is a shape** (`gear(teeth:, module:)`), because the outline needs about 30 lines of formulas otherwise. The second gear says `meets:` the first, and gets its size, its place and the turn of its teeth from it. The ratio of `gears` follows from the teeth.

**The build checks the movement** (`packages/engine/src/moving.ts`). It turns and slides every joint through its range, one at a time, and reports which parts run into each other, at which setting and where. It also reports parts that fill one place at rest. These are warnings: the bodies are valid. It samples lines through the space two parts share, at 13 to 37 settings, and ignores less than 0.3 mm. So a very small collision, or one between two settings, can be missed. Two joints that are set at the same time are not tried together.

**Where joints live.** Only in the program text (ADR-019). The app reads them from the text. `ModelDocument.components` stays unused.

**A sketch with every place stated** is not sent to the constraint solver (`packages/engine/src/pinned-sketch.ts`): nothing is left to solve, and a gear of 30 teeth used up the memory of the solver.

**Alternatives considered.** Mates that place parts face to face (`place(...)`): wanted, and to be added as a step that moves a body. A separate assembly document: a second source of truth.

## ADR-023: screws, nuts, washers and bearings are steps with a size name

**Date:** 2026-12-24. **Status:** accepted by the assistant in autonomous mode; the user can change it.

**Decision.** `screw("M5", length:, at:, facing:)`, `nut`, `washer` and `bearing` are steps of one new kind, `standardPart`. Each makes a body. The sizes come from one table (`packages/document/src/data/standard-parts.ts`), which also names its sources and says which values were not found in one.

**One rule for the place of all four.** `at` is on the face the part sits on, and `facing` is the way it stands out of that face. The shaft of a screw goes the other way. `at` takes a list, so four equal screws are one line, one body and "4 x" in the parts list.

**No threads.** A shaft and the hole of a nut have the full thread diameter. This is the room other parts must leave, it builds quickly, and nobody prints these parts.

**They make no holes.** A step that also cut other bodies would hide what it changes. The guide holds the hole and pocket sizes, from the same tables, and the build says which hole a screw needs when it stands in solid material. A hole of the tapping size is accepted: the thread may bite that deep.

**The report has a parts list:** what to make and what to buy. Bought parts are left out of the printing checks.

**Motors (added 2026-12-24).** `motor("NEMA17", at:, facing:)` is one more part of this kind. `at` is where the shaft leaves the mounting face, `facing` the way the shaft points, and the body goes the other way. The SG90 sits on its tabs, so there `at` is at the underside of the tabs. The shaft is drawn round, and the checks let a part on it reach as deep as the flat of the real shaft, so that a bore with a flat is no collision. The screw holes are real holes, so a screw that is too long is found. The table names its sources and says which values have none. A motor whose holes no datasheet gives is left out: a wrong hole is worse than a missing motor.

**Alternatives considered.** Expanding a screw into a sketch and some extrudes: about ten steps in the history for each screw, and no way back to the word `screw`. A library of files: a second language to learn.

## ADR-024: parts are placed by how they fit, and fits are words

**Date:** 2026-12-24. **Status:** accepted by the assistant in autonomous mode; the user can change it.

**Decision.** `place(part, face: part.bottom, on: other.top, gap:, axis: part.side(bore), around: other.side(rod), turn:, copy: true)` is a step (kind `place`) that turns and moves a body: its face against a face, its axis on an axis, or both. It is a step in the history like `move`, not a mate that a solver keeps. What it does not say stays as it was drawn: the part turns about its own middle by the shortest way. Two `place` lines add up when they do not say the opposite.

**Why.** A model makes most of its mistakes in the numbers of a place. "This bore on that rod" needs no number, and stays right when a size changes. One order from top to bottom keeps every error at its own line. A solver of mates would report that something in a group does not fit.

**Fits are words for a length:** `tight` 0.1 mm, `sliding` 0.3 mm, `loose` 0.5 mm, on the whole width. They are constants like `pi`, so they work in every size and the text keeps the word. The values are common ones for home 3D printers, not measured on the user's printer. A param with such a name is given another name everywhere, so a program can have its own value.

**One part used many times** is a copy (`copy: true` on `place`, `move` or `rotate`). The faces of a copy have the names of the first, with the copy's own name in front: `left_wheel.side(bore)`. The parts list counts copies as one part until a later step changes one of them.

**Limits.** `gears(...)` refuses a gear that was moved, because it takes the middle from the sketch. The names `front`, `left` and so on tell how a face looked when it was drawn, also after `place` has turned the part.

## ADR-025: assembly tasks in the benchmark, on trial first

**Date:** 2026-12-24. **Status:** accepted by the assistant in autonomous mode; the user can change it.

**Decision.** A sixth category, assemblies: a drawer in a case, two plates held by four screws, a cart with four wheels, and one held-out task. They are marked by code only: which parts there are, what is bought, which joints there are and what they move, whether anything runs into anything as drawn and on its way, and whether the parts can be put together one after the other. Collisions and the way in come from the shapes, not from what the program says of itself. `packages/benchmark/src/assembly.ts` holds the checks.

**On trial.** The tasks run with `--trial` or by name and count in no score yet, so older runs stay comparable. To take them in, move them to `TASKS` and raise `BENCHMARK_VERSION`.

**Limits.** The joints are read from the program as the app reads them. That a wheel stays on its axle in real life is not checked.

## ADR-026: everyday requests in the benchmark, on trial first

**Date:** 2026-12-24. **Status:** accepted by the assistant in autonomous mode; the user can change it.

**Decision.** A seventh category: requests in the words of a person who wants a thing, with few sizes. A box for screws with a hinged lid, a toy car, a hand-cranked gearbox, a phone holder for a bicycle, and one held-out task. The other tasks are precise, and so they missed faults that a person met at once. Many designs are right here, so the checks ask only what must hold for the thing to work: the lid opens and leaves the box free, four wheels stand on the ground and turn about their middles, the gears hold each other at 3 to 1, the phone and the handlebar fit, nothing collides, and the parts go together. `packages/benchmark/src/tasks/everyday.ts` holds them.

**On trial**, for the same reason as ADR-025.

**Right first time.** The Benchmarks page also shows how many tasks passed with the first version a model built. It shows whether the language is easy to get right, where the final score also shows how well a model repairs. It is worked out from what every stored run holds already.

**Limits.** The checks do not see whether a design is handsome, strong or pleasant to use. The phone is looked for along the three axes only, so a holder that is drawn tilted would be marked wrong.

## ADR-027: a place in the exploded view is a line of the program

**Date:** 2026-12-24. **Status:** accepted by the assistant in autonomous mode; the user can change it.

**Decision.** `explode(lid, by: (0, 0, 40 mm))` says how far from its assembled place the exploded view draws a part. Dragging a part of the exploded view writes this line, rounded to whole millimetres. Parts without a line keep the place that is worked out from the shapes. A part that lies over a moved one goes along, unless it has a line of its own.

**Why in the program.** The text is the only source (ADR-019). So the place is saved, can be undone, and the assistant can write it as well.

**What it does not change.** The order of assembly and the pictures of the single steps still come from the shapes, so the guide cannot be made to say something the design does not do. Only its first picture uses the places.

**One direction at a time.** A pointer has two directions and a place has three. A drag follows the axis that points the way the pointer goes.

**Lines that make no shape are undo steps.** A change of only joints or `explode` lines used to change the text without a new build, so the sliders kept their old limits. Now it is a step of the history like any other. A change of only comments is still none.

## ADR-028: slanted teeth and worms are a twist of an extrude, and what follows from a size is read again

**Date:** 2026-12-24. **Status:** accepted by the assistant in autonomous mode; the user can change it.

**Twist.** An extrude can turn its outline as it rises: `twist: { lead, about }` in the model. The language has no word for it on `extrude`. It follows from the sketch: a `worm(...)`, a `gear(..., helix:)` or the wheel of a worm says how much its extrude turns, and about which point. So the text cannot ask for teeth that do not fit. A round hole about the same middle stays a true cylinder. A pattern of a twisted extrude is refused with a message.

**The wheel of a worm.** `gear(teeth, meets: worm_sketch.screw)` on a plane at a right angle takes its size, its slant and its place from the worm. The worm is extruded first, because the wheel sits beside the middle of its length. The wheel is a plain slanted gear and not hollowed round the worm, so the two touch at a point. That is enough for hand-driven and light printed parts, not for heavy loads.

**What follows from a size.** The wheel of a worm, the second pulley of a belt and the teeth of a gear are worked out when the text is read. A size changed in the side panel used to change only the model, so they stayed behind and were then written out in full as hundreds of points. Now the change is written into the text first, and the text is read again (`follow` in `packages/document/src/lang/reconcile.ts`). It is one undo step. If the changed text has an error, the edit is kept as before.

## ADR-029: a brass insert may be in the part that holds it

**Date:** 2026-12-24. **Status:** asked for by the user; the details were chosen by the assistant.

**What it is.** `insert("M3", at:, facing:)` is a bought part of the `standardPart` kind (language 1.13): a threaded insert that is melted into printed plastic. It lies in its hole, flush with the face where the hole opens. The sizes M2, M3, M4 and M5 are data in `standard-parts.ts`, with their source. M2.5 and M6 are left out, because no source gave the length, the outside and the hole of one insert.

**The overlap is meant.** The insert is wider than its hole on purpose. So the build does not report the two as parts in each other, but only for the part that has plastic round the insert (`meantOverlaps` in `packages/engine/src/exploded.ts`). An insert that runs into another part is reported as before.

**What is checked instead** (`INSERT_HOLE`, `packages/engine/src/inserts.ts`): there is a hole, it is not more than 0.3 mm narrower than the table says, the insert holds on all sides, the hole is about 1 mm deeper than the insert, and there is 1.6 mm of wall round it. Sources differ on the wall, from 1.6 to 3.2 mm; the smallest value is the one that warns.

**Assembly.** Inserts go in before anything goes on their part, each as a step of its own, because they are hot.

## ADR-030: gears by hand are lines of the program

**Date:** 2026-12-24. **Status:** accepted by the assistant in autonomous mode; the user can change it.

The Gears window writes the text that a person or the assistant would write (`packages/document/src/lang/gear-lines.ts`): sizes on params, a sketch and an extrude for each wheel, the second placed by the first with `meets:`, and one `gears(...)` line. There is no new kind of feature and nothing new in the language. So one undo takes all of it away, the sizes are changed in the side panel, and what follows from them follows (ADR-028).

A click gives numbers, not a link: a gear on a shaft that is clicked stays where it is when the shaft moves later. The same holds for bought parts (ADR-023).

The window reads the program that it would write before it is kept, so a belt that is too short is refused there, in the words of the language, and the distance between the shafts comes from the same place as the shape.

## ADR-031: machines in the benchmark, on trial first

**Date:** 2026-12-24. **Status:** accepted by the assistant in autonomous mode; the user can change it.

**Decision.** An eighth category: whole machines. A car that a motor drives and a servo steers, a quadcopter whose arms can be replaced, a robot arm with four motors and a gripper, and one held-out task. Haiku and Opus passed almost all other tasks, so those no longer show what is hard. The request gives what the machine must do and a few sizes; the design is free.

**Marked by code.** `packages/benchmark/src/machines.ts` works from the joints and the shapes, not from names: which joint lies on the shaft of which motor, what that joint carries along, how fast and how far, and whether screws lie in the motor's own holes. So a car that steers by gears and one that steers by a bar are both right. Each reference gets full marks, and 29 known mistakes are caught by the check that is meant for them.

**On trial**, for the same reason as ADR-025.

**Limits.** Motors must lie along X, Y or Z. Whether a servo is strong enough, or the drone would fly, is not checked.

**A faster report.** The check for collisions moved every part at every step of every joint. It now compares the boxes round two parts first, and looks only at the surfaces where the boxes meet. The results of 21 designs are the same to the last digit, in 44% less time.

## ADR-032: a library of bought parts that is searched

**Date:** 2026-12-24. **Status:** accepted; the user asked for the library and agreed to the search.

**Decision.** `part("raspberry-pi-5", at: ..., facing: ..., turn: ...)` (language 1.14) puts a bought part from `packages/document/src/data/part-library.ts` in the model. One entry holds the plain shape, how the part sits (behind a panel, into it from the front, or on posts), its screw holes, the openings a panel needs, its sockets or shaft, the page its sizes come from, and what was not on that page. The words that describe a part are written from the same data that draws it, so they cannot differ.

**Searched, not taught.** The guide names only the step and the tool. The assistant looks parts up with `find_part`, which also finds the motors. So the library can grow without a longer guide. A wrong name in a program gets the nearest names.

**By hand.** The Insert window has the same library with a search field. A control goes behind the panel whose front is clicked, with its openings; a board gets posts with a hole for each screw. Both are ordinary steps.

**Sources.** A part is left out when no drawing gives its fixing. The look is plain, and circuits and wiring are not covered.

**Limits.** An inserted part does not follow when the panel moves (as in ADR-023). The nuts and caps that come with a control are not drawn.

## ADR-033: one rule book for 3D printing

**Date:** 2026-12-24. **Status:** accepted; the user asked for best practices for printing in the app.

**Decision.** `packages/engine/src/print-rules.ts` holds the rules by topic, each with its source or marked as common practice. The assistant reads them with the tool `printing_guide`; the user guide has a page made from the same data (`npm run -s cad -- --printing > apps/web/src/guide/content/pages/19-designing-for-printing.md`), and a test holds the page and the numbers against it. The language guide does not grow.

**What can be measured is measured.** `NO_PLAY` warns when a round part is exactly as wide as the hole it goes into. The report and the print check panel say which way up a part prints with clearly less overhang (six ways, along the axes; a slim part is never stood on end). The panel tries all turns flat on the plate for a part that is too long.

**Not taken over as a rule.** To turn every part 45 degrees on the plate for smoother walls: the only sources are forum posts, and they disagree. The rule book says so.

**Limits.** Only round fits along X, Y or Z are checked for play. Strength between layers is advice, not a calculation. The fits are starting values until the test prints.

## ADR-034: parts of the user's own in the library

**Date:** 2026-12-24. **Status:** accepted; asked for by the user.

**Decision.** A drawn part can be saved to a library of the user's own. Its exact shape is kept as a STEP file in the store that imported files use, named by its SHA-256. A program uses it as `part("Lamp holder E27", at: ..., sha256: "...")` (language 1.15), so it is a bought part in every way: in the parts list, the Insert window and `find_part`.

**The hash is in the program.** A design keeps the shape it was made with. Changing or removing the part in the library changes no design. The project file carries the shape, as it does for an import. The assistant may leave the hash out: the workbench adds it by the name.

**What fits the part is measured, not asked.** The user says how it sits and clicks its face. The opening comes from what lies beyond that face, with 0.5 mm of room, and the screws from the round holes in it. The user sees both before saving. The part is turned when it is saved, so that it sits at the origin and looks towards +Z, as the parts of the library do.

**Where it is.** The list is in the local storage of the browser. The clean-up of files that no project uses keeps the shapes of the library.

**Limits.** One body for each part. The library is in one browser and has no export yet; a project that uses the part carries the shape. An opening is one circle or one rectangle. The program of the part is not kept in the library: to change the part, keep its project.

**Added 2026-12-25: the library as a file.** A JSON file (`langcad-parts`, version 1) with each part and its STEP shape, to keep, to move or to give away. It may come from anyone, so a part is made anew from the fields that are known, with limits; its name cannot leave its quotes in a program; and its shape must have the hash that it names. A part never replaces one of the same name.

## ADR-035: a parts library that can grow to hundreds

**Date:** 2026-12-24. **Status:** accepted; the user asked for hundreds of real parts.

**Decision.** There is one table for each kind of thing in `packages/document/src/data/parts/`, joined in `part-library.ts`. A test fails when a name is used twice. A part can also have cylinders on their side, hexagons, cones and loose pieces, a bore for a shaft, and `flat` as a way to sit. `docs/PARTS_LIBRARY.md` is the backlog and the log, with what was left out and why.

**The search carries it.** `find_part("all")` names the groups and how many parts each has; the name of a group lists it. A word that few parts have counts for more. Motors, bearings, inserts, screws, nuts and washers are found by the same search, with the step that makes them. The language guide names only the common motors and bearings, so it does not grow.

**Sources.** Each entry names the page or drawing of the maker. Without a source for its fixing, a part is left out.

**How it is made.** A separate session adds parts in batches on a branch of its own. The main session checks a sample, runs the tests and merges.

## ADR-036: colour and material of a part are a line of the program

**Date:** 2026-12-24. **Status:** accepted.

**Decision.** `look(lid, material: petg, color: orange)` says what a part is made of and its colour. It makes no step, as `explode` makes none, so it is not in the feature history: the app reads it from the text. The materials with their densities, and the names of the colours, are in `packages/document/src/data/materials.ts`. Any other colour is `"#rrggbb"`. A copy has the look of its original. A metal has a colour by itself, and a filament has none. Language 1.16.

**Without it** nothing changes: each part has a colour from the list, so that parts can be told apart. In a program with looks, screws, nuts, washers and inserts have the colour of their metal.

**Weight** is the volume times the usual density of the solid material. The report and the parts list say so for printed parts. A library part is only drawn from outside, so it is left out, and the number left out is said.

## ADR-037: what is added to a drawing is a line of the program

**Date:** 2026-12-25. **Status:** accepted.

**Decision.** `drawing_size(plate, view: top, from: (10, 5), to: (50, 5), at: (30, -8))` and `drawing_note(...)` add a size and a note to the sheet of a part. As `explode` and `look`, they make no step. Places are in mm of the part, from the lower left corner of the view, so they hold at every scale. The app writes the lines when a person clicks on the sheet. Language 1.17.

**A drawing must not lie.** The number is worked out from the two points each time, and both points must still be the end of a line or the middle of something round. If not, the size is red and says that it must be placed again.

**Not in the short guide** of the assistant, which would grow for every request. The full reference has both.

## ADR-038: `engines.json` names the geometry and the sketch library

**Date:** 2026-12-25. **Status:** accepted. Carries out ADR-007.

**Decision.** The workers read `engines.json` beside the app when they start. It can name another `.wasm` file for `geometry` (Open CASCADE) and for `sketches` (PlaneGCS). Empty, or no such file, means the one that came with the app. So a person can use a changed library without building the app again.

**No silent way back.** A named file that cannot be loaded is an error that is shown: a person who changes a library must know which one runs.

## ADR-039: a bought part may sit on a sketch

**Date:** 2026-12-25. **Status:** accepted.

**Decision.** `at:` of a screw, nut, washer, bearing, insert, motor or library part names a point or a shape of a sketch, a list of them, or a whole sketch: `part("rotary-encoder-ec11", at: front.volume)`. The part faces out of the sketch, and `flip: true` turns it round. The document stores the ids of the sketch points (`on: { sketchId, spots }`); a rect or a slot is stored as the two points it lies halfway between, written as `middle(a, b)`. Places are worked out at each build, so the part follows its sketch. Language 1.20.

**Why.** Places in space with `facing:` along X, Y or Z cannot say anything about a face that leans, such as the front of a console. The numbers had to be worked out by hand, and were wrong after each change.

**Limits.** The Insert window still puts parts only on faces and in holes along X, Y or Z; it keeps a part that sits on a sketch where it is. A hinge on a motor that sits on a sketch needs `axis:`.

## ADR-040: PDF drawings are read by pdf.js, as pictures

**Date:** 2026-12-25. **Status:** accepted (D11, agreed by the user).

**Decision.** `pdfjs-dist` 6.5.438 (Mozilla, Apache 2.0) is a dependency of the web app. It turns pages into pictures of 2000 pixels in the browser, and these go to the assistant like any attached picture. It is loaded only when a PDF is attached.

**Why pictures.** Every model that reads pictures can use them, also a local one, and a drawing is lines more than text. No provider's own PDF feature is needed.

**Licences.** The Liberation fonts in the package are under the GPL version 2 with exceptions. They are not shipped: the fonts of the computer stand in for them. The Foxit fonts, the CMap tables and the JBIG2 and JPEG 2000 readers are shipped, each under a BSD licence, and are in the notices. The readers for colour profiles and for scripts in a PDF are left out: scripts never run.

## ADR-041: parts look printed, and rounding does what it can

**Date:** 2026-12-25. **Status:** accepted (asked by the user).

**Decision.**

- `hull(circle(...), circle(...), waist: w)` is a shape of the language: lines and arcs whose points are formulas of the given sizes. It is general, not a robot part.
- A fillet or chamfer of several edges that fails as a whole is tried without the edges that have no room. When at least half can be made, the step is built with the warning EDGES_SHARP, which says how many stayed sharp and between which steps. One edge alone is still made or an error.
- The guide says that parts are mostly 3D printed and what follows for their shape, and that nothing is added to a part whose exact sizes are given. The build names parts that are flat shapes with sharp edges, when a design has three or more of them. This is a note and no warning: a bracket may be flat.

**Why.** In 254 programs of the benchmark, 44 had a fillet, 21 a chamfer and 2 a loft. The guide taught outlines with a thickness and said nothing about looks, and one edge without room made a whole rounding fail, so models left rounding out.

- Added on 2026-12-25: a moving part that carries a motor and is thinner than half of that motor is named as a plate, and the recipe `motor-inside-an-arm` shows a hollow one. This is a note as well, near the top of the report.

**Limits.** Whether a part looks good is not measured. Free-form surfaces are still out of reach.

## ADR-042: a cable is a step of its own

**Date:** 2026-12-25. **Status:** accepted (asked by the user).

**Decision.** `cable(from, to, via, diameter, bend)` is a new kind of step. It runs straight from place to place, with an arc of radius `bend` at each place between, so its length follows exactly from its numbers. Without `bend` that is three times the diameter. A bend without room is an error that names the two places and the length that is missing. The Cable window finds a way between two clicked faces and writes the places as numbers.

A cable is bought, not made: it is in the parts list with its length, and the print checks leave it out. It bends, so it needs no straight way in and is in no other part's way. One that runs through a part as drawn is reported. What a joint does to a cable is in ADR-050.

**Room for it.** `channel(body, cable, open, play)` cuts a body along the whole cable, 0.3 mm wider on each side. With `open` it is a groove up to past the body on that side, also where the cable climbs; without, a round hole. It refers to the cable, so it follows when the program changes the cable. Clips are drawn as small tabs, in an example, and are no step of their own.

**What it joins.** `pins: ("Pico GP5", "encoder A")` are words for a person. The guide makes a wiring list of them, and nothing checks them as a circuit. A cable goes in after the parts at its two ends: at each end, the smallest part whose box is there.

**Why not a sweep.** A sweep needs a sketch for its path, and that is flat. A cable goes from any place to any other.

**Limits.** The places are numbers or formulas and do not follow a part that is moved by hand. The way does not avoid parts by itself. Nothing is known of pins, current or thickness of the copper.

## ADR-043: the assistant knows the printer

**Date:** 2026-12-25. **Status:** accepted (the user has a Bambu Lab A1 mini and prints mostly PLA).

**Decision.** The printer and its filament are settings of the browser, as the limits of the print check were already. The default is an A1 mini with PLA. The assistant hears of them in two ways: one line after the guide, and after a build a line that names each printed part that does not fit on the bed. A part fits when it does with one of its axes up, turned flat on the plate as it needs.

**Why not in the program.** One design prints on any printer. A benchmark has no printer, so its tasks and results stay as they were.

**Limits.** A part that fits only when it leans is said to be too large. The list has seven printers; for any other one the sizes are typed.

## ADR-044: what is screwed together inside goes in as one

**Date:** 2026-12-25. **Status:** accepted.

**Decision.** The order of assembly is still found by taking the assembly apart. When no screw can be reached any more, parts that screws or inserts hold together, and nothing holds to the rest, come out as one group if one way is free for all of them. The group is then taken apart by itself. In the list of steps, what a part carries comes before that part, with `group`; the part itself has `carries`. A cable from a group to the rest has `before`: it is joined just before the group goes in.

A screw holds a part when there is material round its thread, and an insert, a nut or a washer when that is on its line.

**Why.** One part at a time gave steps that nobody can do: a screw put into the case before the board it holds, and the bottom of the case after both.

**Limits.** Only screws and inserts make a group, not a snap fit or a press fit. A clamp over a cable is closed before the cable is in, when the clamp is in a group and the cable is not.

## ADR-045: the language is a package of its own

**Date:** 2026-12-25. **Status:** accepted. Asked for by the user, who wants to release the language by itself with this app as its first user.

**Decision.** `packages/language` holds the parser, the compiler, the writer, the guide, the steps a program compiles into, sizes and expressions, the parts library, outlines and the dependency graph. It imports nothing: no kernel, no solver, no undo, no browser. `packages/document` keeps rebuilding, undo, editing and project files. It exports the language again, so the app needed no change. A test reads the imports of every package except the app and the benchmark, and fails when one crosses its border.

**What had to be cut.** The compiler used four small things from the rebuilding side: plane frames, the names of edges, an empty model and the flat curves of a sketch. They are now in the language, and the kernel and solver contracts take them from there.

**Why in one repository.** The language still changes several times a day, together with the engine that builds it. A repository of its own can follow when it is published, which needs the user's yes.

**Limits.** Older decisions name files under `packages/document/src/lang`, `schema`, `data`, `expr`, `graph` and `sketch`: they are now under `packages/language/src`. Tests of the language that need the test solver or a store are still in `packages/document/tests`.

## ADR-046: the engine writes the files, and has one front door

**Date:** 2026-12-25. **Status:** accepted.

**Decision.** The writers of 3MF, STL, STEP, GLB and OBJ are in `packages/engine/src/files`. The app's export window and the command line both use them. The app keeps what is its own: which parts are chosen, its messages, and the workers the writers run in. `openCad()` in `packages/engine/src/cad.ts` is the front door for a program in Node: `build(text)` gives the report in words, a picture, the guide, drawings and files. `npm run cad` is written with it.

**Why.** Without files for a printer the engine was only half a tool without the app, and two sets of writers would drift apart.

**Limits.** The command line writes no file from a program with errors, and `openCad` leaves that to its user. A program that imports a file of its own cannot be built on the command line yet: the file is kept by the app. The parts stand in the file as they do in the program, not turned for the printer.

## ADR-047: the language and the engine can be packed for others

**Date:** 2026-12-25. **Status:** accepted. Nothing is published: that needs the user's yes, and a name (LangCAD is proposed).

**Decision.** `npm run pack` makes two npm packages in `dist/packages`: the language, with no dependencies, and the engine with its command. Each is plain JavaScript with types, a page, and its licences. `occt-wasm` and `planegcs` stay packages of their own, so that a user can replace them as the LGPL asks. The script stops when code of somebody else would end up inside a package. Both are marked private, so `npm publish` refuses them.

A test packs both, uses them from a folder outside the repository with plain Node, and checks their types under strict rules.

**Versions.** `LANGUAGE_VERSION` is the version of the language, and `packages/language/CHANGELOG.md` says what each brought. The version of a package is apart from it.

**Limits.** The engine works in Node only when packed: the app uses its source, with workers. A lawyer has not looked at the licences.

## ADR-048: the language is LangCAD, and the app is LangCAD Studio

**Date:** 2026-12-25. **Status:** accepted. The user chose the names.

**Decision.** The visible name comes from `PRODUCT_NAME` in `packages/config`. Project files are saved as `.langcad.json`. The GitHub repository and the folder are called `langcad`. Packages keep the internal names `@cad/...` until one is published.

**What keeps the first name, Sketch Studio 3D.** The names of the browser's storage (`STORAGE_PREFIX`) and the keychain service of the AI backend. Nobody sees them. Another storage name would mean moving every project, autosaved copy, setting and own part, with a chance of losing one and nothing gained. Another keychain name would lose the saved keys.

**Files.** A project file with the old ending opens as before: the file window takes any `.json` file.

## ADR-049: a 4-bit local model that thinks, beside the 2-bit one

**Date:** 2026-12-25. **Status:** accepted for the entry. Which local model is the default stays with the user.

**Decision.** `qwen4-35b-4bit` is a second entry of the local models: Qwen4 35B at 4-bit (UD-IQ4_XS), with its experts on the SSD and 3 GB of them in memory. It thinks before each reply. `qwen4-35b` in 2-bit stays the default and the fallback, unchanged.

A model of `ai.config.json` can now have its own `binary`, `contextSize`, `env` (names of llama.cpp only, and none that is a start argument) and `thinkingTokens`. With the last one the server turns thinking on for that model, limits it, and adds the room for it to the longest reply. The app asks every model the same, so nothing about one provider reaches the CAD side.

**Why.** On the four complex parts it came to 94% in one try each, against 69% without thinking and 48% for the 2-bit model in two tries each. The limit is needed: without it one part ended with thoughts and no design.

**Limits.** Few tries. It is slow, and long designs beside other open apps make macOS swap. So the backend stops any local model when macOS keeps writing to the swap file: more than 10 MB a second for a whole minute, or more than 8 GB within an hour. It looks at the whole computer, so other programs can cause it, and a long design can end early. Numbers and settings: `docs/LOCAL_MODELS.md`.

## ADR-050: a cable gives way when a joint moves

**Date:** 2026-12-26. **Status:** accepted.

**Decision.** Each end of a cable goes with the part it is joined to: of the parts whose box is there, the smallest, as in the guide. The places along the cable move partly with one end and partly with the other, and those that lie in the box of an end's own parts stay with them. The view draws a new round tube along these places. The model, its files and the program keep the cable as it is drawn.

The report warns with `CABLE_SHORT` when, somewhere in the range of the joints, the two ends are further apart than the cable is long. It looks for the furthest place one joint after the other.

**Why not a simulation.** A real wire takes its shape from its stiffness, its weight and what it touches. None of these is known here, and the picture would have to wait for it. The length is what decides whether a wire is pulled out, and that is exact.

**Limits.** In the picture the cable can become a little longer or shorter than it is, and it can pass through a part while a joint moves. That is not reported. A cable cannot be picked while it is bent.

## ADR-051: a gear on a carriage rolls along its rack

**Date:** 2026-12-26. **Status:** accepted.

**Decision.** `gears(pinion, base)` has a second meaning, which follows from the joints above it. When the gear has a hinge on something that is fixed to a carriage, and the rack stands still where that carriage slides (one piece with that body, attached to it, or both on the ground), the rack stays and the gear rolls along it. The slider is what is set, and the gear turns with it. It stops where the teeth end. In all other cases the gear slides the rack, as before.

**Why.** Before this, such a program was refused, because the base would have been held by itself. A camera slider, a lift and a sliding gate all work this way, and a model could only draw them with a gear that does not turn. No new word is needed: with these joints nothing else can be meant.

**Also.** The check of moving parts now tries a few settings close to the start as well. Its even steps could be as long as a few teeth, and it then missed teeth that ran into each other.

## ADR-052: a second hinge closes a loop

**Date:** 2026-12-26. **Status:** accepted.

**Decision.** A part may have a second `hinge`, on another part than the one that holds it. The joints round the loop then go together: one of them leads and is set in the view, and the others follow. No new word is needed, and the order of the lines does not matter. A joint that a gear drives leads before others, then a hinge on what stands still, then a slider; a hinge in the middle of the loop always follows.

Where the followers stand is worked out with Newton's method (`packages/engine/src/loops.ts`), in small steps from how the parts are drawn. So a linkage takes the place that a real one would reach, also past the point where its parts lie in one line. Where it cannot go on, the range of the joint that leads ends. The `from:` and `to:` of a follower do not count.

**Why.** Haiku was asked for a toy with a crank that lifts a whale. It drew the crank, the rod and the slide, and then had to say that the view cannot show it, because a part could have one joint. The same holds for folding legs, scissor lifts, wipers and pumps. One rule covers them all, where a word for a crank and a slide would cover one.

**Limits.** A pin in a slot and a ratchet cannot be said yet. For a cam see ADR-053. A linkage that is drawn with all its parts in one line may not be able to start, and the report says so (`JOINT_LOST`).

## ADR-053: a part can rest on a cam

**Date:** 2026-12-26. **Status:** accepted.

**Decision.** `rests(follower, on: cam)` says that a part lies on another one and is pushed by it. The follower keeps its own `slider` or `hinge`, which says where it can go, and it falls back until it touches again or that joint ends. It lies on the side of the cam where it is drawn.

Where the two touch is measured on the built shapes (`packages/engine/src/resting.ts`): for every two degrees of the cam, along lines in the direction of the joint. For a lever both shapes are first unrolled about its hinge. The view and the check of moving parts then look the places up in that table. The app measures in a worker after each build.

**Why.** Haiku was asked for three fish on three cams, and wrote that the language has no such joint. It used rods in their place, which ran into the shaft. A formula for each kind of cam would have been shorter, but then the drawn outline and the motion could differ. Here the outline is the only source.

**Limits.** One part rests on one other part, and what pushes it is moved by one joint. Gravity, springs and speed are not known: a real follower can bounce or stick. A side that is too steep to lift the part is reported (`CAM_JAMS`), for sliders only.

## ADR-054: ring gears, and planets that go round

**Date:** 2026-12-26. **Status:** accepted.

**Decision.** `gear(..., inside: true)` draws the outline of a ring gear: a hole with teeth that point in. It gets its place and the turn of its teeth from a gear that runs in it, with `meets:`, as every gear does. `gears(planet, ring)` joins the two.

A planet has a `hinge` on a carrier, and the carrier one about the middle. Teeth only say how two gears turn as seen from the carrier, so the turn of the carrier is added (`packages/engine/src/planets.ts`). When the ring has no hinge it stands still. Then the carrier is not free: it follows the sun, and has no setting of its own. When the ring has a hinge too, sun and carrier are both free, as in a differential.

**Why.** Haiku was asked for a planetary gearbox. It cut the ring from an ordinary gear, and wrote that nothing ties the carrier to the ring. A special `planetary(...)` step would be shorter, but it would be one machine more in the language. This way it is still gears and hinges.

**Limits.** The axes of planets are parallel to the middle: bevel gears, as in the differential of a car, are not known. A planet with two sets of teeth has to be two gears, attached to each other.

## ADR-055: checks are remembered for each part and each pair of parts

**Date:** 2026-12-30. **Status:** accepted.

**Decision.** A step that did not change gives the same body object in the next build. Its mesh hangs on that body, the measured shape (`Solid`) on the mesh, and every answer about two shapes on those two shapes (`packages/engine/src/once.ts`). The key of an answer names all it depends on: the question, the play, and how the one part lies to the other. So after a change to one part, only the pairs with that part are measured again. All of it hangs in weak maps: when a shape goes, what was known of it goes too, and there is nothing to clear by hand.

The cache of built steps follows the size of the design, about three versions of all its steps, where it held 64 results. In the app the assistant's builds and their checks run in a worker of their own (`apps/web/src/modelling/draft.worker.ts`), which stays for ten minutes after its last build.

**Why.** Each step was cached from the start, but the checks were not. For a robot of 394 steps nothing was built again, and the checks still took over eight seconds, on the main thread. Going back to the version before built it again, as one version did not fit in the cache.

**Limits.** The first build of a design is not helped: nothing is kept on disk. A change at the start of a long part builds all later steps of that part again.

## ADR-056: a cut merges level faces, as a join does

**Date:** 2026-12-30. **Status:** accepted.

**Decision.** After a cut or an intersection, faces that lie side by side in one plane (or on one round surface) are merged into one, with their history. Until now only joins did this.

**Why.** A cut that ends level with a face beside it left a line across the flat. Seen in a coffee tool, where cutouts end at a ledge: 20 such lines on one part. The shape and its volume stay the same.

**Limits.** Names given to either face lead to the merged one. An edge that was only the line between them is gone, so an older file that rounds that edge says so.
