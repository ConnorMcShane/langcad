# Local models on a 16 GB Mac

Measured on 24 and 25 December 2026 on a MacBook Air M2 with 16 GB, macOS 14.2, with llama.cpp b13269. The decision is ADR-049. How a run is marked is in `docs/BENCHMARK.md`.

## Which model to choose

| Model in the app | Choose it for | Needs free |
|---|---|---|
| Qwen4 35B (`qwen4-35b`, 2-bit) | The default and the fallback. Quick changes and simple parts | 9.5 GB |
| Qwen4 35B 4-bit (`qwen4-35b-4bit`) | Harder parts. It thinks before each reply. A complex part takes 10 to 90 minutes | 7.5 GB |

Switch in the model list of the assistant. Only one local model runs at a time. Starting the other stops the first. Both are entries of `apps/server/ai.config.json`; restart the AI backend after a change to that file.

## Results on the four complex parts

| Part | 2-bit, two tries | 4-bit, two tries | Larger 4-bit (Q4_K_XL), one try | 4-bit with thinking, one try |
|---|---|---|---|---|
| Gear pair | 59%, 100% | 100%, 59% | 100% | 100% |
| Pipe bend | 0%, 39% | 72%, 61% | 39% | 100% |
| Screw and nut | 0%, 100% | 100%, 100% | 100% | 100% |
| Hinge (held out) | 67%, 17% | 33%, 25% | 42% | 75% |
| Average | 48% | 69% | 70% | 94% |
| Fully right | 2 of 8 | 3 of 8 | 2 of 4 | 3 of 4 |
| Tokens written a second | 7 to 9 | 4.6 | 3.7 | 5 |

What these numbers do not show:

- There are few tries. Scores of one part swing by 40 points and more.
- With thinking each part had 90 minutes, and 40 without. Only the hinge used more than 40.
- The pipe bend with thinking was run twice at temperature 0 and gave the same answer twice. That counts as one try.
- Without a limit on thoughts the hinge got 0%: the model spent its whole reply of 8192 tokens on them.
- The runs used the CAD language of 24 December, before 1.17. All settings were compared on the same version.
- On the easy parts there was no gap: the wall bracket and the bearing housing were 100% in 2-bit and in 4-bit.

## Drawings and edits, 4-bit with thinking

One try each on 25 December 2026, with language 1.22:

| Task | Score | Time |
|---|---|---|
| Mounting plate from a drawing | 100% | 9 min |
| Add features to a controller box | 100% | 21 min |
| Valve body edit, rope wheel from a drawing | Not measured | The watchdog stopped the run |

A second try at the complex parts was stopped before the first part was finished, so those still have one try each.

## Settings of the 4-bit model

UD-IQ4_XS by Unsloth, with a context of 16384 tokens.

| Setting | Why |
|---|---|
| `-ngl 99 -cmoe -fit off --moe-cache-mib 3072` | The experts stay on the SSD, and 3 GB of them are kept in memory. With 4 GB the Mac swapped heavily in long runs |
| `--no-repack` | Without it llama.cpp copies the experts into ordinary memory at the start, and the model does not fit |
| `-ub 2048` | Reads a prompt faster, with fewer reads from the SSD |
| `LLAMA_MOE_CACHE_DIRECT_IO=1` | Reads the experts past the file cache of macOS |
| `--cache-ram 0`, `--no-mmproj-offload` | Leaves memory for the model |
| `thinkingTokens: 4096` | It thinks for at most 4096 tokens a reply, on top of the length that the app asks for |

The context costs little: about 0.4 GB for 16384 tokens, because only 10 of the 40 layers grow with it. A CAD request is about 6000 tokens before the first design, so 8192 is too small.

## Memory and the SSD

The model reads a lot from the SSD and writes almost nothing itself. What writes is macOS, when it moves memory to the swap file. That depends mostly on what else is open:

| Run | Time | Swapped out | Written by all programs |
|---|---|---|---|
| 4-bit, 4 GB cache | 43 min | 29.7 GB | 32.3 GB |
| 4-bit, 3 GB cache, by day | 91 min | 6.8 GB | 18.7 GB |
| 4-bit, 3 GB cache, at night | 131 min | 0.1 GB | 2.2 GB |
| 4-bit with thinking, by day | 146 min | 10.8 GB | 28.3 GB |
| App's 4-bit setup, by day, stopped by the watchdog | 47 min | 7.8 GB | 11.4 GB |
| The same, second run, stopped by the watchdog | 21 min | 6.8 GB | 9.9 GB |
| 2-bit, 3 GB cache | 65 min | 0.1 GB | 1.9 GB |
| 2-bit, 3 GB cache, second round | 76 min | 3.9 GB | 6.9 GB |

- The two stopped runs shared the Mac with other work. Each was stopped twice: once, and again after its one restart. Free memory never went below 17%, so a check of free memory alone would not have stopped them.
- Close other apps before a long design. While the model waits, macOS may compress its memory or swap it out.
- The app refuses to start a model without enough free memory. It stops any local model when the memory is nearly full, or when more than 10 MB a second goes to the swap file for a whole minute, or more than 8 GB within an hour. The assistant says so, and you can start the model again.
- It counts what the whole computer writes to the swap file, so other programs can cause a stop. A long design can end early that way.

## Measure it again

```
npm run bench:local -- --list
npm run bench:local -- --profile app-4bit
npm run bench:local -- --profile app-4bit --task complex-2-gear-pair --minutes 90 --room 9.5
```

The first lists the settings of `benchmarks/local-ai/profiles.json`, the second measures speed, and the third runs CAD tasks. Results are in `benchmarks/local-ai/results` and `benchmarks/runs`. Stop the app's local model first.

A watchdog stops the model when less than 10% of the memory is free, macOS reports critical pressure, more than 10 MB a second is swapped out for a whole minute, more than 8 GB within an hour, or less than 15 GB is free on the disk. It then goes on once.

## What was tried and left out

| Option | Why not |
|---|---|
| Splash | Needs an M3 or newer and macOS 26.4. Published for a Mac mini M6 with 16 GB: 53.9 tokens a second against 7.1 for llama.cpp, with the same answers. Not measured here |
| InferSSD, Strata | The ready-made versions need macOS 15 |
| BigMoeOnEdge | Not tested |
| Draft model (DFlash2) | Only 26 to 34% of its guesses were right on CAD text. No faster, and more memory |
| Smaller KV cache (q8_0) | No gain measured |
| llama.cpp b13699 | About 10% faster, but does not find the GPU on macOS 14 without a workaround |
| UD-Q4_K_XL | Not better in one round, slower, and it swapped more |
