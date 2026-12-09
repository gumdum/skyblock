// Watches how long the server's ticks really take, so the log can say when the game runs slowly
// and what the add-on was doing then (Gumdum, 2026-12-09: "The server is running slowly" shows
// for players far more often since the Deep Freeze update; nothing in the log said when or why).
//
// tick() is called once a game tick. A tick is slow when the real time since the last one is at
// least `slowMs` (a healthy tick is 50 ms). Slow ticks are gathered and reported at most once per
// `reportEveryMs`: how many, the worst, the total time lost, and what context() said at the worst
// one. Nothing is logged while ticks are healthy.

export const SLOW_TICK_MS = 250;
export const REPORT_EVERY_MS = 10000;

export function createTickWatch({ now, log, context = () => '', slowMs = SLOW_TICK_MS, reportEveryMs = REPORT_EVERY_MS }) {
  let last = null;
  let window = null;

  function report(at) {
    if (!window) {
      return;
    }
    const { count, worst, lost, worstContext, since } = window;
    log.warn(`Slow ticks: ${count} in the last ${Math.round((at - since) / 1000)} s, worst ${worst} ms, ${lost} ms behind; at the worst: ${worstContext || 'nothing running'}`);
    window = null;
  }

  function tick() {
    const at = now();
    const gap = last === null ? 0 : at - last;
    last = at;
    if (gap >= slowMs) {
      if (!window) {
        window = { count: 0, worst: 0, lost: 0, worstContext: '', since: at - gap };
      }
      window.count += 1;
      window.lost += gap - 50;
      if (gap > window.worst) {
        window.worst = gap;
        try {
          window.worstContext = String(context());
        } catch (error) {
          window.worstContext = `context failed: ${error}`;
        }
      }
    }
    if (window && at - window.since >= reportEveryMs) {
      report(at);
    }
  }

  return Object.freeze({ tick });
}
