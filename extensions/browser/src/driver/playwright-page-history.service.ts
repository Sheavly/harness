import type { Page } from 'playwright-core';
import { BLANK_PAGE } from '../url-policy/url-policy.constants.js';
import { PageActionError } from './driver.errors.js';

/** Reads the history of a page from the browser, to say where a move would go before it is made. */
export class PageHistory {
  /**
   * The address of the history entry a move goes to (this one, for a reload). The blank page a page
   * starts with is where its history begins, not an earlier page. Throws `no-earlier-page` and
   * `no-later-page` at the ends, and `would-resend-form` for an entry that is the answer to a form.
   */
  async entryOf(params: { page: Page; move: 'back' | 'forward' | 'reload' }): Promise<string> {
    const { page, move } = params;
    const session = await page.context().newCDPSession(page);

    try {
      const { currentIndex, entries } = await session.send('Page.getNavigationHistory');
      const step = { back: -1, forward: 1, reload: 0 }[move];
      const entry = entries[currentIndex + step];

      if (entry === undefined || (move !== 'reload' && entry.url === BLANK_PAGE)) {
        throw new PageActionError(move === 'back' ? 'no-earlier-page' : 'no-later-page');
      }

      // The browser sends a form again when it loads its answer again, and the agent never saw
      // what it would send: any entry that is the answer to a form is left alone.
      if (entry.transitionType === 'form_submit') {
        throw new PageActionError('would-resend-form');
      }

      return entry.url;
    } finally {
      await session.detach().catch((caughtError: unknown) => caughtError);
    }
  }
}
