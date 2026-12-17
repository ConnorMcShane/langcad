# Agent workflow

How the orchestrator (Haiku) runs many Haiku agents at once without them colliding.

## The team

All agents run on Haiku. Several copies of one role can run at the same time.

| Agent | Use for | Runs in |
|---|---|---|
| `researcher` | Investigations, comparisons, small proofs of concept | Main checkout, own files only |
| `kernel-engineer` | OCCT, workers, tessellation, solid features, import/export | Worktree |
| `solver-engineer` | Sketch entities, constraints, degrees of freedom, diagnostics | Worktree |
| `parametric-engineer` | Document model, parameters, dependency graph, regeneration, undo, persistence | Worktree |
| `frontend-engineer` | React UI, Three.js viewport, selection, sketch interaction | Worktree |
| `ai-engineer` | LLM providers, streaming, CAD tools, assistant logic | Worktree |
| `vision-engineer` | Image, drawing and mesh to CAD | Worktree |
| `implementer` | Anything else: tooling, config, scripts, cross-cutting fixes | Worktree |
| `qa-engineer` | Integration, end-to-end, regression and benchmark suites | Worktree |
| `reviewer` | Independent check of a branch against its mission; changes nothing | Read-only |
| `integrator` | Merging finished branches and running the full suite | Main checkout, one at a time |

## The loop

1. **Find ready missions:** all dependencies merged, and no file overlap with a running mission.
2. **Launch them all in one message.** Separate messages serialise the start.
   With more than 4 ready, take those that unblock the most work first.
3. **Prepare while they run:** write the next missions. Do not redo work that an agent is doing.
4. **As each implementation reports:** launch a `reviewer` on its branch. Several reviewers can run at once.
5. **Approved branches** go to the `integrator`, batched if several are waiting. Rejected ones go back to the same agent with the findings (SendMessage), or to a fresh agent with the branch name.
6. **After a merge:** redeploy the local app, check it, and give the user the link. Update `docs/PROGRESS.md`, then launch what it unblocked.

You read reports, review findings, contracts and critical diffs. You do not need to read every line.

## How many at once

| Work | Concurrent agents |
|---|---|
| Everything, all agent types combined | 4 (the user's limit) |
| WASM compiles, full Playwright runs | 2 |
| Integrator | 1 |
| Performance benchmarks, local model inference | 1, with nothing else running |

The development machine has 8 cores and 16 GB of RAM. If it starts swapping or tests time out, lower the count. Benchmarks taken while other agents run are invalid.

If usage limits interrupt a wave, record the running missions in `docs/PROGRESS.md` and resume them later.

## The local app

The user always has a running copy at http://localhost:5173, served from the main checkout with `npm run dev`. Port 5173 is reserved for it. Agents use other ports and never stop that server.

After a merge that changes dependencies, the orchestrator restarts it. A 200 response is not enough, because the dev server also answers 200 when the app fails to load. Load the page in a browser and check for errors.

## Avoiding collisions

- **One owner per file.** Two running missions never list the same file.
- **Contracts before consumers.** Shared types are merged before anyone builds against them. Consumers test against fakes until the real implementation lands.
- **Register through folders, not shared lists.** Features, tools, commands and providers each live in their own file and are discovered or code-generated. A central list that every mission must edit causes conflicts.
- **Dependencies:** a mission adds packages only if its brief says so. The integrator regenerates the lockfile after conflicts.
- **Merge often.** Worktrees branch from the local HEAD at launch, so unmerged work is invisible to new agents.
- **Worktrees start without `node_modules`.** Run `npm ci --prefer-offline` first, and again after merging `main`, and use distinct ports for dev servers. A missing package does not fail: Node silently finds the main checkout's copy, which can load two versions of a library.

## Mission template

Subagents do not see the conversation. The brief must stand on its own.

```
MISSION <id>: <feature or component>
OBJECTIVE: <the outcome, and why it matters>
CONTEXT: <spec sections, docs, contracts and existing code to read first>
OWNS: <files or folders this mission may change>
DEPENDS ON: <merged missions>
ACCEPTANCE: <observable, testable criteria>
TESTS: <automated tests to add, and commands to run>
DELIVERABLES: <code, docs, report>
OUT OF SCOPE: <what neighbouring missions are handling>
REPORT: the format in CLAUDE.md
```

Size a mission so one agent can finish it in one sitting: one feature, one module or one question.

## When a mission fails

1. First failure: return the evidence to the same agent with a sharper diagnosis.
2. Second failure: split the mission, or launch two or three agents on different approaches and keep the best.
3. Still failing: treat it as a design problem. The orchestrator investigates, revises the contract or architecture, records it in `docs/DECISIONS.md`, and delegates again.

The orchestrator does not take over the coding at any step.

## Checking that agents use Haiku

`.claude/settings.json` forces it. To confirm from the transcripts:

```
grep -rhoE '"model":"claude-[^"]+"' ~/.claude/projects/*sketch-studio-3d*/*/subagents/ | sort | uniq -c
```

## Shared places

- The scratchpad is shared. Put the mission id in every log and probe file name, or two agents write into one file and the evidence is mixed.
- Edit only under your own worktree path. A stray edit in the main checkout reaches the user's live app.
- A new worktree may start from another branch. Check `git log -1` against `main`, and create a branch from `main` rather than resetting one that holds commits.
