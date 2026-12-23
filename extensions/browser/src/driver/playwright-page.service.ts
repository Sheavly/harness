import type { Page, Request, Route } from 'playwright-core';
import type { DriverPage, PageFailure, PageLocation } from './browser-driver.types.js';
import {
  ELEMENT_REF_PATTERN,
  MAX_REDIRECT_HOPS,
  NAVIGATION_GRACE_MS,
  REDIRECT_COMMIT_MS,
  SCREENSHOT_QUALITIES,
} from './driver.constants.js';
import { DownloadRefusedError, PageActionError } from './driver.errors.js';
import { bounded, sleep } from './driver-timing.helper.js';
import { truncateUtf8 } from './page-text.utils.js';
import type { PageHost } from './playwright-page.types.js';

/** A failure of the browser library as the one fixed error a tool may say. */
function asActionError(params: { caughtError: unknown; failure?: PageFailure }): PageActionError {
  const { caughtError, failure = 'navigation-failed' } = params;

  if (caughtError instanceof PageActionError) {
    return caughtError;
  }

  const blocked =
    caughtError instanceof Error && caughtError.message.includes('ERR_BLOCKED_BY_CLIENT');

  return new PageActionError(blocked ? 'blocked' : failure, { cause: caughtError });
}

/** What a page may be at: a web page, the blank page, or the browser's own error page. */
function isExpectedLocation(url: string): boolean {
  return /^(https?:|about:blank$|chrome-error:)/u.test(url);
}

/**
 * One page, as a driver page: it follows its main frame's redirects itself, one hop at a time,
 * and every navigation and request it makes was decided by the browser's guard (the page is only
 * ever sent to an address the guard allowed, through `goto`, or by the page itself, which the
 * guard still decides).
 */
export class PlaywrightPage implements DriverPage {
  private pendingRedirect: string | null = null;
  private navigating = false;
  private following: Promise<void> | null = null;
  /** Navigations of the main frame that have been asked for and have not ended. */
  private navigationsOpen = 0;

  constructor(
    private page: Page,
    private readonly host: PageHost,
  ) {
    this.watch(page);
  }

  /** The main frame of `page` was sent elsewhere: remember where, for whoever follows it. */
  noteRedirect(params: { page: Page; to: string }): boolean {
    if (params.page !== this.page) {
      return false;
    }

    this.pendingRedirect = params.to;

    return true;
  }

  /**
   * Answers a redirect of the main frame with an empty page, not an aborted request: an abort
   * commits the browser's error page, and a chain of redirects (http to https to www) would have
   * each hop interrupted by the last. The empty page is waited for before going on, so the next
   * move is not the one that is interrupted.
   */
  async fulfillRedirect(route: Route): Promise<void> {
    const { page } = this;
    const committed = page
      .waitForEvent('framenavigated', {
        predicate: (frame) => frame === page.mainFrame(),
        timeout: REDIRECT_COMMIT_MS,
      })
      .catch((caughtError: unknown) => caughtError);

    await route.fulfill({ status: 200, contentType: 'text/html', body: '' });
    await committed;
    this.followIfIdle();
  }

  /**
   * Called once the redirect has been answered. A redirect a call of ours is following is that
   * call's, which sees it when its `goto` returns; one the page started itself (a link, a form, a
   * script) is followed here.
   */
  private followIfIdle(): void {
    if (this.pendingRedirect === null || this.navigating) {
      return;
    }

    this.following = this.followPending();
    this.host.settle(this.following);
  }

  private watch(page: Page): void {
    const { host } = this;

    page.on('dialog', (dialog) => {
      // Leaving a page is allowed, so a page cannot trap the agent; every other dialog is refused.
      host.settle(dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss());
    });
    page.on('download', (download) => {
      host.report(new DownloadRefusedError());
      host.settle(download.cancel());
    });
    page.on('framenavigated', (frame) => {
      // The page may not be left at a file, a data address or the like by anything it does itself.
      if (frame === page.mainFrame() && !isExpectedLocation(frame.url())) {
        host.settle(page.goto('about:blank'));
      }
    });
    // What a call waits for after a click: the navigations of the main frame still open.
    const isMainNavigation = (request: Request) =>
      request.isNavigationRequest() && request.frame() === page.mainFrame();
    const ended = (request: Request) => {
      if (isMainNavigation(request)) {
        this.navigationsOpen = Math.max(0, this.navigationsOpen - 1);
      }
    };

    page.on('request', (request) => {
      if (isMainNavigation(request)) {
        this.navigationsOpen += 1;
      }
    });
    page.on('requestfinished', ended);
    page.on('requestfailed', ended);
  }

