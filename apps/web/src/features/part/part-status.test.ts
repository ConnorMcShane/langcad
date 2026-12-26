import { describe, expect, it } from 'vitest';
import { partStatusLines } from './PartStatus';

describe('partStatusLines', () => {
  it('an empty part says so; the hint to load the sample is in the viewport', () => {
    expect(partStatusLines({ status: 'empty', kernelRestarts: 0, busy: false })).toEqual(['Empty part.']);
  });

  it('a failed rebuild says the last valid model is shown; the cause is in the failed feature row', () => {
    expect(partStatusLines({ status: 'failed', kernelRestarts: 0, busy: false })).toEqual(['Rebuild failed. The last valid model is shown.']);
  });

  it('kernel restarts are counted in words, singular and plural', () => {
    expect(partStatusLines({ status: 'ok', kernelRestarts: 1, busy: false })).toEqual(['The part of the app that builds shapes was restarted 1 time.']);
    expect(partStatusLines({ status: 'ok', kernelRestarts: 2, busy: false })).toEqual(['The part of the app that builds shapes was restarted 2 times.']);
  });

  it('a healthy part, or one that is rebuilding, shows nothing', () => {
    expect(partStatusLines({ status: 'ok', kernelRestarts: 0, busy: false })).toEqual([]);
    expect(partStatusLines({ status: 'empty', kernelRestarts: 0, busy: true })).toEqual([]);
  });
});

describe('partStatusLines while a saved part is rebuilt', () => {
  it('says the part is being rebuilt, not that it is empty', () => {
    expect(partStatusLines({ status: 'empty', kernelRestarts: 0, busy: false, rebuilding: true })).toEqual(['Rebuilding the part.']);
  });
  it('says nothing about emptiness once the part is built', () => {
    expect(partStatusLines({ status: 'empty', kernelRestarts: 0, busy: false, rebuilding: false })).toEqual(['Empty part.']);
  });
});
