# Progress

Maintained by the orchestrator. Update it after every launch, report and merge, so that a new session can resume from here.

**Current phase:** first usable modeller. On `main`: feature list, dialogs and parameters, the assistant chat, the solver and the saving engine. Sketching in the app is live since 2026-12-16 11:07. Saving, opening and recovery are live since 2026-12-16 11:53. STL and STEP export is live since 12:23. **User priority (2026-12-16): ship usable features first; do not hold them back for polish.** Order: layout and constraints, P3-08, save and open (agent `a037e882fdd6a02b0`, resumed 11:13, must-fix items only). The plan page at /dev/ is merged (68afcd1) and reads `docs/PLAN.md`: update that file after every merge. The interface follows `docs/UI_LAYOUT.md` (user request, 2026-12-15).

## In flight (2026-12-17, 13:14)

**Decision of the user, 2026-12-17:** yes to both open questions: (1) finish the joined-faces repair (provenance.ts, face-plane.ts), (2) additive new kinds in the stored format: Split, Delete part, Sweep, Loft, Helix, Thread, Import, and extrude up to a plane. Nobody uses the app yet and the user tests only when all features are done: features first, large joint merges, little polish.

P3-07b and P3-10 merged as 6b77e05 (16:39) and tried by hand. Nothing below is merged. If the session stops, resume each agent by id with SendMessage.

| Work | Branch and commit | Agent to resume | State |
|---|---|---|---|
| P3-04d sketch Mirror (Shift+M) with Offset | `p3-04d-sketch-mirror` ec8ce94 | `a435ce95411636355` | accepted; into INT-40 if its full run had not started, otherwise the next merge. A size that the sketch already fixes is refused in words. Full e2e was before the last fixes |
| P3-04f Pattern tool in sketches, on the planner 693d1b9 (rows and grids). Circular with equal chords: right angles, nothing redundant, but N ways to move instead of 0, probably one missing join per copy | `p3-04f-sketch-pattern-tool` | new `frontend-engineer` | running. `a435ce95411636355` is done, long context |
| INT-40: extrude up to a face c67e6bc, tool search 9e8691f, Mirror with Offset ec8ce94 | `int-40-merge` 0baea64 | integrator `abeedd2b02bbc4268` | running. First full run during the usage limit: 469 passed, 14 failed, 1.1 h (stall or real, being checked), to be repeated. The other agents start no full run until it is over |
| R6-00 research: `docs/RESEARCH/R6_SWEEP_LOFT_THREAD_IMPORT.md` on the branch. Sweep, loft, real threads and STEP import work with the pinned occt-wasm; no tangent loft ends; an unsewn STL silently ignores cuts, sewing 100,000 triangles takes 10 s; 3MF import incomplete | `r6-00-research` 9e70207 | done | merges with R6-01 |
| R6-01 sweep, loft, helix, thread bodies in packages/kernel only, additive operations approved | `r6-01-kernel-sweep-loft-thread` | new `kernel-engineer` | running. The document features need new kinds in the stored format: approved |
| UI-01 tool search (Alt+C, button in the top bar), axis message under Axis, blocked rows name and select their cause | `ui-01-tool-search` 9e8691f | `adecb30dcb81cda84` idle | accepted, full e2e 433 passed, 0 failed; INT-40. Alt+C not tried on a real Mac keyboard |
| P5-02c repair. Cause proven with the real kernel: `trackShape` in packages/document/src/provenance/provenance.ts does not carry the aliases of an input face on to the output, so the second name of a merged face is lost at the next operation; `resolveFaceForSketch` (regen/face-plane.ts) has the same gap | `p5-02c-unify-faces` 59009df, uncommitted and not compiling | `a1e578a95935c4054` idle | APPROVED by the user, waits for a slot. Earlier the permission check denied the edit of provenance.ts (helper byCentroid, resolveRef) and face-plane.ts.  Then: matrix tests, edges, the older file, full e2e |
| P5-04 split a solid by a plane or face, then delete part | `p5-04-split`, no commit | `a1e578a95935c4054` idle | APPROVED by the user, waits for a slot. Earlier the permission check denied the edit that adds a new feature kind to the stored format (packages/document/src/schema).  Design: `{kind:'split', target, plane: PlaneRef, keep: 'both' or 'one', flip?}`, made from two intersections, no kernel change |
| P4-05 extrude up to a flat face, extra distance beyond or short of it | `p4-05-extrude-to-face` c67e6bc | `a803a81febc3e8a81` | accepted, full e2e 422 passed, 0 failed; INT-40 together with sketch Mirror. A plane as target needs an additive extent `{kind:'toPlane', plane, offset?}` in the stored format: approved |
| P3-11 drag solve, mirror line held during a drag | `p3-11-drag-solve` 2d3a041 (contains ec8ce94) | `a803a81febc3e8a81` idle | accepted; full e2e open, comes with INT-41. Known limit: a rounded square with an offset copy refuses a 4 mm drag (solver accepts temporary pins unchecked) |
| P7-00 stored format for Split, Delete part, extrude up to a plane, Sweep, Loft, Helix, Thread, Import: types, validation, graph, stubs | `p7-00-format` from 0baea64 | new `parametric-engineer` | running. Then one agent per feature |
| P6-02a the assistant reads the part: overview, feature, sketch, selection, measure; off for cloud models until the user agrees | `p6-02a-ai-reads-part` dfd698f | `a164cec31afde5998` idle | partial: 1196 web unit tests and 50 focused browser tests passed. Missing: full e2e, and five questions with the real Gemma model (too little memory while other runs go; run it when the machine is calm, before calling it live) |

P3-03c merged as 6042447 (02:36), tried by hand: unsized 60 x 45 plate, R8 to R12, dragged label, save and reload. Follow-ups: a dragged point-to-line size shows a slanted leader; `sketchesOnly` is unused; comment of `sizesAreNew` is narrower than the code; the Extrude dialog does not move the view clear of the part; no hint in the Result view that Input picks more faces; overlapping holes in one batch untested; countersink sizes have one source. Full runs of several agents at once overload the machine (load 24) and cause timeouts.

dialog-view-cancel.spec.ts fails now and then in full runs, never alone: openApp probably opens the dialog before the sample part is loaded (INT-35 checks the trace). Fix the test's wait in the next mission of `a803a81febc3e8a81`.

P5-01c merged as 85e2667, tried by hand: angle 45 about a picked edge of a combined plate, OK, save, reload. The trace of the dialog-view-cancel failure was lost, so its cause is not proven.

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
