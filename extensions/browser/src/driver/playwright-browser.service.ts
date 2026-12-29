import type { BrowserContext, Page, Route, WebSocketRoute } from 'playwright-core';
import { now } from '@sheavly/core/clock/clock.helper';
import type {
  DriverBrowser,
  DriverPage,
  LaunchParams,
  NetworkAccess,
} from './browser-driver.types.js';
import { cookieHeaderOf, keepCookies } from './cookie-store.helper.js';
import {
  CONSOLE_BOUND_SCRIPT,
  MAX_REDIRECT_HOPS,
  NO_PRINT_SCRIPT,
  NO_WEBRTC_SCRIPT,
} from './driver.constants.js';
import { PageActionError, PageRequestError } from './driver.errors.js';
import { bounded, sleep } from './driver-timing.helper.js';
import { fetchForPage } from './guarded-fetch.helper.js';
import { PlaywrightPage } from './playwright-page.service.js';
import { reachOfDocuments } from '../url-policy/initiator-reach.utils.js';
import { PlaywrightRelayRoutes } from './playwright-relay-route.service.js';
import { PlaywrightRequests } from './playwright-request.service.js';
import { PlaywrightStreams } from './playwright-stream.service.js';
import type { PageHost } from './playwright-page.types.js';
import { endProcess } from './process-tree.helper.js';
import { serveRequest } from './request-flow.helper.js';
import type { FlowOutcome, HopResponse, HopSend } from './request-flow.types.js';
import { withoutPartitionedCookies } from './set-cookie.helper.js';
import type { StreamProxy } from './stream-proxy.service.js';
import { WebSocketRelay } from './websocket-relay.service.js';

/**
 * One running browser: every request it makes is served by this class, so none leaves unchecked,
 * and every page it opens is one of its own or a popup that is closed at once.
 */
export class PlaywrightBrowser implements DriverBrowser, PageHost {
  readonly closed: Promise<void>;
  readonly limits: LaunchParams['limits'];
  readonly guard: LaunchParams['guard'];
  processId: number | undefined;
  private readonly pages: PlaywrightPage[] = [];
  private readonly unclaimed: Page[] = [];
  private readonly starting: Page[];
  private readonly stop = new AbortController();
  private closing = false;
  private opening = 0;
  private readonly streams: PlaywrightStreams;
  private readonly sockets: WebSocketRelay;
  private readonly requests = new PlaywrightRequests({
    ownerOf: (page) => this.pages.find((each) => each.owns(page)),
    noteEverywhere: (url) => {
      for (const each of this.pages) {
        each.floor.note(url);
      }
    },
  });

  constructor(
    private readonly context: BrowserContext,
    private readonly params: LaunchParams,
    private readonly network: NetworkAccess,
    private readonly proxy: StreamProxy,
  ) {
    this.streams = new PlaywrightStreams(proxy, params.guard, (hop) => this.fetchHop(hop));
    this.sockets = new WebSocketRelay({
      network,
      guard: params.guard,
      isCurrent: (owner) => this.holdsPage(owner),
      report: (caughtError) => this.report(caughtError),
    });
    this.limits = params.limits;
    this.guard = params.guard;
    this.starting = context.pages();
    this.closed = new Promise((resolve) => {
      context.on('close', () => resolve());
    });
  }

  /** Takes over every request, WebSocket and new page of the browser; then learns its process. */
  async start(): Promise<void> {
    const { context } = this;

    context.setDefaultTimeout(this.limits.actionTimeoutMs);
    context.setDefaultNavigationTimeout(this.limits.actionTimeoutMs);
    // Defence in depth: the browser's own options already keep WebRTC from any network.
    await context.addInitScript(NO_WEBRTC_SCRIPT);
    await context.addInitScript(CONSOLE_BOUND_SCRIPT);
    await context.addInitScript(NO_PRINT_SCRIPT);
    await context.route('**/*', (route) => this.serve(route));
    // A socket of a page that is not a current page of ours is closed: nothing is requested.
    await context.routeWebSocket(/.*/u, (socket) => socket.close());

    context.on('page', (popup) => {
      // While a page of ours is being made, a new page may be it or a popup: told apart afterwards.
      if (this.opening > 0) {
        this.unclaimed.push(popup);
      } else {
        this.closePopup(popup);
      }
    });
    this.processId = await this.findProcessId();
  }

