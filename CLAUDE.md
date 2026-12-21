# AI-native parametric CAD

Specification: `ai_native_parametric_cad_spec.md`. Working method: `docs/AGENT_WORKFLOW.md`. Current state: `docs/PROGRESS.md`. Plan: `docs/PLAN.md`. Architecture direction: `docs/architecture/AI_CAD_INSTRUCTION_SYSTEM.md`.

## How we work

- One session does the work, start to finish, in this chat. **No sub-agents.** Do not use the Agent tool, do not spawn worktree agents, and do not delegate reading, testing or merging.
- Work in small steps: read the code you need, make the change, run the checks for that change, then commit.
- Commit to `main` locally when a step is verified. Pushing to GitHub is authorised for this repo; push after a full verification pass, not after every commit.
- Keep `main` runnable at all times.
- After each finished feature, report in the chat in a few lines: what landed, what was checked, what is next. Always end with http://localhost:5173 and http://localhost:5173/dev/.
- Stop only for decisions that belong to the user: spending money, dropping a requirement, choosing the product name, or changing the stored file format in a way that is not already decided in `docs/DECISIONS.md`.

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
- Port 5173 belongs to the user's live app, and 5174 to the AI backend. Never bind or stop their servers. Start any other dev server on a free port.
- Stop only processes you started, by pid.
- Use the scratchpad for temporary files, not the repo.
