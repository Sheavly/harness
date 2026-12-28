import type { Page } from 'playwright-core';
import type { ClickOptions, PagePoint } from './browser-driver.types.js';
import { checkpoint, pause } from './driver-timing.helper.js';

/**
 * The mouse and the keyboard, in steps. Each step looks at the signal first, and nothing long is
 * handed to the library (a held button, a typed text, a drag), so a call that is cancelled or runs
 * out of time stops at the next step and nothing more reaches the page. What was held is let go of
 * again whatever happens: a button at once where it is (the browser makes a click of a press and a
 * release in one place, however soon the release comes, so a cancelled hold is a click that ended early),
 * a drag that stops half way back where it began (so it is dropped there and not half way), Shift
 * after a click. A key the agent holds with `down` stays held until it lets it up: that is the call.
 */
export class PageInput {
  /** Clicks at a point: each click is a press, a hold of `holdMs` and a release, with Shift held for all when asked. */
  async clickAt(params: {
    page: Page;
    at: PagePoint;
    options: ClickOptions;
    signal: AbortSignal;
  }): Promise<void> {
    const { page, at, options, signal } = params;
    const { keyboard, mouse } = page;

    await mouse.move(at.x, at.y);

    if (options.shift) {
      await keyboard.down('Shift');
    }

    try {
      for (let count = 1; count <= options.clicks; count += 1) {
        checkpoint(signal);
        await mouse.down({ button: options.button, clickCount: count });

        try {
          await pause({ ms: options.holdMs, signal });
        } finally {
          await mouse.up({ button: options.button, clickCount: count });
        }
      }
    } finally {
      if (options.shift) {
        await keyboard.up('Shift');
      }
    }
  }

  /** The mouse pressed at `start` and moved through `through`, `steps` moves to each, then let go at the last. */
  async pressAndMove(params: {
    page: Page;
    start: PagePoint;
    through: readonly PagePoint[];
    steps: number;
    signal: AbortSignal;
  }): Promise<void> {
    const { page, start, through, steps, signal } = params;
    const { mouse } = page;
    let from = start;

    await mouse.move(start.x, start.y);
    await mouse.down();

    try {
      for (const to of through) {
        for (let step = 1; step <= steps; step += 1) {
          checkpoint(signal);
          await mouse.move(
            from.x + ((to.x - from.x) * step) / steps,
            from.y + ((to.y - from.y) * step) / steps,
          );
        }

        from = to;
      }
    } catch (caughtError) {
      await mouse.move(start.x, start.y);

      throw caughtError;
    } finally {
      await mouse.up();
    }
  }

  /** Types a text one character at a time, `delayMs` apart. */
  async typeText(params: {
    page: Page;
    text: string;
    delayMs: number;
    signal: AbortSignal;
  }): Promise<void> {
    const { keyboard } = params.page;

    for (const character of params.text) {
      checkpoint(params.signal);
      await keyboard.type(character);
      await pause({ ms: params.delayMs, signal: params.signal });
    }
  }
}
