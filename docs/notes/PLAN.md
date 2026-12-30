# Plan

The page at http://localhost:5173/dev/ is drawn from this file. It is edited after every piece of work.

**Format.** Keep the headings and the table columns. `## Left to do` is the plan: its steps are done from top to bottom, and the step `Later` is not needed for a finished app. A step whose items are all live is taken out, and its items go to `## Features`. The page has a button for each option of a decision: the answers come in `.local/plan-answers.jsonl`. In the Decisions table, separate options with `;` or ` / `, make the Recommendation match one of the options, and delete a decision's row once it is resolved. Status is one of:

- `live`: in the user's app now.
- `built`: works on a branch, not in the app yet.
- `building`: an agent is working on it.
- `engine`: works underneath, but has no button yet.
- `planned`: not started.

Updated: 2026-12-30 16:45

## Decisions

Decisions that need the user. The plan page shows these at the top. Resolved ones are removed.

| ID | Decision | Options | Recommendation | Asked |
|---|---|---|---|---|

## Left to do

| Step | Item | Status | What you get |
|---|---|---|---|
| Ambitious designs | Hard benchmark tasks | live | A geared car that steers, a drone, a robot arm and one held-out machine, marked by code. Haiku and Opus both got full marks on the three open ones; on the held-out one Haiku got 88% and Opus 77% |
| Ambitious designs | A library of parts to buy that can be searched | live | Asked by the user. The first 15 parts, each with its size, screw holes, the opening it needs in a panel and the page its sizes come from. You search it in the Insert window, and the assistant searches it with a tool, so its instructions stay short |
| Ambitious designs | Designing for 3D printing | live | Asked by the user. A rule book for fits, holes, walls, overhangs, strength, the print plate, inserts and clips, for you in the user guide and for the assistant. The build warns when a pin has no play in its hole, and says which way up each part prints best. The print check says by how much to turn a part that is too long for the plate |
| Ambitious designs | Your own parts in the library | live | Asked by the user. Draw a part, or give the assistant a photo and a few measured sizes, then save it to your library. The app finds its screw holes and the opening it needs. You and the assistant can use it in every project, save them all to a file, and add them in another browser. Tried with a real photo of a microswitch and three measured sizes: Opus drew it, Haiku found that the library has it already |
| Ambitious designs | Electronics: controls and lights | live | Potentiometers, encoders, faders, knobs, push, arcade, toggle, rocker and lever switches, keypads, LED rings, sticks and number displays |
| Ambitious designs | Electronics: boards and screens | live | Raspberry Pi, Arduino, ESP32, Teensy and STM32 boards, 15 screens from 0.9 to 7 inch, and over 80 small boards |
| Ambitious designs | Electronics: sound | live | A microphone, small amplifiers, nine speakers, and audio, headphone and XLR sockets |
| Ambitious designs | Two trial designs: a smart home console and a small synth | built | Two rounds by Opus and Haiku. In the second, two of the four designs came out without a warning, and most others came from one part drawn too simply. The console: a board with own code, for Philips bulbs. The synth: a bit of everything. The synth now has its real layout: eight keys, four pads, four knobs, four sliders, a screen and a headphone socket, in the file small-synth.cad. The user likes it. Next: its wiring, and the console for Philips Hue bulbs without a Bridge |
| Ambitious designs | The synth wired up | live | Two ADS1115 converters read the knobs and sliders, and nine cables name the pins they join, so the guide has a wiring list. Every key and pad has its own pin on the Pico. The program for the Pico is in `builds/small-synth`, tested against stand-ins. Nothing is soldered or tried yet |
| Ambitious designs | The console, for Philips Hue bulbs without a Bridge | live | A Raspberry Pi 5, a 5 inch touch screen, three sliders, a dial, a microphone, and rails for a USB Zigbee stick with its aerial outside. Six cables name their pins. It is one of the examples. Its program is in `builds/hue-console`, tested against stand-ins. The microphone takes spoken commands, on the Pi itself and without the internet. Nothing is printed or wired yet |
| Ambitious designs | Lamp parts | live | LED bulbs, E27 and E14 holders of ready-made cord sets, and the ring that holds a shade. Cords by brand are not in: their makers do not give the sizes |
| Ambitious designs | Parts for drones and robots | live | Motors and servos, brushless motors, propellers, bearings with and without a flange, springs, brackets, hubs, wheels, ball casters, rails, linear bearings, aluminium profile, standoffs, motor drivers and battery holders. More parts are added when a project needs them |
| Ambitious designs | Rusty, a robot on tracks | live | Asked by the user. 38 printed parts, two motors, six servos, a voice and eyes that light up, with a guide of 114 steps, the program for his board, a page to steer him by phone, and a film. Nothing of it has been built yet |
| Ambitious designs | Say when a turning part can slide off | live | A warning for a wheel with nothing to hold it on |
| Room to work | The assistant in its own window | live | The button beside the Assistant tab. Move it to a second screen, and the 3D view gets the space |
| Room to work | A calmer toolbar | live | The tools you use most, and the rest under More, sorted by what they do. Fuller again since 2026-12-25, as you asked. Pin a tool there to keep it on the bar; right-click one on the bar to take it off |
| Room to work | Quick rebuilds of large designs | live | Asked by the user. Only what changed is built and checked again. A small change by the assistant to Rusty, with 394 steps, went from 16 to 4 seconds in the app |
| Room to work | Quick opening of large designs | planned | Keep the built parts on the computer, so that opening a design does not build it from nothing. Rusty takes about 12 seconds now |
| Look and weight | Colour and material of each part | live | Right-click a part and choose Colour and material. Seen in the 3D view, in pictures, in the guide and in 3MF and GLB files |
| Look and weight | Weight | live | From the material and the volume, in Properties and in the parts list. Printed parts are counted as solid |
| Drawings | Drawing to editable part | live | Attach a picture of a drawing with sizes to a message, and get the part. Tried on three sheets made by the app: Opus made all three exactly on its first build, and Haiku came to 99.4% or more of the shape. A PDF works too: a short one attaches at once, and from a long one you choose the pages |
| Drawings | Add your own sizes and notes to a drawing | live | A few clicks on the sheet. Drag them to move them. Saved with the model, and a size that no longer fits the part turns red |
| Printed look | Parts that look printed, not cut from sheet | live | Asked by the user, with a robot arm as the example. The assistant learns curved shells, tapered arms, blended joints and rounded edges that suit printing; the app gets what it lacks for that; the build says when a design is only bare flat plates |
| Printed look | Arms with a body, not thick plates | live | Asked by the user. The assistant has a tested example of a hollow, rounded arm with the motor and its cable inside, and is told when a moving arm is only a plate with its motor on the outside. Opus then made a robot arm with its motors inside |
| Wiring | Cables from part to part | live | Asked by the user. Cables you can see, with their length in the parts list |
| Wiring | Room for cables | live | A groove to lay a cable in, or a hole through a wall, that follows the cable. An example with small tabs that hold it down. A warning for a cable that bends too sharply or runs through a part |
| Wiring | A wiring list in the assembly guide | live | Each wire with its colour, which pin goes to which pin, and its length. Wires go in as soon as the two parts they join are there. Tried with a lamp base by Opus: nine wires, no warnings |
| Wiring | The guide builds in groups | live | What is screwed together inside a case is put together first and goes in as one: the board on the bottom, the wires joined, then the bottom on the case. A knob goes on after its control. Compared on 75 saved assemblies: no part got stuck that was not before |
| Printing | Your printer and filament | live | A Bambu Lab A1 mini with PLA to begin with, other printers from a list. The assistant designs for them, and hears when a part is too large |
| Parts to buy | Insert into a slanted hole | live | Click a hole on a face that leans: the screw, nut or insert sits square to that face. Needs a flat face at that end of the hole |
| Release check | Every part checked for being closed and valid | live | No surprises in the slicer |
| Release check | The assistant never says done after a refused change | live | When it speaks of a change it did not make, it is sent back once to make it. Under each answer the app itself says whether your model changed, and the assistant is told so too |
| Release check | All browser tests, and all tasks by Haiku and Opus | live | Main tasks: Opus 100%, Haiku 99.5%. Assemblies, everyday requests and machines: Opus 96%, Haiku 90%. Browser suite, run again in full on 2026-12-25 at 18:03: 600 passed, none failed, 1 skipped |
| Release check | LGPL library can be replaced at run time | live | Someone can put their own build of the geometry or the sketch library beside the app and name it in one small file, as the licence asks. A lawyer should still look before you sell the app |
| Language by itself | The language in a package of its own | live | Parser, compiler, writer, guide and parts library are a package that uses no other. A test fails when a package reaches over its border |
| Language by itself | The engine as a tool anyone can use | live | A program goes in; a report, a picture, a guide, drawings and files for printing come out, without the app. The app writes its files with the same code |
| Language by itself | Ready to publish | live | The language and the engine can each be packed for others, with a page, examples, version rules and their licences. Tried from an outside folder. Nothing is published: that waits for the name and your yes |
| Later | Local models again | live | Qwen4 35B at 4-bit, which thinks before each reply. 94% on the four complex parts in one try each, against 48% for the 2-bit model. Slow: 10 to 90 minutes for a complex part. The 2-bit model stays the default. The app stops a local model when the Mac keeps swapping. Left: more tries, best at night |
| Later | Largest code files split | live | Easier to work on; nothing you would see. The reader of the program is five files, the feature steps are ten, and the feature window is seven. The files that hold projects, the 3D view and the open model gave up their types and helpers. What is left of each is one piece that guards one state, and stays whole |
| Later | Several tries for each benchmark task | planned | Matters mostly for local models |
| Later | Sheet metal and strength checks | planned | Not wanted yet |
| Last | New name: LangCAD | live | LangCAD is the language and LangCAD Studio the app. The app, the GitHub repository and the folder on the Mac have the new name; saved projects stayed |

## Releases

Dates after today are rough estimates from the pace so far: one session working alone. They move when work pauses or a review finds something serious.

