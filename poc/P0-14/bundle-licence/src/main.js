// P0-14: import both LGPL WASM modules the way the app would (JS glue bundled, WASM as a URL asset),
// plus three.js and three-mesh-bvh to test whether minified bundles keep MIT licence banners.
import occtFactory from 'occt-wasm/dist/occt-wasm.js';
import occtWasmUrl from 'occt-wasm/dist/occt-wasm.wasm?url';
import { init_planegcs_module } from '@salusoft89/planegcs';
import planegcsWasmUrl from '@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url';
import './three-check.js';

window.__p014 = { occtFactory, occtWasmUrl, init_planegcs_module, planegcsWasmUrl };
console.log('loaded', typeof occtFactory, occtWasmUrl, typeof init_planegcs_module, planegcsWasmUrl);
