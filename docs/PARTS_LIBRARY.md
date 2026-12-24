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

## Next, in order

1. (done) Adafruit breakouts.
2. (done) Adafruit screens, lights and small controller boards.
3. Raspberry Pi (Zero 2 W, Pico 2, 3B+, cameras, HATs), Arduino (Nano, Mega, Micro, Uno R4), ESP32 DevKit, Teensy, STM32.
4. Pololu motor and stepper drivers, regulators and geared motors.
5. Battery holders, cells, power supplies, sockets for power and USB-C.
6. Fans, heat sinks, speakers, audio jacks.
7. Switches, buttons, arcade buttons, keypads, knobs.
8. Magnets, standoffs, springs, hinges, couplings, linear bearings, pillow blocks, rails, wheels, propellers.
9. Lamp holders and bulbs (ready-made certified sets only), brushless motors, linear actuators.

## Left out, and why

| Part | Reason |
|---|---|
| MG996R servo | no drawing found that gives its holes |
| 685 bearing | its width differs between the open and the shielded one |
| Small brushless motors | shops disagree, and no drawing of a maker was found yet |
| Small screens of no known make (GY-, KY- and the like) | makers differ and none publishes a drawing; the Adafruit ones are in instead |
| OLED 1.12 inch, 1.5 inch and the 0.96 inch colour one | no drawing that shows both the holes and the picture |
| Noctua fans | the site refuses to be read; another maker will be used |

## Design decisions, for an ADR

- One table for each kind of thing in `parts/`, joined in `part-library.ts`. A test fails when a name is used twice.
- `find_part("all")` names the groups and how many are in each; the name of a group lists it. The language guide lists no parts.
- The guide names only the common motors and bearings; the others are found by the search.
- The kernel test builds 6 parts at once and is split over 4 files, so that it stays quick as the library grows.
