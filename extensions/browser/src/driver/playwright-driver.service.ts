import { chromium } from 'playwright-core';
import type { Browser } from 'playwright-core';
import { LAUNCH_TIMEOUT_MS } from './driver.constants.js';
import { BrowserUnavailableError } from './driver.errors.js';

/**
 * The one module that talks to Playwright: it starts the program and, as the extension grows,
 * every navigation, interception and page it opens goes through here, so the URL policy has one
 * door to guard (a lint rule keeps Playwright calls out of every other file).
 */
export class PlaywrightDriver {
  /**
   * Starts the browser at `executablePath`. Throws a `BrowserUnavailableError` when it cannot
   * start, whatever the reason: the library's own text is never shown.
   */
  async launch(params: { executablePath: string; headless: boolean }): Promise<Browser> {
    const { executablePath, headless } = params;

    try {
      return await chromium.launch({ executablePath, headless, timeout: LAUNCH_TIMEOUT_MS });
    } catch (caughtError) {
      throw new BrowserUnavailableError({ cause: caughtError });
    }
  }
}
