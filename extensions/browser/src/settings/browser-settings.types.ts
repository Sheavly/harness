/** What the user configured for the browser, read once from the manifest's settings. */
export type BrowserSettings = {
  /** Run without a window. */
  headless: boolean;
  /**
   * Ask the user before the first visit to each origin. Off by default: the URL policy decides
   * alone, and no approvals service is needed to browse.
   */
  askBeforeVisit: boolean;
  /** Origins that need no approval; the built-in policy still refuses what it refuses. */
  allowedOrigins: readonly string[];
  /** Origins that are never visited; they win over the allowed ones. */
  blockedOrigins: readonly string[];
  /**
   * Strict mode: a request a page makes for something it loads is refused unless its origin is the
   * page's own, one the user allowed for the session, or an allowed origin. Off by default.
   */
  blockThirdPartyRequests: boolean;
  /** The browser program to launch; empty looks in the usual places. */
  executablePath: string;
  /** The most bytes of page text a tool returns. */
  maxPageBytes: number;
  /** The most bytes of one screenshot a tool returns. */
  maxScreenshotBytes: number;
  /** The most pages open at once. */
  maxPages: number;
  /** How long one browser action may take, in milliseconds. */
  actionTimeoutMs: number;
};
