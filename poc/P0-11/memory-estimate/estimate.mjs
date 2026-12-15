// P0-11 memory estimator for local GGUF candidates on a 16 GiB Apple M2.
//
// Inputs are real values, not guesses:
//  - file sizes: Hugging Face tree API listings (ggml-org/*, unsloth/*, Qwen/*, mistralai/*),
//    fetched 2026-12-14 via https://huggingface.co/api/models/<repo>/tree/main?recursive=true
//  - architecture: config.json of the source model (raw/main/config.json on huggingface.co)
//
// What is ESTIMATED (not measured): KV cache bytes per token from the formula below, a fixed
// compute-buffer allowance, and the assumption that llama.cpp stores f16 KV unless told otherwise.
// Nothing here has been run through llama-server; measure with `llama-server --verbose` before trusting.
//
// Run: node estimate.mjs

const GIB = 1024 ** 3;
const F16 = 2; // bytes per element for f16 KV
const Q8 = 1;  // approx bytes per element for q8_0 KV (ignores per-block scale overhead)
const COMPUTE_BUFFER_GIB = 0.6; // ASSUMPTION: Metal compute buffers + graph, order of magnitude only

// Per-token KV bytes for a dense attention stack where every layer stores its own K and V.
function kvBytesPerToken({ layers, kvHeads, headDim, bytes }) {
  return layers * 2 * kvHeads * headDim * bytes;
}

// Gemma 4 E4B / E2B: hybrid sliding-window (512) + global layers; last `shared` layers reuse
// earlier KV (num_kv_shared_layers). Sliding layers only hold `window` tokens.
function gemma4KvBytes({ layerTypes, shared, kvHeads, slidingHeadDim, globalHeadDim, window, ctx, bytes, sharingApplied }) {
  const n = layerTypes.length;
  const ownLayers = sharingApplied ? layerTypes.slice(0, n - shared) : layerTypes;
  let total = 0;
  for (const t of ownLayers) {
    if (t === 'sliding_attention') {
      total += Math.min(ctx, window) * 2 * kvHeads * slidingHeadDim * bytes;
    } else {
      total += ctx * 2 * kvHeads * globalHeadDim * bytes;
    }
  }
  return total;
}

// Qwen3.5 hybrid: only full_attention layers keep a growing KV; linear_attention (Gated DeltaNet)
// layers keep a fixed-size recurrent state, independent of context length. The state size here is
// an ESTIMATE: heads * key_dim * value_dim * 4 bytes (f32) per linear layer, plus conv state (ignored).
function qwen35Bytes({ layerTypes, kvHeads, headDim, linearValueHeads, linearKeyDim, linearValueDim, ctx, bytes }) {
  const fullLayers = layerTypes.filter((t) => t === 'full_attention').length;
  const linearLayers = layerTypes.length - fullLayers;
  const kv = ctx * fullLayers * 2 * kvHeads * headDim * bytes;
  const state = linearLayers * linearValueHeads * linearKeyDim * linearValueDim * 4; // ESTIMATE
  return { kv, state };
}

const qwen35Layers = Array.from({ length: 32 }, (_, i) => ((i + 1) % 4 === 0 ? 'full_attention' : 'linear_attention'));
// Gemma 4 E4B: layer_types from config.json; full attention every 6th layer, last layer global.
const gemma4e4bLayers = Array.from({ length: 42 }, (_, i) => ((i + 1) % 6 === 0 || i === 41 ? 'full_attention' : 'sliding_attention'));
const gemma4e2bLayers = Array.from({ length: 35 }, (_, i) => ((i + 1) % 5 === 0 || i === 34 ? 'full_attention' : 'sliding_attention'));

