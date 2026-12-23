import { chromium } from 'playwright-core';
import type { BrowserContext, Page, Request, Route } from 'playwright-core';
import { now } from '@sheavly/core/clock/clock.helper';
import type {
  BrowserDriver,
  DriverBrowser,
  DriverPage,
  LaunchParams,
  NetworkAccess,
} from './browser-driver.types.js';
import { keepCookies } from './cookie-store.helper.js';
import {
  CHROME_ARGS,
  CONTEXT_OPTIONS,
  LAUNCH_TIMEOUT_MS,
  MAX_REDIRECT_HOPS,
  NO_WEBRTC_SCRIPT,
} from './driver.constants.js';
import { BrowserUnavailableError, PageActionError } from './driver.errors.js';
import { bounded, sleep } from './driver-timing.helper.js';
import { fetchOnce } from './guarded-fetch.helper.js';
import { publicNetwork } from './pinned-network.helper.js';
import { PlaywrightPage } from './playwright-page.service.js';
import type { PageHost } from './playwright-page.types.js';
import { endProcess } from './process-tree.helper.js';
import { prepareProfileDir } from './profile-dir.helper.js';
import { serveRequest } from './request-flow.helper.js';
import type { FlowOutcome } from './request-flow.types.js';

/**
 * One running browser: every request it makes is served by this class, so none leaves unchecked,
 * and every page it opens is one of its own or a popup that is closed at once.
 */
class PlaywrightBrowser implements DriverBrowser, PageHost {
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

  constructor(
    private readonly context: BrowserContext,
    private readonly params: LaunchParams,
    private readonly network: NetworkAccess,
  ) {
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
    await context.route('**/*', (route) => this.serve(route));
    // No WebSocket is connected: the page is told it closed and nothing is requested.
    await context.routeWebSocket(/.*/u, (socket) => socket.close());
    context.on('page', (popup) => {
      // While a page of ours is being made, a new page may be it or a popup: told apart afterwards.
      if (this.opening > 0) {
        this.unclaimed.push(popup);
      } else {
        this.settle(popup.close({ runBeforeUnload: false }));
      }
    });
    this.processId = await this.findProcessId();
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
        this.settle(popup.close({ runBeforeUnload: false }));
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

  private async cookieHeader(url: string): Promise<Record<string, string>> {
    const cookies = await this.context.cookies(url);

    return cookies.length > 0
      ? { cookie: cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ') }
      : {};
  }

  /** Puts the cookies a redirect response set into the browser, as it would have kept them. */
  private async storeCookies(params: {
    url: string;
    setCookies: readonly string[];
  }): Promise<void> {
    await keepCookies({
      ...params,
      nowSeconds: Math.floor(now() / 1000),
      add: (cookie) => this.context.addCookies([cookie]),
      report: (caughtError) => this.report(caughtError),
    });
  }

  /**
   * Whether a request is of a frame inside the page, and the address of the page. A navigation made
   * before its frame exists (a popup, a new window) has no frame yet: it is judged as a frame of
   * no page, which is the strictest case.
   */
  private pageOf(request: Request): { subframe: boolean; top: string | undefined } {
    try {
      const frame = request.frame();
      const main = frame.page().mainFrame();

      return { subframe: frame !== main, top: main.url() };
    } catch (caughtError) {
      if (caughtError instanceof Error && caughtError.message.includes('is not available')) {
        return { subframe: true, top: undefined };
      }

      throw caughtError;
    }
  }

  /** Serves one request: through the guard and the pinned network, never by the browser itself. */
  private async serve(route: Route): Promise<void> {
    const request = route.request();

    try {
      const { subframe, top } = this.pageOf(request);
      const outcome = await serveRequest({
        navigation: request.isNavigationRequest(),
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
        fetchHop: (hop) =>
          fetchOnce({
            request: hop,
            network: this.network,
            maxBytes: this.limits.maxResponseBytes,
            timeoutMs: this.limits.requestTimeoutMs,
            signal: this.stop.signal,
          }),
      });

      await this.answer({ route, outcome });
    } catch (caughtError) {
      this.report(caughtError);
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
      const cookies =
        response.setCookies.length > 0 ? { 'set-cookie': response.setCookies.join('\n') } : {};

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
          ? this.pages.find((each) => each.noteRedirect({ page, to: outcome.to }))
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

/** The driver that calls Playwright: no page, request or navigation exists outside these files. */
export class PlaywrightDriver implements BrowserDriver {
  constructor(private readonly network: NetworkAccess = publicNetwork()) {}

  async launch(params: LaunchParams): Promise<DriverBrowser> {
    let context: BrowserContext;

    try {
      await prepareProfileDir(params.profileDir);
      context = await chromium.launchPersistentContext(params.profileDir, {
        ...CONTEXT_OPTIONS,
        executablePath: params.executablePath,
        headless: params.headless,
        args: [...CHROME_ARGS],
        chromiumSandbox: params.sandbox,
        timeout: LAUNCH_TIMEOUT_MS,
      });
    } catch (caughtError) {
      throw new BrowserUnavailableError({ cause: caughtError });
    }

    const browser = new PlaywrightBrowser(context, params, this.network);

    try {
      await browser.start();
    } catch (caughtError) {
      await browser.close({ graceMs: 1000 });

      throw caughtError;
    }

    return browser;
  }
}
