# Progress

Maintained by the orchestrator. Update it after every launch, report and merge, so that a new session can resume from here.

**Current phase:** 0, research and architecture validation. Nothing has been started.

## Mission board

Status: ready, running, review, merged, blocked. Each research mission writes to its own file in `docs/RESEARCH/notes/`.

### Wave 0: bootstrap (one agent, then launch Wave 1)

| ID | Mission | Agent | Depends on | Status |
|---|---|---|---|---|
| P0-00 | Run `git init` if needed, add `.gitignore` (including `.claude/worktrees/` and `node_modules/`), make the first commit. Worktrees need it. | `integrator` | - | ready |

### Wave 1: research and app shell (4 at a time, in this order)

| ID | Mission | Agent | Depends on | Status |
|---|---|---|---|---|
| P0-S1 | Runnable app shell and workspace, so there is always a local build | `frontend-engineer` | P0-00 | ready |
| P0-01 | OCCT bindings: occt-wasm, OpenCascade.js, direct compile, others (4.1) | `researcher` | P0-00 | ready |
| P0-03 | brepjs special investigation (4.1) | `researcher` | P0-00 | ready |
| P0-05 | Sketch solvers: SolveSpace, planegcs, others, custom (4.2) | `researcher` | P0-00 | ready |
| P0-08 | Parametric architecture and topological naming (4.3) | `researcher` | P0-00 | ready |
| P0-10 | Viewport rendering, picking and selection (4.5) | `researcher` | P0-00 | ready |
| P0-11 | LLM provider abstraction, llama.cpp and local models (4.6, 4.7) | `researcher` | P0-00 | ready |
| P0-13 | Image-to-CAD feasibility (4.8) | `researcher` | P0-00 | ready |
| P0-14 | Licence audit (4.9) | `researcher` | P0-01, 03, 05 | blocked |

### Wave 2: synthesis and proofs of concept (launch each as its inputs arrive)

| ID | Mission | Agent | Depends on | Status |
|---|---|---|---|---|
| P0-20 | `GEOMETRY_KERNEL_COMPARISON.md` | `researcher` | P0-01, 03 | blocked |
| P0-21 | `SKETCH_SOLVER_COMPARISON.md` | `researcher` | P0-05 | blocked |
| P0-22 | `PARAMETRIC_ARCHITECTURE.md` | `researcher` | P0-08 | blocked |
| P0-23 | Kernel proof of concept, leading candidate (5.2 checklist) | `kernel-engineer` | P0-01, 03 | blocked |
| P0-24 | Kernel proof of concept, runner-up (5.2 checklist) | `kernel-engineer` | P0-01, 03 | blocked |
| P0-25 | Solver proof of concept, leading candidate | `solver-engineer` | P0-05 | blocked |
| P0-26 | Solver proof of concept, runner-up | `solver-engineer` | P0-05 | blocked |
| P0-27 | Headless parameter and regeneration prototype | `parametric-engineer` | P0-08 | blocked |
| P0-28 | Selection prototype in Three.js | `frontend-engineer` | P0-10, 23 | blocked |
| P0-29 | Licence audit update for newly found dependencies | `researcher` | P0-20, 21 | blocked |

### Wave 3: decision

| ID | Mission | Agent | Depends on | Status |
|---|---|---|---|---|
| P0-30 | `PERFORMANCE_BENCHMARKS.md`, run with no other agent active | `qa-engineer` | P0-23, 24 | blocked |
| P0-31 | `ARCHITECTURE.md`, `DECISIONS.md` and the Phase 1 mission board | Orchestrator | all above | blocked |

## Completed missions

None yet.

## Blockers and open questions

None yet.
