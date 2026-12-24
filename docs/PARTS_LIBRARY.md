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

## Next, in order

1. (done) Adafruit breakouts.
2. (done) Adafruit screens, lights and small controller boards.
3. (done) For the smart home console and the small synth, and the holder of a lamp cord set.
4. Raspberry Pi (Zero 2 W, Pico 2, 3B+, cameras, HATs), Arduino (Nano, Mega, Micro, Uno R4), ESP32 DevKit, Teensy, STM32.
5. (done) Pololu drivers, regulators, brackets and wheels.
6. Cells, holders for 18650, power supplies, sockets for power and USB-C.
7. Fans, heat sinks.
8. Keypads, more knobs.
9. Magnets, standoffs, springs, hinges, couplings, linear bearings, pillow blocks, rails, propellers.
10. Bulbs, brushless motors, linear actuators.

## Left out, and why

| Part | Reason |
|---|---|
| MG996R servo | no drawing found that gives its holes |
| 685 bearing | its width differs between the open and the shielded one |
| Small brushless motors | shops disagree, and no drawing of a maker was found yet |
| Small screens of no known make (GY-, KY- and the like) | makers differ and none publishes a drawing; the Adafruit ones are in instead |
| OLED 1.12 inch, 1.5 inch and the 0.96 inch colour one | no drawing that shows both the holes and the picture |
| Microswitch with a roller (Pololu 1404) | the drawing does not say how high its roller stands |
| Bracket for the yellow plastic gear motor (Pololu 2670) | the drawing does not place its holes over its foot |
| Dual MC33926 shield (Pololu 2503) | its holes are not dimensioned |
| Aluminium standoffs of Pololu | threads in inches; metric ones of another maker come later |
| Noctua fans | the site refuses to be read; another maker will be used |
| Lamp cord sets by name (IKEA SKAFTET, JÄLLBY, SUNNEBY, HAVSDJUP; AVSL) | their pages do not give both the hole that the shade needs and the size of the holder; a holder with a dimensioned drawing is in instead |
| XLR socket with 3 pins (Neutrik NC3FD-L-1) | its drawing could not be opened; the one with 5 pins is in |
| Enclosed speaker (Adafruit 4445), piezo disc in a case (1739), TDK PS1440 and PS1720 | holes, height or pins not clear from what was read |
| Arcade button 100 mm, latching button 12 mm (Adafruit 1185, 1683) | no drawing seen that gives what matters |

## Design decisions, for an ADR

- One table for each kind of thing in `parts/`, joined in `part-library.ts`. A test fails when a name is used twice.
- `find_part("all")` names the groups and how many are in each; the name of a group lists it. The language guide lists no parts.
- The guide names only the common motors and bearings; the others are found by the search.
- The kernel test builds 6 parts at once and is split over 4 files, so that it stays quick as the library grows.
