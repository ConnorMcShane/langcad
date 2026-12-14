// Main thread: start the worker, keep a timer running to show the main thread is free,
// and publish the worker's report into the page for the Playwright check.
const out = document.getElementById('out');
const log = (o) => { out.textContent = JSON.stringify(o, null, 1); };

let ticks = 0;
setInterval(() => ticks++, 10);

const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
worker.onmessage = (ev) => {
  const report = { ...ev.data, mainTicksWhileWorking: ticks };
  window.__P03_REPORT__ = report;
  log(report);
};
worker.onerror = (ev) => {
  window.__P03_REPORT__ = { fatal: String(ev.message || ev) };
  log(window.__P03_REPORT__);
};
worker.postMessage({ run: true });
