// Test-only declarations for the real kernel's imports, which are typed in packages/kernel/src/env.d.ts.
// Production code never imports the kernel, so these shims are not part of the document build.
declare module 'occt-wasm/dist/occt-wasm.js' {
  const factory: (options: Record<string, unknown>) => Promise<unknown>;
  export default factory;
}
