# Licence audit (P0-14)

**Date of evidence:** 2026-12-15. **Mission:** P0-14, spec section 4.9. **Status:** engineering audit, not legal advice.

**Labels.** [F] fact, read or run from a primary source during this audit (link given). [P] a project's own claim, not checked against a second source. [I] my interpretation of the facts. [L] needs a lawyer. "Unknown" means I could not find it.

---

## 0. Conclusions and blockers

1. **The product licence is still open, and LGPL does not block it.** The two LGPL components (occt-wasm and planegcs) allow a proprietary, MIT, Apache or any other product licence, as long as their obligations are met [I]. The copyleft candidates (SolveSpace, Sculta, brepkit, chili3d) would bring GPL or AGPL terms onto the whole app. Excluded in section 5.
2. **Nothing that is LGPL ships yet, so there is no current violation.** The web app imports neither `occt-wasm` nor planegcs [F: `apps/web/src`, `apps/web/package.json`]. The obligations bite at the first deployment of the kernel or the solver.
3. **Blocker A: occt-wasm is not distributable as built today.** No LGPL text, exception text, notice or source offer is in the app. The WASM and the JS glue are bundled through build-time imports, so an end user cannot replace the WASM without a rebuild. The package README itself says the web app meets the replacement requirement when it loads the `.wasm` from a URL that can be overridden [F: occt-wasm README, "License"]. Required: a runtime-overridable URL for both the `.wasm` and the glue, the notices in section 4.1, and a source link pinned to the exact version (section 4.1).
4. **Blocker B: planegcs is not on `main` and its notices are incomplete.** The package ships no notice for Eigen (MPL-2.0) or Boost (BSL-1.0), both compiled into the WASM [F: section 4.2]. The Eigen version is unknown, so an exact MPL source offer cannot be written yet. The licence version is also inconsistent in the metadata (section 4.2). Required: a maintainer answer or our own rebuild that records the Eigen and Boost versions, and the notices.
5. **Blocker C: two more packages ship binaries without the notices those binaries need.** `tesseract.js-core` contains Leptonica, libtiff, libpng, libjpeg-family code and zlib, and its package ships only the Apache-2.0 text [F: section 4.5]. `@techstark/opencv-js` contains libprotobuf (BSD-3-Clause) and zlib 1.3.2 [F: section 4.4]. Each needs its notices in the distribution before the component is adopted.
6. **Blocker D: bundling and minification drop MIT banners.** I built a Vite 8 bundle (section 6). The default minified build contained no three.js `@license` banner, while `comments.legal: true` kept it. Notices therefore must come from a separate file, and CI must check for them. The bundler does not do it reliably.
7. **Lawyer questions (section 8).** The most important is whether a browser app that loads an LGPL-2.1 WASM through a replaceable URL meets LGPL section 6 as a combined work.

---

## 1. Method

- Root `package-lock.json` (lockfileVersion 3): all 96 third-party entries, licence field and `dev` flag [F: `package-lock.json`].
- Worktree lockfiles, read only: `.claude/worktrees/agent-a472b1ae9706ad6b4` (solver) and `.claude/worktrees/agent-aab063660b8bbbed6` (document). Diffed against the root lock [F].
- Installed packages: `node_modules/occt-wasm` 5.27.0 (licence files, `SOURCE.txt`, WASM strings) [F].
- The planegcs 1.3.0 tarball was downloaded from the npm registry to a scratch directory, its sha512 matched the solver lock, and its contents were read without running any script [F].
- Upstream sources were read through the GitHub API and raw files: occt-wasm tag `v5.27.0`, OCCT, FreeCAD, Salusoft89/planegcs, Eigen (GitLab), Boost, tesseract, OpenCV, and the candidate repositories [F, with links in section 9].
- Model metadata was read from the GGUF headers in `~/models` (read only) [F], then checked against each Hugging Face card and the Google page [F].
- Experiment: `poc/P0-14/bundle-licence` (own `package.json`, Vite 8.4.3, occt-wasm 5.27.0, planegcs 1.3.0, three 0.187.0, three-mesh-bvh 0.10.1) [F: reproducible, see section 6].
- Not done: running the candidate packages, rebuilding the WASM from source, and a licence scanner over the whole dependency tree beyond the lockfiles.

---

## 2. What ships and what does not

### 2.1 Root `package-lock.json`

The root lock has 96 third-party entries. Ten are not dev-flagged, so npm treats them as production. Only some are in the shipped bundle today.

| Package | Version | Licence [F] | Ships today? |
|---|---|---|---|
| react | 19.3.1 | MIT | Yes (web app) |
| react-dom | 19.3.1 | MIT | Yes (web app) |
| scheduler | 0.28.0 | MIT | Yes (dependency of react-dom) |
| zustand | 5.1.0 | MIT | Yes (web app) |
| three | 0.187.0 | MIT | Yes (web app viewport) |
| three-mesh-bvh | 0.10.1 | MIT | Yes (web app picking) |
| occt-wasm | 5.27.0 | (MIT OR Apache-2.0) AND LGPL-2.1-only WITH OCCT-exception-1.0 | Not yet: `packages/kernel` is not imported by `apps/web` |
| comlink | 4.4.2 | Apache-2.0 | Not yet (runtime dependency of occt-wasm) |
| csstype | 3.2.4 | MIT | Types only |
| @types/react | 19.3.4 | MIT | Types only, no runtime code |

