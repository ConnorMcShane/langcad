export { bodyMap, compileProgram, titleOf, type Compiled, type SheetMark, type SheetView, type CompileOptions } from './compile';
export { parseProgram, positionOf, quoteName, type Diag, type Fix, type Program, type SourceSpan, type Statement } from './syntax';
export { differences, follow, printProgram, reconcile, sizesTogether, type Difference } from './reconcile';
export { printAxis, printFeature } from './print';
export { jointLines, printJoint, withJoint, withoutJoint, type JointKind, type JointLine } from './joint-lines';
export { BELT_WIDE, drawnWheels, gearLines, withGears, type DrawnWheel, type GearChoice, type GearKind } from './gear-lines';
export { nameRepeats, type Renamed } from './repeats';
export type { Joint, JointAxis } from './joints';
export { withMark, withoutMark, type NewMark } from './sheet';
export { withLook, type Look } from './look';
export { withExploded, withoutExploded } from './exploded';
export { beltLength, beltsOf, GT2, type Belt } from './belts';
export { tidyProgram, type Tidied } from './tidy';
export { OPS, OP_BY_NAME, type OpSpec, type ArgSpec } from './catalog';
export { languageReference, languageSkill } from './skill';

/**
 * The version of the CAD language: its steps, their settings and what they mean. Raise the last number for an addition, the first for a
 * change that gives an existing program another shape. Benchmark runs record it.
 */
export const LANGUAGE_VERSION = '1.27';
