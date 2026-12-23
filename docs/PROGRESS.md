# Progress

What a new session needs to resume. The plan is `PLAN.md`, the decisions are `DECISIONS.md`.

## Now (2026-12-23)

**The rebuild (ADR-019).** The model is a program in the CAD language, and that text is the only source. Read `CAD_LANGUAGE.md` first, then `ARCHITECTURE.md`.

| Piece | Where |
|---|---|
| Parser, compiler, writer back to text, guide for models | `packages/document/src/lang` |
| Text and undo in the store; file format 3 | `packages/document/src/store/document-store.ts`, `src/persistence/envelope.ts` |
| Build, report, pictures, tools for a model, command line | `packages/engine` (examples in `examples/*.cad`) |
| Program pane | `apps/web/src/program` |
| Assistant loop | `apps/web/src/assistant/store/conversation-store.ts` (`runTurn`, `deliver`), `assistant/cad` |
| Draft builds in their own workers | `buildDraft` in `apps/web/src/modelling/runtime.ts` |

**Known limits**

- After a reload, a face or edge is found by its name only. The measurements that help to find a renamed one live for a session.
- Cloud models are not tested with a real key. The user adds keys.
- Local models tried on one request, an L bracket (2026-12-23). Qwen3.5 9B finished in 4 builds with a valid program and the wrong shape: a solid block. In another run it reached the right L and was stopped before the end. Gemma 4 E4B did not get to a part that builds. No picture reaches Qwen, so it judges by the report alone.
- The guide is about 6,500 tokens. Local models get a short form with a tool for the details.

The state before the rebuild is the git tag `pre-language-rebuild`.

## Older notes

Everything below was written before the rebuild. Where it speaks of the IR, `inspect_model` or `CadToolBridge`, it no longer applies.

### Handoff (2026-12-21, 17:26)

This snapshot supersedes the older dated notes and mission table below, which were not refreshed as later work landed. The current-state audit is in `docs/architecture/AI_CAD_CURRENT_STATE_AUDIT.md`; the v1 language/executor contract and prototype notes are in `docs/architecture/CAD_GEOMETRY_IR_V1_DRAFT.md`. User direction: a bidirectional, application-independent geometry-operation graph is the canonical persisted model; it is geometry-first/kernel-facing, not raw OCCT and not an app feature-tree mirror. Create/inspect/edit/manual UI changes should use the same graph. The model should inspect draft renders and structured measurements and revise before confirmation. The existing native document remains authoritative until migration is proven.