The other 86 entries are dev-only. Licences: MIT 64, MPL-2.0 12, Apache-2.0 7, ISC 2, BSD-3-Clause 1 [F]. They are build and test tools: Vite and rolldown (MIT), Vitest (MIT), Playwright and TypeScript (Apache-2.0), `@types/*`, and the `lightningcss` family (MPL-2.0). `lightningcss` is a build-time CSS tool. MPL-2.0 applies to its own distribution, not to the output it helps produce [I]. No notice is needed for dev-only tools in a shipped app.

Gaps in the root lock: `three-mesh-bvh` is present (I confirmed it directly) [F]. `@cad/kernel`, `@cad/config` and `@cad/web` are workspace links, not third-party packages [F].

### 2.2 Worktree lockfiles (not on `main`)

- **Solver (`agent-a472…`):** adds `@salusoft89/planegcs` 1.3.0, licence `LGPL-2.0-or-later` in the lock, production [F]. Its `package.json` describes it as "LGPL-2.1-or-later" [F]. The two metadata sources disagree (section 4.2).
- **Document (`agent-aab0…`):** adds `idb` 8.0.4 (ISC, production), `immer` 11.2.14 (MIT, production) and `fake-indexeddb` 6.2.9 (Apache-2.0, dev) [F]. The licences match the npm registry [F].

The document package is not yet in the root lock, so it is not yet shipped [F]. Both worktrees must be audited again before merging.

### 2.3 Current bundle evidence

The existing web bundle (`apps/web/dist`) contains no OCCT or planegcs code, because neither is imported [F]. Its main chunk has no licence banner at all, and the worker chunk keeps one three.js banner [F: string scan of `apps/web/dist/assets/*.js`]. This matches the experiment in section 6.

---

## 3. Facts by component (the two LGPL components)

### 3.1 occt-wasm 5.27.0 (geometry kernel, ADR-002)

**Pin.** `package.json` pins `"occt-wasm": "5.27.0"` [F]. The registry's `latest` is now **5.27.1** with the same licence string [F: `registry.npmjs.org/occt-wasm/latest`]. The pin is correct for now. An upgrade must re-read `SOURCE.txt`.

**Licence layers [F: package.json, `SOURCE.txt`, README "License", tag `v5.27.0` root `LICENSE`].**

| Part | Licence | Notes |
|---|---|---|
| Wrapper TypeScript and build tooling (`index.js`, `worker.js`, `.d.ts`) | MIT OR Apache-2.0 | The repo root `LICENSE` is MIT only; the npm package adds `LICENSE-APACHE` |
| `occt-wasm.wasm` (OCCT and the facade, compiled with Emscripten) | LGPL-2.1-only WITH OCCT-exception-1.0 | Declared in `package.json` and README |
| `occt-wasm.js` (Emscripten glue) | Not stated per file. I treat it as part of the LGPL output | [I] README says "Compiled WASM output" is LGPL |
| glTF writer code (RapidJSON 1.1.0) | MIT | `LICENSE_RAPIDJSON.txt`; the WASM contains glTF writer strings [F] |
| `comlink` 4.4.2 (runtime dependency) | Apache-2.0 | [F: comlink tarball LICENSE] |

**Files in the npm package [F: `node_modules/occt-wasm`].** `LICENSE-MIT`, `LICENSE-APACHE`, `LICENSE_LGPL_21.txt`, `OCCT_LGPL_EXCEPTION.txt`, `LICENSE_RAPIDJSON.txt`, `SOURCE.txt`, `README.md`, `dist/`. The LGPL and exception texts are added at `prepack` time, not in the repo root: the upstream script `scripts/package-licenses.mjs` copies them from `crate/` [F: `repos/andymai/occt-wasm/contents/scripts/package-licenses.mjs?ref=v5.27.0`].

**Text checks.** `OCCT_LGPL_EXCEPTION.txt` and `LICENSE_LGPL_21.txt` are byte-identical to the upstream OCCT repository files [F: `diff` against `Open-Cascade-SAS/OCCT` `OCCT_LGPL_EXCEPTION.txt` and `LICENSE_LGPL_21.txt`]. `LICENSE_RAPIDJSON.txt` is the RapidJSON MIT notice [F].

**Source identity [F].**
- occt-wasm tag `v5.27.0` = commit `5c017142d5d9e4860b93ee499f501c806501ef7b` (published 2026-12-08).
- The tag pins OCCT as submodule `occt` at commit `a9620f61e167ebaef90a15d61d25ebe00a6a8720` (dated 2026-11-25), from `https://github.com/andymai/OCCT.git`.
- That same commit exists in `andymai/OCCT` (the fork) and in `Open-Cascade-SAS/OCCT` (upstream). Whether the fork adds commits beyond upstream: unknown.

