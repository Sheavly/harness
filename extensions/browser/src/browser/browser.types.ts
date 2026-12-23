import type { BrowserDriver } from '../driver/browser-driver.types.js';

/** What the app decides about the browser extension; the run services and the settings do the rest. */
export type BrowserExtensionOptions = {
  /** The browser library behind the extension. Default: Playwright over the user's own browser. */
  driver?: BrowserDriver | undefined;
  /**
   * Use the browser's own sandbox (default true). A host that cannot (a container run as root)
   * turns it off, and then a page that breaks the browser reaches the user's account.
   */
  sandbox?: boolean | undefined;
  /**
   * Hears of a failure that no tool call is waiting on: a browser that crashed, an approvals
   * service that failed, a setting that is not an origin. Default: nothing is told, so an app
   * that wants them in its log passes one.
   */
  onProblem?: ((caughtError: unknown) => void) | undefined;
};
