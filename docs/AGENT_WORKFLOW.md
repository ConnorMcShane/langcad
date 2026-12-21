# Working method

**Updated:** 2026-12-21. This replaces the earlier sub-agent mission protocol. The project now runs as one sequential session in a single chat. Sub-agents, worktree agents, mission boards and the orchestrator guard hook have been removed.

## The loop

1. Read `docs/PROGRESS.md` and `docs/PLAN.md` to find the next item. Read only the code the item needs.
2. Make one change at a time. Keep it inside the files it needs.
3. Run the checks that cover the change:
   - `npm run typecheck`
   - `npm run test --workspace @cad/web` (or the package's own tests)
   - `npm run build --workspace @cad/web` when the web app changed
   - a focused Playwright spec when the change is visible in the app: `caffeinate -i npx playwright test <spec> --workers=1`
4. Commit locally with a short message and this trailer:
   `Co-Authored-By: Claude Haiku 5.5 <noreply@anthropic.com>`
5. Update `docs/PLAN.md` when a row changes status, and `docs/PROGRESS.md` once per batch.
6. Run the full browser suite (`caffeinate -i npx playwright test --workers=1`, about 25 minutes) before a push. Do not run it after every commit.
7. Push to `origin main` after a clean full run.

## Rules

- Keep `main` runnable. Do not commit a change that breaks typecheck, unit tests or the build.
- Do not start more than one long-running dev server. Use a free port other than 5173 and 5174.
- Stop only processes you started, by pid.
- Do not weaken, skip or delete a test to get a pass. If a test is wrong, say why in the commit message.
- A new storage version is not needed for additive changes (ADR-014). Record any change to the stored format in `docs/DECISIONS.md`.
- Shape-specific AI tools are not added. New AI modelling goes through the intermediate representation language.

## Reporting

After a finished batch, report in the chat in a few lines: what landed, which checks ran with their results, and what is next. Always end with http://localhost:5173 and http://localhost:5173/dev/.