**Binary checks [F].** The WASM is 21,517,804 bytes. It contains no copyright strings, only the word "Open CASCADE" in the type names. It contains glTF strings. Notices therefore cannot be read from the binary; they must ship as files.

**Replaceability [F/I].** Emscripten resolves the WASM with `locateFile` when `OcctKernel.init({ wasm })` is given a URL or bytes [F: `dist/index.js`]. The app currently uses a build-time `?url` import [F: `packages/kernel/src/worker.ts`]. Vite emits the WASM as a separate, hashed, byte-identical file [F: section 6]. A user can therefore replace the file by overwriting it. A runtime override is still needed for a clean replacement path [I].

### 3.2 @salusoft89/planegcs 1.3.0 (sketch solver, ADR-001)

**What is compiled in [F].**
- The FreeCAD PlaneGCS C++ (GCS, Constraints, SubSystem, Geo, qp_eq) from the repository's `planegcs/` folder, copied from FreeCAD at commit `5f8eac49f31626354ee69bf40616bac801ca5560` (2025-04-25), per `planegcs/commit.txt` on the repo's default branch [F].
- **Eigen** (MPL-2.0). The repo's `planegcs/GCS.h` includes `Eigen/QR` and `Eigen/Sparse`, and `GCS.cpp` includes `Eigen/OrderingMethods`. It sets the default QR algorithm to `EigenSparseQR` (repo copy line 481; FreeCAD main line 488), and the WASM contains the string `EigenSparseQR` [F]. The header of `Eigen/src/SparseQR/SparseQR.h` is MPL-2.0 [F]. Eigen's own `COPYING.README` says some files carry other permissive licences (BSD-style, MINPACK, a Riccati module under BSD-3-Clause) [F]. Which of those are compiled in: unknown.
- **Boost** (BSL-1.0). The repo's `GCS.cpp` includes `boost/graph/connected_components.hpp` and uses `boost::adjacency_list` (lines 102 and 453) [F]. The WASM contains `boost::shared_ptr` and `checked_array_deleter` symbols [F].

**Build recipe [F].** The Dockerfile installs `libeigen3-dev` and Boost from apt, without version pins, on the `emscripten/emsdk:6.0.10` image [F: Dockerfile]. The exact Eigen and Boost versions are therefore **unknown**. The package has no runtime dependencies [F: npm package.json].

**Licence statements, which disagree [F].**

| Source | Statement |
|---|---|
| npm `package.json` and `package-lock` | `LGPL-2.0-or-later` |
| npm `LICENSE` file | GNU LGPL, version 2.1 text |
| Wrapper TypeScript headers (`sketch/gcs_wrapper.ts`, `planegcs_dist/gcs_system.ts`) | "version 2.1 of the License, or (at your option) any later version" |
| Repo C++ headers (`planegcs/GCS.h`, `GCS.cpp`, `Util.h`) | "version 2 of the License, or (at your option) any later version" (GNU Library General) |
| FreeCAD pinned commit `5f8eac49` `GCS.h` | "version 2 of the License, or (at your option) any later version" |
| FreeCAD main `GCS.h` today | `SPDX-License-Identifier: LGPL-2.1-or-later` |

**My reading [I].** Every header grants "any later version", which includes LGPL-2.1. Complying with the LGPL-2.1 text therefore satisfies every grant. For the obligations (sections 6 and 7 of the licence) the two versions are essentially the same. Practical rule: comply with LGPL-2.1 and record the metadata mismatch. [L] confirm.

**Upstream notice gap [F].** The npm tarball has no NOTICE for Eigen or Boost, and no licence text for either [F: tarball listing]. The WASM contains no notice strings [F].

**Source identity [F].** Repo `Salusoft89/planegcs`, release tag `1.3` (published 2026-10-05); commit `9d26baef0b…` carries the message "1.3.0". Whether the npm tarball is byte-identical to that commit: unknown; I did not rebuild it.

### 3.3 Common points for both LGPL components

- Shipping an LGPL library in a website is distribution. Serving the WASM to a browser conveys a copy. [I] LGPL section 6 therefore applies to any product form.
- The LGPL text (copy in `node_modules/occt-wasm/LICENSE_LGPL_21.txt`) section 6 reads, in part: "You must give prominent notice with each copy of the work that the Library is used in it and that the Library and its use are covered by this License. You must supply a copy of this License." It then requires one of (a) to (e): source with the work, a shared-library mechanism allowing a modified library to be installed (b), a three-year written offer (c), an equivalent access offer from the same place (d), or confirmation that the user already has the materials (e) [F].
- Section 6 also requires that the user can modify the Library and reverse engineer the work for debugging such modifications [F: section 6 text].

---

## 4. Required obligations, per component, for the three distribution forms

Notation: **N** = notice text to include; **T** = licence text file to include; **S** = source link or offer for the exact version; **R** = replaceability requirement.

