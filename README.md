<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo/langcad-logo-dark.svg">
    <img src="docs/images/logo/langcad-logo-light.svg" alt="LangCAD" width="440">
  </picture>
</p>

<p align="center"><b>CAD that you and an AI can both read, write and change.</b></p>

**LangCAD** is a small language for 3D parts and assemblies. **LangCAD Studio** is the CAD app built on it, and it runs in your browser.

Draw a sketch, extrude it, add holes and fillets, and change any size later. Or describe the part, and let an AI write it. Both ways give the same thing: a short, readable list of steps that you own.

<p align="center">
  <a href="https://youtu.be/oVWjCdTCypM"><img src="docs/images/tour.jpg" alt="Watch the tour of LangCAD Studio, 3 minutes and 20 seconds" width="720"></a>
</p>

<p align="center"><a href="https://youtu.be/oVWjCdTCypM">Watch the tour on YouTube</a> (3 min 20 s, with sound and captions): one request to an AI becomes a desk lamp, which is then changed by hand.</p>

> **Status:** version 0.1, in active development. The app works. The language can still change between versions.

## Contents

[Start](#start) · [What it does](#what-it-does) · [The model is a program](#the-model-is-a-program) · [Working with an AI](#working-with-an-ai) · [Command line](#on-the-command-line) · [Benchmark](#how-well-do-ai-models-design-parts) · [Code](#how-the-code-is-laid-out) · [Limits](#what-it-cannot-do-yet)

## Start

You need [Node.js](https://nodejs.org) 22 or newer.

```sh
git clone https://github.com/ConnorMcShane/langcad.git
cd langcad
npm install
npm run dev        # the app, on http://localhost:5173
npm run dev:ai     # in a second terminal, only for the AI assistant
```

Open http://localhost:5173. To see something at once, choose **Program**, then **Open...**, and take a file from `packages/engine/examples`: `hinged-box.cad` is a small one, `robot-arm.cad` has four motors to move, `rusty-robot.cad` the largest. The app has a user guide behind the **?** at the top right.

**Private by default:** projects stay in your browser. Nothing is sent out, unless you choose a cloud model or Claude Code.

## What it does

![A small synth in LangCAD Studio, with the program beside it](docs/images/app.png)

**Model**

- Sketches with constraints and dimensions, then extrude, revolve, sweep, loft, shell, holes, real threads, patterns, mirrors, fillets, chamfers and text.
- Sizes have names and formulas, such as `width / 2`. Change one, and the part is built again.
- Import STEP, STL, 3MF, DXF and SVG. Export STL, 3MF, STEP, GLB and OBJ.

**Assemble**

- Parts are placed by how they fit, not by coordinates you work out yourself.
- Hinges, slides, gears and racks move together. Drag a part, or use its slider.
- Screws, nuts, washers, bearings, brass inserts and motors in standard sizes, and a library of more than 450 parts to buy: boards, screens, sensors, switches, speakers and fans, with the openings and screw holes they need.
- Cables you can see, with the pins they join and their length.

**Check**

- Every build says what it measured. It warns when parts run into each other, also on the way through a movement, and when a part has no way into its place.
- It looks for what goes wrong in 3D printing: thin walls, steep overhangs, holes too near an edge.

**Make**

- A drawing with sizes for each part, an exploded view, a list of what to print and what to buy, a wiring list, and a guide with a picture for each step.

| | |
|---|---|
| ![A robot arm with rounded, hollow arms](docs/images/robot-arm.png) | ![A desk console with a touch screen, sliders and a dial](docs/images/console.png) |
| A robot arm with four motors inside, and a slider for each joint. Claude Opus 5.6 wrote it from one request. | A console for smart lamps: Raspberry Pi 5, touch screen, sliders and a dial. |

![Rusty, a small robot on tracks with big round eyes](docs/images/rusty.jpg)

Rusty: 38 printed parts, two motors, six servos, a voice, and eyes that light up. Claude Opus 5.6 wrote him, and the program that lets you steer him by phone.

![The inside of the synth, with its boards and cables](docs/images/synth-inside.png)

The inside of the synth above: every cable knows which pins it joins. These are designs. None of them has been printed or wired yet. The programs that run on the boards of the synth, the console and the robot are in [`builds`](builds/README.md).

## The model is a program

This is a whole LangCAD program. The language is a [package of its own](packages/language/README.md), and the app is its first user.

```
model("Cable clip")
param cable = 6 mm        # the cable it holds
param wall = 3 mm
param screw = 4 mm

side = sketch(on: XZ) {
  ring = circle(center: (0, 0), diameter: cable + 2 * wall)
  foot = rect(corner: (0, -cable / 2 - wall), size: (cable / 2 + 21 mm, wall))
}
clip = extrude(side, distance: 12 mm)

room = sketch(on: XZ) { way = circle(center: (0, 0), diameter: cable + sliding) }
bore = extrude(room, through: true, cut: clip)

mark = sketch(on: XY) { way = circle(center: (cable / 2 + 13 mm, -6 mm), diameter: screw + loose) }
screw_hole = extrude(mark, through: true, cut: clip)
look(clip, material: pla, color: orange)
```

Set `cable` to 10 mm, and the ring, the foot and the place of the screw all follow.

The text is the only source of a model. When you use a tool in the app, it changes the text. When you change the text, the part follows. There is no second, hidden version. That has some useful effects:

- **You can read what an AI made.** It is a list of steps with names, not a lump of triangles.
- **A change is small.** "Make the wall thicker" is one number, and undo takes it back.
- **It works with your other tools.** A model is a text file, so Git can compare two versions.
- **It is not tied to one AI.** Any model that can write text can work on the same part, one after the other if you like.

Mistakes get an answer that says where and what to do:

```
error UNKNOWN_SETTING at line 16, column 43: extrude has no setting 'both'
      Its settings: profile, distance, through, to, extra, symmetric, back, flip, cut, join, intersect, suppressed, note.
```

The full [language guide](docs/CAD_LANGUAGE.md) is written from the compiler's own tables, so the two do not drift apart.

## Working with an AI

```mermaid
flowchart LR
  You -->|"a request, a drawing or a photo"| AI
  AI -->|"writes or edits"| Program["LangCAD program"]
  You -->|"tools or typing"| Program
  Program --> Compiler --> Kernel["Geometry kernel"] --> Part
  Kernel -->|"errors, sizes, collisions, pictures"| AI
```

The AI has no buttons for particular shapes. It writes the same text you do. After every build it gets the errors, the measurements and a picture, and goes on until the part is right. What it made is one step to undo.

| Way | What you need |
|---|---|
| A cloud model, in the app | Your own key for Anthropic or OpenAI. It is kept in the keychain of your Mac, not in the project |
| Claude Code | Your own Claude plan. You chat in Claude Code, and the parts appear in the app |
| A model on your own computer | Enough memory, and patience: see [local models](docs/LOCAL_MODELS.md) |
| Any other chat | **Copy AI guide** in the program pane gives you the language guide to paste. Paste the program that comes back into the app |

## On the command line

Build, measure and draw a part without the app, or write its assembly guide and its drawings:

```sh
npm run cad -- packages/engine/examples/enclosure.cad --render enclosure.png
npm run cad -- packages/engine/examples/hinged-box.cad --guide guide.html --drawing drawings.html
npm run cad -- packages/engine/examples/enclosure.cad --export enclosure.3mf --made --plate 180x180x180
```

A program can also use a STEP, STL or 3MF file that lies beside it. `npm run cad -- --import part.step` writes the line for it, and `npm run cad -- --help` lists the rest.

## How well do AI models design parts?

The project has its own benchmark. Fixed checks give every mark, never another AI.

| Tasks (26 December 2026) | Claude Opus 5.6 | Claude Haiku 5.5 |
|---|---|---|
| 21 main tasks: from text, drawings, photos and existing parts | 100% | 99.5% |
| 14 harder ones on trial: assemblies, everyday requests and machines | 96% | 90% |

Each number is from one run, so a few percent can be chance. Haiku ran on versions 1.27 (main tasks) and 1.25 (harder ones) of the language, and Opus on 1.17. The language was improved with many of these tasks in view; some are held back to keep the result honest. Run the app and open `/benchmarks/`, or read [how it works](docs/BENCHMARK.md).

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
| [`builds`](builds/README.md) | The programs for the synth and the console, with their wiring |

Read [the architecture](docs/ARCHITECTURE.md) for how a change flows, and [the decisions](docs/DECISIONS.md) for the reasons.

```sh
npm run typecheck && npm test    # types and unit tests
npm run test:e2e                 # browser tests
```

Want to help? [CONTRIBUTING.md](CONTRIBUTING.md) says how to report a fault, add a part or change the code.

## What it cannot do yet

- It runs on your own computer only, and has been tried mostly on a Mac with Chrome.
- Large designs take seconds: the synth, with 94 steps, opens in about 10 on an Apple M2.
- No sheet metal, no strength calculation, and no free-form surfaces.
- A cable stays where it is drawn when a joint moves.
- The language still changes. Its [changelog](packages/language/CHANGELOG.md) says how.

## Licence

[MIT](LICENSE). It uses open source libraries under their own licences: see [the notices](THIRD_PARTY_NOTICES.md).
