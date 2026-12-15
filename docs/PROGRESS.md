# Progress

Maintained by the orchestrator. Update it after every launch, report and merge, so that a new session can resume from here.

**Current phase:** first usable modeller. `main` is at a0db927: the app builds a real parametric part. Sketch tools and AI backend are merged but not connected.

## In flight (2026-12-15, resumed 12:45)

Nothing below is merged. If the session stops, resume each agent by id with SendMessage.

| Work | Branch and commit | Agent to resume | State |
|---|---|---|---|
| P2-01b solver in the document | own worktree | `solver-engineer` | building: adapter, hard time limit, interim solver removed |
| P6-03 chat panel | `worktree-agent-aeeff89bddeebf032` 3f99e16 | reviewer `a1f982120f14de844` | short privacy re-check, then merge |
| P2-02 feature tree | `worktree-agent-afee2cd09f866e3ab` 9ea6703 | reviewer `a75d483c882729d38` | re-check of picking and restored tests, then merge; visual leftovers go to P2-02b |
| P2-03a saving | `worktree-agent-af3825a03bfdb7b9d`, was 9cc8716 | author `af3825a03bfdb7b9d`, then reviewer `abcb7e53259182c27` | reworking how copies are identified (ADR-011), with a randomised no-loss test |

Then: P3-02 once P2-01b is merged; P2-03b once saving is merged.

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
| P3-03 | Add point-on-curve and origin-reference constraints to the document schema, solver and sketch tools | `solver-engineer` | P0-25, P2-01a, P3-01 | blocked |
| P3-04 | Trim, extend, sketch fillet, offset (interfaces exist in `tools/planned.ts`) | `frontend-engineer` | P3-02 | blocked |
| P2-01a | Document engine connected to the real kernel worker and viewport, with a sample part and undo/redo | `parametric-engineer` | P0-27 | merged (a0db927), checked in the live app |
| P2-01b | Solver adapter: map planegcs results to the document contract, including diagnostics and mobility. Also give the contract a status for "checked as stored, not solved", or remove the interim solver. Enforce a hard time limit by restarting the solver worker: single calls can take 2 s. Pass the changed constraint ids so that suspects are useful | `solver-engineer` | P0-25, P2-01a | building |
| P2-02 | Feature tree, feature dialogs, parameter table, undo and redo in the UI | `frontend-engineer` | P2-01a | fixing review findings |
| P3-02 | Connect sketch mode to the document and solver: constraints, dimensions, dragging, DOF colours | `frontend-engineer` | P2-01b, P3-01 | blocked |
| P2-03a | `packages/persistence`: local autosave, recovery, project files | `parametric-engineer` | P0-27 | fixing review findings |
| P2-03b | Save, open and export in the app; STL and STEP from the kernel | `kernel-engineer` | P2-01a, P2-03a | blocked |
| P6-03 | Assistant chat panel connected to the local backend, chat only | `ai-engineer` | P6-01 | running |
| P6-02 | CAD tools for the assistant. First: the modelling controller needs a per-document edit lock held until every started edit settles, including after `tool_unsettled` | `ai-engineer` | P2-01a, P6-01 | blocked |
| OPS-01 | Let test servers pick free ports, so agents can run `npm run check` at the same time (5199, 5210 and 5220 are fixed today and have cost several reruns) | `implementer` | a free slot | ready |
| OPS-02 | The app logs "State loaded from storage couldn't be migrated" in e2e. Find which saved setting is dropped when its version changes, and migrate it instead | `frontend-engineer` | a free slot | ready |
| P2-03c | Take over a project held by a frozen tab: Web Locks `steal`, old token revoked, the old tab's unsaved edits kept as a recovery copy. Two-page Chromium test | `parametric-engineer` | P2-03a | blocked |
| P2-02b | Feature panel visual pass: fillet and chamfer toolbar icons still look the same in the 250 and 400 px screenshots; parameter names truncated at 250 px and below; "Fade when solid" hardly fades; tooltips clipped at the window edge; icons over the Built badge while renaming; unrounded numbers; repeated red and grey messages; revolve axes to be described and highlighted | `frontend-engineer` | P2-02 | blocked |
| QA-01 | End-to-end: sketch, constrain, extrude, cut, fillet, change a parameter, save, reopen | `qa-engineer` | P2-02, P3-02 | blocked |
| P6-01 | `packages/ai` types and `apps/server` with llama.cpp, Anthropic and OpenAI adapters | `ai-engineer` | - | merged (c2e0b66) |
| REL-01 | Licence duties from ADR-007 | `implementer` | before release | blocked |

## Completed missions

None yet.

## Blockers and open questions

- When P2-03a merges: add its row to `ARCHITECTURE.md`, export a project file extension from `packages/config`, and check spec section 12 against the accepted rule that autosaves are kept after an explicit save.
- Tidy up in P2-02: the app logs "State loaded from storage couldn't be migrated" for old saved UI settings, and the sketch "Not kept" notice mentions the schema. Reword it for users.
- Known kernel limit: a shell fails when a fillet touches an edge of the face being opened. Other faces work. Not caused by our adapter or face references.
- Known limit: dragging in a 300-entity loosely constrained sketch takes about 104 ms a frame (100 entities: 5 ms).
- Sketch polish to do: the typed-size box shows a dash instead of the live value, and the snap label overlaps it.
- Solved: "Multiple instances of Three.js" in a worktree came from a stale `node_modules` there. Node then finds packages in the main checkout. See the worktree rule in `AGENT_WORKFLOW.md`.
- For the user: whether to create a private GitHub repository, and the app's own licence.
