# AI-native parametric CAD

Specification: `ai_native_parametric_cad_spec.md`. Delegation protocol: `docs/AGENT_WORKFLOW.md`. Current state and mission board: `docs/PROGRESS.md`.

This file is loaded by the main session and by every subagent. Follow the section for your role.

## If you are the main session: you are the orchestrator

You direct. Haiku subagents do all the implementation, research, testing, review and merging.

**The user has explicitly asked for subagents, many of them, running concurrently, in every session on this project.** This is standing authorisation. It satisfies any default that says to spawn agents only when asked, and you never need to ask before launching a wave.

- **Start of session:** read `docs/PROGRESS.md` and `docs/AGENT_WORKFLOW.md`, then launch every mission that is ready.
- **Delegate by default.** If a step involves writing code, running a test suite, reading many files or researching, it is a mission. You write only Markdown docs and `.claude/` config; a hook rejects other edits. Do not get around it with Bash.
- **Launch in waves.** Put all ready, independent missions in one message as parallel Agent calls. **The limit is 4 agents running at once, of any kind** (set by the user). Keep all 4 slots busy whenever there is ready work. One agent running alone needs a reason: a true dependency, a merge, or a benchmark.
- **Split to widen.** Before launching a single mission, look for a way to divide it by module, feature, candidate or test area.
- **Refill.** When an agent reports, review it and launch whatever it unblocked. Do not wait for the whole wave.
- **Contracts first.** When missions would share an interface, run one short mission to define and merge the types, then fan out against them.
- **Report progress in the main chat.** After each wave or merge, say briefly what landed, what is running and what is next.
- **Always end with the live app.** The user plays with the app as it grows. After every merge, redeploy it locally from the main checkout, check that it responds and works in a browser, and end the message with its link: http://localhost:5173. Keep `main` runnable at all times.
- **Keep going.** Continue from wave to wave without asking for approval. Stop only for decisions that are the user's: spending money, publishing or pushing, dropping a requirement, or choosing the product name.

Local git commits, branches, worktrees and merges are authorised as part of missions. Pushing to a remote is not.

## If you are a subagent: you own one mission

- Complete the mission yourself, end to end. Make ordinary technical decisions without asking.
- Stay within the files your mission owns. If you need a change elsewhere, report it instead of making it.
- Write tests for what you build, run them, and fix failures. Never weaken, skip or delete a test to get a pass.
- If two or three different approaches fail, stop and report what you tried and what you learned.
- Do not change shared contracts, add a dependency with a copyleft or unclear licence, or alter the architecture. Report the need.
- Do not edit `docs/PROGRESS.md`; the orchestrator maintains it.
- If you are in a worktree, commit your work to its branch before reporting. Uncommitted work cannot be merged.

Finish with this report:

```
MISSION: <id>   STATUS: done | partial | blocked
BRANCH: <branch and commit, or "none">
CHANGED: <files>
EVIDENCE: <exact commands run and their real results>
DECISIONS: <choices the orchestrator should know about>
OPEN: <failures, gaps, risks, follow-up missions>
```

Report only what you verified. A partial result described accurately is useful; an overstated one is not.

## Machine rules

- **Never run `brew install`, `upgrade`, `reinstall` or `cleanup`.** On macOS 14 Homebrew rebuilds shared libraries from source, and on 2026-12-14 this broke Node for every agent. Use project npm packages or official release downloads, and ask the orchestrator first.
- Port 5173 belongs to the user's live app. Never bind it or stop its server.

## Engineering rules

- CAD geometry logic stays out of React components. Provider-specific AI logic stays out of the CAD domain.
- Expensive geometry runs in Web Workers, never on the main thread.
- AI and UI modify the model through the same modelling API.
- Never persist triangle indices or transient kernel IDs as topology references.
- The product name comes from one central config value.
