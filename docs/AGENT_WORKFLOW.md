# Working method

**Updated:** 2026-12-21. This replaces the earlier sub-agent mission protocol. The project now runs as one sequential session in a single chat. Sub-agents, worktree agents, mission boards and the orchestrator guard hook have been removed.

## The loop

This is the same loop as `CLAUDE.md` ("How we work"). Suggest, go, update the plan, push, restart, suggest next.

1. **Suggest.** Read `docs/PLAN.md` and `docs/PROGRESS.md`. Suggest the next item with its size and reason. Wait for "go", unless autonomous mode is on.
2. **Implement.** Read only the code the item needs and make one change at a time. Run the checks that cover it:
   - `npm run typecheck`
   - `npm run test --workspace @cad/web` (or the package's own tests)
   - `npm run build --workspace @cad/web` when the web app changed
   - a focused Playwright spec when the change is visible: `caffeinate -i npx playwright test <spec> --workers=1`
   Commit locally with the trailer `Co-Authored-By: Claude Haiku 5.5 <noreply@anthropic.com>`.
3. **Update the plan.** Change the row's status in `docs/PLAN.md`, add a History row and refresh the Updated line. Put major deviations, issues and decisions in the Decisions table at the top, with the prefix `D`, `I` or `X`.
4. **Push.** Run the full browser suite (`caffeinate -i npx playwright test --workers=1`, about 25 minutes) before pushing. Push to `origin main` only when unit tests, typecheck and the build pass.
5. **Restart the app.** Restart the app on port 5173 from the main checkout, then check that http://localhost:5173 loads. Never stop the process on 5174.
6. **Suggest next.** Report briefly and wait for "go".

## Rules

- Keep `main` runnable. Do not commit a change that breaks typecheck, unit tests or the build.
- Do not start more than one long-running dev server. Use a free port other than 5173 and 5174.
- Stop only processes you started, by pid.
- Do not weaken, skip or delete a test to get a pass. If a test is wrong, say why in the commit message.
- A new storage version is not needed for additive changes (ADR-014). Record any change to the stored format in `docs/DECISIONS.md`.
- Shape-specific AI tools are not added. New AI modelling goes through the intermediate representation language.

## Reporting

After a finished batch, report in the chat in a few lines: what landed, which checks ran with their results, and what is next. Always end with http://localhost:5173 and http://localhost:5173/dev/.
