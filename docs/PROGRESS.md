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
- Every model gets the same short guide, about 3,700 tokens, with a tool for the details (2026-12-24).

The state before the rebuild is the git tag `pre-language-rebuild`.
- A shell fails when a fillet touches an edge of the face that is opened. Other faces work. Shell on a loft through three or more smooth sections is left to OCCT, which may refuse it.
- Dragging in a loosely constrained sketch of 300 shapes takes about 104 ms a frame.

Notes from before the rebuild are in the git history: `git show research-experiments:docs/PROGRESS.md`.
