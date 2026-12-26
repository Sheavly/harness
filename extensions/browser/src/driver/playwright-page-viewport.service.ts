import type { Page } from 'playwright-core';

/**
 * The size of the page area the agent set, kept for the pages that take the place of the one it was
 * set on (a visit to a more private address makes a new one). None until the agent sets one: a
 * page then has the browser's own size, which with a window is the window's.
 */
export class PageViewport {
  private size: { width: number; height: number } | null = null;

  /** Sets the size of `page` and keeps it for the pages that follow. */
  async set(params: { page: Page; width: number; height: number }): Promise<void> {
    const size = { width: params.width, height: params.height };

    await params.page.setViewportSize(size);
    this.size = size;
  }

  /** Gives a new page the size the agent set; a page that cannot be sized is closed. */
  async applyTo(fresh: Page): Promise<void> {
    if (this.size === null) {
      return;
    }

    try {
      await fresh.setViewportSize(this.size);
    } catch (caughtError) {
      // The page that could not be sized is not kept; a failure to close it is not told apart.
      await Promise.resolve(fresh.close({ runBeforeUnload: false })).catch(
        (caughtError_: unknown) => caughtError_,
      );

      throw caughtError;
    }
  }
}
