# Local AI models and llama.cpp on a 16 GB M2 MacBook Air (P0-11, spec 4.7 and 10.6)

Status: research complete, 2026-12-14. Mission P0-11. Companion: `docs/notes/RESEARCH/LLM_PROVIDER_ARCHITECTURE.md`.
Machine: Apple M2 (`hw.model` Mac14,2), 16 GiB unified memory (`hw.memsize` 17179869184), macOS 14.2 (23C64), `iogpu.wired_limit_mb` 0 (default). Read with `sysctl`, not changed.

Nothing was downloaded and llama.cpp is not installed (`which llama-server` returns nothing). Every memory figure below is an estimate from file sizes and model configs. No token rate, peak RSS or tool-call success rate has been measured. Section 7 defines the benchmark that must run before the planner is committed to a model.

## 1. Recommendation and main risk

- **Planning, tools and vision (one model, so there is no swap): `ggml-org/gemma-4-E4B-it-GGUF`**, file `gemma-4-E4B-it-Q4_0.gguf` (4.59 GB) with projector `mmproj-gemma-4-E4B-it-Q8_0.gguf` (0.56 GB). Estimated 5.5 to 5.9 GiB total at 4K to 32K context, including an assumed 0.6 GiB for compute buffers. Apache-2.0.
- **Smaller fallback: `ggml-org/gemma-4-E2B-it-GGUF`**, `gemma-4-E2B-it-Q4_0.gguf` (2.84 GB) with `mmproj-gemma-4-E2B-it-Q8_0.gguf` (0.56 GB). Estimated 3.8 to 4.0 GiB. Apache-2.0.
- **Vision-verified alternative if Gemma 4 vision disappoints: `ggml-org/Qwen2.5-VL-7B-Instruct-GGUF`**, `Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf` (4.68 GB) with `mmproj-Qwen2.5-VL-7B-Instruct-Q8_0.gguf` (0.85 GB). Estimated 6.0 to 7.5 GiB. Older model, but both vision and the Qwen 2.5 tool format are named in llama.cpp's own docs.
- **Stretch for planning quality only, after the benchmark: `unsloth/Qwen3.5-9B-GGUF`**, `Qwen3.5-9B-Q4_K_M.gguf` (5.68 GB) with `mmproj-F16.gguf` (0.92 GB). Estimated 6.9 to 7.8 GiB. Vision at runtime is not verified.

**Main risk:** the recommended model's tool-call reliability and speed on this machine are unmeasured. Gemma 4 has a llama.cpp chat-format parser (`PEG_GEMMA4`), but the ggml-org GGUF and that parser are recent, and I have not run either. If tool calls fail on the benchmark, the fallback is the same family at a smaller size, and the adapter still returns invalid argument JSON as a recoverable error.

Second risk: the GPU budget. The default Metal working-set limit on a 16 GB Mac is reported at about 10.7 GiB by community guides, not by Apple, and I could not read it from this machine. The browser, Node backend and macOS need several GiB, so the target is a model footprint under about 7 GiB, with a hard ceiling near 8 GiB.

## 2. Memory budget

| Item | Estimate | Basis |
|---|---|---|
| Physical RAM | 16 GiB | `sysctl hw.memsize` [V] |
| Default Metal working-set limit | about 10.7 GiB | community guides, not verified on this machine [S] |
| macOS, browser, Node backend, editor | about 5 to 6 GiB | assumption [I] |
| Model weights and projector | 3 to 6.2 GiB for the candidates | GGUF listing sizes [V] |
| KV cache at 16K | 0.1 to 2.3 GiB depending on model | section 4, from configs [V] and formula [I] |
| Compute buffers | about 0.6 GiB | assumption [I] |

Implications:
- Gemma 4 E4B and E2B leave room for a browser, because their KV cache is small (section 4).
- Dense Qwen3-VL-8B and Qwen3-4B are the wrong choice at 16K or more: KV is 2.25 GiB at 16K in f16 and 4.5 GiB at 32K. Quantised KV halves that but risks tool-call quality (section 3).
- `llama-server --cache-ram` defaults to 8192 MiB (README) [V]. That is a cap on RAM used for the prompt cache, so up to half of this machine's 16 GiB could be taken by cache alone. Set it to about 1024 MiB here [I]. The README's help text for this flag contradicts itself on 0 (disable versus unlimited), so confirm the meaning on the installed build.