| ID | Release | What you can do | Status | From | To |
|---|---|---|---|---|---|
| R0 | Foundations | Open the app, view and select a sample part, edit its sizes, add extrude, revolve, fillet, chamfer and shell, chat with a local AI | live | 2026-12-14 | 2026-12-15 |
| R1 | Sketch in the app | Press Sketch, pick a plane, draw basic shapes, set sizes, drag, finish and extrude | live | 2026-12-16 | 2026-12-16 |
| R2 | New layout and constraints | One toolbar on top that changes in sketch mode, one Features list, Parts below, 11 constraint tools | live | 2026-12-16 | 2026-12-16 |
| R3 | Save, open and export | Save and reopen projects, recover after a crash, export STL and STEP for printing | live | 2026-12-16 | 2026-12-18 |
| R4 | Everyday sketching | Sketch on faces, trim, extend, offset, mirror, sketch fillets, missing dimension types | live | 2026-12-18 | 2026-12-20 |
| R5 | Mechanical parts | Holes, patterns, mirror, combine and split, custom planes, measuring | live | 2026-12-20 | 2026-12-23 |
| R6 | Sweeps, lofts and threads | Sweep, loft, helix, printable threads, rib, draft | live | 2026-12-18 | 2026-12-21 |
| R7 | CAD as a language | One text is the model: the tools, the assistant and the file all use it. The assistant writes, checks and corrects complete parts | live | 2026-12-21 | 2026-12-23 |
| R8 | Better AI for every model | Measure how well models design parts, and improve the language and its messages for all of them | live | 2026-12-23 | 2026-12-25 |
| R10 | A clean base | A good README, one guide for every model, tidy code and documents, and a faster way of working | live | 2026-12-24 | 2026-12-25 |
| R11 | Assemblies | Several parts in one model, placed by how they fit together, with standard screws, nuts, bearings and motors and a parts list | live | 2026-12-24 | 2026-12-25 |
| R12 | Moving parts | Hinges, sliders and gears that move together, by dragging or with a slider, with a check that nothing collides | live | 2026-12-24 | 2026-12-25 |
| R13 | Exploded views and assembly guides | Drawings with sizes, an exploded view with numbers and a parts list, and a step-by-step guide to print or save as PDF | live | 2026-12-24 | 2026-12-25 |
| R14 | Photos and drawings to CAD | Turn a photo or drawing plus a known size into an editable part | live | 2026-12-24 | 2026-12-25 |
| R9 | Hardening | Speed, large models, full tests, licences, known faults | building | 2026-12-25 | 2027-01-23 |

## History

