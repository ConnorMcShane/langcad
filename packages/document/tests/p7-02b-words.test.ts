// P7-02b: kernel text never reaches the user. Every kernel reason has a plain sentence; the kernel's own message is dropped;
// and an unnamed face is refused in words (FACE_UNNAMED), never guessed.

import { describe, expect, it } from 'vitest';
import { KernelError, KERNEL_REASONS } from '@cad/kernel';
import { FeatureFailure, resolveAll, toState } from '../src/regen/features';
import { GENERAL_KERNEL_WORDS, plainReason } from '../src/regen/kernel-words';
import { kernelWords } from '../src/regen/kinds/creation-errors';
import { DEFAULT_RESOLVE_OPTIONS, type TrackedShape } from '../src/provenance/provenance';
import type { TopoRef } from '../src/schema/types';

const fingerprint = { type: 'face', geom: 'plane', area: 800, centroid: [20, 10, 10], axis: [0, 0, 1] } as const;

describe('P7-02b kernel words', () => {
  it('every kernel reason has its own plain sentence, and none of them is the general one', () => {
    for (const reason of KERNEL_REASONS) {
      const words = plainReason(reason);
      expect(words, reason).not.toBe(GENERAL_KERNEL_WORDS);
      expect(words, reason).toMatch(/[.]$/);
    }
  });

  it('a reason the table does not list gets the general sentence, not the kernel text', () => {
    expect(plainReason('SOMETHING_NEW')).toBe(GENERAL_KERNEL_WORDS);
    expect(plainReason(undefined)).toBe(GENERAL_KERNEL_WORDS);
  });

  it('the open-solid kernel text is replaced by the plain sentence for its reason, and the feature state carries the likely cause', () => {
    const err = new KernelError({
      reason: 'INVALID_RESULT',
      feature: 'sweep',
      message: 'the swept solid is open: an edge has no second face',
    });
    const state = toState(err);
    expect(state).toMatchObject({ state: 'error', code: 'KERNEL_FAILED', kernelCode: 'FAILED_OPERATION' });
    if (state.state !== 'error') throw new Error('expected an error state');
    expect(state.message).toBe(plainReason('INVALID_RESULT'));
    expect(state.message).not.toMatch(/second face|swept solid is open|edge/);
    expect(state.likelyCause).toBeTruthy();
  });

  it('a creation failure names the feature in plain words, with the likely cause kept', () => {
    const err = new KernelError({ reason: 'SWEEP_FAILED', feature: 'sweep', message: 'the sweep gave 2 solids, expected 1' });
    const refused = kernelWords(err, 'sw', 'The sweep');
    expect(refused).toBeInstanceOf(FeatureFailure);
    const state = (refused as FeatureFailure).state;
    if (state.state !== 'error') throw new Error('expected an error state');
    expect(state.message).toBe(`The sweep "sw": ${plainReason('SWEEP_FAILED')}`);
    expect(state.message).not.toMatch(/gave 2 solids/);
    expect(state.likelyCause).toBeTruthy();
    expect(state.kernelCode).toBe('FAILED_OPERATION');
  });

  it('a kernel error with no reason the table knows gets the general sentence, with the feature named', () => {
    const err = new KernelError({ reason: 'KERNEL_INTERNAL', feature: 'loft', message: 'raw internal text' });
    const state = (kernelWords(err, 'loft 1', 'The loft') as FeatureFailure).state;
    if (state.state !== 'error') throw new Error('expected an error state');
    expect(state.message.startsWith('The loft "loft 1": ')).toBe(true);
    expect(state.message).not.toMatch(/raw internal text/);
  });
});

describe('P7-02b FACE_UNNAMED', () => {
  it('a face the kernel made without a creation label is refused in words, and nothing is guessed', () => {
    // A loft face whose span cannot be proved: its key carries the unlabelled marker.
    const tracked = {
      items: [{ kind: 'face', index: 3, key: 'lf/unlabeled:3', fingerprint, createdBy: 'lf' }],
      aliases: new Map<string, number>(),
    } as unknown as TrackedShape;
    const ref: TopoRef = { featureId: 'fl', type: 'face', key: 'lf/unlabeled:3', fingerprint, cardinality: 'one' };
    let caught: unknown;
    try {
      resolveAll([ref], tracked, DEFAULT_RESOLVE_OPTIONS);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(FeatureFailure);
    const state = (caught as FeatureFailure).state;
    if (state.state !== 'error') throw new Error('expected an error state');
    expect(state.code).toBe('FACE_UNNAMED');
    expect(state.message).toMatch(/^this face cannot be named for sure/);
    expect(state.message).not.toMatch(/unlabeled/);
  });

  it('a face with a creation label resolves as before', () => {
    const tracked = {
      items: [{ kind: 'face', index: 1, key: 'lf/cap:top', fingerprint, createdBy: 'lf' }],
      aliases: new Map<string, number>(),
    } as unknown as TrackedShape;
    const ref: TopoRef = { featureId: 'fl', type: 'face', key: 'lf/cap:top', fingerprint, cardinality: 'one' };
    expect(resolveAll([ref], tracked, DEFAULT_RESOLVE_OPTIONS)).toEqual([1]);
  });
});
