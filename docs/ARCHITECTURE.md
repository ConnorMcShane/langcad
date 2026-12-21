# Architecture

**Status:** provisional until the Phase 0 proofs of concept pass (P0-10, P0-23, P0-25, P0-27). Reasons for each choice are in `DECISIONS.md`.

**AI CAD target direction:** the canonical, persistent model is a bidirectional application-independent parametric geometry operation graph. The current native document becomes derived runtime representation/cache. See the [reviewed design](architecture/AI_CAD_INSTRUCTION_SYSTEM.md), [v1 contract draft](architecture/CAD_GEOMETRY_IR_V1_DRAFT.md) and [current-state audit](architecture/AI_CAD_CURRENT_STATE_AUDIT.md). This target is not implemented; package descriptions below document today's architecture.

## Packages

| Package | Contains | May depend on |
|---|---|---|
| `packages/config` | Product name and storage keys | nothing |
| `packages/document` | Schema, parameters, expressions, dependency graph, regeneration, undo, topology references, persistence format. Owns the `GeometryKernel` and `SketchSolver` interfaces it calls | `config` |
| `packages/persistence` | Local projects in IndexedDB: saving, autosave, emergency journal, recovery copies, writer lock, project files (ADR-011) | `config`, `document` |
| `packages/solver` | planegcs behind a sketch solver API, with its worker | nothing |
| `packages/kernel` | occt-wasm behind a geometry API, with its worker | nothing |
| `packages/ai` | Provider-neutral AI types, CAD tool schemas, assistant loop | `document` |
| `apps/server` | Local backend on 127.0.0.1: provider adapters and API keys | `ai` |
| `apps/web` | React UI, Three.js viewport, and the wiring between packages | all except `server` |

`document`, `solver`, `kernel` and `ai` are headless: no React, Three.js or DOM. Third-party types do not appear in any public API.

`solver` and `kernel` do not import `document`. They use structurally compatible types, and `apps/web` holds the thin mapping.

## How a change flows

1. The UI or the AI assistant submits one transaction to the document.
2. The document records it as one undo step and marks the affected features.
3. Regeneration evaluates parameters, solves affected sketches in the solver worker, and runs affected features in the kernel worker. Unchanged results come from the cache.
4. The viewport receives new display meshes for the changed bodies only.
5. If a feature fails, it is marked and its dependents are blocked. The last valid model stays visible.

## Conventions

- Lengths are stored in millimetres and angles in radians. The world is Z-up and right-handed.
- Sketch frames: Top is x=+X, y=+Y, n=+Z. Front is x=+X, y=+Z, n=-Y. Right is x=+Y, y=+Z, n=+X.
- Every dimension is stored as an expression, for example `{ expr: "2 * wall" }`.
- Faces and edges are referenced by provenance key plus a geometric fingerprint, and resolve to resolved, ambiguous or lost. Ambiguous and lost are shown to the user, never guessed.
- Triangle indices, positional kernel indices and kernel handles are never saved.