- The current user priority remains usable features first.
- Everyday sketching is live, including Trim and Offset for ordinary sketch curves. Copying a straight body edge into a sketch is also live.
- A copied edge is stored as a `projectedEdge` in `extraEntities`; it stays linked to its source `TopoRef`. Trim keeps a source parameter range, and Offset keeps the projected edge as the original side of a standard offset relation. **User decision (2026-12-20): keep copied edges linked to their source through edits.**
- The latest commits only adjusted the plan board after copy-edges landed. The recent main history includes saving/opening and recovery, STL/STEP export, face sketches, sketch edits, assistant work, and the broader mechanical feature set. See `git log --oneline` for the authoritative merged sequence.
- Linked Trim and Offset for copied edges are implemented. Offset copies are ordinary sketch lines whose offset relation references the projected edge, so they follow the source. Spline drawing stores an interpolating spline through its picked points, renders and picks it in sketch mode, and feeds the existing solver and profile path. `npm run typecheck` passes; after the restart, `npx playwright test apps/web/e2e/plan-page.spec.ts` passed (6 tests). No spline behavior spec was run. Do not resume agent IDs or branch statuses in the older table below without checking those branches and their commits first; that table reflects a prior phase and is stale.
- Sketch Text is implemented: click a baseline start, type a single line, press Enter; the Helvetiker glyph outlines render, pick, and feed profile regeneration, and the anchor point can be dragged. Default height is 10 mm, rotation is 0, and only the bundled Helvetiker font is supported. Outline data is generated from the licensed, unmodified font asset and is not stored in project files. Typecheck and `/dev/` verification completed; app restarted and feature pushed to `main`.
- Selected sketch text now has editable Text, Height and Rotation fields in the sketch box. Applying a change uses the sketch's undoable replacement edit, so the regenerated outlines and downstream profiles update with it. The bundled font is shown as Helvetiker; additional fonts remain a future extension. Document and web typechecks passed, and the plan page spec passed (6/6). App restarted; push to `main` is the final step.
- Added `apps/web/src/assistant/cad/tool-bridge.ts`: app-owned operation definitions are validated by `@cad/ai`, proposed with the real modelling preview, explicitly confirmed against the still-current preview, and committed through document history for undo. The bridge is mounted next to the assistant store. **No operation is registered and the assistant's streaming flow does not call the bridge yet**, so user-facing chat remains chat-only. Web typecheck and `/dev/` plan spec passed (6/6); app restarted and push to `main` is the final step.
- Connected streamed model tool calls to `CadToolBridge` with up to five tool/follow-up rounds. `inspect_model` is registered as a read-only operation and returns a bounded summary of features, sketch entity counts, and parameter expressions. Tool definitions are sent only when the selected model advertises tool support; tool inputs are checked by the registry, and model requests that have no enabled tools are refused without execution. Updated the prompt and scope notes. Cloud model summaries are disclosed in the cloud note. Web typecheck passed; plan-page spec passed (6/6); app restarted and push to `main` is the final step.
- Added `set_parameter` as the first write tool. It only targets an existing named parameter and runs a real document preview. The assistant turn pauses while the preview is shown in the model and a review card offers Apply or Discard; Apply commits through document history, while Discard returns a refusal tool result to the model. A stopped turn discards its preview. The assistant is instructed not to claim edits until confirmation and to ask rather than guess missing values. Web typecheck passed; the `/dev/` plan-page spec passed (6/6); app restarted and push to `main` is the final step.
- Added `create_extruded_rectangle`: validated width, depth and height inputs produce a stored XY sketch with four points/four connected lines and a new-body blind extrusion. It enters the same real viewport preview and explicit Apply/Discard path as `set_parameter`; the two stored features commit together in one document history transaction. The assistant prompt requires asking for missing dimensions. Web typecheck passed; `/dev/` plan page spec passed (6/6); app restart and push pending.
- Added `create_extruded_circle`: validated diameter and height create a circle sketch centred on XY and a one-sided new-body extrusion. It uses the same preview and explicit Apply/Discard confirmation, and the sketch plus extrusion commit together in one undoable transaction. The prompt requires asking for missing dimensions. Web typecheck passed; `/dev/` plan page spec passed (6/6); app restarted and pushed to `main`.
- Added `cut_circular_hole`: inspect_model now reports visible body names and bounded point/circle sketch coordinates. The tool validates a named body, XY centre and diameter, creates a circle sketch, and adds an extrude through-all cut. It uses the same preview/Apply/Discard path; nothing commits until confirmation. Web typecheck and `/dev/` plan page spec passed (6/6); app restarted and pushed to `main`.
- Added `revolve_sketch_profile`: inspect_model reports sketch line IDs and endpoint coordinates; the tool validates one existing sketch, a profile made from its normal line IDs, an axis line within that profile, and a 1–360° angle. It creates a new-body Revolve feature through the same preview and confirmation path. Web typecheck and `/dev/` plan page spec passed (6/6); app restarted and pushed to `main`.

Added `create_extruded_polygon`: validates 3–32 sides, circumradius and height, creates a regular editable XY sketch and a blind new-body extrusion in one transaction. The assistant previews both features and waits for Apply or Discard; its prompt asks for missing values instead of guessing. Web typecheck passed; `/dev/` plan page spec passed (6/6). App restarted and pushed to `main` as `091095c`.

Audit findings: current project persistence, undo/redo, UI edit commands and AI bridge all assume native `ModelDocument` authority. `DocumentStore` holds native snapshots and Immer patches; dialogs preview native document candidates; sketch editing keeps local `SketchModel` history and writes to the document on Finish; project files/checksums persist the native document. AI gets a bounded feature summary and issues app-specific tool calls. `KernelOp` is a useful lower-level starting contract, but shape tokens are session-only and topology addresses are positional per operation. `occt-wasm` remains the initial backend; prior kernel/brepjs research and ADR-002 cover that choice. Full path map and migration conflicts are in `AI_CAD_CURRENT_STATE_AUDIT.md`.

