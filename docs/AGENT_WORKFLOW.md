# Working method

`CLAUDE.md` holds the rules: the loop, autonomous mode, and what must never be done on this computer. This page says how to do each step well. When the two differ, `CLAUDE.md` is right.

One session, one chat, step by step. No sub-agents.

## While you work

- Read only the code the item needs. `docs/ARCHITECTURE.md` says where things are, and `docs/DECISIONS.md` why.
- Work in a branch or a worktree of its own when a test or a benchmark run is using the main checkout.
- Add a test for each new behaviour, and one for each fault you mend. When a test is wrong, say why in the commit message.

## Which checks, and when

| When | What to run |
|---|---|
| During work | the tests of the files you change: `npx vitest run --root packages/engine tests/moving.test.ts` |
| Before a push | `npm run typecheck`, all unit tests, the build, and the browser specs the change can affect: `npx playwright test moving-parts --workers=1` |
| Before a release | the full browser suite, and a benchmark run with Haiku and Opus |

Run suites that do not need each other at the same time. Do not run them beside a local AI model: memory is short.

## A change to the CAD language

1. The catalogue, the compiler and the writer in `packages/language/src/lang`, with a round-trip test. A new `LANGUAGE_VERSION` gets its line in `packages/language/CHANGELOG.md`.
2. A good error message for each way to get it wrong: what is wrong, then what to write instead.
3. `npm run -s cad -- --skill > docs/CAD_LANGUAGE.md`. The guide text for a model stays under 18,000 characters: cut words elsewhere to make room.
4. Raise `LANGUAGE_VERSION` when the words change.
5. Ask Haiku for something that needs it (`npm run bench -- --model haiku --trial`). Change the language only for a reason that holds for every model.

## Reporting

A few lines: what landed, which checks ran with their results, what is next. End with the links to the app, the benchmarks and the plan.
