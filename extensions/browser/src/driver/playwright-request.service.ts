import type { Frame, Request } from 'playwright-core';
import { reachOfDocuments } from '../url-policy/initiator-reach.utils.js';
import type { AddressClass } from '../url-policy/url-policy.types.js';
import type { FetchContext } from './fetch-rules.types.js';
import { contextOf } from './fetch-rules.utils.js';
import type { RequestSources } from './playwright-page.types.js';

/** The frame of a request, or null when the browser has none to show (a popup, a new window). */
function frameOf(request: Request): Frame | null {
  try {
    return request.frame();
  } catch (caughtError) {
    if (caughtError instanceof Error && caughtError.message.includes('is not available')) {
      return null;
    }

    throw caughtError;
  }
}

/**
 * Who made a request of the browser, as far as the browser shows it. It asks the browser
 * (`sources`) which page of the driver a request belongs to at the moment.
 */
export class PlaywrightRequests {
  constructor(private readonly sources: RequestSources) {}

  /**
   * Whether a request is of a frame inside the page, and the address of the page. A navigation made
   * before its frame exists (a popup, a new window) has no frame yet: it is judged as a frame of no
   * page, which is the strictest case.
   */
  pageOf(request: Request): { subframe: boolean; top: string | undefined } {
    const frame = frameOf(request);

    return frame === null
      ? { subframe: true, top: undefined }
      : { subframe: frame !== frame.page().mainFrame(), top: frame.page().mainFrame().url() };
  }

  /**
   * How far whoever made a request may reach, or null when the request is of a page that is not a
   * current page of the driver (a retired page, a popup, any other window): it is refused outright,
   * whatever its frame says. A request of a document (a script, an image, a fetch, also from a
   * worker) is of the frame that made it, and reaches no further than that frame and its parents
   * do; a navigation is either the driver's own (the reach it was allowed with) or one the page
   * made, whose maker is not shown (a frame can navigate its parent, a window its opener), so it
   * reaches no further than every document of the page does and than the page's floor. A request
   * with no frame is a public page's.
   */
  reachOf(request: Request): AddressClass | null {
    const frame = frameOf(request);

    if (frame === null) {
      return 'public';
    }

    const page = frame.page();
    const owner = this.sources.ownerOf(page);

    if (owner === undefined) {
      return null;
    }

    if (!request.isNavigationRequest()) {
      const chain: string[] = [];

      for (let each: Frame | null = frame; each; each = each.parentFrame()) {
        chain.push(each.url());
      }

      return reachOfDocuments(chain);
    }

    const driven =
      frame === page.mainFrame()
        ? owner.drivenReach({
            url: request.url(),
            method: request.method(),
            hasBody: request.postDataBuffer() !== null,
          })
        : undefined;

    if (driven) {
      return driven;
    }

    return owner.floor.holds(reachOfDocuments(page.frames().map((each) => each.url())));
  }

  /** What the route shows of a request, as the rules of the Fetch standard need it. */
  fetchContextOf(request: Request): FetchContext {
    return contextOf({
      headers: request.headers(),
      resourceType: request.resourceType(),
      frameUrl: frameOf(request)?.url() ?? '',
      url: request.url(),
      navigation: request.isNavigationRequest(),
    });
  }

  /** The document a navigation request is about to run is remembered by the floor it belongs to. */
  noteDocument(request: Request): void {
    const frame = frameOf(request);

    if (frame === null) {
      this.sources.noteEverywhere(request.url());

      return;
    }

    this.sources.ownerOf(frame.page())?.floor.note(request.url());
  }
}
