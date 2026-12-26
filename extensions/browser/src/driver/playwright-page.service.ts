import type { Page, Request, Route } from 'playwright-core';
import type { AddressClass } from '../url-policy/url-policy.types.js';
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
import { isOwnNavigation } from './own-navigation.utils.js';
import { asActionError, isExpectedLocation } from './page-failure.utils.js';
import { truncateUtf8 } from './page-text.utils.js';
import { DocumentFloor } from './document-floor.service.js';
import type { PageHost } from './playwright-page.types.js';

/**
 * One page, as a driver page: it follows its main frame's redirects itself, one hop at a time,
 * and every navigation and request it makes was decided by the browser's guard (the page is only
 * ever sent to an address the guard allowed, through `goto`, or by the page itself, which the
 * guard still decides).
 */
export class PlaywrightPage implements DriverPage {
  /**
   * The narrowest reach of every document this page has run. It is never raised: a page that would
   * be taken to a more private place is replaced by a brand-new one with a new floor.
   */
  floor = new DocumentFloor();
  /** The page is being replaced: nothing it does is a current page's until the new one is in. */
  private retiring = false;
  private pendingRedirect: string | null = null;
  /** How far the chain the pending redirect belongs to may reach. */
  private pendingReach: AddressClass = 'public';
  /** The navigation the driver itself is making, and how far it may reach, until it ends. */
  private driven: { url: string; reach: AddressClass } | null = null;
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

  /**
   * The main frame of `page` was sent elsewhere: remember where and how far the chain it is part
   * of may reach, for whoever follows it.
   */
  /** Whether `page` is this page's current page: a page being retired, or retired, is not. */
  owns(page: Page): boolean {
    return !this.retiring && page === this.page;
  }

  noteRedirect(params: { page: Page; to: string; reach: AddressClass }): boolean {
    if (!this.owns(params.page)) {
      return false;
    }

    this.pendingRedirect = params.to;
    this.pendingReach = params.reach;

    return true;
  }

  /**
   * How far the navigation of this page's main frame to `url` may reach when it is one the driver
   * itself is making (a visit of the agent, or the next hop of a chain): the reach that visit was
   * allowed with, or undefined when the driver is making no such navigation, which makes any other
   * navigation to `url` the page's own. The address is the one the guard allowed, so a page that
   * navigates to the very same address at the same moment is allowed no more than that.
   */
  drivenReach(params: { url: string; method: string; hasBody: boolean }): AddressClass | undefined {
    const { driven } = this;

    if (driven === null) {
      return undefined;
    }

    return isOwnNavigation({ drivenUrl: driven.url, ...params }) ? driven.reach : undefined;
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
    page.on('close', () => host.endStreamsOf(page));
    // A socket of this page is relayed, or closed: the browser has none of its own.
    host.settle(page.routeWebSocket(/.*/u, (route) => host.relaySocket({ page, route })));
    page.on('download', (download) => {
      host.report(new DownloadRefusedError());
      host.settle(download.cancel());
    });
    const { floor } = this;

    page.on('framenavigated', (frame) => {
      floor.note(frame.url());

      // The page may not be left at a file, a data address or the like by anything it does itself.
      if (frame === page.mainFrame() && !isExpectedLocation(frame.url())) {
        host.settle(page.goto('about:blank'));
      }
    });
    // What a call waits for after a click: the navigations of the main frame still open.
    const isMainNavigation = (request: Request) =>
      request.isNavigationRequest() && request.frame() === page.mainFrame();
    const ended = (request: Request) => {
      if (page === this.page && isMainNavigation(request)) {
        this.navigationsOpen = Math.max(0, this.navigationsOpen - 1);
      }
    };

    page.on('request', (request) => {
      if (page === this.page && isMainNavigation(request)) {
        this.navigationsOpen += 1;
      }
    });
    page.on('requestfinished', ended);
    page.on('requestfailed', ended);
  }

