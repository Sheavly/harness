import type { Page } from 'playwright-core';
import type { DriverPage, PageLocation } from './browser-driver.types.js';
import { MAX_REDIRECT_HOPS } from './driver.constants.js';
import { DownloadRefusedError, PageActionError } from './driver.errors.js';
import { bounded } from './driver-timing.helper.js';
import { truncateUtf8 } from './page-text.utils.js';
import type { PageHost } from './playwright-page.types.js';

/** A failure of the browser library as the one fixed error a tool may say. */
function asActionError(caughtError: unknown): PageActionError {
  if (caughtError instanceof PageActionError) {
    return caughtError;
  }

  const blocked =
    caughtError instanceof Error && caughtError.message.includes('ERR_BLOCKED_BY_CLIENT');

  return new PageActionError(blocked ? 'blocked' : 'navigation-failed', { cause: caughtError });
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
    page.on('requestfailed', () => {
      if (this.pendingRedirect !== null && !this.navigating) {
        host.settle(this.followPending());
      }
    });
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame() && !isExpectedLocation(frame.url())) {
        host.settle(page.goto('about:blank'));
      }
    });
  }

  /** Follows a redirect of a navigation the page started itself (a link, a form, a script). */
  private async followPending(): Promise<void> {
    await this.visit({ url: this.pendingRedirect ?? 'about:blank' }).catch(
      (caughtError: unknown) => {
        this.host.report(caughtError);
      },
    );
  }

  /** Loads `url`, and the pages its redirects lead to, within the hop limit. */
  private async visit(params: { url: string; signal?: AbortSignal }): Promise<PageLocation> {
    const { limits } = this.host;
    let target = params.url;

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      this.pendingRedirect = null;

      try {
        await bounded({
          operation: this.page.goto(target, { waitUntil: 'domcontentloaded' }),
          ms: limits.actionTimeoutMs + 1000,
          signal: params.signal,
        });

        return await this.location();
      } catch (caughtError) {
        if (this.pendingRedirect === null) {
          throw await this.recover(caughtError);
        }

        target = this.pendingRedirect;
      }
    }

    throw await this.recover(new PageActionError('navigation-failed'));
  }

  /** A failed navigation leaves the browser's error page behind: start again on a new page. */
  private async recover(caughtError: unknown): Promise<PageActionError> {
    const old = this.page;

    this.page = await this.host.newPage();
    this.watch(this.page);
    this.host.settle(old.close({ runBeforeUnload: false }));

    return asActionError(caughtError);
  }

  async goto(params: { url: string; signal: AbortSignal }): Promise<PageLocation> {
    this.navigating = true;

    try {
      return await this.visit(params);
    } finally {
      this.navigating = false;
    }
  }

  async text(params: { maxBytes: number; signal: AbortSignal }): Promise<string> {
    const { actionTimeoutMs } = this.host.limits;

    try {
      const text = await bounded({
        operation: this.page.locator('body').innerText({ timeout: actionTimeoutMs }),
        ms: actionTimeoutMs + 1000,
        signal: params.signal,
      });

      return truncateUtf8({ text, maxBytes: params.maxBytes });
    } catch (caughtError) {
      throw asActionError(caughtError);
    }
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