| Date | What landed |
|---|---|
| 2026-12-30 16:45 | A cut that ends level with a face beside it leaves one flat face, not two with a line between them (ADR-056) |
| 2026-12-30 16:30 | Rebuilding is much quicker. The checks after a build are remembered for each part and each pair of parts, going back to an earlier version builds nothing, and the assistant's builds no longer hold up the page (ADR-055) |
| 2026-12-26 21:01 | The build notes parts that are attached and only lie against each other, with no screw, pin or pocket. Found in a gripper by Haiku, whose jaws would have fallen off. A servo under moving jaws no longer counts as held by them |
| 2026-12-26 20:27 | Ring gears and planets: `inside: true` draws teeth that point in, and a carrier follows the sun when the ring stands still (ADR-054). The Gears window draws a whole planetary set. Haiku asked for it in a hand-turned gearbox |
| 2026-12-26 20:08 | The build tells when a part hangs above its cam because its slider ends too early, and which range would follow all the way. Cams are no longer taken for wheels |
| 2026-12-26 19:56 | Cams: `rests(fish, on: cam)` lets a part lie on a cam and go up and down with its outline, also a lever (ADR-053). Haiku asked for it in a toy with three fish |
| 2026-12-26 19:30 | The guide puts a crank with its rod together first and then into the box, and a cap on a pressed-in pin is no longer reported as loose. Haiku's second whale toy works |
| 2026-12-26 19:13 | Cranks, rods and linkages move: a second hinge on a part closes a loop, one joint leads and the others follow (ADR-052). Found with a hand-cranked toy that Haiku designed |
| 2026-12-26 18:40 | A gear also rolls along a rack that is a part of its own, attached to the base. Haiku's third camera slider was right in this, and builds without a warning now |
| 2026-12-26 18:24 | The build tells when nothing stops a sliding part at an end, so that no model says there is a stop when there is none. It is a fact and no warning: a drawer may come out |
| 2026-12-26 18:01 | `gears(...)` may stand anywhere among the joints. Haiku wrote it one line above the slider, was refused, and gave up on a gear that was right |
| 2026-12-26 17:44 | A gear on a carriage rolls along a rack that stands still, as in a camera slider or a lift (ADR-051, language 1.28). The build also finds teeth that run into each other when the steps of its check are as long as the teeth, and knows that such a gear goes in at the end of its rack. All three found by letting Haiku design a camera slider |
| 2026-12-26 16:57 | The build says when a board or another library part hangs in the air: nothing lies against it and it does not stand on the table. Found in Haiku's second cat feeder, whose Pico had no posts under it |
| 2026-12-26 16:43 | The build says when nothing holds a motor: no screw, nothing it is attached to, and no case round it. Found by letting Haiku design a cat feeder, which built without a remark on it. No other of 26 designs with motors is named |
| 2026-12-26 16:15 | The assembly guide builds from the base up: a part goes on after the one that holds it, a motor before its screws, and an insert into its part while that is still in the hand. In the console the dial now comes before its knob |
| 2026-12-26 16:06 | When the app changes a program, the empty lines and comments stay as they were written. Until now it folded empty lines together everywhere in the text |
| 2026-12-26 15:54 | The build says when the shaft of a motor ends before the part it should turn, and when a hinge has a pin or a hole on one side only. Found by letting Haiku design a robot arm: full marks, and it could not be built. With the two checks its next arm had every shaft in its part. The benchmark now counts it too: two older arms by Haiku went from 100% to 87%. A robot arm by Opus, hollow and rounded, is in the examples. Haiku ran the main tasks again by a slip: 99.5%, 20 of 21 right. The benchmark command now refuses an option it does not know |
| 2026-12-26 14:57 | The console for Hue lamps listens: "computer, sofa blue", "computer, all lamps off". The Pi understands it by itself, so no sound leaves it, and a button on the screen closes the microphone. Tried with 66 commands in six computer voices, all understood, and 48 ordinary sentences, none of which switched a lamp. Not tried on a real Pi yet |
| 2026-12-26 14:45 | The checks after a build are faster on large designs: about 7 seconds in place of 9 for the robot. The reports of all examples are the same to the last letter |
| 2026-12-26 14:20 | When two bought parts are in each other, such as a Raspberry Pi and a screen, the check says how far to move one, and which way is shortest. It said to cut room for it, which nobody can do in a bought part |
| 2026-12-26 14:12 | The assembly guide lays a cable before the clamp that closes over it, and puts in the screws of that clamp after it. The warning about a part that slips on a shaft no longer comes for a screwdriver hole past the end of that shaft |
| 2026-12-26 14:03 | A **Text** button on the part bar. Click a flat face and type: the words stand out of it or are cut in, in its middle and as large as fits. It took a sketch, a hidden tool and an extrude before |
| 2026-12-26 13:51 | A part that is drawn and not made, such as the phone in a stand, can say so: tick **Bought, or I have it already** in Properties, or write `look(phone, bought: "Phone")` (language 1.27). It is on the list to buy, and out of the print files and drawings. Remarks of a build begin with parts in each other, and no kind hides the others |
| 2026-12-26 13:28 | Cables bend along when a joint moves: each end stays on its part. The check warns when a cable is too short for the movement. Tests that ran out of time on the large robot have the time they need, and GitHub's test run passes again |
| 2026-12-26 13:00 | Print files are ready for the printer: Export lays each part the way up it prints best, side by side on the plate of your printer, and leaves out what you buy. Rusty's 38 printed parts fill five plates of an A1 mini. Also `--plate` for the `cad` command |
| 2026-12-26 12:39 | Rusty, a robot on tracks, is an example design with a program for his board. In the guide a part that is hidden from all sides is now drawn through the others. Pictures are drawn faster, and are the same to the last pixel |
| 2026-12-26 12:37 | Version 0.1 is released on GitHub: https://github.com/ConnorMcShane/langcad/releases/tag/v0.1.0. All tests pass there too |
| 2026-12-26 12:23 | The first run of the tests on GitHub failed on Linux: a stand-in program in three tests does not work there. Mended. The guide also no longer says that a wheel cannot slide off the shaft of a gearmotor when it can |
| 2026-12-26 12:08 | Version 0.1 is in the app, after the full check: every unit suite, 610 browser tests and the production check pass |
| 2026-12-26 11:43 | The public repo is tidied: work notes in `docs/notes`, a page for contributors, forms for issues, and automatic tests on GitHub |
| 2026-12-26 11:42 | A size changed in a sketch is written where the program says it. A rect, a grid or a ring keeps its one line, where it was written out as loose points before. The holes of a grid change together as you type, a rect stays about its center, and dragging a label changes nothing in the text (its place on such a shape is not kept in the project) |
| 2026-12-26 11:27 | Changing a joint in its window changes only that setting in its line. A hinge on a motor was pinned to fixed numbers as soon as its window was closed with OK, and no longer followed the motor |
| 2026-12-26 11:18 | A mirror has its pencil button in the list of steps, like every other step with a window |
| 2026-12-26 11:07 | A step that is moved down the list takes the lines about it along. Moving a screw or a motor lost the line that fastens it to its holder |
| 2026-12-26 10:32 | Switching a step off and on again gives back the program letter for letter. Switching off a bought part or a cable wrote it as raw data and lost the colours, joints and checks of the design; doing it to the sketch of a gear lost the line that turns the two gears together. Parts to buy take `suppressed` and `note` (language 1.26). A param that stands beside its step stays there, and renaming a step renames its body |
| 2026-12-26 10:18 | When one of two gears, or one of two pulleys, is deleted, the other stays a gear with its own place in the program. It became a list of loose points, and its teeth could not be changed any more |
| 2026-12-26 10:05 | Messages no longer speak of "the kernel": they say what went wrong in plain words. A hole or a pattern that cannot be made gives the same plain reason as every other step |
| 2026-12-26 09:55 | A size or a move above 1 km is refused at once, and the message names that limit. A huge circle was built, which took up to half a minute, and the other refusals only said that a value was out of range |
| 2026-12-26 09:43 | A fillet or chamfer that fails because its edge runs on into the next one with a slight bend now says so, and what works: pick the next edge too, or the whole rim. It said to try a smaller size, which did not help |
| 2026-12-26 09:33 | A mesh with a sealed hollow space in it, from an STL or 3MF file, comes in as a solid with that space, and can be cut and combined |
| 2026-12-26 09:20 | An STL file with several parts in it, or a 3MF object made of several pieces, comes in as solids that can be cut and combined. Only files of one piece did before |
| 2026-12-26 07:15 | A STEP file from another program often holds a loose surface beside its solids. One was enough to make the whole import impossible to cut, round or combine, or to give a wrong volume. Now the solids come in, and the step says how many surfaces were left out |
| 2026-12-26 04:05 | Thicken works on one of several loose pieces too, and a sketch can start on such a face. The program names the piece, as in `sketch(on: faces(pegs.top, near: ...))` |
| 2026-12-26 01:05 | Shell works on a step that makes several loose pieces, such as two pegs from one sketch. A click on a face takes the piece that was clicked (`faces(pegs.top, near: ...)`), and only that piece is hollowed. Before, the step was added and then failed. A shell that cannot be made no longer advises a smaller thickness where that does not help |
| 2026-12-25 23:32 | A change in the app leaves the lines that name a part as you wrote them: in their place, with their comments. They were moved to the end each time |
| 2026-12-25 23:22 | The rims of a loft between different outlines, such as a square and a circle, can be rounded. A line that is no corner (where a round face closes on itself, or where a fillet meets its wall) is called that, instead of advice to try a smaller radius |
| 2026-12-25 23:15 | The video tour is on YouTube, and the README links to it there. The copy in the project is gone |
| 2026-12-25 23:01 | A STEP file with several parts comes in right: each part once (it was twice, one on top of the other), and parts of an assembly inside another assembly stand where they belong |
| 2026-12-25 22:49 | LangCAD has a logo: in the app, in the browser tab, on the benchmark and plan pages, and on GitHub. The README starts with it, has a video tour, and tells you sooner how to begin |
| 2026-12-25 22:15 | The command line builds programs that import a STEP, STL or 3MF file: it finds the file beside the program, and `--import part.step` writes the line for it |
| 2026-12-25 22:07 | Looked for edges that get mixed up: all 18,310 edges of 37 designs are found again, and after 288 size changes nearly all stay on the right edge (16 on the skin of a cable do not). When a change leaves an edge in several pieces, the app and the build now say so, and how to take them all or one |
| 2026-12-25 21:53 | Haiku ran the whole benchmark on language 1.25: 97% on the main set (97% with 1.17) and 90% on the harder set (91% with 1.17). In the harder set the open tasks went up and the held-out ones down; one run each, so small steps may be chance. A propeller from the library now counts like a drawn one |
| 2026-12-25 21:36 | The print check's marks are always those of the last check. Before, old marks stayed in the view after a wall was mended (found while filming the promo videos) |
| 2026-12-25 20:49 | Language 1.25: `edge(A, B, near: ...)` says which one, when two faces meet along several edges. A fillet on one piece of an interrupted edge stays on it when the part gets another size (D15, decided by the user) |
| 2026-12-25 20:26 | A sketch that a program wrote keeps its shapes when it is renamed, left out or drawn into. Before, one rounded rectangle became 33 lines of points. Renaming, leaving out, deleting and undoing was tried on the steps of four designs |
| 2026-12-25 19:57 | Six more slips in a program are put right by themselves before it is built: a colon after sketch(...), shapes that are only indented, a brace that is not closed, commas between shapes, let and const, and s.extrude(...). Where a slip could mean two things, the message says what to write |
| 2026-12-25 19:34 | A size changed in a window changes only that size in the program. The rest of the line keeps its words: holes at every mark of a sketch stay at every mark, also at marks that are added later |
| 2026-12-25 19:15 | Every step was opened from the feature list and saved unchanged, in a set of designs. Fixed: a part placed on a copy moved to the original; moves, turns, scales, leaning and thicker faces, ribs and sheets had no way to their window; a thread from a program, or on a rod that is joined to a part, was refused |
| 2026-12-25 18:46 | Fillets and chamfers that the assistant wrote by a rule can be edited from the feature list, and keep the rule. An edge in several pieces, such as a rim with a lug on it, can be picked piece by piece. Both were found while filming the promo video |
| 2026-12-25 18:23 | Opening a large design: its last picture stands in the view until the part is built, sizes with a formula no longer show errors meanwhile, and a design larger than the view is brought into it |
| 2026-12-25 18:07 | Large designs open a little faster: faces and edges that a step leaves alone are not measured again. Compared on 60 and more designs: no difference |
| 2026-12-25 17:39 | The Releases table brought up to date: R8 and R10 to R14 are live, and R9 (speed, large models, full tests, licences) has begun |
| 2026-12-25 17:32 | Narrow windows: the page no longer scrolls sideways, one side panel is open at a time, and all buttons of the Program bar stay in view |
| 2026-12-25 17:22 | Large designs open faster again: parts that do not touch are put side by side without cutting, and a join that merges nothing is checked once, not twice |
| 2026-12-25 17:05 | Your own library can be saved to a file and added again, here or in another browser. Until now it was in one browser only, and lost when that was cleared |
| 2026-12-25 16:52 | Photo to own part, tried with a real photo of a microswitch and three sizes. Opus drew it in one go and listed the sizes to check; Haiku recognised it and used the one in the library. Saving it showed two faults, now mended: screw holes in a shallow recess, behind a countersink or in a counterbore were not found, and the name was only 'Body' |
| 2026-12-25 16:52 | The last large code files split |
| 2026-12-25 16:41 | Programs for the synth (Pico 2) and the Hue console (Raspberry Pi 5), with wiring and set-up steps, in `builds`. Tested against stand-ins, not on real parts. The microphone is not used yet |
| 2026-12-25 16:41 | Full browser suite: 599 passed, 1 skipped, and the check of the finished app passed |
| 2026-12-25 16:19 | The README says more: what the app does, why the model is a text, the ways to use an AI, benchmark results, and what it cannot do yet, with three more pictures |
| 2026-12-25 16:16 | Large designs open faster: the synth takes 10 seconds instead of 16. Copies of a bought part are the first one moved, not each built again |
| 2026-12-25 16:05 | The bar with the sliders of moving parts takes one row where one is enough, lines up its sliders, and folds away with one click |
| 2026-12-25 15:28 | A second local model to choose: Qwen4 35B at 4-bit, which thinks before each reply. The app now stops any local model when the Mac keeps writing memory to the disk, because two test runs did so beside other work |
| 2026-12-25 15:26 | The console for Hue bulbs is designed, wired and one of the examples. It builds without a warning and fits a small printer. Large designs build in about half the time on the assistant's side: the synth took 35 seconds and takes 17 |
| 2026-12-25 15:13 | The synth is wired: two converter boards and nine cables with their pins. Mended on the way: a part that the program hides is now hidden in the 3D view too |
| 2026-12-25 14:59 | Robot arms have a body: hollow and rounded, with the motors inside. The first try with Opus changed little, because the example did not reach it when a request had several lines; mended, and the second try has it. One run each, so this is a good sign and no proof |
| 2026-12-25 14:37 | The synth has four sliders instead of one, asked by the user |
| 2026-12-25 14:28 | The GitHub repository and the folder are called langcad. The synth has its real layout, builds without a warning, and is one of the examples |
| 2026-12-25 14:17 | The app is now called LangCAD Studio, and the language LangCAD. Saved projects and settings stay where they are; project files end in .langcad.json, and older ones still open |
| 2026-12-25 13:49 | Two of the largest code files divided: the feature steps and the feature window. Moved by a script and compared line by line; nothing changes in the app |
| 2026-12-25 13:28 | The language and the engine can be packed for others and work outside this project. Not published |
| 2026-12-25 13:19 | The engine works as a tool by itself: `npm run cad -- part.cad --export part.3mf` writes files for printing and other CAD programs, `--made` leaves out what is bought, `--json` gives the report to another program |
| 2026-12-25 13:11 | The language is a package of its own, `packages/language`, and uses nothing else of the project. Nothing changes in the app |
| 2026-12-25 12:54 | The user wants the language released by itself, with this app as its first user: three new steps. The name LangCAD: no software found with it on the web, GitHub, npm or PyPI |
| 2026-12-25 12:48 | Full browser suite: 581 passed at first, 17 failed. All 17 looked for a tool under More that has its place beside its main button since this morning. The tools worked; the tests' helper now opens that menu, and the eight files with failures pass |
| 2026-12-25 12:05 | The Insert window takes holes on slanted faces: it draws a small sketch on the face, with a point for each part, and puts the parts there |
| 2026-12-25 11:55 | The assembly guide builds in groups: parts that are screwed together inside are put together apart from the rest, and then go in as one. Wires from a group to the rest are joined just before it goes in. The exploded view shows the same |
| 2026-12-25 11:38 | Your printer and filament: a list in the print check, with the A1 mini and PLA to begin with. The assistant is told both, and a build names each printed part that does not fit on the bed in any direction |
| 2026-12-25 11:29 | A wiring list in the assembly guide: `pins` names what a cable joins (language 1.24), also in the Cable window. Haiku and Opus each designed a lamp base with a Raspberry Pi Pico and its wires. Opus: nine wires, no warnings, a clamp for the USB cable. Haiku: three wires, with three warnings about its brass inserts |
| 2026-12-25 11:10 | On a branch: a 4-bit Qwen4 35B that thinks, as a second local model (ADR-049), and `npm run bench:local`, which compares settings and stops a model before it harms the computer. Results and how to switch: `docs/LOCAL_MODELS.md` |
| 2026-12-25 11:08 | Room for cables: `channel` cuts a groove or a round hole that follows a cable (language 1.23), also from the Cable window. The assistant has an example with holding tabs and a slot in a wall. A bend that is too sharp for the wires gets a warning |
| 2026-12-25 10:51 | Cables (asked by the user): a Cable button runs one between two faces you click, and the assistant can draw them too (`cable`, language 1.22, ADR-042). The length is in the parts list, cables go in last in the guide, and one that runs through a part gets a warning |
| 2026-12-25 10:27 | Parts that look printed (asked by the user): `hull` draws a smooth outline round circles, with a waist for arms; a fillet of many edges rounds what it can and names what stayed sharp; the assistant learns the style from a robot arm; the build names parts that are bare flat plates (language 1.21, ADR-041). First try by Opus: a robot arm with four motors, every check passed |
| 2026-12-25 09:54 | Attach a PDF to a message (D11, agreed by the user): the app turns its pages into pictures on this computer, and from a long PDF you choose the pages by their small pictures (ADR-040) |
| 2026-12-25 09:48 | Test prints taken off the plan, as you asked: you do them when you are back home |
| 2026-12-25 09:37 | Screws, inserts, motors and library parts can sit on a point or a shape of a sketch, also on a slope: `at: front.volume` (language 1.20, ADR-039) |
| 2026-12-25 09:37 | A project opens where you left off, also with work that was not saved. No question at the start any more (asked by the user) |
| 2026-12-25 09:37 | The assembly guide is closer to an IKEA manual: the finished thing first, then what to buy and what to make with a picture of each, the tools, and the steps |
| 2026-12-25 09:37 | More tools on the bar: Sweep, Pattern, Mirror, Combine, Gears, Move, Rotate, Shell, Print check, Drawing, Guide and Export (asked by the user) |
| 2026-12-25 09:14 | Sloped fronts: the build says how far a leaning face reaches, and names a cut that misses it. The curves of letters no longer fill the report |
| 2026-12-25 09:01 | A text can have its middle or its end at its place, as for a name under a knob, and text that runs over an edge or an opening gets a warning (language 1.19) |
| 2026-12-25 08:56 | The full browser suite passes: 592 tests. Its pictures now stay in the project folder, so it runs on any computer |
| 2026-12-25 08:27 | The boxes for a text that is already placed: Enter applies, a refused height goes back, one undo step for each change |
| 2026-12-25 08:13 | A screw whose head lies on nothing gets a warning, and a hinge on a motor finds the shaft by itself (language 1.18); thirty small assemblies tested |
| 2026-12-25 07:59 | The Text tool has a height: type a number before the click, or press Tab while typing |
| 2026-12-25 07:36 | About 60 everyday shapes were built and compared with their formulas, and what failed was mended. Text works for the first time: it was drawn wrong and could not be raised or engraved, and Extrude now picks every letter by itself. Also new: a cone or pyramid to a tip, a tilted round wall, and an ellipse or a smooth curve in a sweep |
| 2026-12-25 07:18 | Round shapes can be blended: cones, funnels, vases, and twisted blades made from ellipses. A pattern and a mirror now also repeat a loft, a revolve, a sweep and a gear with slanted teeth, so a propeller needs one blade |
| 2026-12-25 07:10 | A box can be hollowed when its corners are rounded no more than its walls are thick, such as 2 mm corners with 2 mm walls. Until now that failed with a vague error |
| 2026-12-25 06:36 | The build warns when a hole leaves a wall of less than 0.8 mm, which prints badly and breaks. It found three fans in our own library whose opening came too near their screw holes: mended. Haiku's screw box, designed again with the warning for hinge pins, went from 85% to 100% |
| 2026-12-25 06:11 | The build warns when no pin can go through a hinge, because something stands in the line between its two holes. Haiku's screw box had that fault and nothing said so. Its toy car, designed once more from nothing, scored 100% after 22% |
| 2026-12-25 05:45 | Three things the build now says for itself: a motor that turns nothing is asked about before the assistant may finish, two gears with tooth on tooth hear how to fit them, and a car hears what hangs lower than its wheels. Found by letting Haiku do the turntable (100%) and the toy car (22%) again |
| 2026-12-25 05:16 | 62 more things to buy: propellers from 3 to 10 inch, bearings with a flange, springs, aluminium profile 30 x 30 and more standoffs. The library now has 455 parts beside its screws, bearings and motors |
| 2026-12-25 05:05 | The code that reads a program is five files in place of one of 1,756 lines, with nothing changed in what it does |
| 2026-12-25 04:52 | Haiku and Opus did every task. That showed two faults of ours. A gear fixed to an axle lost its link with the other gear, and the build warned of a collision that was not there: mended. The marking of the car did not see wheels from the parts library: Haiku's car goes from 37% to 100%, and its score for the machines and assemblies to 91% |
| 2026-12-25 01:08 | The geometry and sketch libraries can be replaced without building the app. The whole browser suite ran: 587 passed, 1 failed. It found that Fit stopped a turn of the view halfway; now it finishes the turn |
| 2026-12-25 00:19 | The app says under each answer what became of your model, and the assistant cannot claim a change that was not made |
| 2026-12-25 00:10 | Your own sizes and notes on a drawing, with clicks on the sheet (language 1.17) |
| 2026-12-25 00:03 | Drawing to part, tried as a round trip: three parts drawn by the app and made again from the sheet alone. Opus 3 of 3 exact, Haiku 99.4% to 100%. The sheets now say where the ends of a slot are, both diameters of a cone, and slot ends apart from pocket corners |
| 2026-12-24 23:50 | Colour, material and weight of each part: by right-click, by the assistant or in the program. Colours go into 3MF and GLB files. The key switch in the library has its real cross, with a cap to buy |
| 2026-12-24 23:42 | The library has 405 parts: standoffs, spacers, magnets, hinges, rails, aluminium profile, bulbs, coin cells, brushless motors, more knobs, keypads and speakers |
| 2026-12-24 23:29 | A calmer toolbar: 13 tools on the bar, the rest under More with names and sections, and a pin to keep one on the bar. Second round of the trial designs: Opus's console went from more than 12 warnings to none, and Haiku's synth has none |
| 2026-12-24 22:59 | First round of the trial designs. Fixed because of it: parts on a front that leans back, and parts that go in through the back and then up into their hole, are no longer reported as stuck, and the assembly guide shows both; brass inserts come first in the guide; a knob may turn on its control without a warning; many bought parts no longer use up what the assistant may look up about printing and the language. The library has 293 parts, now with speakers, sockets, arcade buttons, knobs, fans, batteries and lamp holders |
| 2026-12-24 22:26 | The assistant can go into a window of its own, for a second screen. The library has 200 parts: screens, lights and controller boards by Adafruit; motor drivers, power, brackets, wheels, switches and battery holders by Pololu |
| 2026-12-24 22:04 | The first batches of the bigger parts library (ADR-035): 23 more motors, about 60 more bearings, 80 small boards, and a search that knows groups |
| 2026-12-24 21:37 | Your own parts in the library (language 1.15, ADR-034): save a drawn part, and find it under Insert and through the assistant, with its opening and screw holes |
| 2026-12-24 21:25 | Designing for 3D printing (ADR-033): a rule book in the user guide that the assistant reads too, a warning for parts without play, the best way up for each part, and turning a long part on the plate |
| 2026-12-24 20:58 | A library of parts to buy (language 1.14, ADR-032): 15 controls, boards, screens and an LED, searched in the Insert window and by the assistant. Controls cut their holes in the panel you click, and boards get posts. Your own parts in the library added to the plan, as the user asked |
| 2026-12-24 20:50 | Four machines in the benchmark, on trial (ADR-031), tried by Haiku and Opus. Large assemblies build faster: 44% less time over 21 designs, with the same results. Assemblies by hand is finished, and its items moved to the features |
| 2026-12-24 19:20 | The Gears button: gears, racks, belts and worms by hand (ADR-030). Click the shaft, give the teeth, and the window says how far apart the shafts are. A gear can also be added to one that is there |
| 2026-12-24 19:05 | Brass inserts for printed parts (language 1.13, ADR-029), by hand and for the assistant: hole, insert and a bolt to match, all in the parts list and the assembly guide. The intended overlap is no longer called a collision, and holes that are missing, too tight, too wide, too shallow or too near an edge are |
| 2026-12-24 18:50 | The Joint button: a part turns, slides or moves along with another one after two clicks, and joints can be changed and removed. Brass inserts added to the plan, as the user asked |
| 2026-12-24 18:27 | The Place button fits two parts together: flat faces that are clicked meet, and a hole goes in line with a rod; the step can be opened again and changed |
| 2026-12-24 18:18 | Insert also puts a motor or a servo on the face you click, and cuts the openings for its shaft or body and its screws |
| 2026-12-24 18:06 | An Insert button: click holes and real screws, nuts, washers or bearings go in, with the size and length proposed. A wheel with nothing to hold it on gets a warning. First try at three hard designs (a geared car that steers, a drone, a robot arm): Opus made all three convincingly in one go, Haiku got the ideas right but left parts loose. A false warning that Opus got on its drone is fixed |
| 2026-12-24 17:56 | Decided on this page: the assistant keeps starting with Qwen, and it gets its own window that can go on a second screen |
| 2026-12-24 17:55 | On the plan page: your questions come first, and the overall percentage is back |
| 2026-12-24 17:42 | A new plan page: what is left, step by step, then questions with buttons that reach the assistant, then what is new |
| 2026-12-24 17:23 | The report names what stands in the way of a part that cannot be put in, and checks what sits on a motor. A new worked example: wheels on an axle. Outside the benchmark, Haiku now gets the two everyday requests it missed right: the turntable (table and shaft, corrected by the report) and the toy car (at its first build). The example shows the method and not a car, but it does make the cart and the car on trial easier than for earlier runs |
| 2026-12-24 17:03 | Worm gears and slanted teeth (language 1.12, ADR-028), with a tested example. Haiku built a hand-cranked worm drive with no warnings at its third build. Fixed: a belt length or a number of teeth changed in the side panel left the other parts behind and turned the readable program into hundreds of points |
| 2026-12-24 16:22 | Belts and pulleys that drive each other (language 1.11), with a tested example: a NEMA 17 that turns a wheel. The name of a gear or pulley is now also a place, for its bore or its shaft. The report says what a joint turns through gears or a belt, how fast and which way |
| 2026-12-24 16:10 | Haiku 5.5 checked with the new command: 98%, 18 of 21 right, 13 at the first build, all held-out tasks right; 93% on the tasks on trial. One of its misses was a hole that went on through a second wall, which the report did not say. Now it does, and Haiku got that part right in three of three new tries |
| 2026-12-24 15:57 | Shell works on lofts, such as funnels and hose adapters. A plate with hundreds of holes builds in seconds; before, it could not be built |
| 2026-12-24 15:43 | A new model is checked with one command. The assistant's reply lists the sizes you did not give, to correct on the spot. A photo or drawing can be laid over the part |
| 2026-12-24 15:34 | The exploded view can be changed by hand: drag a part, and the program keeps its place (language 1.10). Drawings give the angle of slopes, chamfers and countersinks. Mended on the way: a change of only a joint in the program, such as how far a hinge opens, now reaches the sliders at once, and can be undone. With this, exploded views and guides (R13) are done |
| 2026-12-24 15:18 | Motors by their name (language 1.9): NEMA 17 and 23, 28BYJ-48 and SG90, with a recipe for a mount. A turntable with a motor is a new everyday request, on trial. Haiku got 91% on its one try: motor, screws and joint are right, and the shaft stands out of the top of the table. The build's hint about a missing joint gave it the line it had forgotten. Reports no longer list the faces of bought parts |
| 2026-12-24 15:02 | A gear slides a rack, and either can be dragged (language 1.8). Everyday requests as tests, on trial, and 'right first time' on the Benchmarks page. Haiku on the five requests: 70%, 2 of 5 by the present checks (68%, 1 of 5 as stored, before a check that was too strict was mended). It drew parts well and left out the joints. The build now asks about a part on a pin that no joint speaks of, and gives the line to add: 77%, 2 of 5, and the car went from 38% to 81%. Then a sketch written inside an extrude gets its own line, and the recipe of a box draws the lid in its place: the box went from 55% to 100%, asked once. One try each, so chance plays a part. Also: a click on the 3D view takes the keys away from the program and the chat, 118 test files have clear names, and the working method and the README are up to date |
| 2026-12-24 14:13 | Drag a part in the 3D view and it moves on its hinge or slide. Drawings save as SVG. Four benchmark tasks for assemblies, on trial: Haiku 97% on its first try. Haiku on the 21 tasks with language 1.7: 91%, 16 of 21 (was 98%, 18 of 21). Two of the misses were tried twice more: the held-out one was fully right both times, and the hook failed only a check that measured wrongly. That check is mended, and the stored runs were marked again. One try for each task says little. Also mended: a block drawn on a plane at a height had no front or back, and a drawer could not slide along -Y |
| 2026-12-24 13:50 | Drawings with sizes: the Drawing button on the part bar gives one A4 sheet for each part, with three views, one from the corner, holes, radii and distances, to print or save as a PDF. Parts can be placed by how they fit (this bore on that axle), fits are words (tight, sliding, loose), and one part can be used many times as copies. When a program has several parts and none of them moves, the build now reminds the assistant to add the joints. Helper planes no longer clutter the view of an assembly |
| 2026-12-24 13:21 | The assembly guide: the Guide button at the foot of the 3D view gives a picture for each step, with the new parts in colour and numbered, the way they go in, what to buy and make, and what must move at the end. To print, save as a PDF, or keep as one file. Each part of an assembly has its own colour in the 3D view, and Fit takes in parts that are drawn apart |
| 2026-12-24 13:10 | Screws, nuts, washers and bearings by their size name, a parts list, and an exploded view that you pull apart with a slider. The order of assembly is worked out from the shapes, which is the base for the assembly guide. Haiku on the 21 tasks with the new language: 98%, 18 of 21 (was 99%, 18 of 21). Asked for the phone holder again, it bolted the clamp and the tilt together by itself |
| 2026-12-24 12:34 | Everyday requests asked of Haiku: a phone holder for a bike, a hinged box and a hand-cranked gearbox. All built on the first version; the collision check found a mistake in each, and one more version cleared it (1 to 3 minutes each). The first phone holder had nothing in front of the phone, so the guide now asks what holds a thing in each direction, and says that a known weakness is to be fixed, not reported. New: a plane written inside a sketch is put right by itself, and attached parts that do not touch are reported. Still weak: no screws or nuts, and a clamp that only slides on from the end of the bar |
| 2026-12-24 12:17 | Moving parts, language 1.5: `hinge`, `slider`, `gears` and `attach`, real gear teeth with `gear(...)`, a check at each build of what runs into what, and sliders with a play button in the 3D view. The phone holder for a bike, asked of Qwen in the app: 16 minutes, ten versions, none without errors, so nothing was made. The app stopped it, as it should |
| 2026-12-24 12:10 | A README with a picture. The early experiments and the notes from before the rebuild are out of the main tree; the git tag `research-experiments` keeps them |
| 2026-12-24 11:45 | Fixed: the assistant looked up the language until its steps were used up, and made nothing. With a local model each look-up was cut short one step later, so it read the same again. Look-ups stay whole until the next build, a repeat is refused, and a run of them is one line in the chat. Language 1.4: a clean-up step before every build, params in edge rules, the shape `arch`. One short guide for every model, with at most one recipe, chosen by code. Haiku: 99% on 21 tasks, 18 passed; on the 20 tasks it did before, 94% became 99% (one run each). Decided: local models stay, without tuning only for them; new work is measured with Haiku, and with Opus before a release; the full browser suite runs before a release, the affected tests before a normal push |
| 2026-12-24 11:15 | New direction, as you asked: ambitious assemblies with moving parts, exploded views and assembly guides, developed with Haiku and Opus. The language and the guide stay the same for every model, and tuning for Qwen stops . The Qwen test that was running was stopped: 10 first designs with the new version, none fully right (best 81%), and no comparison with the live version. New releases R10 to R14; hardening comes last |
| 2026-12-24 10:20 | Why Qwen4 fell from 84% to 68%: most likely luck in the 84% run. Repeats with the version before the night and the one after it: valve body fully right in 1 of 4 and 2 of 4 tries (Haiku 8 of 10 and 10 of 10); fork bracket, first design only, 0 of 6 usable with both. What does go wrong on the fork: the drawing is read from the wrong side, and in 6 of 12 designs an edge was picked with a param, which the language refuses. Haiku with the new version: 96% on the 12 tasks (97% before), 93% on the nine new ones (92%) |
| 2026-12-24 08:45 | New warning when a joined shape fills an earlier through hole again, which is how the valve body goes wrong. The warning for a cut beside the body no longer speaks up when a cut trims a whole side off: that was a false alarm, live since 07:00. Benchmark version 2.0: 21 tasks count, with a new held-out text task |
| 2026-12-24 07:45 | Qwen4 35B without the recipes, on four weak parts, one try each: wall bracket 100%, valve body 60%, rope wheel 48%, fork bracket 27%. With them: 42% and 32%, 60% twice, 43% and 52%, 0% twice. So the recipes are not the main cause of the lower score: the valve body is the same, and the fork is still far below its earlier 82%. The bracket and fork gains can also come from two fixes made between the runs |
| 2026-12-24 06:45 | A second whole run of Qwen4 35B: 68%, after 69%. (Corrected at 08:20: this does not show that the drop is real. At temperature 0 both runs began with the same first design on every open task, so they were nearly one try.) The lower score comes from three parts: the fork bracket (82% to 0%), the valve body (100% to 60%) and the held-out pipe clamp (100% to 11%). On the fork it now looks up recipes first and then draws it the wrong way round. To find out next: do the recipes help or harm a small model |
| 2026-12-24 06:40 | A cut with some of its shapes beside the part gives a warning that names them; before, a hole could be missing without a word. When a model goes back from a clean part to an earlier version with a finding, the clean part is kept |
| 2026-12-24 05:40 | Fixed: saving a model of a thousand steps took more than 30 seconds, and now takes about one. Found by a storage test that had failed since the rebuild of 2026-12-23 and was not noticed. Recovery of a damaged autosave was right; its test looked for the old file format |
| 2026-12-24 05:30 | Language 1.3 and a better guide for the assistant: the build says where each step lies, which step split a part, where the body is in the numbers of the sketch, and which way an arc must turn; ten recipes to look up (box with lid, clip, bent tube, screw thread, gears and more); face names on the pictures; `expect` lines that check a size or a hole; a name that is set again gets its own name instead of an error |
| 2026-12-24 04:45 | Whole benchmark run of Qwen4 35B, one try for each task: 69%, 6 of 12 fully right. An earlier run, with language 1.2, had 84%. One try says little: the wall bracket got 100% and 42% within one night, with nearly the same guide. The three misses that cost most were a name used twice, holes on a face that looks down, and ventilation slots the wrong way round. The first two are handled since |
| 2026-12-24 03:15 | Qwen4 35B with thinking on, wall bracket only: 58%. It used its 15 minutes for two builds. Thinking stays off |
| 2026-12-24 03:00 | Nine new benchmark tasks on trial: five from a photo or a hand sketch with few sizes, four with complex geometry (a screw and a nut that fit, two gears that run, a pipe bend, a hinge). Checked by moving the parts in the computer, without an AI judge. Opus 5.6 98%, Haiku 5.5 92%, Qwen4 35B 38%. They do not count for the leaderboard yet |
| 2026-12-24 01:00 | Fixed in the app: the thread of a screw started inside its head and cut the head off. It starts at the free end of the rod now |
| 2026-12-23 21:30 | Pushed and live. Qwen4 35B tried the wall bracket once more: 0%. It drills the holes of the wall from its thin edge and switches between the upper and the lower edge. The error does not say yet which face it should use |
| 2026-12-23 21:15 | Qwen4 35B in 2-bit is the default local model, as you decided, because it won: 74% on three benchmark tasks against 18% for Qwen3.5 9B, and 100% on a drawing against 17%. One try each. It is still unreliable at the L-shaped wall bracket (47%, then 0% twice). Gemma 4 E4B got two of four very simple parts right. No more models are tested |
| 2026-12-23 21:10 | The app guards the memory: Qwen4 needs 9.5 GB free to start, and is stopped when the computer is nearly out of memory |
| 2026-12-23 21:05 | Help for local models, found by reading what they did: they are told which part is open; errors say that a hole is there already, which faces really meet, which step is below the ground, and which number lacks its unit; old steps are left out instead of being replaced by a placeholder; going back and forth between two wrong versions is noticed. An edge of a face that was cut in two is found now, for everybody |
| 2026-12-23 19:25 | All of today's work is in the app and pushed to GitHub: the Claude Code connection, print check, GLB and OBJ export, sweeps along edges, the user guide, the licences page, the Workshop style and the benchmark |
| 2026-12-23 19:15 | Qwen3.5 9B is the default local model for now, as you decided. Models are tested on very simple parts first, in this order: Qwen3.5 9B, Qwen4 35B in 2-bit, Gemma 4 E4B |
| 2026-12-23 18:45 | Fixed after the full browser run: tool windows in the Workshop style are as compact as before; a constraint badge no longer covers a sketch corner; where two bodies are level, a click takes the smaller one; the plan and benchmark pages no longer scroll sideways |
| 2026-12-23 18:10 | Benchmark of local models stopped to improve them first, as you asked. Why Qwen3.5 9B failed: one edit that did not fit cancelled all the others, and it sent the same edits until the time was up; a single row of holes with no spacing across it was refused; it writes about 10 tokens a second here; its picture file was on the disk but switched off, because it was never tested. The first two are fixed. The font of the Text tool stays, as you agreed |
| 2026-12-23 17:40 | Workshop is the style of the app, as you chose, with the cooler 3D view of Standard |
| 2026-12-23 17:20 | Ready on the working branch, in the app after the benchmark run ends: Claude Code can make and change the open part (tried for real: a wall hook in 28 s, a change in 9 s); print check panel; GLB and OBJ export; shell on joined bodies; sweep along body edges and a helix on a round edge; user guide with a page for every tool; licences page. The assistant may no longer say it made a change that was refused. Version history no longer lists the current version as an earlier one. The 38 old work folders and all merged branches are removed |
| 2026-12-23 17:05 | Interface review, done by using the app: larger, redrawn tool icons with the changed part in colour, tooltips that say what a tool does, menus with icons and explanations, a grouped project menu, quieter planes, axes and view buttons, show and hide at the end of each row, a clear Finish button in sketches, a shorter assistant panel, and a loaded sample that fills the view. Four styles to choose from . Decided: the default model is chosen when the benchmark is finished; the Claude Code connection and the three old features are being built |
| 2026-12-23 16:50 | Plan brought up to date with the benchmark round. Old branches checked: a print check panel, GLB and OBJ export, sweep along body edges, a user guide and a licences page were finished on 2026-12-17 and never merged |
| 2026-12-23 15:12 | Benchmark (ADR-020), in the app but not pushed yet: 12 tasks in three groups, 3 of them held out, marked by fixed checks and never by an AI. Runs Claude through Claude Code and local models through llama.cpp. New Benchmarks page with a leaderboard, model pages, all runs and comparisons, and a report for each run. Fixed on the way: a sketch on a left or back wall now stands upright |
| 2026-12-23 14:45 | Fixed: a hole on a thin floor under a tall wall drilled into the air, and suppressing a sketch together with its hole made the whole part vanish. The assistant's reports now name every face and say how to fix each error |
| 2026-12-23 14:00 | R7 rebuilt (ADR-019): the model is a program in a CAD language, and that text is the only source. New Program pane, new assistant loop that builds, looks and corrects, new file format 3 (older files still open), new `npm run cad` command. The geometry IR and its side files are gone |
| 2026-12-22 18:00 | R7 restore from IR history: an earlier model revision opens as a new project. The IR wins for depth, radius and one added circular cut; anything else is refused in words |
| 2026-12-22 16:00 | R7 revision history across saves: the project file keeps up to 20 earlier IR texts, newest first. Restoring from them needs the IR-to-model build, which is still open |
| 2026-12-22 14:00 | R9 version history: project menu lists the kept versions; each opens as a new project. The store keeps the latest autosave per session and the last replaced saved file |
| 2026-12-22 12:00 | R9: slider limits and step, and design variants with a variant bar. A slider or value edit inside a variant changes only that variant. Version history is not built yet |
| 2026-12-22 10:30 | R7 undo and redo: a saved file carries no IR text after undoing the only solid, and the 5 mm IR again after redo (regression test). Revision history across saves is not built yet |
| 2026-12-22 09:30 | Test fix: the shared camera-settle wait allows up to 30 s under parallel load (the check is unchanged) |
| 2026-12-22 01:00 | Test fix: the trim-join browser check waits up to 30 s for the rebuilt volume under parallel load (the assertion is unchanged) |
| 2026-12-22 00:20 | R7 IR-first: an applied IR change is saved straight away, so the file matches the model shown |
| 2026-12-21 23:50 | R7 third slice: the IR wins on open where it can be promoted; the change is unsaved until saved. Fixed a false warning from the model id |
| 2026-12-21 23:10 | R7 second slice: opening a project checks its stored IR text against the rebuilt model and warns when they differ. Importing a file keeps its IR text |
| 2026-12-21 22:30 | R7 first slice: project files carry the model as IR text when it is in the serializer's scope. Fixed the serializer so a fresh extrusion has an output body |
| 2026-12-21 21:10 | Live: SVG circular arcs and rounded corners import as arcs (I2 resolved). Fixed stale P8-00 and ellipse tests that expected text to be unbuilt |
| 2026-12-21 20:05 | Live: DXF and SVG import (browser-tested). R6 sweeps, lofts and threads complete. Issue I2 raised: SVG curves import as short lines |
| 2026-12-21 21:30 | Removed the per-feature AI write tools (ADR-016); fixed 8 unit tests that broke with Codex's text and spline work; decisions resolved: loop restarts on 5173 without asking, restart by hand after credits run out |
| 2026-12-21 19:10 | Loop set up: suggest, go, update the plan, push, restart the app, suggest next. Decisions panel holds issues and deviations (I, X, D) |
| 2026-12-21 18:30 | Sequential working method (no sub-agents). Per-feature AI write tools marked deprecated in favour of the IR (ADR-016, ADR-017) |
| 2026-12-20 21:50 | Live: linked Trim and Offset for copied body edges, and through-points spline drawing in sketches |
| 2026-12-20 22:06 | Live: sketch text placement, selectable and draggable anchor, Helvetiker outline rendering and profile generation |
| 2026-12-20 22:15 | Live: edit selected sketch text, height and rotation from the sketch box |
| 2026-12-20 22:25 | Built: shared AI CAD bridge validates registered tools, previews changes, confirms the current preview and uses document undo |
| 2026-12-20 22:33 | Live: assistant tool loop and read-only inspect_model, with tool support gated by model capability |
| 2026-12-20 22:41 | Live: assistant can propose a named parameter expression change, show the model preview and wait for Apply or Discard |
| 2026-12-20 22:45 | Live: assistant can propose a rectangular XY sketch and extrusion as a new body, preview it, and wait for Apply or Discard |
| 2026-12-20 22:47 | Live: assistant can also build a circular XY sketch and cylindrical extrusion with the same preview confirmation |
| 2026-12-20 22:52 | Live: assistant can cut a circular through-hole into a named body, using model sketch coordinates and explicit preview confirmation |
| 2026-12-20 22:56 | Live: assistant can revolve a closed sketch-line profile around one of its own lines, with an explicit preview confirmation |
| 2026-12-20 23:01 | Live: assistant can build a regular 3–32-sided polygon sketch and extrude it as a new body after preview confirmation |
| 2026-12-20 23:06 | Direction: shift AI CAD from a growing set of shape-specific tools to an editable, validated instruction language; keep current tools during migration |
| 2026-12-21 12:01 | Reviewed AI instruction-system design added: typed IR compiled into native features, revision-aware patches, capability discovery and staged legacy-tool migration |
| 2026-12-21 12:18 | Architecture revised: persistent bidirectional geometry-operation IR is canonical; compiler and serializer connect it to derived app model and manual UI edits |
| 2026-12-21 12:24 | User preference refined: geometry-first, kernel-facing language; AI checks draft geometry with renders and structured measurements, then can revise before confirmation |
| 2026-12-21 12:55 | Phase 0 current-state audit recorded: document persistence/history, UI and sketch edits, AI tools, preview and kernel paths mapped against canonical-IR target |
| 2026-12-21 13:04 | CAD geometry IR v1 contract drafted: typed graph, direct kernel-contract executor, reverse serialization, UI edits, migration and round-trip gates |
| 2026-12-21 14:08 | Isolated IR editor preview added: separate kernel session, viewport overlay and width edit through revision-checked graph delta; native document remains unchanged |
| 2026-12-21 16:15 | Current-model serializer added for solved line/circle/ellipse profiles, one-sided blind new-body extrusions and cuts; unsupported native feature graphs are refused explicitly |
| 2026-12-21 16:37 | IR preview edits now promote through a source-mapped, stale-revision-checked native transaction; extrusion-depth changes become named parameters and one undo step |
| 2026-12-21 16:44 | Added circular cut is now an IR graph edit with editable radius/depth, compiled preview and native sketch + cut promotion in one undo step |
| 2026-12-21 16:46 | Circular cut and radius/depth edits now survive re-serialization through native sketch constraints and extrusion feature source maps |
| 2026-12-21 17:26 | IR preview can add one circular new body or cut on the current body's source sketch plane; promotion reuses that native PlaneRef and creates a native sketch + extrude |
| 2026-12-18 19:40 | Live: copy body edges into a sketch; Everyday sketching (R4) complete except trimming and offsetting copied lines |
| 2026-12-18 19:05 | Live: automatic constraint suggestions, rounded rectangle, ellipse; Mechanical parts (R5) complete |
| 2026-12-18 15:38 | Live: thicken, draft, rib and surface; rotate about a sketch line; DXF and SVG import built |
| 2026-12-18 12:09 | Decided: the LGPL library must be replaceable at run time before release (ADR-007)
| 2026-12-18 08:38 | Decisions recorded: uniform scale, sketch entities, MIT licence, Haiku credit; rotate axis from a sketch line planned
| 2026-12-18 19:30 | Merged to main: sweep, loft, helix and threads, split and delete, import, icons-only toolbars, step-kind contract (ADR-015), move, rotate and scale with dialogs |
| 2026-12-14 21:06 | App shell and workspace |
| 2026-12-15 07:43 | Solid modelling engine |
| 2026-12-15 07:44 | 3D view, camera and selection |
| 2026-12-15 08:05 | Feature history, parameters and expressions |
| 2026-12-15 12:52 | Sketch drawing tools, on a test page |
| 2026-12-15 13:08 | AI backend with local and cloud models |
| 2026-12-15 13:18 | Sample part that rebuilds from its sizes |
| 2026-12-15 17:49 | Sketch constraint solver |
| 2026-12-15 18:16 | Assistant chat |
| 2026-12-15 18:38 | Feature list, tool dialogs and parameter table |
| 2026-12-15 19:10 | Saving engine |
| 2026-12-15 23:26 | Solver connected to the part |
| 2026-12-16 11:07 | Sketching in the app: draw, size, drag, finish and extrude |
| 2026-12-16 11:12 | This plan page |
| 2026-12-16 11:37 | Constraint tools and a clearer sketch toolbar |
| 2026-12-16 11:53 | Save, open and recover projects |
| 2026-12-16 12:23 | Export to STL and STEP |
| 2026-12-16 12:28 | Typed sizes no longer get lost |
| 2026-12-16 16:24 | New layout, click an area to extrude it, finished sketches in 3D |
| 2026-12-16 16:39 | Sketch on a face of the part, and sizes driven by names |
| 2026-12-16 17:29 | Named sizes can change while sketching, and extrudes from a face join or cut by themselves |
| 2026-12-16 17:53 | Sizes from a hole to an edge, and between parallel lines |
| 2026-12-16 18:21 | Hole button with screw sizes, and patterns in a line or around an axis |
| 2026-12-16 21:18 | Trim, extend, and rounded or cut corners in sketches |
| 2026-12-16 21:50 | Messages no longer cover the tools, and Extrude lists the current sketch first |
| 2026-12-16 22:27 | Mirror button, and quicker picking in Pattern and Hole |
| 2026-12-16 22:45 | Sizes survive rounded corners, and Trim and Fillet have their own buttons |
| 2026-12-16 23:06 | Plane button: sketch at any distance from a plane or a face |
| 2026-12-16 23:33 | Size labels can be dragged, only the hole moves when its distance changes, and two new constraints |
| 2026-12-17 00:43 | Your own planes can be clicked in the view, and cancelling a dialog brings the view back |
| 2026-12-17 02:36 | A plate keeps its size when you change a corner radius, and size lines follow a dragged label |
| 2026-12-17 03:04 | Combine: join, subtract or intersect solids |
| 2026-12-17 03:43 | Angled planes around an axis, an edge or a hole, and the plane dialog closes on the first OK |
| 2026-12-17 04:12 | Measure distances, areas, diameters and angles; 3MF export for 3D printing |
| 2026-12-17 08:26 | Measure shows its results at once, joined blocks get one clean face, and the angled plane dialog starts with an axis that fits |
| 2026-12-17 08:42 | One clean face on joined blocks taken back out: it broke some older parts |
| 2026-12-17 09:32 | A sketch with contradicting sizes no longer freezes the app, and opening a file no longer shows unsaved changes |
| 2026-12-17 13:17 | Offset and mirror in sketches, extrude up to a face, and a search for tools |
| 2026-12-17 15:08 | Patterns in sketches, dragging that keeps sizes and copies together, and one clean face on joined blocks |
| 2026-12-18 08:10 | Stored format for the remaining tools: move, rotate, scale, rib, draft, thicken and surface, ellipse, text and copied edges, DXF and SVG source, and slider steps (contract only) |

