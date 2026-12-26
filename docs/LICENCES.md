# Licences: what the LGPL parts ask for, and what today's build does

**Facts, not legal advice.** A lawyer should confirm this before any commercial release (ADR-007). Written 2026-12-17 for the REL-01 mission. The list of packages and texts is `THIRD_PARTY_NOTICES.md`, made by `npm run notices`. The app's own licence is **MIT** (the file `LICENSE`).

## The parts

| Part | Where it ships | Licence | Version |
|---|---|---|---|
| OCCT (geometry kernel) | Compiled into `occt-wasm-<hash>.wasm`, loaded by the kernel worker | LGPL-2.1-only with the OCCT exception 1.0 | commit `a9620f61e167ebaef90a15d61d25ebe00a6a8720` |
| occt-wasm (wrapper and glue) | npm `occt-wasm` 5.27.0. The glue JavaScript is bundled into the kernel worker | `(MIT OR Apache-2.0) AND LGPL-2.1-only WITH OCCT-exception-1.0` | 5.27.0 (tag `v5.27.0`) |
| RapidJSON (in occt-wasm) | Inside the WASM | MIT | 1.1.0 |
| planegcs (sketch solver wrapper) | npm `@salusoft89/planegcs` 1.3.0. Its `planegcs-<hash>.wasm` is loaded by the solver worker | npm metadata says `LGPL-2.0-or-later`. The LICENSE file is the LGPL-2.1 text | 1.3.0 |
| PlaneGCS (FreeCAD solver code) | Compiled into planegcs | LGPL (2.0 or later, per the notices) | FreeCAD commit `5f8eac49f31626354ee69bf40616bac801ca5560`, from the audit; **not verified** |
| Eigen (used by planegcs) | Compiled into planegcs | MPL-2.0 | **not recorded** |
| Boost (used by planegcs, per the audit) | Compiled into planegcs | BSL-1.0 | **not recorded** |
| llama.cpp | **Not in the app.** The server starts a `llama-server` the user installs | MIT | b13269 |
| Qwen4 35B-A3B (2-bit by Unsloth), Gemma 4 E4B-it, Qwen3.5 9B and 4B (model weights) | **Not in the app.** The user downloads them | Apache-2.0, as recorded in `docs/notes/RESEARCH/LICENCE_AUDIT.md`. The model cards were not re-checked | not applicable |

The OCCT exception in `occt-wasm/OCCT_LGPL_EXCEPTION.txt` lets object code incorporate material from OCCT header files under terms of the distributor's choice. It asks for a notice in the supporting documentation that the code uses OCCT facilities. It does not remove the LGPL duties for the library itself.

## What the LGPL asks for, and whether today's build meets it

The duties are from LGPL-2.1, section 6 (`node_modules/occt-wasm/LICENSE_LGPL_21.txt`, the text at its section 6). The same duties apply to planegcs, which uses the LGPL-2.1 text.

| Duty | What it says | Today's build | Status |
|---|---|---|---|
| Licence copy | Supply a copy of the LGPL with the work (section 6) | The LGPL-2.1 and OCCT exception texts are in `THIRD_PARTY_NOTICES.md` and on the app's Licences page. | Met by REL-01, once it is merged |
| Notice of use | Give prominent notice that the library is used and that its use is covered by the LGPL (section 6) | The notice text from `occt-wasm/SOURCE.txt` is on the Licences page and in the notices file. | Met by REL-01, once it is merged |
| Copyright notices during execution | Where the work shows copyright notices while it runs, include the library's notice among them, with a reference to the licence (section 6) | The app shows no copyright notices while it runs, apart from the Licences page. | Not applicable today. Recheck if the app adds a splash or about box |
| Source for the exact version | Either (a) give the complete machine-readable source for the library, including any changes, or (c) give a written offer valid for three years, or (d) offer equivalent access from the same place as the work, or (e) verify the user already has the source (section 6) | The Licences page names the exact upstream sources (OCCT commit `a9620f61…`, occt-wasm tag `v5.27.0`, planegcs tag 1.3, FreeCAD commit `5f8eac49…`). Nothing in the build offers a source archive or a written offer. | **Partly met.** The upstream sources are public and named. Whether the build uses unmodified upstream sources has not been checked. A choice of (a), (c), (d) or (e) is still needed. It is the user's decision |
| Replaceable library | Let the user modify the library and relink it (section 6a), or use a shared library mechanism that runs a copy already on the user's computer and works with a modified version (section 6b) | `engines.json` beside the app names another file for each library. The app reads it each time it starts (ADR-038), so nothing has to be built again. | **Built and tested** with a copy of each library under another name. Whether this is enough in law is for a lawyer |
| Modification for own use | The work must allow modification for the customer's own use, and reverse engineering to debug such changes (section 6, the combined-work clause) | The app is MIT, which allows modification and reverse engineering | **Met** |