  private closePopup(popup: Page): void {
    this.settle(popup.close({ runBeforeUnload: false }));
  }

  /**
   * Closes every window that no page of the driver holds as its current one (a retired page, a
   * popup), unless a page is being made, which closes what it finds itself.
   */
  closeForeignWindows(): void {
    if (this.opening > 0) {
      return;
    }

    for (const window of this.context.pages()) {
      if (!this.starting.includes(window) && !this.pages.some((each) => each.owns(window))) {
        this.closePopup(window);
      }
    }
  }

  private async findProcessId(): Promise<number | undefined> {
    try {
      const session = await this.context.browser()?.newBrowserCDPSession();
      const info = await session?.send('SystemInfo.getProcessInfo');

      return info?.processInfo.find((process) => process.type === 'browser')?.id;
    } catch (caughtError) {
      this.params.onProblem(caughtError);

      return undefined;
    }
  }

  /** Reports a failure inside the browser, unless the browser is being closed on purpose. */
  report(caughtError: unknown): void {
    if (!this.closing) {
      this.params.onProblem(caughtError);
    }
  }

  /** Lets a call the browser need not wait for finish on its own: its failure is reported, never thrown. */
  settle(operation: Promise<unknown>): void {
    operation.catch((caughtError: unknown) => {
      this.report(caughtError);
    });
  }

  async newPage(): Promise<Page> {
    // A browser with a profile starts with one blank page of its own: that is the first one used.
    const starting = this.starting.shift();

    if (starting) {
      return starting;
    }

    this.opening += 1;

    try {
      const page = await bounded({
        operation: this.context.newPage(),
        ms: this.limits.actionTimeoutMs,
      });

      this.closePopups(page);

      return page;
    } finally {
      this.opening -= 1;

      if (this.opening === 0) {
        this.closePopups(undefined);
      }
    }
  }

  /** Closes the pages that appeared while a page was being made and are not it. */
  private closePopups(ours: Page | undefined): void {
    for (const popup of this.unclaimed.splice(0)) {
      if (popup !== ours) {
        this.closePopup(popup);
      }
    }
  }

  pageCount(): number {
    return this.context.pages().length;
  }

  async openPage(): Promise<DriverPage> {
    if (this.pages.length >= this.limits.maxPages) {
      throw new PageActionError('too-many-pages');
    }

    const page = new PlaywrightPage(await this.newPage(), this);

    this.pages.push(page);

    return page;
  }

  /** Whether `owner` (a window of this browser) is a current page of the driver. */
  holdsPage(owner: object): boolean {
    return this.pages.some((each) => each.owns(owner as Page));
  }

  /** Ends, at once, what a page has open through the proxy: its streams and its tickets. */
  endStreamsOf(page: Page): void {
    this.proxy.endStreamsOf(page);
    this.sockets.endSocketsOf(page);
  }

  /**
   * Gives a socket of a current page its other end, as far as that page may reach: the narrowest
   * of the documents it holds and of its floor, so a public page gets none. A socket of a page
   * that is not current is closed.
   */
  relaySocket(params: { page: Page; route: WebSocketRoute }): void {
    const { page, route } = params;
    const owner = this.pages.find((each) => each.owns(page));
    const top = page.mainFrame().url();

    if (!owner) {
      this.settle(route.close({ code: 1008 }));

      return;
    }

    this.settle(
      this.sockets.connect({
        route: new PlaywrightRelayRoutes().adapt({ page, route }),
        owner: page,
        top,
        reach: owner.floor.holds(reachOfDocuments(page.frames().map((frame) => frame.url()))),
        origin: URL.canParse(top) && top.startsWith('http') ? new URL(top).origin : undefined,
      }),
    );
  }

  async cookieHeader(url: string): Promise<Record<string, string>> {
    return cookieHeaderOf(await this.context.cookies(url));
  }