This is a documentation/architecture audit only; IR implementation has not started. `git diff --check` passed; the app was restarted and `/dev/` responded successfully. No tests were run for this docs-only step.

Implemented the isolated plate-with-two-holes prototype in `packages/geometry-ir`. The editor's opt-in `IR` preview serializes the committed current document for a limited subset: solved sketches with line/circle/ellipse regions, one-sided blind new-body extrusions and cuts. Users can edit existing extrusion depths and constrained circle radii, then add one circular cut or one circular new body to the first visible body. The new profile is placed on that body's source native sketch plane, including supported reference/face planes, using a projected body-center and a depth based on measured bounds. Graph deltas add the profile extrusion, radius/depth parameters, and either a subtraction plus output update or a new output. Apply checks the source revision and graph shape, maps the IR frame back to the source sketch `PlaneRef`, and creates a native sketch plus cut/new-body extrusion in one undoable transaction. The new native circle radius remains constrained by a named parameter and re-serializes on reopen. This increment supports circular new profiles only; non-circular additions and arbitrary planes without a native source `PlaneRef` are refused. Existing sketch constraints and expressions still flatten during serialization. Full workspace typecheck and web production build pass; no automated tests were run. Browser access was unavailable, so live browser interaction remains unconfirmed. Next: promote rectangle and line-loop profiles, then support lower-level arbitrary frame inputs with an explicit editable reference-plane strategy and persist the IR/source map through save/open.

**Current phase:** first usable modeller. On `main`: feature list, dialogs and parameters, the assistant chat, the solver and the saving engine. Sketching in the app is live since 2026-12-16 11:07. Saving, opening and recovery are live since 2026-12-16 11:53. STL and STEP export is live since 12:23. **User priority (2026-12-16): ship usable features first; do not hold them back for polish.** Order: layout and constraints, P3-08, save and open (agent `a037e882fdd6a02b0`, resumed 11:13, must-fix items only). The plan page at /dev/ is merged (68afcd1) and reads `docs/PLAN.md`: update that file after every merge. The interface follows `docs/UI_LAYOUT.md` (user request, 2026-12-15).

## In flight (2026-12-17, 22:32)

**Working rules from the user, 2026-12-17 evening:** progress per token counts. Bigger missions, each owning a whole feature in one area; at most four agents on disjoint files; one merge and one full browser run per wave, focused specs per branch; one final report per agent, no interim reports; the board is updated once per wave. Queued next: a sleeker view (thinner edge lines, smaller origin marker and axis arrows, 1280 px before and after). It starts when a slot is free.

**Decision of the user, 2026-12-17:** yes to both open questions: (1) finish the joined-faces repair (provenance.ts, face-plane.ts), (2) additive new kinds in the stored format: Split, Delete part, Sweep, Loft, Helix, Thread, Import, and extrude up to a plane. Nobody uses the app yet and the user tests only when all features are done: features first, large joint merges, little polish.

**Decision of the user, 2026-12-23:** Qwen4 35B in 2-bit is the default local model, because it won the benchmark comparison. This replaces the next line.

**Decision of the user, 2026-12-17, late:** Gemma 4 E4B stays the default local model (already `DEFAULT_LOCAL_MODEL` in apps/web/src/assistant/domain/config.ts). Qwen 4B and 9B stay as choices in the picker.

**Decision of the user, 2026-12-17, evening:** yes to additive new kinds in the stored format for the remaining tools: move/rotate/scale, rib, draft, thicken, ellipse, spline, text, copying part edges into a sketch, DXF and SVG import, design variants, surface tools. Same rule as ADR-014: additions only, older projects still open. Next free slot: P8-00, one short contract mission that defines all of them, then fan out. The user also allowed the replay tests for the edit-*.sse fixtures in the three adapter tests of apps/server/test (additions only, fake keys, no network); P6-04 adds them.

P3-07b and P3-10 merged as 6b77e05 (16:39) and tried by hand. Nothing below is merged. If the session stops, resume each agent by id with SendMessage.