  /** Follows a redirect of a navigation the page started itself (a link, a form, a script). */
  private async followPending(): Promise<void> {
    try {
      await this.visit({
        url: this.pendingRedirect ?? 'about:blank',
        reach: this.pendingReach,
        own: false,
      });
    } catch (caughtError) {
      this.host.report(caughtError);
    } finally {
      this.following = null;
    }
  }

  /** Loads `url`, and the pages its redirects lead to, within the hop limit. */
  private async visit(params: {
    url: string;
    reach: AddressClass;
    /** The agent itself asked for it: only then may the page be replaced by a more private one. */
    own: boolean;
    signal?: AbortSignal;
  }): Promise<PageLocation> {
    let target = params.url;
    let { reach } = params;

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      this.pendingRedirect = null;

      try {
        // Only the address the agent named is its own choice: not where a redirect of it leads.
        const named = params.own && hop === 0;

        await this.moveTo({ url: target, reach, own: params.own, named, signal: params.signal });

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
      // The next hop reaches no further than the chain so far (the redirect carried that along).
      reach = this.pendingReach;
    }

    throw await this.recover(new PageActionError('navigation-failed'));
  }

  /** Sends the page to `url`, once the guard has allowed it. */
  private async moveTo(params: {
    url: string;
    reach: AddressClass;
    own: boolean;
    /** The address is the one the agent named, not a redirect target. */
    named: boolean;
    signal?: AbortSignal | undefined;
  }): Promise<void> {
    // Not only the network sees an address: a `data:` or `file:` page never makes a request a
    // route could refuse, so the page is not sent to any address the guard has not allowed.
    const verdict = await this.host.guard({
      url: params.url,
      kind: 'navigation',
      reach: params.reach,
      ...(params.named && { named: true }),
    });

    if (!verdict.allowed) {
      // The page has not moved, so there is no error page to start over from.
      throw new PageActionError('blocked');
    }

    // A page is never taken to a more private place than a document it has run: the old documents
    // may still be running and cannot be told from the new one. The agent's own visit puts a
    // brand-new page in its place; nothing else may.
    if (this.retiring || this.floor.wouldUpgrade(verdict.scope)) {
      if (!params.own) {
        throw new PageActionError('blocked');
      }

      await this.replacePage();
    }

    // The request this makes is the driver's own: it is served with the reach it was allowed with,
    // and only while it is under way (see `drivenReach`).
    this.driven = { url: verdict.url, reach: params.reach };

    try {
      await bounded({
        operation: this.page.goto(verdict.url, { waitUntil: 'domcontentloaded' }),
        ms: this.host.limits.actionTimeoutMs + 1000,
        signal: params.signal,
      });
    } finally {
      this.driven = null;
    }
  }

  /**
   * Puts a brand-new page, with a new floor, in place of the current one. The old page stops being
   * the current one in this very call, before anything is awaited: from then on every request it
   * makes is refused. Only then is it closed, with every window the driver did not make. If the new
   * page cannot be made the old one stays retired and nothing is current.
   */
  private async replacePage(): Promise<void> {
    const old = this.page;

    this.retiring = true;
    // Before anything is awaited: what the old page has open through the proxy ends with it.
    this.host.endStreamsOf(old);

    const fresh = await this.host.newPage();

    this.page = fresh;
    this.floor = new DocumentFloor();
    this.navigationsOpen = 0;
    this.watch(fresh);
    this.retiring = false;
    this.host.settle(old.close({ runBeforeUnload: false }));
    this.host.closeForeignWindows();
  }

  /** A failed navigation leaves the browser's error page behind: start again on a new page. */
  private async recover(caughtError: unknown): Promise<PageActionError> {
    await this.replacePage();

    return asActionError({ caughtError });
  }

  async goto(params: { url: string; signal: AbortSignal }): Promise<PageLocation> {
    this.navigating = true;

    try {
      // The agent itself goes to the address, so the first hop reaches as far as can be reached.
      return await this.visit({ ...params, reach: 'loopback', own: true });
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