### 4.1 occt-wasm 5.27.0 (LGPL-2.1 WITH OCCT exception, plus MIT/Apache wrapper, plus RapidJSON MIT)

- **N:** "This software uses facilities of the Open CASCADE Technology software" (SOURCE.txt wording) and the prominent notice the exception requires for object code that uses header material [F: exception text]. Also the MIT/Apache and RapidJSON notices.
- **T:** `LICENSE_LGPL_21.txt`, `OCCT_LGPL_EXCEPTION.txt`, `LICENSE_RAPIDJSON.txt`, `LICENSE-MIT`, `LICENSE-APACHE`.
- **S:** repo `https://github.com/andymai/occt-wasm` at tag `v5.27.0` (commit `5c017142…`); OCCT commit `a9620f61e167ebaef90a15d61d25ebe00a6a8720` (fork `andymai/OCCT` and upstream `Open-Cascade-SAS/OCCT`); the `SOURCE.txt` build steps.
- **R:** the `.wasm` as a separate file, loaded at run time from a configurable URL. The glue `occt-wasm.js` should be a separate file too, or its source must be given, because a modified WASM needs a matching glue [I].

| Form | Checklist |
|---|---|
| **Website** (hosted static app) | N, T, S. Put the texts and notices on an About or Licences page that the app links to. Serve `occt-wasm.wasm` and `occt-wasm.js` at stable paths. Make the URL overridable by config. Give the source links on that page, which satisfies section 6(d). Do not package the WASM into a compressed archive. |
| **Source distribution** (the git repository) | Do not commit WASM binaries (none are tracked today, checked). Keep the exact pin. Ship `THIRD_PARTY_NOTICES.md` and the texts (the texts come from the npm package, so copy them under `licenses/` at release). Our own licence must be chosen; it does not change the LGPL duties. |
| **Desktop bundle** (for example Electron or Tauri, not yet chosen) | Put `occt-wasm.wasm` and the glue as plain files in the app's resources, outside any archive, so they can be swapped. Include N and T in the app's About and in the package. A code-signed bundle may make a swapped file fail to load. Whether that breaks section 6(b) is [L]. The README says that for embedded WASM, the GNU FAQ applies [F]. |

### 4.2 @salusoft89/planegcs 1.3.0 (LGPL-2.1 or later per LICENSE and headers, plus Eigen MPL-2.0 and Boost BSL-1.0 inside the WASM)

- **N:** the FreeCAD PlaneGCS copyright line (Konstantinos Poulios, 2011, and the Salusoft89 wrapper copyright, 2023, Miroslav Šerý and Jiří Hon, from `gcs_system.ts`) [F]. Eigen notice: "Eigen is primarily licensed under the Mozilla Public License 2.0", with the MPL source-offer statement (section 3.2 of the MPL). Boost notice: the BSL-1.0 copyright and permission text [F].
- **T:** the planegcs `LICENSE` (LGPL-2.1 text); `COPYING.MPL2` from Eigen; the Boost licence text (`https://www.boost.org/LICENSE_1_0.txt`).
- **S:** repo `Salusoft89/planegcs` tag `1.3` (commit `9d26baef0b…`); FreeCAD commit `5f8eac49f31626354ee69bf40616bac801ca5560`; the Eigen version (**unknown**) with its source link; the Boost version (**unknown**).
- **R:** the `planegcs.wasm` is a separate file. The README tells users to set `locateFile` for Vite [F]. We must do the same for a runtime override, as with occt-wasm.

MPL-2.0 section 3.2 [F: COPYING.MPL2 in the Eigen repo]: "If You distribute Covered Software in Executable Form then: (a) such Covered Software must also be made available in Source Code Form … and You must inform recipients of the Executable Form how they can obtain a copy of such Source Code Form by reasonable means in a timely manner…; and (b) You may distribute such Executable Form under the terms of this License, or sublicense it under different terms, provided that the license for the Executable Form does not attempt to limit or alter the recipients' rights in the Source Code Form under this License." So the Eigen source link must be for the exact version. **Unknown until the Eigen version is recorded.**

BSL-1.0 [F: boost LICENSE_1_0]: "The copyright notices … must be included in all copies of the Software … unless such copies or derivative works are solely in the form of machine-executable object code". So the Boost notice is not required in the binary, but it is good practice to include it.

| Form | Checklist |
|---|---|
| **Website** | N, T, S as above, with the Eigen version and source link. Keep the planegcs WASM separate and overridable. |
| **Source distribution** | The planegcs source (C++ and TypeScript) is in its repo. Our repo should not vendor the planegcs WASM. Record the three metadata statements and our chosen reading. |
| **Desktop bundle** | As for occt-wasm. |

### 4.3 Permissive components that need only notices (ship in any form)

