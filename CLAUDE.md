# AI-native parametric CAD

Specification: `ai_native_parametric_cad_spec.md`. Working method: `docs/AGENT_WORKFLOW.md`. Current state: `docs/PROGRESS.md`. Plan: `docs/PLAN.md`. Architecture direction: `docs/architecture/AI_CAD_INSTRUCTION_SYSTEM.md`.

## How we work

One session, one chat, no sub-agents. The user drives with a loop:

1. **Suggest.** Read `docs/PLAN.md`, then suggest the next item with a reason and its size. Stop and wait.
2. **Go.** When the user says "go", implement the item. Run the checks for the change (typecheck, web tests, build, a focused browser spec when the change is visible). Commit locally.
3. **Update the plan.** Change the item's status in `docs/PLAN.md`, and add a History row. Record deviations, issues and new decisions in the Decisions table at the top (see below).
4. **Push to main.** Run the full browser suite (`caffeinate -i npx playwright test --workers=1`) before a push. Push only when unit tests, typecheck and the build pass.
5. **Restart the app.** Restart the user's app on http://localhost:5173 from the main checkout. The loop may stop the process on 5173 that it started or the previous app, but never port 5174 (the AI backend). Check that the page loads.
6. **Suggest next.** Report in a few lines: what landed, which checks ran with their results, the link to the app, and the next suggested item. Then wait for "go".

**Autonomous mode.** When the user asks for autonomous mode, repeat steps 2 to 6 without waiting, picking the next item from the plan yourself, until the plan is done or a Decision needs the user. Stop and wait at any Decision. Keep the loop alive between turns with ScheduleWakeup. If credits run out, the session stops; the user restarts it.

**Top of /dev/.** The Decisions table is shown at the top of http://localhost:5173/dev/. Use it for every major deviation from the plan, issue and decision that needs the user. Use the ID prefix `D` for a decision, `I` for an issue and `X` for a deviation. Remove a row once it is resolved.

## Priorities

- The user wants features finished before testing them. Merge and verify in batches, not after every small change.
- The AI assistant is being rebuilt around the **intermediate representation language** (`docs/architecture/AI_CAD_INSTRUCTION_SYSTEM.md`, `docs/architecture/CAD_GEOMETRY_IR_V1_DRAFT.md`). Do not add new shape-specific AI tools. The per-feature assistant tools are deprecated (see `docs/DECISIONS.md`) and are removed only after the IR covers them.

## Engineering rules

- CAD geometry logic stays out of React components. Provider-specific AI logic stays out of the CAD domain.
- Expensive geometry runs in Web Workers, never on the main thread.
- AI and UI modify the model through the same modelling API. The target is one canonical IR: every manual edit and AI edit becomes an IR edit.
- Never persist triangle indices or transient kernel IDs as topology references.
- The product name comes from one central config value.
- Write tests for what you build, run them, and fix failures. Never weaken, skip or delete a test to get a pass.
- Do not add a dependency with a copyleft or unclear licence, or change the architecture without recording it in `docs/DECISIONS.md`.

## Machine rules

- **Never run `brew install`, `upgrade`, `reinstall` or `cleanup`.** On macOS 14 Homebrew rebuilds shared libraries from source, and on 2026-12-14 this broke Node. Use project npm packages or official release downloads, and ask first.
- Port 5173 is the user's app. The loop may restart it (step 5 above), but only by stopping the process listening on 5173 and starting a new one from the main checkout. Port 5174 is the AI backend: never stop it.
- Stop only processes you started, or the process on 5173 during a restart, by pid.
- Use the scratchpad for temporary files, not the repo.
