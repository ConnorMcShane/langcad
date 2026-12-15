// Message contract between the page and the kernel worker (PoC only).
export interface RunRequest {
  type: 'run';
  // 'default' lets each library locate its own wasm; 'vite-url' passes a Vite-resolved asset URL.
  wasmMode: 'default' | 'vite-url';
}

export interface KernelResult {
  type: 'result';
  ok: boolean;
  error?: string;
  crossOriginIsolated: boolean;
  hasSharedArrayBuffer: boolean;
  occt?: { initMs: number; cutVolume: number; expectedVolume: number; relErr: number };
  replicad?: { initMs: number; cutVolume: number; expectedVolume: number; relErr: number };
}