- **three** 0.187.0 (MIT): "Copyright © 2010-2026 three.js authors" plus the MIT text [F: `node_modules/three/LICENSE`]. The `examples/` folder includes SculptGL (separately licensed) and other addons. We do not import them today [F].
- **three-mesh-bvh** 0.10.1 (MIT): "Copyright (c) 2018 Garrett Johnson" plus the MIT text [F].
- **react**, **react-dom**, **scheduler** (MIT): "Copyright (c) Meta Platforms, Inc. and affiliates." [F].
- **zustand** 5.1.0 (MIT): "Copyright (c) 2019 Paul Henschel" [F].
- **comlink** 4.4.2 (Apache-2.0): the Apache text. No NOTICE file in the package [F].

### 4.4 @techstark/opencv-js 5.0.0-release.1 (candidate, not adopted)

- Package licence Apache-2.0 [F: npm and `LICENSE` in tarball]. The package README says the `opencv.js` file was downloaded from `docs.opencv.org/5.0.0` [P].
- The embedded build configuration reads: "3rdparty dependencies: libprotobuf zlib", "ZLib: build (ver 1.3.2)", modules "calib core dnn features flann geometry imgproc js objdetect photo ptcloud stereo video", "Disabled: highgui imgcodecs stitching videoio", "Non-free algorithms: NO" [F: strings in `dist/opencv.js`].
- Notices needed: **libprotobuf** (BSD-3-Clause; verified "Neither the name of Google" clause in the LICENSE) [F], **zlib** 1.3.2 (zlib licence, the notice in `zlib.h`) [F]. Apache-2.0 notice and licence for OpenCV [F].
- Not compiled in: libjpeg, libpng, libtiff, OpenEXR (imgcodecs disabled) [F].
- Interpretation: the "Non-free algorithms: NO" line means no patent-encumbered algorithm modules were built [F]. Patent review is still needed before shipping [L].

### 4.5 tesseract.js 7.0.0, tesseract.js-core 6.1.2, tessdata (candidate, not adopted)

- **tesseract.js** 7.0.0 and **tesseract.js-core** 6.1.2: Apache-2.0 [F: npm, `LICENSE.md`/`LICENSE` in tarball, GitHub]. Tesseract itself: Apache-2.0 [F: `tesseract-ocr/tesseract`].
- The tesseract.js `dist/*.LICENSE.txt` files bundle **regenerator-runtime** (MIT), **buffer** (MIT) and **ieee754** (BSD-3-Clause) [F].
- **tesseract-core WASM** contains code from **Leptonica** (BSD-2-style licence, verified text) [F], **libtiff** (Sam Leffler / SGI notice, which must appear in documentation) [F], **libpng** (PNG Reference Library License v2) [F], **libjpeg** (the IJG notice string "Copyright (C) 2014, Thomas G. Lane, Guido Vollbeding" is in the binary) [F], and **zlib** [F]. The package ships only the Apache-2.0 text [F]. Notices for all of these are required. Versions: **unknown**.
- **@tesseract.js-data/eng** 1.0.0: npm licence MIT [F]. It contains `4.0.0/eng.traineddata.gz` and `4.0.0_best_int/eng.traineddata.gz` [F: package contents]. That these are the tessdata 4.0.0 files is inferred from the names [I]. The source repo `naptha/tessdata` is Apache-2.0 per GitHub [F], and `tesseract-ocr/tessdata` is Apache-2.0 [F]. **Interpretation [I]:** comply with Apache-2.0 (the stricter set) and the MIT notice. [L] confirm which licence governs the data.

### 4.6 brepjs 20.32.2 (candidate, not adopted)

- Apache-2.0 [F: npm, GitHub, LICENSE]. The package has a **NOTICE** that says it includes code derived from replicad (MIT, Copyright 2023 QuaroTech Sàrl), mainly in `src/2d` and `src/sketching` [F]. Distribution must carry that NOTICE text and the replicad MIT text.
- Peer dependency `occt-wasm` (`^3.8.0 || ... || ^5.0.0`) [F]. Its optional peer `brepjs-opencascade` 0.15.6 is **LGPL-2.1-only** [F: npm]. If it were used, it would be another OCCT binary with its own notices. Do not use it without a separate audit.
- Runtime dependencies: `flatbush` 4.9.0 (ISC) [F], `opentype.js` 1.3.4 (MIT) [F].

### 4.7 replicad (MIT) and replicad-opencascadejs (candidate, not adopted)

- replicad 1.2.2: MIT [F: npm, GitHub `sgenoud/replicad`].
- replicad-opencascadejs 1.2.1: **LGPL-2.1-only** [F: npm]. Its LICENSE is the plain LGPL-2.1 text. It contains no mention of Open CASCADE and no OCCT exception text [F: `grep` of the package LICENSE]. Its WASM embeds OCCT [P: `GEOMETRY_KERNEL_COMPARISON.md`]. Using it means LGPL obligations without the OCCT exception file. [L] whether the exception still applies to the embedded OCCT code.

---

## 5. Excluded candidates and reasons