## Features

### Starting and editing sketches

| Feature | Status | Release | Note |
|---|---|---|---|
| Start a sketch from the app | live | R1 | On Top, Front and Right |
| Finish, cancel and reopen a sketch | live | R1 | |
| Drag points, lines and circles | live | R1 | |
| Undo inside a sketch | live | R1 | |
| See finished sketches in the 3D view | live | R2 | |
| Click a region to extrude it | live | R2 | |
| Sketch on a face of the solid | live | R4 | |
| Sketch planes at a distance from a plane or face | live | R5 | |
| Angled sketch planes | live | R5 | |
| Copy edges of the solid into a sketch | live | R4 | |
| Trim copied lines, keeping the source edge link | live | R4 | Trim stores a source parameter range, so it follows the linked body edge |
| Offset copied lines, keeping the source edge link | live | R4 | The offset relation follows the projected source edge as it changes |

### Sketch shapes

| Feature | Status | Release | Note |
|---|---|---|---|
| Line and closed chain | live | R1 | |
| Rectangle, by corner or centre | live | R1 | |
| Circle, by centre or three points | live | R1 | |
| Arc, three points, centre or tangent | live | R1 | |
| Polygon, slot and point | live | R1 | |
| Construction lines | live | R1 | |
| Snapping to points and alignment | live | R1 | |
| Trim and extend | live | R4 | |
| Offset | live | R4 | |
| Sketch fillet and chamfer | live | R4 | |
| Mirror in a sketch | live | R4 | |
| Patterns in a sketch | live | R4 | |
| Rounded rectangle and ellipse | live | R4 | |
| Spline | live | R4 | Smooth interpolating curve through picked sketch points |
| Text | live | R4 | Click baseline start, type a single line and press Enter; select placed text to edit its value, height and rotation |
| DXF and SVG import | live | R6 | Browser-tested at 1280 px. SVG circles, circular arcs and rounded corners stay arcs; other Bezier curves are short lines |
| Rotate axis from a line drawn in a sketch | live | R5 | |

