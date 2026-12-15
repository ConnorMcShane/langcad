// Public API of @cad/solver. Headless: no React, Three.js or DOM types. planegcs types never appear here.
//
//   createSolver()       loads planegcs once; returns solve() and beginDrag() as synchronous calls (Node, tests)
//   createSolverClient() typed promise client for the module worker (browser); latest-wins for drag moves
//   validateSketch()     plain-language input diagnostics, without solving
//   suggestConstraints() pure auto-constraint suggestions for a newly drawn entity
//   applySolution()      pure: writes solved coordinates into a copy of the sketch

export { createSolver, type Solver } from './solver';
export { createSolverClient, type SolverClient, type DragMoveResult, type DragBeginResult, type MessageEndpoint } from './client';
export { validateSketch } from './validate';
export { suggestConstraints } from './suggest';
export { applySolution } from './apply';
export { VERIFY_TOL } from './solve';
export type { DragSession, DragBegin } from './drag';
export type * from './types';