| Item | Licence [F] | Reason |
|---|---|---|
| **SolveSpace** (`libslvs`, npm `slvs` 3.1.0-dev.14) | GPL-3.0. COPYING has no library or linking exception [F: `solvespace/solvespace` COPYING.txt; `slvs` npm "GNU GPL V3"] | Copyleft reaches the whole distributed app. |
| **brepkit** (`andymai/brepkit`; npm `brepkit-wasm` 4.12.9) | **AGPL-3.0** (repo and npm `AGPL-3.0-only`) [F] | AGPL reaches the app over a network. A web search snippet said "MIT OR Apache-2.0"; the primary sources say AGPL, so the snippet was wrong. |
| **chili3d** (`xiangechen/chili3d`) | AGPL-3.0 [F: GitHub search result]. The npm `chili3d` 1.1.2 has no licence field [F] | AGPL. Whether that npm package is this repo: unverified. |
| **Sculta** (`wrong-nebula/sculta`; npm `sculta-3d` 0.4.7) | **GPL-3.0** repo, GPL-3.0-or-later npm [F: GitHub LICENSE, npm] | Copyleft. The spec says "if used for any component". Excluded. |
| **CAD-Recode** (`filaPro/cad-recode`) | **CC BY-NC 4.0** [F: `LICENSE.md`] | Non-commercial. Research only. |
| **cadrille** (`col14m/cadrille`) | Code Apache-2.0 [F: GitHub]. **Weights CC BY-NC 4.0** [F: Hugging Face front matter `license: cc-by-nc-4.0`] | Weights are non-commercial. |
| **Surya** (`datalab-to/surya`) | Code Apache-2.0. **Weights OpenRAIL-M (modified)**, free for "research, personal use, and startups under $5M funding/revenue"; commercial needs a licence [F: README lines 9-10 and 70] | Commercial use needs a paid licence. |
| **Fusion 360 Gallery dataset** | **Non-commercial research only**; no redistribution of the whole dataset [F: `LICENSE.md`, items 1-3] | Non-commercial. |

---

## 6. Bundling and minification experiment

**Location:** `poc/P0-14/bundle-licence`. Own `package.json` (npm lock included). Reproduce with `npm install && npm run build && npm run build:legal` [F: scripts in its `package.json`].

**Setup.** `src/main.js` imports the occt-wasm glue, `occt-wasm.wasm?url`, `init_planegcs_module`, `planegcs.wasm?url`, plus three and three-mesh-bvh. Vite 8.4.3 (rolldown 1.4.0). Minified.

**Results [F].**
1. **Default build:** emits `occt-wasm-dACg2JgG.wasm` (21,517,804 bytes) and `planegcs-DNpN9qS7.wasm` (484,003 bytes) as separate hashed assets. Both are **byte-identical** to the npm files (SHA-256 match). The main chunk contains **no three.js `@license` banner** ("Copyright 2010" count = 0).
2. **`rolldownOptions.output.comments.legal: true`:** the three.js banner is **kept** in the output chunk. The same WASM hashes match.
3. **`legalComments: 'linked'`** (the Rollup-style option): rejected by Vite 8 / rolldown with "Expected ("none" | "inline")". The `comments.legal` option accepts only a boolean in this version.
4. The Emscripten glue files (`occt-wasm.js`, `planegcs.js`) have no licence header [F].

**Answer to "does bundling or minifying change anything?" [I]**
- The licence duties do not change. Minifying and bundling do not remove the obligation to ship notices and texts.
- Minifying removes banners. Notices must therefore come from a separate file (`THIRD_PARTY_NOTICES.md` plus the texts), and the build should keep legal comments (`comments.legal: true`) as a second layer.
- The WASM binaries are unchanged by Vite, so the replacement path is clean once the glue and WASM are served from known URLs.

---

## 7. Model licences (local AI)

| Model | Licence [F] | Use terms | Notes |
|---|---|---|---|
| **Gemma 4 E4B-it** (`google/gemma-4-E4B-it`; GGUF `ggml-org`; local `~/models/gemma-4-E4B/gemma-4-E4B-it-Q4_0.gguf`) | **Apache-2.0** per the model card, the GGUF header (`general.license = apache-2.0`), and Google's 2026-04-02 post ("Gemma 4 models are the first in the Gemmaverse to be released under the OSI-approved Apache 2.0 license") [F] | None found in the Apache text. Google's Gemma Terms of Use state that they do **not** cover Gemma 4 ("For Gemma 4 terms, see the Gemma 4 license") [F: `gemma.ai/resources/terms/`] | Not redistributed. The `*.gguf` pattern is gitignored [F: `.gitignore`]. Whether any Google prohibited-use policy applies to Gemma 4: **unknown** [L] |
| **Qwen3.5-9B** (`Qwen/Qwen3.5-9B`; unsloth GGUF; local) | **Apache-2.0** [F: LICENSE on Hugging Face; GGUF header] | None | Copyright line "2026 Alibaba Cloud" [F] |
| **Qwen3.5-4B** (`Qwen/Qwen3.5-4B`; unsloth GGUF; local) | **Apache-2.0** [F: LICENSE on Hugging Face; GGUF header] | None | As above |
| **llama.cpp** b13269 (local `~/models/llama.cpp`) | **MIT** [F: local `LICENSE`, "Copyright (c) 2023-2026 The ggml authors"; GitHub `ggml-org/llama.cpp`] | None | If we ship `llama-server`, its MIT notice must ship with it |