### Dimensions and constraints

| Feature | Status | Release | Note |
|---|---|---|---|
| Length, distance, radius, diameter and angle | live | R1 | Resizes the shape |
| Named sizes in dimensions, such as width / 2 | live | R2 | |
| Point to line, and between parallel lines | live | R4 | |
| Real constraint solver | live | R0 | Used by the sample part |
| 11 constraint tools with symbols | live | R2 | Coincident, horizontal, vertical, parallel, perpendicular, tangent, equal, midpoint, concentric, symmetric, fix |
| Collinear and point on curve | live | R4 | |
| Shows what is free or fully defined | live | R1 | |
| Explains conflicting constraints | live | R0 | In plain words |
| Automatic constraint suggestions | live | R4 | |

### Solid modelling

| Feature | Status | Release | Note |
|---|---|---|---|
| Extrude and extrude cut | live | R0 | |
| Revolve and revolve cut | live | R0 | |
| Fillet, chamfer and shell | live | R0 | |
| Combine parts: union, subtract, intersect | live | R5 | |
| Hole, counterbore and countersink | live | R5 | |
| Linear and circular patterns | live | R5 | |
| Mirror a feature or the whole part | live | R5 | |
| Move, rotate and scale | live | R5 | |
| Split and delete parts | live | R5 | |
| Sweep and loft | live | R6 | |
| Sweep along the edges of a body, helix on a round edge | live | R9 | Picked in the view. |
| Helix and threads | live | R6 | ISO metric first, with printing clearance |
| Rib, draft and thicken | live | R6 | |
| Extrude up to a face | live | R5 | |
| Surface tools | live | R9 | After the solid tools |

