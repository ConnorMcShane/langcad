/// <reference types="vite/client" />
// Vite resolves `?url` imports to the asset URL of the wasm binary.
declare module 'occt-wasm/dist/occt-wasm.wasm?url' {
  const url: string;
  export default url;
}
// The Emscripten glue shipped inside occt-wasm has no declaration file. Its default export is the module factory.
declare module 'occt-wasm/dist/occt-wasm.js' {
  const factory: (options: Record<string, unknown>) => Promise<unknown>;
  export default factory;
}
