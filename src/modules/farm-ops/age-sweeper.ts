import { reconcileFarmAges } from './stage.service.js';

/** Conditional database updates make concurrent worker instances safe. */
export function startFarmAgeSweeper(intervalMs = 6 * 60 * 60_000, onError: (e: unknown) => void = console.error): () => void {
  let running = false;
  const run = () => {
    if (running) return;
    running = true;
    void reconcileFarmAges().catch(onError).finally(() => { running = false; });
  };
  run();
  const timer = setInterval(run, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
