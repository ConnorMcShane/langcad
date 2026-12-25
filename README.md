# LangCAD Studio

**Parametric CAD in your browser, where the model is a short program that you and an AI can both read, write and change.**

Draw a sketch, extrude it, add holes and fillets, and change any size later. Or describe the part, and let an AI write it. Both ways give the same thing: a readable list of steps that you own.

![A sensor box with its lid in LangCAD Studio, with the program beside it](docs/images/app.png)

> **Status:** in active development. The app works, and the [plan](docs/PLAN.md) shows what is live and what comes next.

## What it does

- **Sketch and model:** constraints and dimensions, extrude, revolve, sweep, loft, shell, holes, real threads, patterns, fillets and more.
- **Change anything later:** sizes have names and formulas, such as `width / 2`. The part rebuilds when one changes.
- **Design with an AI:** use a model on your own computer, a cloud model with your own key, or Claude Code. The AI writes the program. A compiler and a geometry kernel check it, and send errors and measurements back until it is right.
- **Build things that move:** parts placed by how they fit, hinges, slides, gears and racks, standard screws, nuts, bearings, brass inserts and motors. Drag a part to see it move. Each build checks that nothing collides and that it can be put together.
- **Make it:** a drawing with sizes for each part, an exploded view, a parts list, and a guide with a picture for each step.
- **Print it:** checks for thin walls and overhangs, and export to STL, 3MF, STEP, GLB and OBJ. STEP, STL, DXF and SVG can be imported.
- **Private:** projects stay in your browser. Nothing is sent out, unless you choose a cloud model or Claude Code.

## The model is a program

The language is called **LangCAD**. It is a package of its own, and this app is its first user.

```
model("Round spacer")
param outside = 20 mm
param bore = 6 mm

ring = sketch(on: XY) {
  outline = circle(center: (0, 0), diameter: outside)
  hole = circle(center: (0, 0), diameter: bore)
}
spacer = extrude(ring, distance: 12 mm)
rim = chamfer(edges(spacer.top), distance: 1 mm)
```

The text is the only source of a model. When you use a tool in the app, it changes the text. When you change the text, the part follows. See the [language guide](docs/CAD_LANGUAGE.md).

## Start

You need [Node.js](https://nodejs.org) 22 or newer.

```sh
git clone https://github.com/ConnorMcShane/langcad.git
cd langcad
npm install
npm run dev        # the app, on http://localhost:5173
npm run dev:ai     # in a second terminal, only for the AI assistant
```

Build, measure and draw a part without the app, or write its assembly guide and its drawings:

```sh
npm run cad -- packages/engine/examples/enclosure.cad --render enclosure.png
npm run cad -- packages/engine/examples/hinged-box.cad --guide guide.html --drawing drawings.html
npm run cad -- packages/engine/examples/enclosure.cad --export enclosure.3mf --made
```

## How well do AI models design parts?

The project has its own benchmark: 21 design tasks from text, drawings, photos and existing parts. Fixed checks give every mark, never another AI. Run the app and open `/benchmarks/`, or read [how it works](docs/BENCHMARK.md).

## How the code is laid out

| Folder | What it holds |
|---|---|
| `apps/web` | The app: React interface and Three.js view |
| `apps/server` | Local backend for AI models and keys. It listens only on your own computer |
| [`packages/language`](packages/language/README.md) | The CAD language by itself: it uses no other package |
| `packages/document` | The model around a program: rebuilding, undo and project files |
| [`packages/engine`](packages/engine/README.md) | Builds and checks a program without an interface, and holds the AI's tools |
| `packages/kernel` | Solid geometry, with OpenCascade in WebAssembly |
| `packages/solver` | Sketch constraints, with planegcs in WebAssembly |
| `packages/persistence` | Saving and recovery in the browser |
| `packages/ai` | Types that are the same for every AI provider |
| `packages/benchmark` | The tasks, the checks and the reports |

Read [the architecture](docs/ARCHITECTURE.md) for how a change flows, and [the decisions](docs/DECISIONS.md) for the reasons.

```sh
npm run typecheck && npm test    # types and unit tests
npm run test:e2e                 # browser tests
```

## Licence

[MIT](LICENSE). It uses open source libraries under their own licences: see [the notices](THIRD_PARTY_NOTICES.md).
