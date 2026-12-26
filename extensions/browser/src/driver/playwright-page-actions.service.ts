import type { Locator, Page } from 'playwright-core';
import type {
  DragTarget,
  PageFailure,
  PageLocation,
  ScrollTarget,
} from './browser-driver.types.js';
import {
  CONTEXT_OPTIONS,
  DRAG_STEPS,
  ELEMENT_REF_PATTERN,
  SCREENSHOT_QUALITIES,
  SCROLL_SETTLE_MS,
} from './driver.constants.js';
import { PageActionError } from './driver.errors.js';
import { bounded, sleep } from './driver-timing.helper.js';
import { asActionError } from './page-failure.utils.js';
import { truncateUtf8 } from './page-text.utils.js';
import type { PageHost } from './playwright-page.types.js';

/**
 * What a page of the driver does to the document it shows: reading it and acting on it, with the
 * pointer and the keyboard. Every call is bounded in time and fails as one fixed error, and only
 * a plain reference is ever put in a selector. Where the page goes (a visit, a redirect, the
 * history, a replacement by a new page) is `PlaywrightPage`'s.
 */
export abstract class PageActions {
  protected abstract page: Page;
  protected abstract readonly host: PageHost;

  /** Where the page is once an action is done, after a navigation the action started has ended. */
  protected abstract settled(): Promise<PageLocation>;

  abstract location(): Promise<PageLocation>;

  /** One call on the page: bounded in time, and a failure of the library is one fixed error. */
  protected async run<T>(params: {
    operation: (timeout: number) => Promise<T>;
    signal: AbortSignal;
    failure?: PageFailure;
  }): Promise<T> {
    const { actionTimeoutMs } = this.host.limits;
    const { failure } = params;

    try {
      return await bounded({
        operation: params.operation(actionTimeoutMs),
        ms: actionTimeoutMs + 1000,
        signal: params.signal,
      });
    } catch (caughtError) {
      throw asActionError({ caughtError, ...(failure && { failure }) });
    }
  }

  /** The element a snapshot reference names; only a plain reference is ever put in a selector. */
  protected elementOf(ref: string) {
    if (!ELEMENT_REF_PATTERN.test(ref)) {
      throw new PageActionError('element-not-found');
    }

    return this.page.locator(`aria-ref=${ref}`);
  }

  /** Does `act` to the element a reference names; `element-not-found` when it cannot be done. */
  protected async onElement(params: {
    ref: string;
    signal: AbortSignal;
    act: (element: Locator, timeout: number) => Promise<unknown>;
  }): Promise<void> {
    const element = this.elementOf(params.ref);

    await this.run({
      signal: params.signal,
      failure: 'element-not-found',
      operation: (timeout) => params.act(element, timeout),
    });
  }

  async text(params: { maxBytes: number; signal: AbortSignal }): Promise<string> {
    const text = await this.run({
      signal: params.signal,
      operation: (timeout) => this.page.locator('body').innerText({ timeout }),
    });

    return truncateUtf8({ text, maxBytes: params.maxBytes });
  }

  async snapshot(params: { maxBytes: number; signal: AbortSignal }): Promise<string> {
    const text = await this.run({
      signal: params.signal,
      operation: (timeout) => this.page.locator('body').ariaSnapshot({ mode: 'ai', timeout }),
    });

    return truncateUtf8({ text, maxBytes: params.maxBytes });
  }

  async screenshot(params: { maxBytes: number; signal: AbortSignal }): Promise<Uint8Array> {
    for (const quality of SCREENSHOT_QUALITIES) {
      // The window only, never the whole page: its size is the window's, not the page's.
      const shot = await this.run({
        signal: params.signal,
        operation: (timeout) => this.page.screenshot({ type: 'jpeg', quality, timeout }),
      });

      if (shot.byteLength <= params.maxBytes) {
        return shot;
      }
    }

    throw new PageActionError('too-large');
  }

  async click(params: { ref: string; signal: AbortSignal }): Promise<PageLocation> {
    await this.onElement({
      ref: params.ref,
      signal: params.signal,
      act: (element, timeout) => element.click({ timeout }),
    });

    return this.settled();
  }

  async type(params: {
    ref: string;
    text: string;
    submit: boolean;
    signal: AbortSignal;
  }): Promise<PageLocation> {
    const element = this.elementOf(params.ref);

    await this.run({
      signal: params.signal,
      failure: 'element-not-found',
      operation: (timeout) => element.fill(params.text, { timeout }),
    });

    if (params.submit) {
      await this.run({
        signal: params.signal,
        failure: 'element-not-found',
        operation: (timeout) => element.press('Enter', { timeout }),
      });
    }

    return this.settled();
  }

  async hover(params: { ref: string; signal: AbortSignal }): Promise<PageLocation> {
    await this.onElement({
      ref: params.ref,
      signal: params.signal,
      act: (element, timeout) => element.hover({ timeout }),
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
      const size = this.page.viewportSize() ?? CONTEXT_OPTIONS.viewport;
      const sign = target.direction === 'up' || target.direction === 'left' ? -1 : 1;
      const vertical = target.direction === 'up' || target.direction === 'down';

      // A wheel over the middle of the page: the page cannot tell it from the user's.
      await this.run({
        signal,
        operation: async () => {
          await this.page.mouse.move(size.width / 2, size.height / 2);
          await this.page.mouse.wheel(
            vertical ? 0 : sign * target.pixels,
            vertical ? sign * target.pixels : 0,
          );
        },
      });
    }

    await sleep(SCROLL_SETTLE_MS);

    return this.location();
  }

  async drag(params: { from: string; to: DragTarget; signal: AbortSignal }): Promise<PageLocation> {
    const source = this.elementOf(params.from);
    const { to, signal } = params;

    await this.run({
      signal,
      failure: 'element-not-found',
      operation: async (timeout) => {
        if (to.kind === 'element') {
          await source.dragTo(this.elementOf(to.ref), { timeout });

          return;
        }

        const box = await source.boundingBox({ timeout });

        if (box === null) {
          throw new PageActionError('element-not-found');
        }

        const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

        await this.page.mouse.move(start.x, start.y);
        await this.page.mouse.down();
        await this.page.mouse.move(start.x + to.dx, start.y + to.dy, { steps: DRAG_STEPS });
        await this.page.mouse.up();
      },
    });

    return this.settled();
  }

  async press(params: { key: string; signal: AbortSignal }): Promise<PageLocation> {
    await this.run({
      signal: params.signal,
      operation: () => this.page.keyboard.press(params.key),
    });

    return this.settled();
  }

  async select(params: {
    ref: string;
    choice: { value: string } | { label: string };
    signal: AbortSignal;
  }): Promise<PageLocation> {
    await this.onElement({
      ref: params.ref,
      signal: params.signal,
      act: (element, timeout) => element.selectOption(params.choice, { timeout }),
    });

    return this.settled();
  }
}