## 3. llama-server configuration

Verified flags [V, [tools/server/README.md](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)]:
- `-m` and `--mmproj FILE`: text model and projector, given explicitly. The multimodal docs show `llama-server -m gemma-3-4b-it-Q4_K_M.gguf --mmproj mmproj-gemma-3-4b-it-Q4_K_M.gguf`. `-hf` also auto-loads a projector for supported models.
- `--jinja` (enabled by default in the README; required for tools per the function-calling doc).
- `-c, --ctx-size N` (0 = read from model). `-np, --parallel N` (default -1, auto).
- `-ctk/--cache-type-k`, `-ctv/--cache-type-v` (default f16; allowed q8_0, q4_0, and others). `-fa/--flash-attn` (default auto).
- `-ngl/--gpu-layers` (default auto). `--no-mmproj-offload` keeps the projector on the CPU.
- `-cram/--cache-ram N` (default 8192 MiB). `--cache-reuse` is mentioned in my notes but its behaviour was not confirmed in the README, so it is not used here.
- `--api-key KEY` or `LLAMA_API_KEY`, `--host` (default 127.0.0.1), `--port` (README says 9931; confirm with `--help`).
- Router mode: `--models-dir`, `--models-preset` (INI, `version = 1`, `[*]` global section), `--models-max N` (default 4, 0 = unlimited), `--models-autoload` (default on).
- `--reasoning-format` (`auto`, `none`, `deepseek`, `deepseek-legacy`).

Recommended single-model start for planning, tools and vision:

```sh
llama-server \
  -m gemma-4-E4B-it-Q4_0.gguf \
  --mmproj mmproj-gemma-4-E4B-it-Q8_0.gguf \
  --jinja \
  -c 16384 -np 1 \
  -cram 1024 \
  --host 127.0.0.1 --port 8080 \
  --metrics
```

Why each choice [I unless marked]:
- `-np 1`: one user, one slot. With several slots the context is shared across them [I]; check this on the installed build before raising it.
- `-c 16384`: a planning session with a feature tree, parameters and a few tool results fits well inside this. Raise it only after measuring. The model trains to 128K [V, Gemma 4 card].
- KV kept at f16 for Gemma 4: its cache is 0.27 GiB at 16K, so there is no need to quantise. The function-calling doc warns that extreme KV quantisation hurts tool calling [V].
- `--api-key`: set it even on localhost, so other local processes cannot use the model. The backend holds the key (see the architecture doc).
- `--host 127.0.0.1`: the default, stated explicitly.

Router mode for experiments: keep `--models-max 1`. The default of 4 lets several models load at once, which would exceed the budget [V default, I on the consequence]. Use `POST /models/load` and `POST /models/unload` to switch [V]. Switching is a full reload and its cost is [U] (section 7).

Server responses and metadata [V]: `/health` returns 503 while loading and 200 when ready. `/props` gives the chat template and `chat_template_caps`. `GET /models` (router) gives `status` and `architecture.input_modalities`. A chat response includes a `timings` object with `prompt_n`, `cache_n` and per-token times.

## 4. Tool calling, grammar and structured output