### Features list and parameters

| Feature | Status | Release | Note |
|---|---|---|---|
| Edit, rename, suppress, delete, reorder | live | R0 | |
| Roll back to an earlier step | live | R0 | |
| Undo and redo | live | R0 | |
| Named sizes with units and formulas | live | R0 | |
| Failed steps explained, last good shape kept | live | R0 | |
| One Features list with planes, and Parts below | live | R2 | |
| Sliders, limits and design variants | live | R9 | Slider limits and step from the parameter menu; a slider drags the parameter's value. Design variants: add one, switch between Base and variants; a variant holds its own parameter values. Feature suppression per variant is not in the UI yet |

### Workspace

| Feature | Status | Release | Note |
|---|---|---|---|
| 3D view, view cube, section view | live | R0 | |
| Select faces, edges, points and parts | live | R0 | |
| Light and dark themes, keyboard shortcuts | live | R0 | |
| All tools in one top toolbar | live | R2 | Changes in sketch mode |
| Right-click menus | live | R2 | |
| Measure distances and angles | live | R5 | |
| Search for a tool | live | R5 | |

### Saving and files

| Feature | Status | Release | Note |
|---|---|---|---|
| Save, open, rename, copy and delete projects | live | R3 | |
| Autosave and crash recovery | live | R3 | |
| Project files to download and open | live | R3 | |
| STL and STEP export | live | R3 | |
| 3MF export | live | R5 | |
| STEP and STL import | live | R5 | |
| GLB and OBJ export | live | R9 | In the Export dialog. |
| Stored format for the remaining tools (P8-00) | live | R6 | Contract for the step kinds, sketch entities and DXF and SVG source (ADR-015). The step kinds it defines are live |
| Version history | live | R9 | Project menu lists the kept versions (autosaves and the last replaced saved file) with their times. Opening one makes a new project; the current project is unchanged |

