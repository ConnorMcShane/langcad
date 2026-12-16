// Public API of @cad/solver. Headless: no React, Three.js or DOM types. planegcs types never appear here.
//
//   createSolver()       loads planegcs once; returns solve() and beginDrag() as synchronous calls (Node, tests)
//   createSolverClient() typed promise client: time limits, cancellation and restarts; latest-wins for drag moves
//   createBrowserSolverEndpoint() the module worker for the client (browser only)
//   createInProcessSolverEndpoint() the same solver in this thread (Node and tests)
//   validateSketch()     plain-language input diagnostics, without solving
//   suggestConstraints() pure auto-constraint suggestions for a newly drawn entity
//   applySolution()      pure: writes solved coordinates into a copy of the sketch

export { createSolver, type Solver } from './solver';
export {
  createSolverClient,
  isSolverFailure,
  SolverFailure,
  DEFAULT_SOLVE_TIMEOUT_MS,
  DEFAULT_ACK_TIMEOUT_MS,
  type SolverClient,
  type SolverClientOptions,
  type SolveCallOptions,
  type SolverFailureReason,
  type DragMoveResult,
  type DragBeginResult,
  type MessageEndpoint,
} from './client';
export { createBrowserSolverEndpoint } from './browser';
export { createInProcessSolverEndpoint } from './in-process';
export { validateSketch } from './validate';
export { suggestConstraints } from './suggest';
export { applySolution } from './apply';
export { VERIFY_TOL } from './solve';
export type { DragSession, DragBegin } from './drag';
export type * from './types';
export { SKETCH_ORIGIN_ID } from './types';
