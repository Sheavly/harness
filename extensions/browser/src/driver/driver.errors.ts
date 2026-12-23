/**
 * The browser could not be started. The message is fixed: it never carries a path, a URL or the
 * text of the library's own error (that is `cause`, for the problem report).
 */
export class BrowserUnavailableError extends Error {
  constructor(options?: { cause: unknown }) {
    super(
      'The browser could not be started. Install Google Chrome or Chromium, or set the browser.executable-path setting. No browser is downloaded.',
      options,
    );
    this.name = 'BrowserUnavailableError';
  }
}