| Work | Branch and commit | Agent to resume | State |
|---|---|---|---|
| P7-01 Split, Delete part, extrude up to a plane, with buttons, on the new format | `p7-01-split-delete-plane` 62bb349 | `a1d0c80764d5051d2` | accepted, full e2e 487 passed, 2 failed on the removed refusal, fixed and passed alone; INT-42. Limit: a pattern of an extrude that ends on a face or plane is refused |
| P7-02 Sweep, Loft, Helix with dialogs and picking in the view; P7-01 and main 2645fe8 in it | `p7-02-sweep-loft-helix` 53b263d | `a400ecdfd2dfa51c5` idle | accepted; full e2e 500 passed, 8 failed (load, or old expectations; all pass alone since): needs a clean joint run. Follow-ups: a path along body edges (four layers, listed in its report), helix on a circular edge not tried in the browser |
| INT-42 joint merge: P7-02 with P7-01, P7-04, P3-12 combined, cross-feature spec green; then P7-03 | `int-42` e25f5c4 | `abeedd2b02bbc4268` | first full run going; threads (P7-03c) next, then the last full run, then main. To check: opening time against main, and what is shown when a split fails |
| P7-03 Thread, drawn by default, real on request; 30 degree flanks, bolt and nut mate with a 0.1 mm gap | `p7-03-thread` 3b49169 | `a1d0c80764d5051d2` idle | accepted, goes into INT-42. The clearance is not tested on a printer |
| REL-01 user guide in the app (15 pages, every tool covered by a test), third-party licences generated and tested | `rel-01-guide` 5206ab1 | `ab773bb947cbef7dd` idle | accepted, not merged. Open: the app's own licence is the user's choice; the LGPL library cannot yet be replaced at run time (ADR-007) |
| UI-02 sleeker view (thinner lines, smaller origin and arrows) and a command toolbar that fits 1280 px | `ui-02-sleek-view` from main | `abfaa4dd5aa2d09b2` | running |
| P7-04 Import STEP, STL, 3MF: blob store (database version 2), worker, step, menu and drop | `p7-04-import` 3335c04 | `a3ac34a53ba96223e` idle | accepted, full e2e 484 passed, 1 failed (modelling.spec:183, passes alone, see P3-12). Merges after P7-02 and P7-03. Limits: 100,000 triangles and 50 MB a file; cancel works between phases; 3MF and Replace file only in lower tests |
| P3-12 an edit made while the project opens is no longer lost (proven fault), rounded rectangle, automatic relations | `p3-12-sketch-helpers` ff19b8d | `abcadffbcc940d561` idle | accepted, full e2e 500 passed, 1 failed (old expectation, changed); goes in with INT-42 |
| P7-05 Shell on joined parts, checks for 3D printing, GLB and OBJ export | `p7-05-print-checks` 2023170 | `a09c9c0c313779a6a` idle | accepted, focused specs passed, full e2e open: INT-43. Limits: OCCT cannot shell with an open face at an inside corner or next to a blend (said in words); wall thickness is sampled by rays; GLB without colours |
| P7-06 sweep along the edges of a part (open or closed chain, tangent chain), helix on a circular edge | `p7-06-edge-path` a482c03 | `aab4ec02cfed56508` idle | accepted, not merged. Browser: edge bead, helix spring, all focused specs green; full e2e not run. Limits: a profile off the path is refused in words; no plane through an edge end yet |
| P6-04 assistant: result line, request check, sizes by number, model comparison | `p6-04-ai-reliable` 313b69b | `a9e5418d8c41f41b6` | trials done: Qwen3.5-9B fewest silent errors, 4B fastest; a choice for the user. Replay tests still to be added (approved by the user). To check: 9B gives no answer on 6 of 15 read cases. Stale assistant prompt (config.ts 26-29: says no fillet tool, sample only) to fix |

P3-03c merged as 6042447 (02:36), tried by hand: unsized 60 x 45 plate, R8 to R12, dragged label, save and reload. Follow-ups: a dragged point-to-line size shows a slanted leader; `sketchesOnly` is unused; comment of `sizesAreNew` is narrower than the code; the Extrude dialog does not move the view clear of the part; no hint in the Result view that Input picks more faces; overlapping holes in one batch untested; countersink sizes have one source. Full runs of several agents at once overload the machine (load 24) and cause timeouts.

dialog-view-cancel.spec.ts fails now and then in full runs, never alone: openApp probably opens the dialog before the sample part is loaded (INT-35 checks the trace). Fix the test's wait in the next mission of `a803a81febc3e8a81`.

