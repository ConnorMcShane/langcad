# The parts library: what is in it, what is next

The library holds things people buy and design round (ADR-032). This page is its backlog and its log. The data is the truth: `packages/document/src/data/parts/` (one file for each kind of thing), and `motors.ts` and `standard-parts.ts` for the parts that have a step of their own.

## Rules for an entry

- Every entry names the page or the drawing its sizes were read from. What was not in there is in `guessed`, in plain words.
- A part whose fixing has no source is left out, and listed below with the reason.
- A module that many makers sell names the one whose drawing was used, and `note` says that others differ.
- Screws, nuts, washers, bearings, inserts, motors, gears, pulleys and belts grow in their own tables, never as `part(...)`.

## Log

| Batch | What | Added |
|---|---|---|
| 0 | Room to grow: one file for each kind, checks of the data, a search that ranks, groups, and cylinders on their side, hexagons, cones and loose parts | 0 (15 were there) |
| 1 | Motors (steppers, servos, geared and plain DC motors) and metric ball bearings | 23 motors, about 60 bearings |
| 2 | Small boards by Adafruit: sensors, amplifiers, motor drivers, power, clocks, GPS, radio; and boards that go on a Raspberry Pi | 74 boards, 6 Raspberry Pi hats |
| 3 | Screens (OLED, colour, touch, e-paper), LED rings, sticks, matrices and number displays, and the Feather, QT Py and ItsyBitsy boards | 12 screens, 11 lights, 17 boards |
| 4 | Pololu: motor, stepper and servo drivers, voltage regulators, relays, power switches, three sensors; motor brackets, hubs, wheels, ball casters; microswitches, a rocker and a toggle switch; battery holders | 34 boards, 20 for motion and brackets, 5 switches, 6 battery holders |
| 5 | For the console and the synth: speakers, buzzers, a microphone, sockets of 3.5 and 6.35 mm, an XLR socket; tactile, arcade, plastic and metal push buttons, a slide switch, encoders with a nut, knobs; the holder of a lamp cord set and its shade rings | 16 for sound and its sockets, 23 buttons, switches, encoders and knobs, 3 for lamps |
| 6 | More Raspberry Pi, Arduino, ESP32 and Teensy boards and four Raspberry Pi cameras; batteries, holders for 18650 cells, a power socket; fans and blowers from 20 to 120 mm; linear bearings, their blocks, a rod support and couplings | 11 boards, 4 cameras, 10 for power, 13 for cooling, 13 for motion |
| 7 | Hardware: standoffs and spacers for M2.5 and M3, magnets, the nut of a T8 lead screw, small linear actuators; a phone keypad, the Seeed XIAO, and boards for encoders and keys | 29 for hardware, 5 for motion, 6 boards and controls |
| 8 | Linear rails MGN7 to MGN15 with their carriages, aluminium profile 20 x 20, USB-C sockets for a panel, LED bulbs, coin cells, a D cell, a heat sink. The search is three times as quick | 19 for motion, 5 profiles, 2 sockets, 5 bulbs, 5 cells, 1 heat sink |
| 9 | Brushless motors for drones, from the drawings of T-Motor; STM32 Nucleo-64 and Nucleo-32, two SparkFun boards, a Waveshare screen | 6 motors, 4 boards, 1 screen |
| 10 | Metal hinges from 30 to 60 mm, aluminium profile 20 x 40 | 4 hinges, 5 profiles |
| 11 | More for the synth, the console and lamps: 9 mm potentiometers, knobs with a skirt, thin keypads, the low Choc key switch, two 8 cm speakers, holders E14 of ready cord sets and their ring | 16 controls, 2 speakers, 3 for lamps |
| 12 | Key switches whose stems take a real key cap: the cross of MX with a cover that gets narrower, the two slits of Choc; and a bought key cap | 1 key cap, 2 corrected |
| 13 | Propellers of 3, 5, 6, 7 and 10 inch as a hub and the room that the blades sweep; ball bearings with a flange; compression springs; aluminium profile 30 x 30; standoffs of 35 and 40 mm, with a stud up to 30 mm, and for M2, M2.5 and M4 | 6 propellers, 13 bearings (in their own table), 16 springs, 5 profiles, 22 standoffs |

The words that a person gives their own part count as much as its name (batch 10): without that, bulbs in the library came before a person's own lamp holder. Run the tests of `apps/web/src/library` and `apps/web/src/modelling` with each batch as well: they search the same library.

A part that another part is pushed on (a stem, a shaft, a plug) is drawn with the shape that the other one needs, and a test puts the two together: a round post in place of the cross of a key switch gave warnings for right key caps (batch 12).

A bearing with a flange lies as a screw does (batch 13): `at` is on the face that the flange rests on and `facing:` points out of the hole. A plain bearing starts at `at` and goes the way it faces.

After batch 13 parts are added when a project needs them. The list under Next is kept for that, not as work to do.

## How many there are

