import { initKernel, row, mem } from './common.mjs';
const { kernel, initMs } = await initKernel();
const box = kernel.makeBox(10, 20, 30);
row({ check: 'smoke', initMs: Math.round(initMs), volume: kernel.getVolume(box), valid: kernel.isValid(box), faces: kernel.getSubShapes(box, 'face').length, mem: mem(), version: 'occt-wasm 5.27.0' });
