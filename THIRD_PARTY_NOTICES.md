# Third-party notices

**DRAFT, P0-14. Not for release.** Source audit and open questions: `docs/RESEARCH/LICENCE_AUDIT.md`.

This file covers [PRODUCT_NAME] (the value from the central config in `packages/config`). Before a release, copy every licence text listed below verbatim into the distribution, from the path given, at the exact version pinned in `package-lock.json`. Do not paraphrase the texts.

Status key: **shipping** (in the current web build), **planned** (in a worktree or on the way to `main`), **candidate** (researched, not adopted).

---

## 1. Shipping now (web app bundle)

| Component | Version | Licence | Notice (from the package's LICENSE) | Licence text to copy |
|---|---|---|---|---|
| three.js | 0.187.0 | MIT | Copyright © 2010-2026 three.js authors | `node_modules/three/LICENSE` |
| three-mesh-bvh | 0.10.1 | MIT | Copyright (c) 2018 Garrett Johnson | `node_modules/three-mesh-bvh/LICENSE` |
| React | 19.3.1 | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. | `node_modules/react/LICENSE` |
| React DOM | 19.3.1 | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. | `node_modules/react-dom/LICENSE` |
| scheduler | 0.28.0 | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. | `node_modules/scheduler/LICENSE` |
| zustand | 5.1.0 | MIT | Copyright (c) 2019 Paul Henschel | `node_modules/zustand/LICENSE` |
| Helvetiker regular typeface (Three.js example font data) | Three.js dev example asset, retrieved 2026-12-20 | MgOpen Font License | Copyright @ 2004 by MAGENTA Ltd. All Rights Reserved. | `packages/document/src/sketch/fonts/LICENSE` |

---

## 2. Planned: occt-wasm 5.27.0 (geometry kernel)

**Licence.** The wrapper is MIT OR Apache-2.0. The compiled WebAssembly (OCCT and the occt-wasm facade) is LGPL-2.1-only WITH OCCT-exception-1.0. The glTF writer includes RapidJSON (MIT).

**Notice.**

> This software uses facilities of the Open CASCADE Technology software.
> Open Cascade Technology (OCCT) is licensed under LGPL-2.1-only with the OCCT exception (version 1.0).
> The WebAssembly includes Open CASCADE Technology and the occt-wasm facade, compiled with Emscripten.
> It also includes code from RapidJSON (Copyright (C) 2015 THL A29 Limited, a Tencent company, and Milo Yip), under the MIT licence.

**Texts to copy.**
- `node_modules/occt-wasm/LICENSE_LGPL_21.txt` (LGPL-2.1)
- `node_modules/occt-wasm/OCCT_LGPL_EXCEPTION.txt` (OCCT exception 1.0)
- `node_modules/occt-wasm/LICENSE_RAPIDJSON.txt` (RapidJSON, MIT)
- `node_modules/occt-wasm/LICENSE-MIT` and `node_modules/occt-wasm/LICENSE-APACHE` (wrapper)
- `node_modules/occt-wasm/SOURCE.txt` (copy it verbatim)

**Source for this exact version.**
- occt-wasm v5.27.0: https://github.com/andymai/occt-wasm/tree/v5.27.0 (commit 5c017142d5d9e4860b93ee499f501c806501ef7b)
- OCCT commit a9620f61e167ebaef90a15d61d25ebe00a6a8720: https://github.com/Open-Cascade-SAS/OCCT/commit/a9620f61e167ebaef90a15d61d25ebe00a6a8720 (the occt-wasm submodule is https://github.com/andymai/OCCT at the same commit)

**Replacement.** The WebAssembly and its JS glue must stay separate files that the app loads from a configurable URL, so that a user can replace them with a compatible build. **Not yet implemented:** the current kernel worker imports the WASM at build time (`?url`).

**Hashes of the npm files** (sha256, to confirm after any upgrade): `occt-wasm.wasm` `b57f8cb0e6c4ff33d69f589c6cae048eeba6283d3107490a4fa759ca185dfc1f`.

---

## 3. Planned: @salusoft89/planegcs 1.3.0 (sketch solver)

**Licence.** LGPL, version 2.1 or any later version, per the LICENSE file and the source headers. The npm metadata says LGPL-2.0-or-later, and the C++ headers say version 2 or any later version. Any later version includes 2.1, so the LGPL-2.1 text is the one we comply with. [L] confirm.

**Notice.**

> planegcs is a WebAssembly build of PlaneGCS, the geometric constraint solver from FreeCAD.
> Copyright (C) 2011 Konstantinos Poulios (FreeCAD PlaneGCS sources).
> Copyright (C) 2023 Miroslav Šerý and Jiří Hon, Salusoft89 (wrapper and bindings).
> The solver uses Eigen (Mozilla Public License 2.0; in particular Eigen's SparseQR) and Boost (Boost Software License 1.0).
> Eigen version: **[UNKNOWN - record before release]**. Boost version: **[UNKNOWN - record before release]**.

**Texts to copy.**
- `node_modules/@salusoft89/planegcs/LICENSE` (LGPL-2.1)
- Eigen `COPYING.MPL2` (https://gitlab.com/libeigen/eigen/-/blob/master/COPYING.MPL2) at the Eigen version used
- Boost licence (https://www.boost.org/LICENSE_1_0.txt), with the Boost version used

**Source for this exact version.**
- planegcs: https://github.com/Salusoft89/planegcs, release tag `1.3` (commit 9d26baef0b…). Whether the npm tarball matches that commit byte for byte: not verified.
- FreeCAD PlaneGCS sources: commit 5f8eac49f31626354ee69bf40616bac801ca5560 (https://github.com/FreeCAD/FreeCAD/commit/5f8eac49f31626354ee69bf40616bac801ca5560), per `planegcs/commit.txt`.
- Eigen: **[UNKNOWN version]**, link to the exact source tag once known (https://gitlab.com/libeigen/eigen).

**Eigen source offer (MPL-2.0, section 3.2).** Eigen's Source Code Form must be available and recipients must be told how to get it. This is not met until the Eigen version is recorded.

**Replacement.** As for occt-wasm: keep `planegcs.wasm` a separate file loaded from a configurable URL.

---

## 4. Planned: comlink 4.4.2 (runtime dependency of occt-wasm)

Apache-2.0. Copyright and licence text: `node_modules/comlink/LICENSE`.

---

## 5. Candidates, not adopted (add a section here only when adopted)

These need notices before any adoption. Details in `docs/RESEARCH/LICENCE_AUDIT.md` sections 4.4 to 4.7.

- **brepjs** 20.32.2: Apache-2.0. It has a NOTICE file, which must be shipped. The NOTICE says the package includes code from replicad (MIT, Copyright 2023 QuaroTech Sàrl), in `src/2d`, `src/sketching` and `src/projection`. Copy `NOTICE` and the replicad MIT text.
- **@techstark/opencv-js** 5.0.0-release.1: Apache-2.0. The embedded build includes **libprotobuf** (BSD-3-Clause; copyright Google Inc.) and **zlib** 1.3.2 (zlib licence, copyright Jean-loup Gailly and Mark Adler). Copy both texts.
- **tesseract.js** 7.0.0 and **tesseract.js-core** 6.1.2: Apache-2.0. The bundled runtime includes regenerator-runtime (MIT), buffer (MIT, Feross Aboukhadijeh) and ieee754 (BSD-3-Clause). The tesseract-core WebAssembly also includes **Leptonica** (BSD-2-style; "Copyright (C) 2001-2020 Leptonica"), **libtiff** (copyright 1988-1997 Sam Leffler and 1991-1997 Silicon Graphics), **libpng** (PNG Reference Library License v2), **libjpeg** (IJG; "Thomas G. Lane, Guido Vollbeding") and **zlib**. Versions: **[UNKNOWN]**.
- **@tesseract.js-data/eng** 1.0.0: MIT package. The data is said to be tessdata, which is Apache-2.0 (https://github.com/tesseract-ocr/tessdata). Comply with both. [L] confirm.
- **replicad** 1.2.2: MIT.
- **replicad-opencascadejs** 1.2.1: LGPL-2.1-only, with no OCCT exception text in the package. Not adopted.
- **brepjs-opencascade** 0.15.6: LGPL-2.1-only (optional peer of brepjs). Not adopted.

## 6. Local AI runtime and models (not shipped; notices if they are)

- **llama.cpp** b13269: MIT. Copyright (c) 2023-2026 The ggml authors. Text: local `LICENSE` in the llama.cpp release folder.
- **Gemma 4 E4B-it**: Apache-2.0 (https://huggingface.co/google/gemma-4-E4B-it). Weights are not shipped.
- **Qwen3.5-9B** and **Qwen3.5-4B**: Apache-2.0, copyright 2026 Alibaba Cloud (https://huggingface.co/Qwen/Qwen3.5-9B/blob/main/LICENSE). Weights are not shipped.

## 7. Excluded (must not appear in any distribution)

SolveSpace (GPL-3.0), Sculta (GPL-3.0), brepkit (AGPL-3.0), chili3d (AGPL-3.0), CAD-Recode (CC BY-NC 4.0), cadrille weights (CC BY-NC 4.0), Surya weights (OpenRAIL-M, revenue cap), Fusion 360 Gallery dataset (non-commercial). See `docs/RESEARCH/LICENCE_AUDIT.md` section 5.

## 8. Build-time tools (not shipped)

Vite and rolldown (MIT), Vitest (MIT), Playwright and TypeScript (Apache-2.0), `@types/*` (MIT), `lightningcss` (MPL-2.0, build only). No notice is needed in the distributed app for these.
