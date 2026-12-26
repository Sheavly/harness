import type { Page, Request, Route } from 'playwright-core';
import type { AddressClass } from '../url-policy/url-policy.types.js';
import { reachOfDocuments } from '../url-policy/initiator-reach.utils.js';
import { BLANK_PAGE } from '../url-policy/url-policy.constants.js';
import type { ConsoleEntry, DriverPage, PageLocation } from './browser-driver.types.js';
import { MAX_REDIRECT_HOPS, NAVIGATION_GRACE_MS, REDIRECT_COMMIT_MS } from './driver.constants.js';
import { PageActionError } from './driver.errors.js';
import { bounded, sleep } from './driver-timing.helper.js';
import { isOwnNavigation } from './own-navigation.utils.js';
import { asActionError } from './page-failure.utils.js';
import { DocumentFloor } from './document-floor.service.js';
import { PageActions } from './playwright-page-actions.service.js';
import { PageConsole } from './playwright-page-console.service.js';
import { PageGuards } from './playwright-page-guards.service.js';
import { PageViewport } from './playwright-page-viewport.service.js';
import type { PageHost } from './playwright-page.types.js';

/**
 * One page, as a driver page: it follows its main frame's redirects itself, one hop at a time,
 * and every navigation and request it makes was decided by the browser's guard (the page is only
 * ever sent to an address the guard allowed, through `goto`, or by the page itself, which the
 * guard still decides).
 */
export class PlaywrightPage extends PageActions implements DriverPage {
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
  private readonly viewport = new PageViewport();
  private following: Promise<void> | null = null;
  /** Navigations of the main frame that have been asked for and have not ended. */
  private navigationsOpen = 0;

  private readonly guards: PageGuards;
  private readonly console = new PageConsole((page) => this.owns(page));

  constructor(
    protected page: Page,
    protected readonly host: PageHost,
  ) {
    super();
    this.guards = new PageGuards(host);
    this.watch(page);
  }

  /** Whether `page` is this page's current page: a page being retired, or retired, is not. */
  owns(page: Page): boolean {
    return !this.retiring && page === this.page;
  }

  /**
   * The main frame of `page` was sent elsewhere: remember where and how far the chain it is part
   * of may reach, for whoever follows it.
   */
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
    this.guards.watch({ page, floor: this.floor });
    this.console.watch(page);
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

    await this.viewport.applyTo(fresh);

    this.page = fresh;
    this.floor = new DocumentFloor();
    this.navigationsOpen = 0;
    this.watch(fresh);
    this.retiring = false;
    this.host.settle(old.close({ runBeforeUnload: false }));
    this.host.closeForeignWindows();
  }

  /** The address of the history entry a move goes to (this one, for a reload), or its error. */
  private async historyEntry(move: 'back' | 'forward' | 'reload'): Promise<string> {
    const session = await this.page.context().newCDPSession(this.page);

    try {
      const { currentIndex, entries } = await session.send('Page.getNavigationHistory');
      const step = { back: -1, forward: 1, reload: 0 }[move];
      const entry = entries[currentIndex + step];

      // The blank page a page starts with is where its history begins, not an earlier page.
      if (entry === undefined || (move !== 'reload' && entry.url === BLANK_PAGE)) {
        throw new PageActionError(move === 'back' ? 'no-earlier-page' : 'no-later-page');
      }

      return entry.url;
    } finally {
      await session.detach().catch((caughtError: unknown) => caughtError);
    }
  }

  /**
   * Goes where the history says, once the address is held to the guard and to what this page may
   * reach: a page is never taken to a more private place than a document it has run, which a
   * move back is no exception to, so one that would is refused and the page stays where it is.
   */
  async history(params: {
    move: 'back' | 'forward' | 'reload';
    signal: AbortSignal;
  }): Promise<PageLocation> {
    const { move, signal } = params;
    const url = await bounded({
      operation: this.historyEntry(move),
      ms: this.host.limits.actionTimeoutMs,
      signal,
    });
    const verdict = await this.host.guard({
      url,
      kind: 'navigation',
      reach: this.floor.holds(reachOfDocuments(this.page.frames().map((frame) => frame.url()))),
    });

    if (!verdict.allowed) {
      throw new PageActionError('blocked');
    }

    const options = {
      waitUntil: 'domcontentloaded',
      timeout: this.host.limits.actionTimeoutMs,
    } as const;

    await this.run({
      signal,
      failure: 'navigation-failed',
      operation: () => {
        if (move === 'back') {
          return this.page.goBack(options);
        }

        return move === 'forward' ? this.page.goForward(options) : this.page.reload(options);
      },
    });

    return this.settled();
  }

  takeConsole(): Promise<{ entries: ConsoleEntry[]; dropped: number }> {
    return Promise.resolve(this.console.take());
  }

  async resize(params: { width: number; height: number; signal: AbortSignal }): Promise<void> {
    await this.run({
      signal: params.signal,
      operation: () => this.viewport.set({ ...params, page: this.page }),
    });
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

  /** Where the page is once an action is done, after a navigation the action started has ended. */
  protected async settled(): Promise<PageLocation> {
    // A link or a form starts its navigation a moment after the click returns.
    await sleep(NAVIGATION_GRACE_MS);

    const deadline = performance.now() + this.host.limits.actionTimeoutMs;

    while ((this.navigationsOpen > 0 || this.following !== null) && performance.now() < deadline) {
      await (this.following ?? sleep(25));
    }

    return this.location();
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
