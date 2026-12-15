#!/usr/bin/env bash
# Re-runs every P0-01 benchmark and probe, and writes filtered logs to results/.
# Needs: npm install in each folder (done once), Google Chrome for vite-worker/check.mjs.
# The OCCT STEP writers print transfer statistics to stdout; those lines are filtered out.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$here/results"
filter() { grep -v -E 'Transfer Mode|Transferring Shape|\*\*\*\*|Statistics on Transfer|WorkSession|Step File Name|^\s*$|^var Module'; }
status=0
for d in occt-wasm replicad opencascade-js; do
  (cd "$here/$d" && npm run --silent bench 2>&1 | filter > "$here/results/$d-bench.txt"; echo "$d bench exit ${PIPESTATUS[0]}" | tee -a "$here/results/summary.txt")
  (cd "$here/$d" && npm run --silent failure 2>&1 | filter > "$here/results/$d-failure.txt")
done
(cd "$here/occt-wasm" && node history.mjs 2>&1 | filter > "$here/results/occt-wasm-history.txt")
echo "Browser check: start 'npx vite build && npx vite preview --port 5192 --strictPort' in vite-worker, then run node check.mjs http://localhost:5192/" >> "$here/results/summary.txt"
exit $status