After batch 13: 455 parts. Hardware 87, motion 62, controls 58, sensors 45, power 42, boards 37, lights 26, motor drivers 23, add-on boards 19, sound 18, screens 15, cooling 14, connectors 9. Motors, ball bearings, screws, nuts, washers and inserts are counted apart: they have tables of their own.

## Next, in order

1. (done) Adafruit breakouts.
2. (done) Adafruit screens, lights and small controller boards.
3. (done) For the smart home console and the small synth, and the holder of a lamp cord set.
4. (done, but for the ones under Left out) Raspberry Pi, Arduino, ESP32, Teensy. Still to do: more of SparkFun and Waveshare, Nucleo-144.
5. (done) Pololu drivers, regulators, brackets and wheels.
6. (cells and USB-C sockets done) The C cell, holders for coin cells (one to solder: RS 185-4664 has a drawing), ready mains adapters.
7. (begun) Larger heat sinks.
8. (begun) More keypads and knobs.
9. (springs, profile 30 x 30, propellers and standoffs done) Plastic hinges, flanged bearing blocks.
10. (done) Bulbs and brushless motors. Smaller motors, 1103 to 2207, when a drawing is found.

## Left out, and why

| Part | Reason |
|---|---|
| MG996R servo | no drawing found that gives its holes |
| 685 bearing | its width differs between the open and the shielded one |
| Small brushless motors, 1103 to 2207 | shops disagree, and no drawing of a maker was found yet; 2212 to 3115 are in |
| Other Waveshare screens (1.28, 1.69, 2.4 and 7 inch, e-paper) | their pages did not load, or the drawing is in an archive, which needs the user's yes |
| Propellers of 3 inch for small motors, held by two screws (HQProp T3x2.9x3 and the like) | the page does not say how far apart the two screws are |
| Propellers with 3 blades of 10 inch (HQProp MacroQuad 10x4.5x3, 10x5x3), and Gemfan ones | their sizes are only in a picture, or the site could not be read |
| Standoffs M3 of 45 mm and longer | no data sheet of Würth at the numbers tried |
| Bearing F684 | no page of NSK for it |
| Small screens of no known make (GY-, KY- and the like) | makers differ and none publishes a drawing; the Adafruit ones are in instead |
| OLED 1.12 inch, 1.5 inch and the 0.96 inch colour one | no drawing that shows both the holes and the picture |
| Microswitch with a roller (Pololu 1404) | the drawing does not say how high its roller stands |
| Bracket for the yellow plastic gear motor (Pololu 2670) | the drawing does not place its holes over its foot |
| Dual MC33926 shield (Pololu 2503) | its holes are not dimensioned |
| Aluminium standoffs of Pololu | threads in inches; metric ones of another maker come later |
| Noctua fans | the site refuses to be read; another maker will be used |
| Arduino Mega 2560 | the drawing in its data sheet does not place its holes |
| Blowers 5020 and 7530 (Sunon) | one of their holes is not placed by a number |
| HC-SR04 distance sensor | the drawing found does not say how wide and how far apart its two eyes are, and gives two lengths for its board |
| Flight controller with speed controllers (SpeedyBee F405 V4) | its page gives two different sizes |
| Bearing block KFL08 | shops give 36 and 37 between its holes, and no drawing of a maker was found |
| Open mains power supplies (Mean Well LRS) and mains inlets | their terminals are for people who may wire mains; a ready adapter and the DC socket are in instead |
| Keypads Adafruit 3844 and 3845 | only their outline is given, not how they are fixed |
| NeoTrellis, NeoSlider, PyPortal (Adafruit) | the direction of the holes, or the place of the lever or the picture, is not clear from the drawing |
| Lamp cord sets by name (IKEA SKAFTET, JÄLLBY, SUNNEBY, HAVSDJUP; AVSL) | their pages do not give both the hole that the shade needs and the size of the holder; a holder with a dimensioned drawing is in instead |
| LED Lamp Kit 001 (Bambu Lab), a 5 V light made for printed lamps | wanted, but the pages that give its size (about 59.5 x 8.3 in a search result) refuse to be read: measure one, or read them in a browser |
| Holder GU10, and the Vimar rings by themselves | no drawing with the hole and the fixing |
| XLR socket with 3 pins (Neutrik NC3FD-L-1) | its drawing could not be opened; the one with 5 pins is in |
| Enclosed speaker (Adafruit 4445), piezo disc in a case (1739), TDK PS1440 and PS1720 | holes, height or pins not clear from what was read |
| Arcade button 100 mm, latching button 12 mm (Adafruit 1185, 1683) | no drawing seen that gives what matters |

## Design decisions, for an ADR

- One table for each kind of thing in `parts/`, joined in `part-library.ts`. A test fails when a name is used twice.
- `find_part("all")` names the groups and how many are in each; the name of a group lists it. The language guide lists no parts.
- The guide names only the common motors and bearings; the others are found by the search.
- The kernel test builds 6 parts at once and is split over 4 files, so that it stays quick as the library grows.
