import type { CDPSession } from 'playwright-core';
import type {
  ClickOptions,
  DragTarget,
  KeyStroke,
  PageLocation,
  PagePoint,
  ScrollTarget,
  PageTarget,
  TouchGesture,
} from './browser-driver.types.js';
import { DRAG_STEPS, SCROLL_SETTLE_MS } from './driver.constants.js';
import { sleep } from './driver-timing.helper.js';
import { PageInput } from './playwright-page-input.service.js';
import { PageActions } from './playwright-page-actions.service.js';
import { PageTouch } from './playwright-page-touch.service.js';

/**
 * What a page of the driver does with a pointer, a keyboard and fingers. Every point is checked to
 * be on the page area before anything is aimed at it, and what is held down (a button, a key, a
 * finger) is let go of again when the action ends, however it ends.
 */
export abstract class PagePointer extends PageActions {
  private readonly fingers = new PageTouch();
  private readonly input = new PageInput();

  /** The channel that fingers go through, or `touch-off` when touch is not on. */
  protected abstract touchSession(): CDPSession;

  async click(params: {
    target: PageTarget;
    options: ClickOptions;
    signal: AbortSignal;
  }): Promise<PageLocation> {
    const { target, options, signal } = params;
    const modifiers = options.shift ? (['Shift'] as const) : [];
    const click = { button: options.button, clickCount: options.clicks };
    const held = options.holdMs > 0;

    // A press that is held is made in steps here, never by the library, so it can be stopped;
    // one that is not is the library's, which checks that the element can be clicked.
    await this.onTarget({
      target:
        held && target.kind === 'element' ? await this.pointTarget({ target, signal }) : target,
      signal,
      element: (element, timeout) =>
        element.click({ ...click, modifiers: [...modifiers], timeout }),
      point: (at, stop) => this.input.clickAt({ page: this.page, at, options, signal: stop }),
    });

    return this.settled();
  }

  /** The point an element is at, as a target, once it is in view. */
  private async pointTarget(params: {
    target: PageTarget;
    signal: AbortSignal;
  }): Promise<PageTarget> {
    return { kind: 'point', ...(await this.pointOf(params)) };
  }

  async hover(params: { target: PageTarget; signal: AbortSignal }): Promise<PageLocation> {
    await this.onTarget({
      target: params.target,
      signal: params.signal,
      element: (element, timeout) => element.hover({ timeout }),
      point: (at) => this.page.mouse.move(at.x, at.y),
    });

    return this.location();
  }

  async scroll(params: { target: ScrollTarget; signal: AbortSignal }): Promise<PageLocation> {
    const { target, signal } = params;

    if (target.kind === 'element') {
      await this.onElement({
        ref: target.ref,
        signal,
        act: (element, timeout) => element.scrollIntoViewIfNeeded({ timeout }),
      });
    } else {
      const sign = target.direction === 'up' || target.direction === 'left' ? -1 : 1;
      const vertical = target.direction === 'up' || target.direction === 'down';
      const amount = sign * target.pixels;

      await this.turnWheel({
        at: null,
        dx: vertical ? 0 : amount,
        dy: vertical ? amount : 0,
        signal,
      });
    }

    await sleep(SCROLL_SETTLE_MS);

    return this.location();
  }

  /** The wheel over a point (the middle of the page when none): the page cannot tell it from a user's. */
  private async turnWheel(params: {
    at: PagePoint | null;
    dx: number;
    dy: number;
    signal: AbortSignal;
  }): Promise<void> {
    const { width, height } = await this.windowSize();
    const at = params.at ?? { x: width / 2, y: height / 2 };

    await this.assertInside(at);
    await this.run({
      signal: params.signal,
      operation: async () => {
        await this.page.mouse.move(at.x, at.y);
        await this.page.mouse.wheel(params.dx, params.dy);
      },
    });
  }

  async wheel(params: {
    at: PagePoint | null;
    dx: number;
    dy: number;
    signal: AbortSignal;
  }): Promise<PageLocation> {
    await this.turnWheel(params);
    await sleep(SCROLL_SETTLE_MS);

    return this.location();
  }

  /** The mouse pressed at `start`, moved through `through` in `steps` and let go at the last: released whatever happens. */
  private async pressAndMove(params: {
    start: PagePoint;
    through: readonly PagePoint[];
    steps: number;
    signal: AbortSignal;
  }): Promise<void> {
    await this.run({
      signal: params.signal,
      operation: (_timeout, stop) =>
        this.input.pressAndMove({ ...params, page: this.page, signal: stop }),
    });
  }

  async drag(params: {
    from: PageTarget;
    to: DragTarget;
    signal: AbortSignal;
  }): Promise<PageLocation> {
    const { from, to, signal } = params;

    if (from.kind === 'element' && to.kind === 'element') {
      await this.onElement({
        ref: from.ref,
        signal,
        act: (source, timeout) => source.dragTo(this.elementOf(to.ref), { timeout }),
      });

      return this.settled();
    }

    const start = await this.pointOf({ target: from, signal });
    const end =
      to.kind === 'offset'
        ? { x: start.x + to.dx, y: start.y + to.dy }
        : await this.pointOf({ target: to, signal });

    await this.assertInside(end);
    await this.pressAndMove({ start, through: [end], steps: DRAG_STEPS, signal });

    return this.settled();
  }

  async path(params: { points: readonly PagePoint[]; signal: AbortSignal }): Promise<PageLocation> {
    const [start, ...through] = params.points;

    for (const point of params.points) {
      await this.assertInside(point);
    }

    if (start !== undefined) {
      await this.pressAndMove({ start, through, steps: 1, signal: params.signal });
    }

    return this.settled();
  }

  async press(params: { key: string; signal: AbortSignal }): Promise<PageLocation> {
    await this.run({
      signal: params.signal,
      operation: () => this.page.keyboard.press(params.key),
    });

    return this.settled();
  }

  async key(params: { stroke: KeyStroke; signal: AbortSignal }): Promise<PageLocation> {
    const { stroke, signal } = params;
    const { keyboard } = this.page;

    await this.run({
      signal,
      operation: (_timeout, stop) => {
        if (stroke.action === 'type') {
          return this.input.typeText({
            page: this.page,
            text: stroke.text,
            delayMs: stroke.delayMs,
            signal: stop,
          });
        }

        return stroke.action === 'down' ? keyboard.down(stroke.key) : keyboard.up(stroke.key);
      },
    });

    return this.settled();
  }

  async touch(params: { gesture: TouchGesture; signal: AbortSignal }): Promise<PageLocation> {
    const { gesture, signal } = params;
    const session = this.touchSession();
    const at = await this.pointOf({ target: gesture.at, signal });

    for (const end of this.fingers.endsOf({ gesture, at })) {
      await this.assertInside(end);
    }

    await this.run({
      signal,
      operation: (_timeout, stop) => this.fingers.perform({ gesture, at, session, signal: stop }),
    });

    return this.settled();
  }
}