### AI assistant

| Feature | Status | Release | Note |
|---|---|---|---|
| Chat with a local model | live | R0 | Gemma or Qwen on this Mac. Good for questions; too weak for reliable parts (D8) |
| Attach images to a message | live | R0 | |
| Claude and OpenAI models | live | R0 | Not yet tested with real keys |
| The model is a program in a CAD language | live | R7 | One text is the source for the tools, the assistant and the project file (ADR-019, `CAD_LANGUAGE.md`) |
| Program pane | live | R7 | The model as text beside the part: live errors at their line, apply as one undo step, open and download `.cad` files |
| AI creates complete parts | live | R7 | Writes the whole program: parameters, sketches and every feature kind. The quality depends on the model (D8) |
| AI reads and changes an existing part | live | R7 | Reads the program, sizes and pictures, and edits only the lines it needs |
| AI build, look and correct loop | live | R7 | Errors with their place and a hint, measured sizes, holes and print checks, pictures from chosen sides or cut open. Ends after 14 builds or when it is stuck |
| Use any other AI | live | R7 | Copy AI guide in the Program pane, then paste the program that comes back |
| Command line for programs | live | R7 | `npm run cad -- part.cad --render part.png` builds, measures and draws a part without the app |
| Benchmark for comparing models | live | R8 | 12 tasks that count: text to part, drawing to part, and changing a part. 9 more count from version 2.0: rough photos and sketches, and complex geometry. Fixed checks give every mark. `BENCHMARK.md` tells how to run it |
| Benchmarks page | live | R8 | Leaderboard, one page per model, all runs, two runs compared. New runs appear by themselves |
| First measurements of the models | live | R8 | Opus 5.6 100%, Haiku 5.5 99% on all 21 tasks, Qwen4 35B 68% (84% in a run with language 1.2), Gemma 4 E4B 0% |
| Language 1.3: accepts what small models write | live | R8 | Sizes without `param`, names for faces and edges, second names, names set again, `join` and `cut` as steps, `expect` lines, and errors that say what to write |
| Recipes the assistant can look up | live | R8 | Eleven short programs that show how: box with lid, clip, bent tube, screw thread, gears and more |
| Face names on the assistant's pictures | live | R8 | So a model can name the face it sees |
| Cuts all the way through go both ways | live | R8 | From a plane in the middle of a part. Also in the Extrude panel. A cut that misses the part is an error |
| Edits that fit are made, also when one does not | live | R8 | Before, one wrong line refused the whole group |
| Find out why Qwen4 fell from 84% to 68% | live | R8 | Most likely luck in the 84% run: the older version fails the same parts when it is tried again |
| Params in edge rules | live | R8 | `near: (0, width / 2, 0)` follows the param. |
| Clean-up step before every build | live | R8 | Puts right what can only mean one thing and tells the model. No AI, and never a guess about a size. On the first designs stored from earlier runs, Haiku went from 11 to 13 of 27 fully right, and Qwen stayed at 3 of 40. |
| Ready-made shape `arch` | live | R8 | Flat at one end and round at the other, for ears and lugs, without arcs. |
| Right first time as a score of its own | live | R8 | The share of tasks that pass with the first version a model builds, on the Benchmarks page beside the final score. It shows whether the language is easy, not how well a model repairs. Haiku: 10 to 13 of 21 |
| One guide for every model | live | R10 | The same short guide for all, with details on request |
| Everyday requests as tests | built | R10 | On trial, so they count in no score yet (ADR-026): a box for screws, a toy car, a gearbox, a phone holder for a bike, a turntable with a motor, and one held-out task. Marked by code on whether the thing works. Still open: Haiku puts collars on the axles of the car, so that its wheels cannot be put on. The build says so, and Haiku leaves it |
| New model check in one command | live | R10 | `npm run bench -- --check MODEL` runs all tasks and those on trial, puts the run on the Benchmarks page and prints how the model compares. Any Claude model works by its name. It stops at once for a wrong name, and goes on where it paused when the command is given again |
| Claude models in the app tried with a real key | planned | R10 | You add the key yourself. Until then Haiku and Opus design through Claude Code |
| Harder benchmark tasks | building | R8 | All nine count from version 2.0, decided 2026-12-24. The held-out clamp is replaced by a tube cap. Next: a whole run of each model |
| CAD tools in Claude Code | live | R8 | Make parts with your own Claude plan; they appear in the open app |
| Choose the default model | live | R8 | Qwen4 35B in 2-bit |
| Photo to editable part | live | R14 | A click on the picture lays it over the part, with a slider between the two. The message box asks for one known size when there is none |
| Hollowing a loft | live | R9 | Shell works on a loft between two flat ends, such as a square to round adapter or a funnel, open at one end or both. Before, it failed, and with both ends open it never finished |
| Shows the sizes it guessed | live | R14 | Under the reply: every size that was not in the message, to correct at once without the assistant. Worked out by code from the two texts, so it works the same for every model. It takes the place of asking first, which would cost a round for each part |

