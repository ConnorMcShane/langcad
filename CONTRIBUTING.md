# Contributing to LangCAD

Bug reports, ideas, parts for the library and code are all welcome. The project is young and the language still changes, so for anything larger than a small fix, open an issue first.

## Report a fault

[Open an issue](https://github.com/ConnorMcShane/langcad/issues) with the program that shows it. A model is a text file, so a pasted program is usually all that is needed to see the same thing.

## Run it

You need [Node.js](https://nodejs.org) 22 or newer.

```sh
npm install
npm run dev                      # the app, on http://localhost:5173
npm run typecheck                # types
npx vitest run --root packages/language    # the unit tests of one package
npm run build
```

The browser tests need Chromium once: `npx playwright install chromium`. Then `npx playwright test mirror --workers=1` runs the ones with `mirror` in their file name. All of them take a while.

GitHub runs the types, the unit tests, the build and a short check of the built app on every pull request.

## Find your way

- [The architecture](docs/ARCHITECTURE.md) shows how a change flows from a click or a line of text to a solid.
- [The language guide](docs/CAD_LANGUAGE.md) is made from the compiler's tables. Do not edit it by hand: run `npm run -s cad -- --skill > docs/CAD_LANGUAGE.md`.
- [The decisions](docs/DECISIONS.md) say why things are as they are.
- [The parts library](docs/PARTS_LIBRARY.md) says how a part to buy gets in. Its sizes need a source, such as the maker's drawing.

## Rules for code

- **The text is the model.** The app and an AI change the same program. A new kind of step needs its entry in the catalogue, the compiler and the writer in `packages/language/src/lang`, and a test that takes it there and back.
- No tools for one particular shape. If an AI cannot say something, the language is what gets better.
- Geometry stays out of React components, and runs in a worker. Code for one AI provider stays out of the CAD packages.
- Never store triangle numbers or passing kernel ids as a reference to a face or an edge.
- Every new behaviour and every mended fault gets a test. Do not weaken or skip a test to make it pass.
- A new dependency needs a permissive licence. After adding one, run `npm run notices`.
- A change to the language needs a line in [its changelog](packages/language/CHANGELOG.md).

What you contribute is under the [MIT licence](LICENSE) of the project.
