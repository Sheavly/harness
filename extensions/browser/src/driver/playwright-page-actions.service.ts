import type { Locator, Page } from 'playwright-core';
import type { PageFailure, PageLocation, PagePoint, PageTarget } from './browser-driver.types.js';
import {
  ACTION_SETTLE_GRACE_MS,
  ELEMENT_REF_PATTERN,
  SCREENSHOT_QUALITIES,
} from './driver.constants.js';
import { PageActionError } from './driver.errors.js';
import { bounded, endsWithin } from './driver-timing.helper.js';
import { asActionError } from './page-failure.utils.js';
import { truncateUtf8 } from './page-text.utils.js';
import type { PageHost } from './playwright-page.types.js';

/**
 * What a page of the driver does to the document it shows: reading it and filling it in. Every
 * call is bounded in time and fails as one fixed error, and only a plain reference is ever put in a
 * selector. Where the page goes (a visit, a redirect, the history, a replacement by a new page) is
 * `PlaywrightPage`'s, and the pointer, the keyboard and the fingers are the layers above this one.
 */
export abstract class PageActions {
  protected abstract page: Page;
  protected abstract readonly host: PageHost;

  /** Where the page is once an action is done, after a navigation the action started has ended. */
  protected abstract settled(): Promise<PageLocation>;

  abstract location(): Promise<PageLocation>;

  /**
   * One call on the page: bounded in time, and a failure of the library is one fixed error. The
   * operation is given a signal that aborts when the call is cancelled, runs out of time or fails,
   * and checks it before each step it takes. The call does not end until the operation has (for a
   * moment at most), so nothing it started reaches the page once the next call begins.
   */
  protected async run<T>(params: {
    operation: (timeout: number, stop: AbortSignal) => Promise<T>;
    signal: AbortSignal;
    failure?: PageFailure;
  }): Promise<T> {
    const { actionTimeoutMs } = this.host.limits;
    const { failure } = params;
    const control = new AbortController();
    const operation = params.operation(
      actionTimeoutMs,
      AbortSignal.any([params.signal, control.signal]),
    );

    try {
      return await bounded({
        operation,
        ms: actionTimeoutMs + 1000,
        signal: params.signal,
      });
    } catch (caughtError) {
      control.abort();
      await endsWithin({ operation, ms: ACTION_SETTLE_GRACE_MS });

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

  /** Does `element` to the element a target names, or `point` at the point it names once it is checked to be on the page. */
  protected async onTarget(params: {
    target: PageTarget;
    signal: AbortSignal;
    element: (element: Locator, timeout: number) => Promise<unknown>;
    point: (at: PagePoint, stop: AbortSignal) => Promise<unknown>;
  }): Promise<void> {
    const { target, signal } = params;

    if (target.kind === 'element') {
      await this.onElement({ ref: target.ref, signal, act: params.element });

      return;
    }

    const at = await this.pointOf({ target, signal });

    await this.run({ signal, operation: (_timeout, stop) => params.point(at, stop) });
  }

  /** The width and the height of the page area as the page sees them, which a window or a device decides. */
  protected async windowSize(): Promise<{ width: number; height: number }> {
    const [width = 0, height = 0] = await this.page.evaluate<number[]>('[innerWidth, innerHeight]');

    return { width, height };
  }

  /** Refuses a point that is not on the page area: nothing is aimed past it. */
  protected async assertInside(point: PagePoint): Promise<void> {
    const { width, height } = await this.windowSize();

    if (!(point.x >= 0 && point.y >= 0 && point.x < width && point.y < height)) {
      throw new PageActionError('point-outside');
    }
  }

  /** Where a target is on the page area: a point as it is (once checked), an element's middle once in view. */
  protected async pointOf(params: { target: PageTarget; signal: AbortSignal }): Promise<PagePoint> {
    const { target, signal } = params;

    if (target.kind === 'point') {
      await this.assertInside(target);

      return { x: target.x, y: target.y };
    }

    const found: { box: { x: number; y: number; width: number; height: number } | null } = {
      box: null,
    };

    await this.onElement({
      ref: target.ref,
      signal,
      act: async (element, timeout) => {
        await element.scrollIntoViewIfNeeded({ timeout });
        found.box = await element.boundingBox({ timeout });
      },
    });

    if (found.box === null) {
      throw new PageActionError('element-not-found');
    }

    const { x, y, width, height } = found.box;

    return { x: x + width / 2, y: y + height / 2 };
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

  async type(params: {
    ref: string;
    text: string;
    submit: boolean;
    signal: AbortSignal;
  }): Promise<PageLocation> {
    await this.onElement({
      ref: params.ref,
      signal: params.signal,
      act: (element, timeout) => element.fill(params.text, { timeout }),
    });

    if (params.submit) {
      await this.onElement({
        ref: params.ref,
        signal: params.signal,
        act: (element, timeout) => element.press('Enter', { timeout }),
      });
    }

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
