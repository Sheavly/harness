import type { Request, Route } from 'playwright-core';
import type { AddressClass } from '../url-policy/url-policy.types.js';
import type { RequestGuard } from './browser-driver.types.js';
import type { FetchContext } from './fetch-rules.types.js';
import { needsPreflight, originOf } from './fetch-rules.utils.js';
import { preflightPasses } from './request-flow.helper.js';
import type { HopResponse, HopSend } from './request-flow.types.js';
import type { StreamProxy } from './stream-proxy.service.js';
import { STREAMED_RESOURCE_TYPES, TICKET_HEADER } from './stream.constants.js';

/**
 * Which requests of a page the browser makes itself, through the proxy, so that what the server
 * sends reaches the page as it comes (an event stream, a long poll, a streamed body). Only a fetch,
 * an XHR or an event stream to a local address (this machine or the local network, over http) is
 * one: a public address stays on the buffered path in Node, where it is held to size and time.
 * The guard has decided first, as for every request; the browser then makes it with a ticket for
 * exactly that method and address, and the proxy decides every hop of its redirects again.
 */
export class PlaywrightStreams {
  constructor(
    private readonly proxy: StreamProxy,
    private readonly guard: RequestGuard,
    private readonly fetchHop: (hop: HopSend) => Promise<HopResponse>,
  ) {}

  /** Whether `request` is the proxy itself, which no page may ask for. */
  private isProxy(url: URL): boolean {
    return (
      url.port === String(this.proxy.port) &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname.toLowerCase())
    );
  }

  /**
   * Lets the browser make a request that streams, and says so (true), or leaves it to the buffered
   * path (false). A request for the proxy itself is refused here.
   */
  async tryStream(params: {
    route: Route;
    request: Request;
    reach: AddressClass;
    top: string | undefined;
    context: FetchContext;
  }): Promise<boolean> {
    const { route, request, reach, top, context } = params;

    if (!STREAMED_RESOURCE_TYPES.includes(request.resourceType())) {
      return false;
    }

    if (URL.canParse(request.url()) && this.isProxy(new URL(request.url()))) {
      await route.abort('blockedbyclient');

      return true;
    }

    const decide = (hop: { url: string; reach: AddressClass }) =>
      this.guard({ url: hop.url, kind: 'subresource', reach: hop.reach, ...(top && { top }) });
    const verdict = await decide({ url: request.url(), reach });

    if (!verdict.allowed || verdict.scope === 'public' || !verdict.url.startsWith('http:')) {
      return false;
    }

    // The library answers a preflight on its own, with everything allowed, so the server is asked
    // here, as the browser would have: what it does not allow is not sent.
    const needsAsking =
      context.cors &&
      originOf(verdict.url) !== context.documentOrigin &&
      needsPreflight({ method: request.method(), headers: request.headers() });

    if (
      needsAsking &&
      !(await preflightPasses({
        request: {
          url: verdict.url,
          method: request.method(),
          headers: request.headers(),
          body: null,
        },
        reach,
        context,
        fetchHop: this.fetchHop,
      }))
    ) {
      await route.abort('blockedbyclient');

      return true;
    }

    const ticket = this.proxy.issue({
      context,
      method: request.method(),
      url: request.url(),
      target: verdict.url,
      reach,
      scope: verdict.scope,
      owner: request.frame().page(),
      decide,
    });

    if (ticket === null) {
      return false;
    }

    // The ticket is set after the page's own headers, so a page cannot name one of its own.
    await route.continue({ headers: { ...request.headers(), [TICKET_HEADER]: ticket } });

    return true;
  }
}
