import { chromium } from 'playwright-core';
import type { BrowserContext } from 'playwright-core';
import type {
  BrowserDriver,
  DriverBrowser,
  LaunchParams,
  NetworkAccess,
} from './browser-driver.types.js';
import { chromeArgs } from './chrome-args.utils.js';
import { CONTEXT_OPTIONS, LAUNCH_TIMEOUT_MS } from './driver.constants.js';
import { BrowserUnavailableError, HeadedLaunchFailedError } from './driver.errors.js';
import { pinnedNetwork } from './pinned-network.helper.js';
import { PlaywrightBrowser } from './playwright-browser.service.js';
import { prepareProfileDir } from './profile-dir.helper.js';
import { StreamProxy } from './stream-proxy.service.js';

/** The driver that calls Playwright: no page, request or navigation exists outside these files. */
export class PlaywrightDriver implements BrowserDriver {
  constructor(private readonly network: NetworkAccess = pinnedNetwork()) {}

  /** Starts the program, with a window or without; the profile folder is made ready first. */
  private async start(
    params: LaunchParams,
    headless: boolean,
    port: number,
  ): Promise<BrowserContext> {
    await prepareProfileDir(params.profileDir);

    return chromium.launchPersistentContext(params.profileDir, {
      ...CONTEXT_OPTIONS,
      // A window follows its size, so a page of one that the user resizes is laid out again; the
      // size is only fixed once the agent sets it. Without a window it is the same every run.
      viewport: headless ? CONTEXT_OPTIONS.viewport : null,
      executablePath: params.executablePath,
      headless,
      args: chromeArgs(port),
      chromiumSandbox: params.sandbox,
      timeout: LAUNCH_TIMEOUT_MS,
    });
  }

  /**
   * A browser with a window is tried first when one is asked for. A machine with no display makes
   * that launch fail at once, and the browser is then started without a window, once, with the
   * reason reported (not the library's text): there is no portable way to ask for a display
   * beforehand, and an extension does not read the environment.
   */
  private async open(params: LaunchParams, port: number): Promise<BrowserContext> {
    try {
      return await this.start(params, params.headless, port);
    } catch (caughtError) {
      if (params.headless) {
        throw caughtError;
      }

      params.onProblem(new HeadedLaunchFailedError({ cause: caughtError }));

      return this.start(params, true, port);
    }
  }

  async launch(params: LaunchParams): Promise<DriverBrowser> {
    let context: BrowserContext;
    const held: { browser?: PlaywrightBrowser } = {};
    // The proxy is up before the browser, which is started with its port; what it asks of the
    // browser (a page is current, the cookies) is answered once the browser is made.
    const proxy = new StreamProxy({
      network: this.network,
      limits: params.limits,
      isCurrent: (owner) => held.browser?.holdsPage(owner) ?? false,
      withCookies: async (url) => (await held.browser?.cookieHeader(url)) ?? {},
      storeCookies: async (hop) => {
        await held.browser?.storeCookies(hop);
      },
    });

    await proxy.start();

    try {
      context = await this.open(params, proxy.port);
    } catch (caughtError) {
      await proxy.stop();

      throw new BrowserUnavailableError({ cause: caughtError });
    }

    const browser = new PlaywrightBrowser(context, params, this.network, proxy);

    held.browser = browser;

    try {
      await browser.start();
    } catch (caughtError) {
      await browser.close({ graceMs: 1000 });

      throw caughtError;
    }

    return browser;
  }
}
