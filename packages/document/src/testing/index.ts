// Test doubles and fixtures. Not part of the application bundle: import from "@cad/document/testing".
export { FakeKernel, KernelError, type FakeKernelOptions } from './fake-kernel';
export { FakeSolver } from './fake-solver';
export { sampleDocument, replaceFeature, setParamExpr, edgeRef } from './fixtures';
export { modelMeaning } from './same-model';
