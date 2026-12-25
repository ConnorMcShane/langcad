# LangCAD, the CAD language

A small language for solid parts and assemblies. A model is a text that a person can read, a program can check, and a language model can write.

```cad
model("Pen pot")
param inside = 70 mm
param high = 90 mm
param wall = 2.4 mm

foot = sketch(on: XY) { round = circle(center: (0, 0), diameter: inside + 2 * wall) }
pot = extrude(foot, distance: high)
edge = chamfer(edges(pot, on: pot.bottom), distance: 0.8 mm)
room = sketch(on: pot.top) { round = circle(center: (0, 0), diameter: inside) }
hollow = extrude(room, distance: high - wall, cut: pot)
look(pot, material: pla, color: orange)
```

This package is the language and nothing else: the parser, the compiler, the writer that puts a change back into the text, and the guide that teaches the language to a model. It has no dependencies and runs in a browser and in Node. It does not make shapes: the compiler gives a list of steps, and a geometry kernel builds them. The engine package beside this one does that.

## Use it

```js
import { compileProgram, languageSkill, reconcile } from '@cad/language';

const { ok, document, diagnostics } = compileProgram(text);
```

| Call | What it does |
|---|---|
| `compileProgram(text)` | Reads a program. `document` holds the steps, in order, with their sizes. `diagnostics` holds errors and warnings, each with its place in the text and often a `fix` |
| `tidyProgram(text)` | Repairs slips that have only one possible meaning, before compiling |
| `reconcile(text, document)` | Writes a changed document back into the text. Only the statements that changed are written again; your comments and your order stay |
| `printProgram(document)` | Writes a program for a document that has none |
| `languageSkill()` | The whole guide, for the instructions of a language model |
| `searchParts(words)` | Finds a part to buy: boards, screens, motors, switches and more, with the page its sizes come from |

## What a step is

A document is plain data: numbers, names and lists, with no functions and nothing from a kernel. Every step has an `id` (its name in the program) and a `kind`, such as `sketch`, `extrude` or `fillet`. Sizes stay formulas, so `wall * 2` is still `wall * 2` when you read it. The types are exported: `ModelDocument`, `Feature`, `SketchFeature` and the others.

A face or an edge is named by the step that made it (`pot.top`), never by a number from a kernel. So a program keeps its meaning when a size changes.

## Versions

`LANGUAGE_VERSION` is the version of the language, apart from the version of this package. The last number goes up when something is added: every older program still means the same. The first number goes up when an existing program could get another shape. [CHANGELOG.md](CHANGELOG.md) lists what each version brought.

## Licence

MIT. The letter outlines for `text` are from the Helvetiker font by MAGENTA Ltd, under the MgOpen licence in `LICENSE-FONT`. The sizes of parts to buy were read from their makers' pages, which each part names. Check a part you have in your hand before you print something for it.
