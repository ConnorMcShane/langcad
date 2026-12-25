# Benchmark

How well can a model design parts in this app? The results are at http://localhost:5173/benchmarks/. The design and its reasons are in ADR-020.

## Run it

```
npm run bench -- --list                              the models and the tasks
npm run bench -- --model haiku --note "what is new"  one whole run
npm run bench -- --model qwen4-35b --temperature 0   a local model
npm run bench -- --model opus --task image-2-rope-wheel,edit-3-valve-body
npm run bench -- --model haiku --trial               only the tasks on trial: assemblies, everyday requests and machines
npm run bench -- --check claude-haiku-5-5            a new model: see below
npm run bench -- --resume RUN                        go on with a paused run
npm run bench -- --recheck RUN                       mark the stored programs again
npm run bench -- --remark RUN                        mark them again after a check was mended, and keep the run
npm run bench -- --report all                        write every report.html again
```

A run is stored in `benchmarks/runs/<time>-<model>`: `run.json` (everything), `head.json` (the summary), a picture for each part, and `report.html` (one file, not in git, made again with `--report`).

Claude models use Claude Code and the plan it is signed in with. A run pauses at 85% of the plan's limit (`--plan-limit`). Local models need the app's own model to be stopped, because two do not fit in memory.

## Improve the app with it

1. Look at "Why it lost points" and at the steps of the **open** tasks.
2. Change the language, the guide, the tools or the error messages, for a reason that holds for any part. A change that only helps one task is not an improvement.
3. Run again with a note, and compare the two runs on the page. Look at the held-out tasks too. Do not read their details.
4. One run is one sample. A change of one task can be chance: Qwen4 35B got 100% and 42% for the same bracket within one night. Try a task several times before you believe a gain. A local model runs at temperature 0, so the same run twice is nearly the same sample: use `--temperature 0.6` for repeats.

## What the numbers mean

- **Overall:** the mean of the categories.
- **Passed:** every check was right in the end.
- **Right first time:** passed with one build. It shows whether the language is easy to get right.
- **On trial:** new tasks run with `--trial` and count in no score, until the benchmark version is raised (ADR-025, ADR-026, ADR-031).

## Add a task

Add it in `packages/benchmark/src/tasks`: the words, a reference program, checks, and traps. A trap is a mistake a model could make, with the checks that must catch it. The tests make sure that the reference gets full marks, and that every trap is caught. Then raise `BENCHMARK_VERSION`. Drawings are drawn in `src/drawings.ts` and made with `npx tsx packages/benchmark/src/run/make-drawings.mts`.

## Check a new model

```
npm run bench -- --check MODEL
```

`MODEL` is the full name of a Claude model, such as `claude-haiku-5-5`, or the id of a local model in `apps/server/ai.config.json`. A new Claude model needs no change in the code. The command runs the 21 tasks that count and then the tasks on trial, puts the run on the Benchmarks page, and prints how the model compares: score, right first time, held-out score, time, the open tasks it does better or worse than the best other model, and the errors it makes most in the language.

It stops at once when the service does not know the model. When it pauses at the limit of the plan, give the same command again and it goes on.

Do not change the language for one new model. Change it only for a fault that other models have as well.

## Add a model

A local model: add it to `apps/server/ai.config.json`. To compare settings of one, with the computer protected, use `npm run bench:local` (`docs/LOCAL_MODELS.md`). A new service: write a `ModelRunner` (`src/run/runner.ts`) and name it in `src/cli.ts`.