  /** Puts the cookies a redirect response set into the browser, as it would have kept them. */
  async storeCookies(params: { url: string; setCookies: readonly string[] }): Promise<void> {
    await keepCookies({
      ...params,
      nowSeconds: Math.floor(now() / 1000),
      add: (cookie) => this.context.addCookies([cookie]),
      report: (caughtError) => this.report(caughtError),
    });
  }

  /** One request on the pinned network, bounded in size and time, no redirect followed. */
  private fetchHop(hop: HopSend): Promise<HopResponse> {
    return fetchForPage({
      request: hop,
      network: this.network,
      maxBytes: this.limits.maxResponseBytes,
      timeoutMs: this.limits.requestTimeoutMs,
      signal: this.stop.signal,
    });
  }

  /** Serves one request: through the guard and the pinned network, never by the browser itself. */
  private async serve(route: Route): Promise<void> {
    const request = route.request();

    try {
      const reach = this.requests.reachOf(request);

      if (reach === null) {
        // Not a page that is current: a retired page, a popup. Whatever its frame says, it is refused.
        await this.refuse({ route, code: 'blockedbyclient' });

        return;
      }

      const { subframe, top } = this.requests.pageOf(request);
      const context = this.requests.fetchContextOf(request);

      if (
        !request.isNavigationRequest() &&
        (await this.streams.tryStream({ route, request, reach, top, context }))
      ) {
        return;
      }

      const outcome = await serveRequest({
        context,
        navigation: request.isNavigationRequest(),
        reach,
        subframe,
        ...(top !== undefined && { top }),
        guard: this.params.guard,
        maxHops: MAX_REDIRECT_HOPS,
        withCookies: (url) => this.cookieHeader(url),
        storeCookies: (hop) => this.storeCookies(hop),
        request: {
          url: request.url(),
          method: request.method(),
          headers: request.headers(),
          body: request.postDataBuffer(),
        },
        fetchHop: (hop) => this.fetchHop(hop),
      });

      await this.answer({ route, outcome });
    } catch (caughtError) {
      // A server that does not answer is the page's trouble, which its console already shows.
      if (!(caughtError instanceof PageRequestError)) {
        this.report(caughtError);
      }

      await this.refuse({ route, code: 'failed' });
    }
  }

  /** Ends a request without a response; a request the browser has already dropped is not a failure. */
  private async refuse(params: { route: Route; code: 'failed' | 'blockedbyclient' }) {
    await params.route.abort(params.code).catch((caughtError: unknown) => {
      this.report(caughtError);
    });
  }

  private async answer(params: { route: Route; outcome: FlowOutcome }): Promise<void> {
    const { route, outcome } = params;

    if (outcome.kind === 'response') {
      const { response } = outcome;

      // Whatever document this is, a frame is about to run it: the floor of its page remembers it.
      if (route.request().isNavigationRequest()) {
        this.requests.noteDocument(route.request());
      }

      const kept = withoutPartitionedCookies(response.setCookies);
      const cookies = kept.length > 0 ? { 'set-cookie': kept.join('\n') } : {};

      await route.fulfill({
        status: response.status,
        headers: { ...response.headers, ...cookies },
        body: Buffer.from(response.body),
      });

      return;
    }

    if (outcome.kind === 'redirect') {
      const frame = route.request().frame();
      const page = frame.page();

      // Only the main frame's redirect is followed; a frame's own redirect just ends there.
      const owner =
        frame === page.mainFrame()
          ? this.pages.find((each) =>
              each.noteRedirect({ page, to: outcome.to, reach: outcome.reach }),
            )
          : undefined;

      if (owner) {
        await owner.fulfillRedirect(route);

        return;
      }
    }

    await this.refuse({ route, code: 'blockedbyclient' });
  }

  async close(params: { graceMs: number }): Promise<void> {
    this.closing = true;
    this.stop.abort();
    this.sockets.endAll();
    await this.proxy.stop();
    await Promise.race([
      this.context.close().catch((caughtError: unknown) => this.params.onProblem(caughtError)),
      sleep(params.graceMs),
    ]);

    // The program may outlive its connection: it is waited for, then killed with what it started.
    if (this.processId !== undefined) {
      await endProcess({ pid: this.processId, graceMs: params.graceMs });
    }
  }
}
