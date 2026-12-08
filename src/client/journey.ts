import { telemetry } from '@devvit/analytics/client/reddit';

/**
 * Devvit Journeys for Check & Chase. One journey = one attempt at today's
 * challenge:
 *   App.Ready        the menu is interactive after loading
 *   Journey.Start    the player presses Play / Try again (an explicit action)
 *   Journey.Progress each capture (progress = captured / 4)
 *   Journey.End      win (complete, win, score), caught (not complete, no win),
 *                    or abandoned (restart mid-run, game hidden)
 *
 * Calls run in order and never block or break gameplay: telemetry failures
 * (offline preview, app not yet allowlisted) are ignored.
 */
let enabled = false;
let active = false;
let chain: Promise<unknown> = Promise.resolve();

const enqueue = (fn: () => Promise<unknown>): void => {
  if (!enabled) return;
  chain = chain.then(fn).catch(() => undefined);
};

export const journey = {
  /** Only report from inside Reddit, never from the local preview. */
  enable(on: boolean): void {
    enabled = on;
  },

  ready(): void {
    enqueue(() => telemetry.appReady());
  },

  /** Starts a new attempt, closing any attempt that was still open. */
  start(): void {
    if (active) this.abandon();
    active = true;
    enqueue(() => telemetry.startJourney());
  },

  capture(captured: number, total: number): void {
    if (!active) return;
    enqueue(() =>
      telemetry.progress({
        progress: Math.min(1, captured / total),
        action: 'capture',
        actionDetails: `${captured}_of_${total}`,
      })
    );
  },

  /** Score is the completion time in ms (lower is better). */
  win(timeMs: number): void {
    if (!active) return;
    active = false;
    enqueue(() => telemetry.endJourney({ complete: true, game: { win: true, score: timeMs } }));
  },

  lose(): void {
    if (!active) return;
    active = false;
    enqueue(() => telemetry.endJourney({ complete: false, game: { win: false, score: 0 } }));
  },

  abandon(): void {
    if (!active) return;
    active = false;
    enqueue(() => telemetry.endJourney({ complete: false }));
  },
};