P5-01c merged as 85e2667, tried by hand: angle 45 about a picked edge of a combined plate, OK, save, reload. The trace of the dialog-view-cancel failure was lost, so its cause is not proven.

INT-41 merged sketch patterns, the drag solve and the repaired joined faces as 19306a4 (15:08, full e2e on that commit 496 passed, 0 failed). Tried by hand: both older joined files open with every row Built; a row of five, 12 to 14 mm, dragged. Limits: a rounded square with an offset copy refuses a 4 mm drag; a sketch on a joined face that a later cut divides, and an older fillet on an edge that a join lengthens, are refused in words; Shell fails on joined bodies (follow-up).

INT-40 merged extrude up to a face, tool search, Offset and Mirror as 60c50f7 (13:17, full e2e 483 passed, 0 failed). Full runs need `caffeinate -i`: the Mac slept during the first one (14 false failures).

INT-39 merged the save and freeze fixes as cc89788 (09:32, full e2e 422 passed, 0 failed, 1 skipped), with the older joined part as a permanent spec.

The face merge was reverted on main as 8884878 (08:42): it broke an older file with a sketch on each of two joined blocks. From now on no merge lands before its older-file checks are done, with the state of every row read (`data-status`), not its text. Permanent spec wanted: that file, opened, all 14 rows Built, 35807.92 mm3.

INT-38 merged visible Measure, joined flat faces and the plane dialog as 037ccdb (08:26, full e2e 417 passed, 0 failed, 1 skipped). Tried by hand: Measure with M from the Assistant tab, join without an outline, undo. Merged with the older-file checks on joined faces still open; INT-39 does them first.

INT-36 merged 3MF, measure and combine reopening as a842d61 (full e2e 409 passed, 0 failed); tried by hand. 3MF not yet opened in a slicer.

At most two full browser runs at a time: three or more bring the load above 20 and cause timeouts.

