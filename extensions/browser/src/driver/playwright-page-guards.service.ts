import type { Page } from 'playwright-core';
import type { DocumentFloor } from './document-floor.service.js';
import { DownloadRefusedError } from './driver.errors.js';
import { isExpectedLocation } from './page-failure.utils.js';
import type { PageHost } from './playwright-page.types.js';

/**
 * What a page of the driver is held to whatever it does: it may not be left at a file or a data
 * address, no download is taken, no dialog stays open, no file chooser opens, its sockets are relayed or closed, its
 * streams end with it, and every document its frames run is noted by its floor.
 */
export class PageGuards {
  constructor(private readonly host: PageHost) {}

  /** Starts watching `page`, whose documents are noted by `floor`. */
  watch(params: { page: Page; floor: DocumentFloor }): void {
    const { page, floor } = params;
    const { host } = this;

    page.on('dialog', (dialog) => {
      // Leaving a page is allowed, so a page cannot trap the agent; every other dialog is refused.
      host.settle(dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss());
    });
    // A page that opens the chooser of files (a click on a file input) would show the user's own
    // dialog in a window and read what they pick: a listener makes the library take the dialog
    // instead, and it is left unanswered, so it never opens and no file is given to the page.
    page.on('filechooser', () => undefined);
    page.on('close', () => host.endStreamsOf(page));
    // A socket of this page is relayed, or closed: the browser has none of its own.
    host.settle(page.routeWebSocket(/.*/u, (route) => host.relaySocket({ page, route })));
    page.on('download', (download) => {
      host.report(new DownloadRefusedError());
      host.settle(download.cancel());
    });
    page.on('framenavigated', (frame) => {
      floor.note(frame.url());

      // The page may not be left at a file, a data address or the like by anything it does itself.
      if (frame === page.mainFrame() && !isExpectedLocation(frame.url())) {
        host.settle(page.goto('about:blank'));
      }
    });
  }
}
