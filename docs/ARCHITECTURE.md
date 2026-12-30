# Architecture

Reasons for each choice are in `DECISIONS.md`.

**The model is a program (ADR-019).** The text in the CAD language is the only source of a model. The compiler turns it into the feature history, which everything below it uses. The language is described in [CAD_LANGUAGE.md](CAD_LANGUAGE.md), written by `npm run cad -- --skill`.

## Packages

| Package | Contains | May depend on |
|---|---|---|
| `packages/config` | Product name and storage keys | nothing |
| `packages/language` | The CAD language by itself: parser, compiler, the writer that turns an edit back into text, the guide for language models (`src/lang`), the steps a program compiles into (`src/schema`), sizes and expressions, the parts library, outlines, the dependency graph | nothing |
| `packages/document` | The model around a program: rebuilding its steps, undo, editing, parameters, topology references, persistence format. Owns the `GeometryKernel` and `SketchSolver` interfaces it calls, and passes the language on to its users | `language` |
| `packages/persistence` | Local projects in IndexedDB: saving, autosave, emergency journal, recovery copies, writer lock, project files (ADR-011) | `config`, `document`, `language` |
| `packages/solver` | planegcs behind a sketch solver API, with its worker | `config` |
| `packages/kernel` | occt-wasm behind a geometry API, with its worker | `config` |
| `packages/engine` | The engine without an interface: adapters to the kernel and the solver, building a program, its report with errors, sizes and printing checks, pictures, files for printing and other CAD programs (`src/files`), the workbench a language model uses, and the `npm run cad` command with the same front door for programs (`src/cad.ts`) | `language`, `document`, `solver`, `kernel`, `ai` |
| `packages/ai` | Provider-neutral AI types, CAD tool schemas, assistant loop | nothing |
| `apps/server` | Local backend on 127.0.0.1: provider adapters, API keys, and the relay that lets Claude Code work on the open part (ADR-021) | `config`, `ai`, and `engine` for the tool list and the guide |
| `apps/web` | React UI, Three.js viewport, and the wiring between packages | all except `server` |

A test keeps these borders: `packages/language/tests/borders.test.ts`.

`language`, `document`, `solver`, `kernel` and `ai` are headless: no React, Three.js or DOM. Third-party types do not appear in any public API.

`solver` and `kernel` do not import `document`. They use structurally compatible types, and `packages/engine` holds the thin mapping.

## How a change flows

1. A tool changes the feature history, or the Program pane or the assistant hands over an edited text. Both are one undo step.
2. After a tool, only the statements that changed are written again in the text. After a text edit, the text is compiled. A text with errors changes nothing.
3. Regeneration evaluates parameters, solves affected sketches in the solver worker, and runs affected features in the kernel worker. Unchanged results come from the cache, which holds about three versions of the whole design.
   For the assistant and the command line the build is then checked. What was measured on a part, or between two parts, is remembered while those parts stay the same (ADR-055). In the app this runs in a worker.
4. The viewport receives new display meshes for the changed bodies only.
5. If a feature fails, it is marked and its dependents are blocked. The last valid model stays visible.

## Conventions

- Lengths are stored in millimetres and angles in radians. The world is Z-up and right-handed.
- Sketch frames: Top is x=+X, y=+Y, n=+Z. Front is x=+X, y=+Z, n=-Y. Right is x=+Y, y=+Z, n=+X.
- Every dimension is stored as an expression, for example `{ expr: "2 * wall" }`.
- Faces and edges are referenced by provenance key plus a geometric fingerprint, and resolve to resolved, ambiguous or lost. Ambiguous and lost are shown to the user, never guessed.
- Triangle indices, positional kernel indices and kernel handles are never saved.
