# AI-native parametric CAD

Specification: `docs/notes/ai_native_parametric_cad_spec.md`. Working method: `docs/notes/AGENT_WORKFLOW.md`. Current state: `docs/notes/PROGRESS.md`. Benchmark of models: `docs/BENCHMARK.md`. Plan: `docs/notes/PLAN.md`. Architecture: `docs/ARCHITECTURE.md` and ADR-019 in `docs/DECISIONS.md`. The CAD language: `docs/CAD_LANGUAGE.md`.

## How we work

One session, one chat, no sub-agents. The user drives with a loop:

1. **Suggest.** Read `docs/notes/PLAN.md`, then suggest the next item with a reason and its size. Stop and wait.
2. **Go.** When the user says "go", implement the item. Run the checks for the change (typecheck, web tests, build, a focused browser spec when the change is visible). Commit locally.
3. **Update the plan.** Change the item's status in `docs/notes/PLAN.md`, and add a History row. Record deviations, issues and new decisions in the Decisions table at the top (see below).
4. **Push to main.** Before a normal push, run the browser specs the change can affect. Run the full browser suite (`caffeinate -i npx playwright test --workers=1`) before a release (decided 2026-12-24). Push only when unit tests, typecheck, the build and those specs pass.
5. **Restart the app.** Always kill the process on port 5173 and restart it from the main checkout, without asking. When the change reaches the AI backend (the engine, the language or the guide), restart port 5174 too, also without asking (decided 2026-12-24). Check that the page loads.
6. **Suggest next.** Report in a few lines: what landed, which checks ran with their results, the link to the app, and the next suggested item. Then wait for "go".

**Autonomous mode.** When the user asks for autonomous mode, repeat steps 2 to 6 without waiting, picking the next item from the plan yourself, until the plan is done or a Decision needs the user. Stop and wait at any Decision. Keep the loop alive between turns with ScheduleWakeup. If credits run out, the session stops; the user restarts it.

**Top of /dev/.** The Decisions table is shown at the top of http://localhost:5173/dev/. Use it for every major deviation from the plan, issue and decision that needs the user. Use the ID prefix `D` for a decision, `I` for an issue and `X` for a deviation. Remove a row once it is resolved. The user can answer on that page: read `.local/plan-answers.jsonl` in the main checkout at the start of each step, act on new lines, and tell the user what you did with them. Downloads, deletions and anything else that needs a clear yes are still asked in the chat.

## Priorities

- The user wants features finished before testing them. Merge and verify in batches, not after every small change.
- **The model is a program** in the CAD language (ADR-019). The text is the only source; the feature history is compiled from it. The assistant writes and edits that text. Do not add shape-specific AI tools.

## Engineering rules

- CAD geometry logic stays out of React components. Provider-specific AI logic stays out of the CAD domain.
- Expensive geometry runs in Web Workers, never on the main thread.
- AI and UI change the same program text. A new feature kind needs its entry in `packages/language/src/lang` (catalogue, compiler, writer) and a round-trip test, or it is saved as `raw(...)`. After a change to the language, run `npm run cad -- --skill > docs/CAD_LANGUAGE.md`.
- Never persist triangle indices or transient kernel IDs as topology references.
- The product name comes from one central config value.
- Write tests for what you build, run them, and fix failures. Never weaken, skip or delete a test to get a pass.
- Do not add a dependency with a copyleft or unclear licence, or change the architecture without recording it in `docs/DECISIONS.md`.

## Machine rules

- **Never run `brew install`, `upgrade`, `reinstall` or `cleanup`.** On macOS 14 Homebrew rebuilds shared libraries from source, and on 2026-12-14 this broke Node. Use project npm packages or official release downloads, and ask first.
- Port 5173 is the app. The loop always restarts it (step 5 above), without asking. Port 5174 is the AI backend: restart it whenever its code changed, without asking.
- Stop only processes you started, or the process on 5173 during a restart, by pid.
- Use the scratchpad for temporary files, not the repo.