  /** Follows a redirect of a navigation the page started itself (a link, a form, a script). */
  private async followPending(): Promise<void> {
    try {
      await this.visit({ url: this.pendingRedirect ?? 'about:blank' });
    } catch (caughtError) {
      this.host.report(caughtError);
    } finally {
      this.following = null;
    }
  }

  /** Loads `url`, and the pages its redirects lead to, within the hop limit. */
  private async visit(params: { url: string; signal?: AbortSignal }): Promise<PageLocation> {
    let target = params.url;

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      this.pendingRedirect = null;

      try {
        await this.moveTo({ url: target, signal: params.signal });

        // A redirect is answered with an empty page, so the move succeeds and the next address is
        // here: going on from it, not from a browser error page, is what keeps a chain of
        // redirects (http to https to www) from being interrupted by its own aborted hops.
        if (this.pendingRedirect === null) {
          return await this.location();
        }
      } catch (caughtError) {
        if (caughtError instanceof PageActionError && caughtError.code === 'blocked') {
          throw caughtError;
        }

        if (this.pendingRedirect === null) {
          throw await this.recover(caughtError);
        }
      }

      target = this.pendingRedirect ?? target;
    }

    throw await this.recover(new PageActionError('navigation-failed'));
  }

  /** Sends the page to `url`, once the guard has allowed it. */
  private async moveTo(params: { url: string; signal?: AbortSignal | undefined }): Promise<void> {
    // Not only the network sees an address: a `data:` or `file:` page never makes a request a
    // route could refuse, so the page is not sent to any address the guard has not allowed.
    const verdict = await this.host.guard({ url: params.url, kind: 'navigation' });

    if (!verdict.allowed) {
      // The page has not moved, so there is no error page to start over from.
      throw new PageActionError('blocked');
    }

    await bounded({
      operation: this.page.goto(params.url, { waitUntil: 'domcontentloaded' }),
      ms: this.host.limits.actionTimeoutMs + 1000,
      signal: params.signal,
    });
  }

  /** A failed navigation leaves the browser's error page behind: start again on a new page. */
  private async recover(caughtError: unknown): Promise<PageActionError> {
    const old = this.page;

    this.page = await this.host.newPage();
    this.navigationsOpen = 0;
    this.watch(this.page);
    this.host.settle(old.close({ runBeforeUnload: false }));

    return asActionError({ caughtError });
  }

  async goto(params: { url: string; signal: AbortSignal }): Promise<PageLocation> {
    this.navigating = true;

    try {
      return await this.visit(params);
    } finally {
      this.navigating = false;
    }
  }

  /** One call on the page: bounded in time, and a failure of the library is one fixed error. */
  private async run<T>(params: {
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
  private elementOf(ref: string) {
    if (!ELEMENT_REF_PATTERN.test(ref)) {
      throw new PageActionError('element-not-found');
    }

    return this.page.locator(`aria-ref=${ref}`);
  }

  /** Where the page is once an action is done, after a navigation the action started has ended. */
  private async settled(): Promise<PageLocation> {
    // A link or a form starts its navigation a moment after the click returns.
    await sleep(NAVIGATION_GRACE_MS);

    const deadline = performance.now() + this.host.limits.actionTimeoutMs;

    while ((this.navigationsOpen > 0 || this.following !== null) && performance.now() < deadline) {
      await (this.following ?? sleep(25));
    }

    return this.location();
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
    const element = this.elementOf(params.ref);

    await this.run({
      signal: params.signal,
      failure: 'element-not-found',
      operation: (timeout) => element.click({ timeout }),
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

  async location(): Promise<PageLocation> {
    const title = await bounded({
      operation: this.page.title(),
      ms: this.host.limits.actionTimeoutMs,
    });

    return { url: this.page.url(), title };
  }

  close(): Promise<void> {
    return this.page.close({ runBeforeUnload: false });
  }
}