const models = [
  {
    name: 'gemma-4-E4B-it Q4_0 + mmproj Q8_0',
    repo: 'ggml-org/gemma-4-E4B-it-GGUF',
    weightsGiB: 4.59 / 1.073741824, // 4.59 GB decimal in listing -> GiB
    mmprojGiB: 0.56 / 1.073741824,
    kv: (ctx, bytes) =>
      gemma4KvBytes({ layerTypes: gemma4e4bLayers, shared: 18, kvHeads: 2, slidingHeadDim: 256, globalHeadDim: 512, window: 512, ctx, bytes, sharingApplied: true }),
    kvNoSharing: (ctx, bytes) =>
      gemma4KvBytes({ layerTypes: gemma4e4bLayers, shared: 18, kvHeads: 2, slidingHeadDim: 256, globalHeadDim: 512, window: 512, ctx, bytes, sharingApplied: false }),
  },
  {
    name: 'gemma-4-E2B-it Q4_0 + mmproj Q8_0',
    repo: 'ggml-org/gemma-4-E2B-it-GGUF',
    weightsGiB: 2.84 / 1.073741824,
    mmprojGiB: 0.56 / 1.073741824,
    kv: (ctx, bytes) =>
      gemma4KvBytes({ layerTypes: gemma4e2bLayers, shared: 20, kvHeads: 1, slidingHeadDim: 256, globalHeadDim: 512, window: 512, ctx, bytes, sharingApplied: true }),
    kvNoSharing: (ctx, bytes) =>
      gemma4KvBytes({ layerTypes: gemma4e2bLayers, shared: 20, kvHeads: 1, slidingHeadDim: 256, globalHeadDim: 512, window: 512, ctx, bytes, sharingApplied: false }),
  },
  {
    name: 'Qwen3.5-4B Q4_K_M + mmproj F16',
    repo: 'unsloth/Qwen3.5-4B-GGUF',
    weightsGiB: 2.74 / 1.073741824,
    mmprojGiB: 0.67 / 1.073741824,
    kv: (ctx, bytes) => {
      const r = qwen35Bytes({ layerTypes: qwen35Layers, kvHeads: 4, headDim: 256, linearValueHeads: 32, linearKeyDim: 128, linearValueDim: 128, ctx, bytes });
      return r.kv + r.state;
    },
  },
  {
    name: 'Qwen3.5-9B Q4_K_M + mmproj F16',
    repo: 'unsloth/Qwen3.5-9B-GGUF',
    weightsGiB: 5.68 / 1.073741824,
    mmprojGiB: 0.92 / 1.073741824,
    kv: (ctx, bytes) => {
      const r = qwen35Bytes({ layerTypes: qwen35Layers, kvHeads: 4, headDim: 256, linearValueHeads: 32, linearKeyDim: 128, linearValueDim: 128, ctx, bytes });
      return r.kv + r.state;
    },
  },
  {
    name: 'Qwen3-VL-8B-Instruct Q4_K_M + mmproj Q8_0 (official Qwen repo)',
    repo: 'Qwen/Qwen3-VL-8B-Instruct-GGUF',
    weightsGiB: 5.03 / 1.073741824,
    mmprojGiB: 0.75 / 1.073741824,
    kv: (ctx, bytes) => kvBytesPerToken({ layers: 36, kvHeads: 8, headDim: 128, bytes }) * ctx,
  },
  {
    name: 'Qwen2.5-VL-7B-Instruct Q4_K_M + mmproj Q8_0 (ggml-org)',
    repo: 'ggml-org/Qwen2.5-VL-7B-Instruct-GGUF',
    weightsGiB: 4.68 / 1.073741824,
    mmprojGiB: 0.85 / 1.073741824,
    // 28 layers, 4 KV heads, head_dim 3584/28 = 128 (config.json of Qwen/Qwen2.5-VL-7B-Instruct)
    kv: (ctx, bytes) => kvBytesPerToken({ layers: 28, kvHeads: 4, headDim: 128, bytes }) * ctx,
  },
  {
    name: 'Qwen3-4B-Instruct-2507 Q4_K_M (text only, dense)',
    repo: 'unsloth/Qwen3-4B-Instruct-2507-GGUF',
    weightsGiB: 2.5 / 1.073741824,
    mmprojGiB: 0,
    kv: (ctx, bytes) => kvBytesPerToken({ layers: 36, kvHeads: 8, headDim: 128, bytes }) * ctx,
  },
  {
    name: 'Ministral-3-3B-Instruct-2512 Q8_0 + mmproj Q8_0 (ggml-org)',
    repo: 'ggml-org/Ministral-3-3B-Instruct-2512-GGUF',
    weightsGiB: 3.65 / 1.073741824,
    mmprojGiB: 0.45 / 1.073741824,
    kv: (ctx, bytes) => kvBytesPerToken({ layers: 26, kvHeads: 8, headDim: 128, bytes }) * ctx,
  },
  {
    name: 'Ministral-3-8B-Instruct-2512 Q4_K_M + mmproj BF16 (mistralai repo)',
    repo: 'mistralai/Ministral-3-8B-Instruct-2512-GGUF',
    weightsGiB: 5.2 / 1.073741824,
    mmprojGiB: 0.86 / 1.073741824,
    kv: (ctx, bytes) => kvBytesPerToken({ layers: 34, kvHeads: 8, headDim: 128, bytes }) * ctx,
  },
];

const contexts = [4096, 8192, 16384, 32768];
const fmt = (g) => g.toFixed(2);

console.log(`Compute buffer allowance (assumed): ${COMPUTE_BUFFER_GIB} GiB`);
console.log('Columns: weights+mmproj GiB, then total GiB at ctx with f16 KV (ESTIMATE)\n');
const header = ['model', 'weights+mmproj', ...contexts.map((c) => `ctx ${c / 1024}K`)];
console.log(header.join(' | '));
for (const m of models) {
  const base = m.weightsGiB + m.mmprojGiB;
  const row = [m.name, fmt(base)];
  for (const c of contexts) {
    const kvGiB = m.kv(c, F16) / GIB;
    row.push(`${fmt(base + kvGiB + COMPUTE_BUFFER_GIB)} (kv ${fmt(kvGiB)})`);
  }
  console.log(row.join(' | '));
}

// Marginal growth per extra token between 8K and 16K context (fixed state and sliding-window caps excluded).
console.log('\nMarginal KV growth per token between ctx 8K and 16K (bytes/token):');
for (const m of models) {
  const f16 = (m.kv(16384, F16) - m.kv(8192, F16)) / 8192;
  const q8 = (m.kv(16384, Q8) - m.kv(8192, Q8)) / 8192;
  console.log(`  ${m.name}: f16 ~${Math.round(f16)} B/token, q8_0 ~${Math.round(q8)} B/token (q8_0 approximated as 1 B/element, real q8_0 is ~1.06 B/element)`);
}

console.log('\nGemma 4 KV with and without KV-sharing (ctx 16384, f16):');
for (const m of models.filter((x) => x.kvNoSharing)) {
  console.log(`  ${m.name}: shared ${fmt(m.kv(16384, F16) / GIB)} GiB, no-sharing worst case ${fmt(m.kvNoSharing(16384, F16) / GIB)} GiB`);
}

const budget = 10.67; // ASSUMPTION: default Metal recommendedMaxWorkingSetSize on 16 GiB reported as ~10.67 GiB; verify on device
console.log(`\nGPU budget assumed: ${budget} GiB (reported default, unverified). Browser and OS share the 16 GiB total.`);
