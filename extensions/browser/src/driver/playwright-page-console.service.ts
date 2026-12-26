import type { Page } from 'playwright-core';
import type { ConsoleEntry } from './browser-driver.types.js';
import { cutText, failureKind, shownAddress } from './console-entry.utils.js';
import { MAX_CONSOLE_ENTRIES } from './driver.constants.js';

/**
 * What a page told of itself since it was last read: what it logged, what it threw and what it
 * failed to load, in a ring of a fixed size (the oldest are dropped and counted). Only the current
 * page of the driver is heard, so a page that was replaced says nothing more. An entry holds text
 * the page wrote (cut), or the method, the address without its query and the status of a request:
 * never a header, a cookie, a body or a ticket, because none is ever read here.
 */
export class PageConsole {
  private entries: ConsoleEntry[] = [];
  private dropped = 0;

  constructor(private readonly isCurrent: (page: Page) => boolean) {}

  /** Starts listening to `page`. */
  watch(page: Page): void {
    page.on('console', (message) => {
      this.add({
        page,
        entry: { kind: 'console', level: message.type(), text: cutText(message.text()) },
      });
    });
    page.on('pageerror', (error) => {
      this.add({ page, entry: { kind: 'error', text: cutText(error.message) } });
    });
    page.on('requestfailed', (request) => {
      this.add({
        page,
        entry: {
          kind: 'request',
          method: request.method(),
          url: shownAddress(request.url()),
          status: null,
          failure: failureKind(request.failure()?.errorText),
        },
      });
    });
    page.on('response', (response) => {
      if (response.status() >= 400) {
        this.add({
          page,
          entry: {
            kind: 'request',
            method: response.request().method(),
            url: shownAddress(response.url()),
            status: response.status(),
            failure: null,
          },
        });
      }
    });
  }

  /** What was heard since the last read, and how many entries the ring let go; empties it. */
  take(): { entries: ConsoleEntry[]; dropped: number } {
    const taken = { entries: this.entries, dropped: this.dropped };

    this.entries = [];
    this.dropped = 0;

    return taken;
  }

  private add(params: { page: Page; entry: ConsoleEntry }): void {
    if (!this.isCurrent(params.page)) {
      return;
    }

    this.entries.push(params.entry);

    if (this.entries.length <= MAX_CONSOLE_ENTRIES) {
      return;
    }

    this.entries.shift();
    this.dropped += 1;
  }
}
