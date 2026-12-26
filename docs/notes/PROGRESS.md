# Where things stand

The short way into this project for someone who starts on it, a person or an AI. What comes next is in `PLAN.md`, and why things are as they are is in `../DECISIONS.md`.

## The idea

The model is a program in the LangCAD language (ADR-019). That text is the only source: the app's list of steps is worked out from it, and every click in the app changes the text. Read `../CAD_LANGUAGE.md` first, then `../ARCHITECTURE.md`.

## Where to look

| Piece | Where |
|---|---|
| The language: parser, compiler, writer back to text, guide for models | `packages/language/src/lang` |
| Parts to buy, with their sizes | `packages/language/src/data/parts`, how to add one in `../PARTS_LIBRARY.md` |
| The geometry kernel and the sketch solver | `packages/kernel`, `packages/solver` |
| The open model: its text, its steps and undo; the format of a saved project | `packages/document/src/store/document-store.ts`, `src/persistence/envelope.ts` |
| Build, report, pictures, guide, drawings, files for printing, command line | `packages/engine` (examples in `examples/*.cad`) |
| Program pane | `apps/web/src/program` |
| The assistant's loop | `apps/web/src/assistant/store/conversation-store.ts` (`runTurn`, `deliver`), `assistant/cad` |
| Trial builds in their own workers | `buildDraft` in `apps/web/src/modelling/runtime.ts` |
| Benchmark of models: tasks and checks, and the stored runs | `packages/benchmark/src/tasks`, `benchmarks/runs` |
| Programs for the boards in the synth and the console | `builds` |

## Known limits

- None of the designs has been printed, soldered or wired yet.
- Cloud models with a key of your own are not tested with a real key. Claude through Claude Code is.
- After a reload, a face or edge is found by its name only. The measurements that help to find a renamed one last until the page is closed.
- A shell fails when a fillet touches an edge of the face that is opened. Other faces work.
- A cable stays where it is drawn when a joint moves, and does not find its own way round parts.
- Parts are not turned to their best side for printing in the exported files. The report says which side that is.
- Parts to buy have no weight.
- Dragging in a loosely constrained sketch of 300 shapes takes about 104 ms a frame.

The state before the model became a program is the git tag `research-experiments`: `git show research-experiments:docs/PROGRESS.md`.
