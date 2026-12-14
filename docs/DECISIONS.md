# Architecture decisions

## ADR-001: planegcs is the sketch solver

**Date:** 2026-12-14. **Status:** accepted.

**Decision:** use `@salusoft89/planegcs` (the FreeCAD solver compiled to WASM), in a worker, behind our own `SketchSolver` interface.

**Why:** in our tests it solved a 100-line chain in 4.4 ms against 86 ms for a custom TypeScript solver, reported correct degrees of freedom, and named the redundant and conflicting constraints. Details are in `RESEARCH/SKETCH_SOLVER_COMPARISON.md`.

**Consequences:**
- It is LGPL. Ship it as a separate, replaceable WASM file with its licence text. The licence audit (P0-14) must confirm the obligations.
- Dragging needs driving pins where possible: 7 ms per frame against 58 ms with temporary constraints on a 100-line chain.
- Angles are in radians at the solver boundary.
- It still has to be proven in a browser worker under Vite.

**Rejected:** SolveSpace, because GPL-3.0 would apply to the whole distributed app. A custom solver remains the fallback.
