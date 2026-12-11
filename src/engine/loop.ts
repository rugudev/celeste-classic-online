/**
 * A fixed 30 Hz simulation driven by requestAnimationFrame.
 *
 * The simulation must advance in whole 30 Hz ticks regardless of the display's
 * refresh rate, so time is accumulated and spent in fixed steps. Rendering
 * happens once per animation frame and never touches simulation state.
 */

export const TICK_HZ = 30;
export const TICK_MS = 1000 / TICK_HZ;

export interface LoopOptions {
  /** Advances the simulation by exactly one tick. */
  update: () => void;
  /** Draws the current state. Must not mutate it. */
  render: () => void;
  /** Ticks the loop may run in one frame before it gives up catching up. */
  maxCatchUpTicks?: number;
}

export interface Loop {
  stop: () => void;
  /** Ticks simulated since the loop started. */
  readonly ticks: number;
}

/**
 * Starts the loop. Returns a handle whose `stop()` cancels it.
 *
 * If the tab is hidden, or the machine stalls, the backlog is capped rather
 * than simulated in full: catching up on minutes of missed ticks would freeze
 * the page, and in a race it would be wrong anyway.
 */
export function startLoop(options: LoopOptions): Loop {
  const { update, render, maxCatchUpTicks = 5 } = options;

  let running = true;
  let ticks = 0;
  let accumulator = 0;
  let last = performance.now();
  let frameHandle = 0;

  const frame = (now: number): void => {
    if (!running) return;
    frameHandle = requestAnimationFrame(frame);

    // A hidden tab does not simulate. Note that this is belt and braces:
    // browsers already stop delivering requestAnimationFrame to hidden tabs,
    // so the loop would stall here with or without the check.
    //
    // The consequence is worth knowing when testing several peers locally.
    // Snapshots are only sent from the simulation tick, so a hidden tab sends
    // nothing and its ghost freezes for everyone else - which looks like a
    // netcode fault and is not one. Two tabs of one window can never both be
    // visible, so use two windows. Driving the loop off a timer instead would
    // not help: background timers are throttled to about 1 Hz.
    if (document.hidden) {
      last = now;
      accumulator = 0;
      return;
    }

    accumulator += Math.max(0, now - last);
    last = now;

    let stepped = 0;
    while (accumulator >= TICK_MS && stepped < maxCatchUpTicks) {
      update();
      ticks++;
      accumulator -= TICK_MS;
      stepped++;
    }
    // Still behind after the cap: drop the backlog instead of spiralling.
    if (accumulator > TICK_MS * maxCatchUpTicks) accumulator = 0;

    render();
  };

  // Coming back to a hidden tab, the elapsed time is meaningless: reset it.
  const onVisibility = (): void => {
    if (!document.hidden) {
      last = performance.now();
      accumulator = 0;
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  frameHandle = requestAnimationFrame(frame);

  return {
    stop(): void {
      running = false;
      cancelAnimationFrame(frameHandle);
      document.removeEventListener('visibilitychange', onVisibility);
    },
    get ticks(): number {
      return ticks;
    },
  };
}