Interpretation [I]: none of the three model families imposes use restrictions beyond Apache-2.0. Shipping weights would still need the Apache licence text and attribution. Unsloth's GGUF conversions inherit the base licence as their header states [F].

---

## 8. Lawyer questions

1. **LGPL web and desktop.** Does a browser app that loads an LGPL-2.1 WASM from a replaceable URL, with the JS glue also served separately, satisfy section 6 when the app itself is a "work that uses the Library"? Is bundling the glue into the app JS a problem? For a desktop bundle, does a code-signed app that refuses modified resources breach section 6(b)?
2. **Offers.** Is the "equivalent access from the same place" (6(d)) satisfied by links from a hosted site, or does a desktop download need a three-year written offer (6(c))?
3. **Version metadata.** Comply with LGPL-2.1, as the "or any later version" grant allows. Confirm this for planegcs, whose metadata says 2.0 and whose headers say 2.0 or later.
4. **OCCT exception.** Does the exception's "prominent notice" duty apply to our app given that our object code uses header-file material? Does the replicad-opencascadejs package, which omits the exception, change the position for OCCT code?
5. **Eigen (MPL-2.0).** Once the Eigen version and the compiled files are known, is a source link to that version enough under MPL section 3.2? Do the other permissive Eigen third-party files need their own notices?
6. **tessdata.** The npm package is MIT, the source repository is Apache-2.0. Which governs the `eng.traineddata` files? We have planned to comply with Apache-2.0.
7. **Gemma 4.** Confirm that no separate prohibited-use policy applies, if we ever redistribute weights.
8. **The product licence** itself. Choosing a product licence is the user's decision. Any choice works with the LGPL components if section 6 is met.

---

## 9. Sources

Primary, all read during this audit:
- occt-wasm npm metadata and tarball: `https://registry.npmjs.org/occt-wasm/5.27.0`, `https://registry.npmjs.org/occt-wasm/latest` (5.27.1)
- occt-wasm repo, tag v5.27.0: `https://github.com/andymai/occt-wasm/tree/v5.27.0`, `…/scripts/package-licenses.mjs`, `…/LICENSE`
- OCCT licence texts: `https://github.com/Open-Cascade-SAS/OCCT/blob/master/OCCT_LGPL_EXCEPTION.txt`, `…/LICENSE_LGPL_21.txt`
- OCCT commit `a9620f61e167ebaef90a15d61d25ebe00a6a8720`: `https://github.com/Open-Cascade-SAS/OCCT/commit/a9620f61e167ebaef90a15d61d25ebe00a6a8720`, and the fork `https://github.com/andymai/OCCT`
- planegcs npm: `https://registry.npmjs.org/@salusoft89/planegcs/1.3.0`; tarball sha512 matched the solver lock
- planegcs repo: `https://github.com/Salusoft89/planegcs` (Dockerfile, `planegcs/commit.txt`, `GCS.h`, `GCS.cpp`, tag `1.3`)
- FreeCAD: `https://github.com/FreeCAD/FreeCAD/blob/main/src/Mod/Sketcher/App/planegcs/GCS.h`, commit `https://github.com/FreeCAD/FreeCAD/commit/5f8eac49f31626354ee69bf40616bac801ca5560`
- Eigen: `https://gitlab.com/libeigen/eigen/-/blob/master/COPYING.README`, `…/COPYING.MPL2`, `…/Eigen/src/SparseQR/SparseQR.h`
- Boost licence: `https://www.boost.org/LICENSE_1_0.txt`
- GPL-3.0 (SolveSpace): `https://github.com/solvespace/solvespace/blob/master/COPYING.txt`
- Sculta: `https://github.com/wrong-nebula/sculta` (LICENSE), npm `https://registry.npmjs.org/sculta-3d/latest`
- brepkit: `https://github.com/andymai/brepkit` (LICENSE), npm `https://registry.npmjs.org/brepkit-wasm/latest`
- chili3d: `https://github.com/xiangechen/chili3d`
- brepjs: `https://github.com/andymai/brepjs` (LICENSE, NOTICE), npm `https://registry.npmjs.org/brepjs/latest`
- replicad: `https://github.com/sgenoud/replicad`; npm `replicad-opencascadejs`
- three: `https://github.com/mrdoob/three.js` (LICENSE in `node_modules/three`); three-mesh-bvh: `https://github.com/gkjohnson/three-mesh-bvh`
- OpenCV: `https://github.com/opencv/opencv` (LICENSE, `3rdparty/`, branch 5.x); npm `https://www.npmjs.com/package/@techstark/opencv-js`
- protobuf: `https://github.com/protocolbuffers/protobuf/blob/main/LICENSE`; zlib: `https://github.com/madler/zlib/blob/develop/zlib.h`
- tesseract.js: `https://github.com/naptha/tesseract.js`; tesseract.js-core: `https://github.com/naptha/tesseract.js-core`; tesseract: `https://github.com/tesseract-ocr/tesseract`; tessdata: `https://github.com/tesseract-ocr/tessdata`, `https://github.com/naptha/tessdata`
- Leptonica: `https://github.com/DanBloomberg/leptonica` (licence text); libtiff: `https://github.com/vadz/libtiff` (COPYRIGHT); libpng: `https://github.com/pnggroup/libpng` (LICENSE); libjpeg-turbo: `https://github.com/libjpeg-turbo/libjpeg-turbo/blob/main/LICENSE.md`
- Gemma 4: `https://huggingface.co/google/gemma-4-E4B-it`; Google post: `https://opensource.googleblog.com/2026/03/gemma-4-expanding-the-gemmaverse-with-apache-20.html`; Gemma terms: `https://gemma.ai/resources/terms/` (redirect from `https://ai.google.dev/gemma/terms`)
- Qwen3.5: `https://huggingface.co/Qwen/Qwen3.5-9B/blob/main/LICENSE`, `https://huggingface.co/Qwen/Qwen3.5-4B/blob/main/LICENSE`
- llama.cpp: `https://github.com/ggml-org/llama.cpp` (MIT; local `LICENSE`)
- cadrille: `https://github.com/col14m/cadrille`; `https://huggingface.co/maksimko123/cadrille` (front matter)
- CAD-Recode: `https://github.com/filaPro/cad-recode/blob/main/LICENSE.md`
- Surya: `https://github.com/datalab-to/surya` (README)
- Fusion 360 Gallery: `https://github.com/AutodeskAILab/Fusion360GalleryDataset/blob/master/LICENSE.md`
- Emscripten: `https://github.com/emscripten-core/emscripten` (LICENSE: MIT and UIUC)