## How to use your own build of a library

1. Build the library from its source, with the same functions to the outside: occt-wasm 5.27.0 for `geometry`, planegcs 1.3.0 for `sketches`. The addresses of the sources are on the Licences page.
2. Put the `.wasm` file beside `engines.json`: in `apps/web/public` when you run the app from its source, or in the folder of the built app.
3. Write its name in `engines.json`, such as `"geometry": "my-occt.wasm"`, and reload the app.

An empty name gives the library that came with the app. When yours cannot be loaded, nothing is built and the app says that the rebuild failed; it does not quietly take the other one. A build with other functions needs its own glue code too: change the package in `node_modules` and build the app, which is under the MIT licence.

## Eigen and Boost

- **Eigen (MPL-2.0).** Its source files must stay available, and the recipient must be told how to get them (MPL-2.0 section 3.2). The Eigen version inside planegcs 1.3.0 is not recorded. The planegcs package does not say which version it uses. **Not met** until the version is found. ADR-007 suggests rebuilding planegcs ourselves if its maintainer cannot say.
- **Boost (BSL-1.0).** Permissive. The licence text is at https://www.boost.org/LICENSE_1_0.txt. The version inside planegcs is not recorded, and the audit says Boost is in the build, which has not been checked. **Open.**

## Facts about planegcs and its licence

- The npm metadata says `LGPL-2.0-or-later`. The LICENSE file in the package is the LGPL-2.1 text (its header says "Version 2.1, February 1999"). The notices record both.
- The audit's commit pin `5f8eac49…` for FreeCAD is **not in the package**. `packages/solver` does not show it. It is taken from `docs/notes/RESEARCH/LICENCE_AUDIT.md`, which is not re-checked here.

## What the build keeps

- `apps/web/dist/assets` holds `occt-wasm-dACg2JgG.wasm` (21.5 MB) and `planegcs-DNpN9qS7.wasm` (0.48 MB) as separate files, named with a content hash. The hashes change with each build.
- The built JavaScript keeps almost no licence comments. ADR-007 asks for `comments.legal: true`. That is not in the Vite configuration, so the notices file and the Licences page are the only carriers of the texts today.

## Sources used

- `node_modules/occt-wasm/package.json` (licence field), `SOURCE.txt` (OCCT and occt-wasm versions and commits, licence files), `LICENSE_LGPL_21.txt` (section 6, lines 271 to 320), `OCCT_LGPL_EXCEPTION.txt`, `LICENSE_RAPIDJSON.txt` (RapidJSON 1.1.0).
- `node_modules/@salusoft89/planegcs/package.json` (licence field `LGPL-2.0-or-later`), `LICENSE` (LGPL-2.1 text), `README.md` (the FreeCAD update script). The package has no `commit.txt`, although the earlier notices draft cited one.
- `~/models/llama.cpp/LICENSE` (MIT, The ggml authors, copied to `scripts/third-party/texts/llama.cpp-LICENSE.txt`). The model folders hold no licence files.
- `node_modules/comlink/LICENSE`, the Apache-2.0 text (copied to `scripts/third-party/texts/Apache-2.0.txt`).
- `packages/kernel/src/worker.ts`, `packages/solver/src/worker/solver.worker.ts`, `packages/solver/src/planegcs.ts`: how the WASM files load.
- A production build of this branch (`npm run build`): the WASM files in `apps/web/dist/assets`, and a search of the JavaScript for licence comments.
- `docs/DECISIONS.md` (ADR-007), `THIRD_PARTY_NOTICES.md` (the earlier draft, replaced by the generated file).

## Not verified

- The Eigen and Boost versions inside planegcs.
- The FreeCAD commit pin for planegcs.
- That the OCCT and planegcs builds use unmodified upstream sources.
- The Gemma and Qwen licences, against their model cards.
- The llama.cpp licence, against a fresh release download. The copy is from the local `b13269` release folder.

## Open for the user

- The app's own licence.
- Which LGPL source offer to make (section 6 a, c, d or e).
- Whether to rebuild planegcs ourselves to learn the Eigen version, as ADR-007 suggests.