Next for a free slot: review of P3-02, then R5 (booleans, measure, 3MF). Integrators: a symlinked node_modules resolves @cad/* to main and makes the results invalid; run npm ci in the worktree. Follow-ups of P2-03b: edits allowed under the "Save anyway?" question, cost of isDirty on large parts.

## Mission board

Status: ready, running, review, merged, blocked. Each research mission writes to its own file in `docs/RESEARCH/notes/`.

### Wave 0: bootstrap (one agent, then launch Wave 1)

| ID | Mission | Agent | Depends on | Status |
|---|---|---|---|---|
| P0-00 | Run `git init` if needed, add `.gitignore` (including `.claude/worktrees/` and `node_modules/`), make the first commit. Worktrees need it. | `integrator` | - | merged |

### Wave 1: research and app shell (4 at a time, in this order)

| ID | Mission | Agent | Depends on | Status |
|---|---|---|---|---|
| P0-S1 | Runnable app shell and workspace, so there is always a local build | `frontend-engineer` | P0-00 | merged |
| P0-01 | OCCT bindings: occt-wasm, OpenCascade.js, direct compile, others (4.1) | `researcher` | P0-00 | done |
| P0-03 | brepjs special investigation (4.1) | `researcher` | P0-00 | done |
| P0-05 | Sketch solvers: SolveSpace, planegcs, others, custom (4.2) | `researcher` | P0-00 | done |
| P0-08 | Parametric architecture and topological naming (4.3) | `researcher` | P0-00 | done |
| P0-10 | Viewport rendering, picking and selection (4.5) | `researcher` | P0-00 | merged |
| P0-11 | LLM provider abstraction, llama.cpp and local models (4.6, 4.7) | `researcher` | P0-00 | done |
| P0-11b | Benchmark local models: Gemma 4 E4B, Qwen3.5 9B, Qwen3.5 4B, in `~/models`. User approved the install and downloads on 2026-12-14. Must run with no other agent active | `ai-engineer` | idle machine | ready |
| P0-13 | Image-to-CAD feasibility (4.8) | `researcher` | P0-00 | done; real-photo accuracy not measured |
| P0-14 | Licence audit (4.9) | `researcher` | P0-01, 03, 05 | done; release duties in ADR-007 |

### Wave 2: synthesis and proofs of concept (launch each as its inputs arrive)

| ID | Mission | Agent | Depends on | Status |
|---|---|---|---|---|
| P0-20 | `GEOMETRY_KERNEL_COMPARISON.md` | `researcher` | P0-01, 03 | done, written by P0-01 |
| P0-21 | `SKETCH_SOLVER_COMPARISON.md` | `researcher` | P0-05 | done, written by P0-05 |
| P0-22 | `PARAMETRIC_ARCHITECTURE.md` | `researcher` | P0-08 | done, written by P0-08 |
| P0-23 | Kernel proof of concept, leading candidate (5.2 checklist) | `kernel-engineer` | P0-01, 03 | merged |
| P0-24 | Kernel proof of concept, runner-up (5.2 checklist) | `kernel-engineer` | P0-01, 03 | dropped: P0-01 ran replicad through the basic checks |
| P0-25 | Solver proof of concept, leading candidate | `solver-engineer` | P0-05 | merged f451135 (ADR-009) |
| P0-26 | Solver proof of concept, runner-up | `solver-engineer` | P0-05 | dropped: P0-05 already compared the custom solver |
| P0-27 | Headless parameter and regeneration prototype | `parametric-engineer` | P0-08 | merged |
| P0-28 | Selection prototype in Three.js | `frontend-engineer` | P0-10, 23 | merged, combined with P0-10 |
| P0-29 | Licence audit update for newly found dependencies | `researcher` | P0-20, 21 | covered by P0-14 |

### Wave 3: decision

| ID | Mission | Agent | Depends on | Status |
|---|---|---|---|---|
| P0-30 | `PERFORMANCE_BENCHMARKS.md`, run with no other agent active | `qa-engineer` | P0-23, 24 | blocked |
| P0-31 | `ARCHITECTURE.md`, `DECISIONS.md` and the Phase 1 mission board | Orchestrator | all above | running, provisional architecture written |

### First usable modeller (draw, constrain, extrude)

| ID | Mission | Agent | Depends on | Status |
|---|---|---|---|---|
| P3-01 | Sketch drawing layer and tools in the viewport | `frontend-engineer` | P0-10 | merged (27544f1) |
| P3-03 | Additive schema and solver support: point to line distance, distance between parallel lines, stored placement of dimension labels, point on curve, and origin references. The first two are everyday dimensions in Onshape; the tool refuses them in words today | `solver-engineer` | P2-01b | merged 44c12fa |
| P3-04 | Trim, extend, sketch fillet, offset (interfaces exist in `tools/planned.ts`) | `frontend-engineer` | P3-02 | running |
| P2-01a | Document engine connected to the real kernel worker and viewport, with a sample part and undo/redo | `parametric-engineer` | P0-27 | merged (a0db927), checked in the live app |
| P2-01b | Solver adapter: map planegcs results to the document contract, including diagnostics and mobility. Also give the contract a status for "checked as stored, not solved", or remove the interim solver. Enforce a hard time limit by restarting the solver worker: single calls can take 2 s. Pass the changed constraint ids so that suspects are useful | `solver-engineer` | P0-25, P2-01a | merged 57e4ba7 |
| P2-02 | Feature tree, feature dialogs, parameter table, undo and redo in the UI | `frontend-engineer` | P2-01a | merged b95bbf1 |
| P3-02 | Start, edit and finish a sketch in the app, as in `docs/UI_LAYOUT.md`: pick a plane or face, sketch tools in the top toolbar, real document host (ADR-008), solver, dimensions that resize, dragging, DOF colours, extrude the result | `frontend-engineer` | P2-01b, P2-05 mode contract, P3-05 | merged 6ebb5e0 |
| P2-03a | `packages/persistence`: local autosave, recovery, project files | `parametric-engineer` | P0-27 | merged ea6c55a |
| P2-03b | Save, open, recover and project files in the app | `frontend-engineer` | P2-03a | merged 0d9f243 |
| P2-03d | Export STL (with a quality choice) and STEP from the kernel, in the project menu | `kernel-engineer` | P2-03b | merged b9cdb8b |
| P6-03 | Assistant chat panel connected to the local backend, chat only | `ai-engineer` | P6-01 | merged 62592ca |
| P6-02 | CAD tools for the assistant. First: the modelling controller needs a per-document edit lock held until every started edit settles, including after `tool_unsettled` | `ai-engineer` | P2-01a, P6-01 | blocked |
| OPS-01 | Free test ports per run | `implementer` | - | merged b1f7ba5 |
| OPS-02 | Migrate saved settings instead of dropping them; privacy wording true with cloud models | `implementer` | - | merged b1f7ba5 |
| P2-03c | Take over a project held by a frozen tab: Web Locks `steal`, old token revoked, the old tab's unsaved edits kept as a recovery copy. Two-page Chromium test | `parametric-engineer` | P2-03a | ready |
| P2-02b | Feature panel visual pass: fillet and chamfer toolbar icons still look the same in the 250 and 400 px screenshots; parameter names truncated at 250 px and below; "Fade when solid" hardly fades; tooltips clipped at the window edge; icons over the Built badge while renaming; unrounded numbers; repeated red and grey messages; revolve axes to be described and highlighted. Tests: cover a kernel failure marking its feature Failed again, correct the chamfer volume comment in feature-picks.spec.ts (the chamfer follows the tangent chain), and test Cancel during a dialog preview | `frontend-engineer` | P2-02 | merged 1fa954a |
| P2-05 | Layout from the user's screenshots: top toolbar by mode, one features list with default geometry, parts below, dialog box in the viewport, plane names | `frontend-engineer` | P2-02 | merged 1fa954a |
| P3-05 | Dimension tool (D) and edit box on the label; Onshape-style toolbar, one button per shape with a method dropdown (user request, 2026-12-15) | `frontend-engineer` | P3-01 | merged 744e5aa |
| P3-06 | Constraint tools in the sketch toolbar, as in Onshape: coincident, parallel, perpendicular, tangent, equal, horizontal, vertical, midpoint, symmetric, concentric, fix | `frontend-engineer` | P3-02, P3-05 | merged 744e5aa |
| P3-07 | Sketch on a flat face of the solid, and have it follow that face when the part changes. The document refuses face planes today (`planeFrame` in regen/features.ts) | `parametric-engineer` | P3-02 | building |
| P2-04 | Warn when a cut no longer touches the body; today the hole vanishes and the status still says all features are built | `kernel-engineer` | P2-01b | blocked |
| OPS-03 | Solver test "300-line chain" fails when the machine is busy (1452 ms against 1000). Measure it in a way that load does not break. Delete the stray `packages/document/tests/units-and-names.test.ts-e` | `solver-engineer` | a free slot | ready |
| P6-04 | Chat follow-ups: "Earlier messages were sent to X" also shows when they were included but nothing was sent yet; keep the conversation and draft across a reload; test with real cloud keys once the user adds them | `ai-engineer` | a free slot | ready |
| QA-01 | End-to-end: sketch, constrain, extrude, cut, fillet, change a parameter, save, reopen | `qa-engineer` | P2-02, P3-02 | blocked |
| P6-01 | `packages/ai` types and `apps/server` with llama.cpp, Anthropic and OpenAI adapters | `ai-engineer` | - | merged (c2e0b66) |
| REL-01 | Licence duties from ADR-007 | `implementer` | before release | blocked |

## Completed missions

None yet.

## Blockers and open questions

- Lesson from 2026-12-16: 223 browser tests passed while the toolbar was one "…" button in the app. Every interface mission needs a test in the real app that the visible buttons are on screen, and the orchestrator tries each merge by hand.
- Tidy up in P2-02: the app logs "State loaded from storage couldn't be migrated" for old saved UI settings, and the sketch "Not kept" notice mentions the schema. Reword it for users.
- Known kernel limit: a shell fails when a fillet touches an edge of the face being opened. Other faces work. Not caused by our adapter or face references.
- Known limit: dragging in a 300-entity loosely constrained sketch takes about 104 ms a frame (100 entities: 5 ms).
- Sketch polish to do: the typed-size box shows a dash instead of the live value, and the snap label overlaps it.
- Solved: "Multiple instances of Three.js" in a worktree came from a stale `node_modules` there. Node then finds packages in the main checkout. See the worktree rule in `AGENT_WORKFLOW.md`.
- For the user: whether to create a private GitHub repository, and the app's own licence.