Verified in source and docs:
- Tools need `--jinja`. The server picks a format from the template. Named formats include Llama 3.1 to 3.3, Functionary, Hermes 2 and 3, Qwen 2.5 (and Coder), Mistral Nemo, Command R7B, GPT-OSS (Harmony), and `PEG_GEMMA4` for Gemma 4 (detected by `<|tool_call>call:` in the template). Qwen3-Coder XML is used by Qwen3.5 per a comment in source. Unrecognised templates fall back to a generic handler that costs more tokens and is less reliable [V, [function-calling.md](https://github.com/ggml-org/llama.cpp/blob/master/docs/function-calling.md), [chat.cpp](https://github.com/ggml-org/llama.cpp/blob/master/common/chat.cpp), [chat.h](https://github.com/ggml-org/llama.cpp/blob/master/common/chat.h)].
- Parallel tool calls: `parallel_tool_calls: true` in the request. Off by default, and only some models support it [V].
- A tool grammar takes precedence over a schema grammar. If `response_format` is set together with tools, the schema grammar is cleared [V, chat.cpp comment]. A raw `grammar` with tools throws [V].
- Streamed tool-call arguments need `--jinja` and are supported through PR #12379 [S].

Consequence for the planner: use a `submit_plan` tool for structured plans, and `response_format` only for tool-free extraction such as image to dimension JSON.

Gemma 4 specifics [V, [Gemma 4 E4B model card](https://huggingface.co/google/gemma-4-E4B-it)]:
- Native function calling is advertised.
- Thinking is switched on by a `<|think|>` token at the start of the system prompt. Without it, E2B and E4B do not emit a thought block. For other Gemma 4 sizes an empty thought block is still emitted.
- In multi-turn conversations, past thoughts are dropped, except that thinking content in tool-call turns must be preserved. The adapter must keep reasoning parts attached to tool-call turns.
- Put image content before the text in a prompt for best multimodal results.

Qwen3.5 specifics: thinking is on by default. The model card's own examples turn it off through a chat-template argument (`enable_thinking: false`) for vLLM and SGLang [V, card]. The llama.cpp equivalent is [U]. Its sampling presets are in the card [V].

Interaction with spec 10.6 (image-to-CAD): the image understanding step should run as a tool-free call with a `response_format` schema. That path uses the schema grammar, which llama.cpp supports [V].

## 5. Candidate models

Sizes are from the Hugging Face tree API (`/api/models/<repo>/tree/main?recursive=true`), read on 2026-12-14 [V]. "GB" is decimal as listed. The GiB figures in the memory column are my conversions. Licences are from each card's front-matter [V].

| Model and repo | Weights file | Size (GB) | Projector file | Size (GB) | Tool calling in llama.cpp | Vision verified | Licence |
|---|---|---|---|---|---|---|---|
| Gemma 4 E4B-it, `ggml-org/gemma-4-E4B-it-GGUF` | `gemma-4-E4B-it-Q4_0.gguf` | 4.59 | `mmproj-gemma-4-E4B-it-Q8_0.gguf` | 0.56 | Y: `PEG_GEMMA4` detected; native FC on card | Y: llama.cpp docs list Gemma 4 E2B/E4B as vision; mmproj in ggml-org repo | Apache-2.0 |
| Gemma 4 E4B-it, same repo | `gemma-4-E4B-it-Q8_0.gguf` | 8.03 | `mmproj-gemma-4-E4B-it-BF16.gguf` | 0.99 | as above | as above | Apache-2.0 |
| Gemma 4 E2B-it, `ggml-org/gemma-4-E2B-it-GGUF` | `gemma-4-E2B-it-Q4_0.gguf` | 2.84 | `mmproj-gemma-4-E2B-it-Q8_0.gguf` | 0.56 | as above | Y: as above | Apache-2.0 |
| Qwen2.5-VL-7B-Instruct, `ggml-org/Qwen2.5-VL-7B-Instruct-GGUF` | `Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf` | 4.68 | `mmproj-Qwen2.5-VL-7B-Instruct-Q8_0.gguf` | 0.85 (F16: 1.35) | Y: "Qwen 2.5" format in docs | Y: llama.cpp docs | Apache-2.0 |
| Qwen3.5-9B, `unsloth/Qwen3.5-9B-GGUF` | `Qwen3.5-9B-Q4_K_M.gguf` | 5.68 | `mmproj-F16.gguf` | 0.92 | Y: Qwen3-Coder XML per source comment (Qwen3.5 named) | U at runtime. arch `qwen35` registered; mmproj exists | Apache-2.0 |
| Qwen3.5-4B, `unsloth/Qwen3.5-4B-GGUF` | `Qwen3.5-4B-Q4_K_M.gguf` | 2.74 | `mmproj-F16.gguf` | 0.67 | as above | U at runtime | Apache-2.0 |
| Qwen3-VL-8B-Instruct, `Qwen/Qwen3-VL-8B-Instruct-GGUF` (official) | `Qwen3VL-8B-Instruct-Q4_K_M.gguf` | 5.03 | `mmproj-Qwen3VL-8B-Instruct-Q8_0.gguf` | 0.75 (F16: 1.16) | U: format not checked | U: arch `qwen3vl` registered; not in docs list | Apache-2.0 |
| Ministral-3-3B-Instruct-2512, `ggml-org/Ministral-3-3B-Instruct-2512-GGUF` | `Ministral-3-3B-Instruct-2512-Q8_0.gguf` | 3.65 | `mmproj-Ministral-3-3B-Instruct-2512-Q8_0.gguf` | 0.45 | U: format not checked | U at runtime: arch `mistral3` registered; projector exists | Apache-2.0 |
| Ministral-3-8B-Instruct-2512, `mistralai/Ministral-3-8B-Instruct-2512-GGUF` | `Ministral-3-8B-Instruct-2512-Q4_K_M.gguf` | 5.20 | `Ministral-3-8B-Instruct-2512-BF16-mmproj.gguf` | 0.86 | U | U at runtime | Apache-2.0 |
| Qwen3-4B-Instruct-2507, `unsloth/Qwen3-4B-Instruct-2507-GGUF` (text only) | `Qwen3-4B-Instruct-2507-Q4_K_M.gguf` | 2.50 | none | 0 | U | No vision | Apache-2.0 |
| Gemma 3 4B / 12B, `ggml-org/gemma-3-4b-it-GGUF`, `ggml-org/gemma-3-12b-it-GGUF` | `gemma-3-4b-it-Q4_K_M.gguf` (2.49) / `gemma-3-12b-it-Q4_K_M.gguf` (7.30) | | `mmproj-model-f16.gguf` | 0.85 | No native format in docs (generic fallback) | Y: llama.cpp docs | [U] (not checked) |

Not evaluated: Mistral Small 3.1 24B (too large for 16 GB at a usable quant), Llama 4 Scout (far too large), Qwen3-Omni 30B-A3B (too large), and gpt-oss-20b (MXFP4 weights are too large for the budget with a browser open; not checked).

## 6. Memory estimates for the candidates

From `poc/P0-11/memory-estimate/estimate.mjs`, run on 2026-12-14. Columns show the estimated total in GiB (weights + projector + KV at that context + 0.6 GiB assumed compute buffers). KV is in parentheses. Estimates only.

| Model | Weights + projector | 4K | 8K | 16K | 32K |
|---|---|---|---|---|---|
| Gemma 4 E4B, Q4_0 + Q8_0 projector | 4.80 | 5.48 (0.08) | 5.54 (0.14) | 5.67 (0.27) | 5.92 (0.52) |
| Gemma 4 E2B, Q4_0 + Q8_0 projector | 3.17 | 3.80 (0.03) | 3.82 (0.05) | 3.87 (0.10) | 3.96 (0.19) |
| Qwen2.5-VL-7B, Q4_K_M + Q8_0 projector | 5.15 | 5.97 (0.22) | 6.19 (0.44) | 6.63 (0.88) | 7.50 (1.75) |
| Qwen3.5-4B, Q4_K_M + F16 projector | 3.18 | 3.95 (0.17) | 4.07 (0.30) | 4.32 (0.55) | 4.82 (1.05) |
| Qwen3.5-9B, Q4_K_M + F16 projector | 6.15 | 6.92 (0.17) | 7.04 (0.30) | 7.29 (0.55) | 7.79 (1.05) |
| Qwen3-VL-8B, Q4_K_M + Q8_0 projector | 5.38 | 6.55 (0.56) | 7.11 (1.13) | 8.23 (2.25) | 10.48 (4.50) |
| Ministral-3-8B, Q4_K_M + BF16 projector | 5.64 | 6.78 (0.53) | 7.31 (1.06) | 8.37 (2.13) | 10.49 (4.25) |
| Ministral-3-3B, Q8_0 + Q8_0 projector | 3.82 | 4.82 (0.41) | 5.23 (0.81) | 6.04 (1.63) | 7.67 (3.25) |
| Qwen3-4B-Instruct-2507, Q4_K_M, no projector | 2.33 | 3.49 (0.56) | 4.05 (1.13) | 5.18 (2.25) | 7.43 (4.50) |

Per-token KV growth between 8K and 16K context (f16) [I from configs]:
- Gemma 4 E4B about 16 KiB per token, and most of its cache is capped by the 512-token sliding windows. Gemma 4 E2B about 6 KiB.
- Qwen3.5 (4B and 9B) about 32 KiB per token, plus a fixed recurrent state of about 48 MiB [I].
- Qwen2.5-VL-7B about 56 KiB per token.
- Qwen3-VL-8B and Qwen3-4B-Instruct-2507 about 144 KiB per token. These are the expensive ones.
- Ministral-3 about 104 KiB (3B) and 136 KiB (8B) per token.

Method and limits:
- Architecture values come from each model's `config.json` [V]: Gemma 4 layer types and `num_kv_shared_layers`; Qwen3.5 `layer_types` (8 full-attention layers out of 32); Qwen3, Qwen3-VL, Ministral 3 and Qwen2.5-VL dense KV heads and head dimensions.
- Gemma 4 KV-sharing is modelled as "last N layers reuse earlier KV". Without sharing, Gemma 4 E4B KV at 16K would be about 0.47 GiB, not 0.27 [I]. Whether llama.cpp implements the sharing is [U].
- The recurrent-state size for Qwen3.5 is an estimate in f32. Real size is [U].
- The compute-buffer allowance of 0.6 GiB and the projector's activation memory are assumptions. Vision encoders on large images can use more.
- Quantised KV (q8_0) is approximated at one byte per element. The real figure is about 1.06.

## 7. Benchmark required before committing (P0-11b, not run)

The planner should not be locked to one model until these are measured on the M2 Air with a browser open:

1. Install llama.cpp with Homebrew (`brew install llama.cpp`, formula at stable 1.1.1 [V]). This needs the user's approval, because it is a system installation. Record the build tag.
2. For each of Gemma 4 E4B, Gemma 4 E2B and Qwen3.5-9B (plus Qwen2.5-VL-7B for vision), measure:
   - tokens per second for prompt processing and generation, from the `timings` object;
   - peak resident memory during a 16K-context planning session, with `/usr/bin/time -l` on the server process;
   - time to load a model, and the time for a swap in router mode;
   - tool-call success on 30 CAD requests with a fixed tool set (valid JSON, correct tool name, arguments that pass schema validation);
   - image to JSON success on 10 engineering drawings with ground-truth dimensions;
   - whether closing a streaming client stops generation (the open question in the architecture doc);
   - behaviour of `tool_choice` `required` and of parallel tool calls on each model.
3. Set the pass bar in advance: at least 80 percent valid tool calls, under 8 GiB peak, and no swap to disk during a 16K session. Anything that fails goes to the fallback.

Expected runtime cost of this mission: a few hours of model downloads (about 20 GB for the three candidates). That spend and disk use is the user's decision; it is not authorised by this research mission.

## 8. Vision handling

- Send images as base64 data URIs in `image_url` parts. llama.cpp accepts URL, data URI or local path [V]. Use data URIs: they need no file-serving code and avoid the server reading arbitrary paths.
- A text-only model given an image returns `not_supported_error` with the hint to load an mmproj [V, source]. The capability gate in the backend stops this earlier.
- Downscale images in the backend before sending. The long-edge limit is a config value. Its default is [U] for these models; start at 1024 px and tune after the benchmark [I].
- Put the image before the text, as the Gemma 4 card recommends [V].
- Gemma 4 has `mmproj` for vision in the ggml-org repo. Audio is listed for E2B and E4B in llama.cpp's mixed-modality docs [V], but audio is not needed for CAD and is not evaluated.

## 9. Ruled out

- **Anything with a 24B or larger dense model** (Mistral Small 3.1, Gemma 3 27B, Qwen2.5-VL 32B). Weights alone exceed the budget at a usable quantisation [I].
- **Dense Qwen3-VL-8B and Qwen3-4B at 16K or more context in f16 KV.** The 144 KiB per token cache dominates memory [I]. Usable at 8K.
- **Qwen 2.5 or 3 text models as the "vision" choice.** Vision depends on the exact model and projector, not the family [V, spec 4.7].
- **Relying on the Ollama path for vision.** One ggml-org model card notes Ollama does not support separate projectors. I did not verify this myself; the llama.cpp path is the plan regardless [S].

## 10. Open questions

1. Does the installed llama.cpp build apply Gemma 4's tool format to `tool_choice: required` and parallel calls? (benchmark)
2. Does Qwen3.5 vision work in the llama.cpp build? Its architecture is registered, but the docs list only older vision families. (benchmark)
3. Does llama.cpp implement Gemma 4 KV sharing, and what is the real KV size? (measure with `--verbose` at load)
4. How much the Metal working-set limit really is on this Mac, and whether `iogpu.wired_limit_mb` should be raised. Raising it is a system change, so it stays the user's decision.
5. Whether disconnecting a stream stops generation in the installed build. (test)
6. Speed: no tokens-per-second figure is given here, because none was measured.

## 11. Sources

Verified primary sources (read this session):
- llama.cpp: [tools/server/README.md](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md), [docs/function-calling.md](https://github.com/ggml-org/llama.cpp/blob/master/docs/function-calling.md), [docs/multimodal.md](https://github.com/ggml-org/llama.cpp/blob/master/docs/multimodal.md), [common/chat.h](https://github.com/ggml-org/llama.cpp/blob/master/common/chat.h), [common/chat.cpp](https://github.com/ggml-org/llama.cpp/blob/master/common/chat.cpp), [tools/server/server-common.cpp](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/server-common.cpp), [src/llama-arch.cpp](https://github.com/ggml-org/llama.cpp/blob/master/src/llama-arch.cpp), [v1.1.1 release](https://github.com/ggml-org/llama.cpp/releases/tag/v1.1.1)
- Gemma 4: [ggml-org/gemma-4-E4B-it-GGUF](https://huggingface.co/ggml-org/gemma-4-E4B-it-GGUF) (repo listing and front-matter), [ggml-org/gemma-4-E2B-it-GGUF](https://huggingface.co/ggml-org/gemma-4-E2B-it-GGUF), [google/gemma-4-E4B-it](https://huggingface.co/google/gemma-4-E4B-it) (card: function calling, thinking, multi-turn rules, licence, config.json), [google/gemma-4-E2B-it](https://huggingface.co/google/gemma-4-E2B-it) (config.json)
- Qwen: [unsloth/Qwen3.5-9B-GGUF](https://huggingface.co/unsloth/Qwen3.5-9B-GGUF), [unsloth/Qwen3.5-4B-GGUF](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF) (card: thinking default, tool calling, sampling), [Qwen/Qwen3.5-4B](https://huggingface.co/Qwen/Qwen3.5-4B) and [Qwen/Qwen3.5-9B](https://huggingface.co/Qwen/Qwen3.5-9B) (config.json), [ggml-org/Qwen2.5-VL-7B-Instruct-GGUF](https://huggingface.co/ggml-org/Qwen2.5-VL-7B-Instruct-GGUF), [Qwen/Qwen2.5-VL-7B-Instruct](https://huggingface.co/Qwen/Qwen2.5-VL-7B-Instruct) (config.json), [Qwen/Qwen3-VL-8B-Instruct-GGUF](https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct-GGUF), [Qwen/Qwen3-VL-8B-Instruct](https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct) (config.json), [unsloth/Qwen3-4B-Instruct-2507-GGUF](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF), [Qwen/Qwen3-4B-Instruct-2507](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507) (config.json)
- Mistral: [mistralai/Ministral-3-3B-Instruct-2512-GGUF](https://huggingface.co/mistralai/Ministral-3-3B-Instruct-2512-GGUF), [mistralai/Ministral-3-8B-Instruct-2512-GGUF](https://huggingface.co/mistralai/Ministral-3-8B-Instruct-2512-GGUF), [ggml-org/Ministral-3-3B-Instruct-2512-GGUF](https://huggingface.co/ggml-org/Ministral-3-3B-Instruct-2512-GGUF), configs for [3B](https://huggingface.co/mistralai/Ministral-3-3B-Instruct-2512) and [8B](https://huggingface.co/mistralai/Ministral-3-8B-Instruct-2512)
- Gemma 3 listing: [ggml-org/gemma-3-4b-it-GGUF](https://huggingface.co/ggml-org/gemma-3-4b-it-GGUF), [ggml-org/gemma-3-12b-it-GGUF](https://huggingface.co/ggml-org/gemma-3-12b-it-GGUF). Gemma 3 config was not readable (gated).
- Listings: Hugging Face tree API for each repo, read via curl on 2026-12-14.
- Hardware: `sysctl hw.model hw.memsize hw.ncpu iogpu.wired_limit_mb`, `sw_vers`, `pagesize` (read-only).

Secondary sources (community or search snippets, not verified in this session):
- Metal working-set default on 16 GB Macs: community guides from search results (no Apple number).
- Ollama projector support note: a ggml-org/AtomicChat model card.
- Unsloth discussion on the E2B projector containing only the vision encoder (search snippet).
