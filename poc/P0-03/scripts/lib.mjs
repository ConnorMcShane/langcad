// Shared helpers for the P0-03 brepjs checks.
// Each check records a row: { section, name, pass, detail, ms? }.
import { performance } from 'node:perf_hooks';

export const rows = [];

export function record(section, name, pass, detail = {}) {
  rows.push({ section, name, pass: Boolean(pass), ...detail });
  const tag = pass ? 'PASS' : 'FAIL';
  const extra = Object.entries(detail)
    .map(([k, v]) => `${k}=${typeof v === 'number' ? Number(v.toPrecision(8)) : JSON.stringify(v)}`)
    .join(' ');
  console.log(`[${tag}] ${section} / ${name} ${extra}`);
  return pass;
}

// Compare a measured value with an analytic one. tolPct is relative (percent).
export function checkAnalytic(section, name, measured, analytic, tolPct) {
  const relErrPct = (Math.abs(measured - analytic) / Math.abs(analytic)) * 100;
  return record(section, name, relErrPct <= tolPct, {
    measured,
    analytic,
    relErrPct,
    tolPct,
  });
}

// Run fn() `reps` times and report the first (cold) and median (warm) wall time.
// `dispose(value)` is called after each timed run so handles do not pile up.
// Returns the value of the last run (not disposed) so the caller can use it.
export function time(fn, reps = 5, dispose = null) {
  const samples = [];
  let value;
  for (let i = 0; i < reps; i++) {
    const t0 = performance.now();
    const v = fn();
    samples.push(performance.now() - t0);
    if (i < reps - 1 && dispose) dispose(v);
    else value = v;
  }
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    value,
    coldMs: samples[0],
    medianMs: sorted[Math.floor(sorted.length / 2)],
  };
}

// Dispose a brepjs handle or Result<handle> if it has a delete().
export function disposeResult(r) {
  const v = r && r.ok === true ? r.value : r;
  if (v && typeof v.delete === 'function') v.delete();
}

// Unwrap a brepjs Result, throwing with the BrepError code on failure.
export function must(result, label) {
  if (result && result.ok === true) return result.value;
  const e = result?.error;
  throw new Error(`${label} failed: ${e?.code ?? '?'} ${e?.message ?? JSON.stringify(e)}`);
}

export function summary() {
  const passed = rows.filter((r) => r.pass).length;
  return { total: rows.length, passed, failed: rows.length - passed };
}