Project claims, not verified against a second source [P]: occt-wasm README (replacement by URL); opencv-js README (download origin); brepjs and replicad versions in the research notes.

---

## 10. Required actions, in order

1. **Before the kernel is imported by the app:** make `occt-wasm.wasm` and `occt-wasm.js` runtime-overridable from a configured URL, and serve them as separate files. Add the notices (section 4.1) and the source links.
2. **Before the solver is merged:** record the Eigen and Boost versions used by the planegcs 1.3.0 build, or ask Salusoft89 for them. Add the planegcs, Eigen and Boost notices (section 4.2). Record the metadata mismatch in the notice file.
3. **Build setting:** `build.rolldownOptions.output.comments.legal: true` (or an equivalent) in `apps/web/vite.config.ts`, and a generated notices file. Do not rely on comments.
4. **Before adopting any candidate:** add its notices (sections 4.4 to 4.7). For tesseract.js, add the Leptonica, libtiff, libpng, libjpeg and zlib notices.
5. **Keep out:** SolveSpace, brepkit, chili3d, Sculta, CAD-Recode, cadrille weights, Surya weights, Fusion 360 data (section 5).
6. **Suggested CI check (not implemented):** generate an SBOM of the production dependency tree (for example with `@cyclonedx/cyclonedx-npm`), add an allowlist (MIT, Apache-2.0, BSD-2/3-Clause, ISC, BSL-1.0, Unlicense, 0BSD, Zlib, MPL-2.0 only with a listed source offer) and a denylist (GPL-*, AGPL-*, SSPL, CC-BY-NC-*, UNLICENSED, missing). Require every LGPL component to have an explicit entry with its version and the required files. Compare `dist` WASM hashes with the npm hashes. Fail the build if `THIRD_PARTY_NOTICES.md` is missing an entry for a production package. Fail if the build lacks `comments.legal`.
7. **Metadata:** ask the planegcs maintainer to correct `package.json` to match the LGPL-2.1 headers, and to add a NOTICE for Eigen and Boost.

## 11. Unknown

- Eigen version and the Eigen files compiled into planegcs 1.3.0.
- Boost version used by planegcs 1.3.0.
- Whether the planegcs npm tarball is byte-identical to repo tag `1.3`.
- Whether `andymai/OCCT` contains commits beyond upstream OCCT (the pinned commit exists in both).
- Versions and exact sources of Leptonica, libtiff, libpng, libjpeg and zlib inside tesseract-core.
- Versions of libprotobuf in the OpenCV.js build (zlib 1.3.2 is recorded).
- Whether the chili3d npm package is the same project as `xiangechen/chili3d`.
- Whether `@techstark/opencv-js` is byte-identical to `docs.opencv.org/5.0.0/opencv.js`.
- Whether `@tesseract.js-data/eng` data equals tessdata 4.0.0 byte-for-byte (not compared).
- Whether Google's prohibited-use policy applies to Gemma 4 (none found).
- The desktop wrapper (not chosen). Its own notices (for example Chromium) are not audited.