### Assemblies and moving parts

| Feature | Status | Release | Note |
|---|---|---|---|
| Design of assemblies in the CAD language | live | R11 | A part is a body, all parts are in one program in their assembled place, and joints are lines of their own (ADR-022). Chosen in autonomous mode; you can change it |
| Several parts in one model, one part used many times | live | R11 | `copy: true` on `place`, `move` or `rotate`. The parts list counts copies as one part, and the faces of a copy have names of their own (ADR-024) |
| Place parts by how they fit | live | R11 | `place(wheel, axis: wheel.side(bore), around: frame.side(axle_hole))`: a face on a face, an axis on an axis, or both, with no coordinates (ADR-024). Chosen in autonomous mode; you can change it |
| Fits and play | live | R11 | `rod + sliding` in any size: tight 0.1 mm, sliding 0.3 mm, loose 0.5 mm. Usual values for home 3D printers, not measured on yours; a program can have its own |
| Standard parts | live | R11 | `screw("M5", length: 20 mm, ...)`, `nut`, `washer`, `bearing` and `insert` (brass, for printed parts), with ISO sizes from M2 to M12 and ten bearings (ADR-023). The build says which hole a screw needs |
| Motors | live | R11 | `motor("NEMA17", at: ..., facing: ...)`, NEMA 23, 28BYJ-48 and the SG90 servo, with shaft and screw holes. The build says when a screw is too long for the motor, when there is no room for it, and when a wheel on its shaft has no joint. The MG996R and N20 are left out until a datasheet with the distance of their holes is found. SG90 copies differ by some tenths: measure yours |
| Parts list | live | R11 | What to make and what to buy, counted. The Parts button at the foot of the 3D view, and in every build report |
| Check that parts do not overlap | live | R11 | Measured by code. The assistant hears which two parts collide and where |
| The build says what blocks a part | live | R11 | When a part cannot be put in, a warning names the step in the way and what to change, such as a cap that is one piece with its axle |
| The build checks what sits on a motor | live | R11 | A hole too wide for the shaft to turn it, a shaft that stands out at the far side and how far, and a motor that turns nothing |
| Joints: hinge, slider, attach | live | R12 | With limits, such as 0 to 110 degrees |
| Gears that drive each other | live | R12 | `gear(teeth, module)` draws real teeth, and the second gear takes its place from the first. Turning one turns the rest |
| A gear that slides a rack | live | R12 | `rack(teeth, meets: gear)` draws a straight bar with teeth against its gear. It slides as far as its teeth or its slider allow |
| Belts and pulleys | live | R12 | `pulley(teeth)` draws a GT2 pulley with its grooves. The second one gets its place from the length of the belt, so the belt is one you can buy. `belt(from, to)` draws the belt, and it is in the parts list under what to buy. The tooth sizes are the usual published ones, not yet compared with a maker's sheet or a print |
| Worm gears | live | R12 | `worm(module)` draws the screw, and `gear(teeth, meets: worm)` on a plane at a right angle becomes its wheel. The wheel is a plain slanted gear, not hollowed round the worm: fine for hand-driven and light parts, not for heavy loads. Not yet printed |
| Slanted gear teeth | live | R12 | `gear(..., helix: 20 deg)`. The second gear takes the opposite slant by itself |
| Places that follow a changed size | live | R12 | Change a belt length, a number of teeth or the length of a worm in the side panel, and the parts that depend on it move along |
| Move the assembly in the 3D view | live | R12 | Drag a part that can move, or use the slider and the play button of its joint |
| Check for collisions over the whole movement | live | R12 | Every joint is moved through its range at each build. Warnings say which parts meet, at which angle and where. One joint at a time |
| Benchmark tasks for assemblies | built | R12 | On trial, so they count in no score yet (ADR-025): a drawer, bolted plates, a cart with wheels, and one held-out task. Marked by code: parts, bought parts, joints, collisions and the order of assembly. Haiku on its first try: 97%, all three open tasks fully right. Taking them into the score needs a new benchmark version and a new run of each model |
| Insert screws, nuts, washers and bearings, by hand | live | R11 | The Insert button: click the holes, and the size and length are proposed |
| Insert a motor or a servo, by hand | live | R11 | Pick the type and click the face: the holes it needs are cut with it |
| Fit two parts together, by hand | live | R11 | The Place button: click a face or a hole on each, and one moves into place |
| Hinge, slider and fixed joints, by hand | live | R12 | The Joint button: click the two parts and the axis, with limits; gears and belts that are drawn are linked here too |
| Brass inserts for 3D printed parts, by hand | live | R11 | Threaded inserts M2 to M5 that are melted in with a soldering iron: the Hole tool makes the hole a little too small on purpose, Insert puts the insert in and proposes a bolt that ends in it. A wrong hole or a thin wall gets a warning |
| Gears, pulleys and belts, by hand | live | R12 | The Gears button: two gears, a gear and a rack, two pulleys with a belt, or a worm and its wheel, on the shaft you click, turning together at once |

### Drawings and assembly guides

| Feature | Status | Release | Note |
|---|---|---|---|
| Line drawings from any side | live | R13 | The Drawing button on the part bar: front, top and right view and one from the corner, with hidden lines dashed. One A4 sheet at a true scale for each part to make. `npm run cad -- part.cad --drawing part.html` does the same |
| Sizes on a drawing | live | R13 | Measured from the finished shape: distances from one corner, holes with diameter and depth, and radii. With very many places only some get a size, and the sheet says so. Slopes and chamfers have their angle and their ends, countersinks their diameter and angle. A face that leans two ways has no size, and more than 12 slopes on one side, as on a gear, are left out with a note |
| Exploded view | live | R13 | The Take apart slider at the foot of the 3D view. The way out and the order come from the shapes alone. A part that has no way in is reported |
| Exploded view by hand | live | R13 | With the parts apart, drag one to put it somewhere else, along one direction at a time. What lies over it goes along. The program keeps the place as `explode(lid, by: (0, 0, 40 mm))`, the first picture of the guide uses it, undo takes it back, and Automatic forgets it (ADR-027) |
| Numbers and parts list on the drawing | live | R13 | The first picture of the assembly guide: all parts drawn apart, each with its number in the parts list |
| Step-by-step assembly guide | live | R13 | The Guide button at the foot of the 3D view. One picture for each step, screws with their washers and nuts in one step. Order, pictures and words all come from code, so the guide cannot say what the design does not do. Chosen in autonomous mode; you can ask for words by the assistant. `npm run cad -- part.cad --guide steps.html` does the same |
| Save as PDF and SVG | live | R13 | The guide and the drawings print, save as a PDF or as a web page. Drawings also save as SVG files |

### Code and ways of working

| Feature | Status | Release | Note |
|---|---|---|---|
| A README worth reading | live | R10 | What the app does, a picture, how to start, an example and how the code is laid out |
| Early experiments and old notes out of the main tree | live | R10 | The git tag `research-experiments` keeps them |
| File names that say what is tested | live | R10 | 118 test files carried old mission numbers or a screen size. Each is named after what it tests |
| Faster checks | live | R10 | Only the tests a change can affect during work and before a push, and the full run before a release |
| Language frozen between releases | planned | R10 | Changes to the language only when they help Haiku and Opus too, measured on open tasks |

### Printing and quality

| Feature | Status | Release | Note |
|---|---|---|---|
| Thin walls, small holes and overhangs | live | R9 | The assistant gets a print check in its report. There is a panel for you too |
| Automatic tests on every change | live | R0 | |
| Speed on large parts | live | R9 | Measured on this Mac: 100 steps in 2.6 s, 60 parts in 2.3 s, a plate with 400 holes in 2.5 s and with 625 in 5 s. Before, more than about 250 holes in one sketch could not be built, because the sketch solver ran out of memory |
| User guide and licences page | live | R9 | Updated to the app of today. |
