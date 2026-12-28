import { request } from 'undici';
import { narrower } from '../url-policy/ip-address.utils.js';
import { classifyHost } from '../url-policy/url-policy.utils.js';
import { MAX_REDIRECT_HOPS } from './driver.constants.js';
import { StreamRefusedError } from './driver.errors.js';
import { followingRequest, isRedirect, redirectTarget } from './redirect-follow.utils.js';
import { redirectedHeaders, withoutCookie } from './redirect-headers.utils.js';
import { FetchChain } from './fetch-chain.service.js';
import { fetchOnce } from './guarded-fetch.helper.js';
import { hopPreflightPasses } from './request-flow.helper.js';
import type { HopRequest } from './request-flow.types.js';
import type { AddressClass } from '../url-policy/url-policy.types.js';
import type { StreamedResponse, StreamProxyOptions, StreamTicket } from './stream.types.js';

/**
 * Whether `url` is where the proxy listens, however it is written: the port is the proxy's and the
 * host is on this machine (any spelling the URL parser normalised, a name of this machine, any
 * address of the loopback range) or is not one the policy can place. A request for it is never made,
 * whoever asks.
 */
function isProxyItself(params: { url: string; selfPort: number }): boolean {
  const { hostname, port } = new URL(params.url);

  if (port !== String(params.selfPort)) {
    return false;
  }

  const host = classifyHost(hostname.replace(/\.+$/u, '').toLowerCase());

  return 'refusal' in host || host.scope === 'loopback';
}

/** The header values of a response as the browser is given them, none unset. */
function definedHeaders(
  headers: Record<string, string | string[] | undefined>,
): Record<string, string | string[]> {
  return Object.fromEntries(
    Object.entries(headers).filter((entry): entry is [string, string | string[]] => {
      return entry[1] !== undefined;
    }),
  );
}

function setCookiesOf(headers: Record<string, string | string[] | undefined>): string[] {
  const value = headers['set-cookie'];

  if (value === undefined) {
    return [];
  }

  return Array.isArray(value) ? value : [value];
}

/** The first value of each header, as one string: the form the rules read. */
function singleValues(headers: Record<string, string | string[]>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [
      name,
      Array.isArray(value) ? value.join(', ') : value,
    ]),
  );
}

/** What one hop came to: the answer to give the browser, or the request a redirect leads to. */
type HopResult = { answer: StreamedResponse } | { next: HopRequest };

/**
 * Asks one address, with the dispatcher pinned for it. A redirect is read and its next request
 * made as the buffered path makes it (cookies kept, headers cut on another origin); any other
 * answer is returned with its body unread, to be streamed. The connection is freed on a redirect
 * and on a failure, and by the caller once an answer's body has ended.
 */
async function askHop(params: {
  current: HopRequest;
  hop: number;
  reach: AddressClass;
  options: StreamProxyOptions;
  chain: FetchChain;
  signal: AbortSignal;
}): Promise<HopResult> {
  const { current, options, signal, chain } = params;
  const dispatcher = await options.network.dispatcherFor({
    url: new URL(current.url),
    signal,
    reach: params.reach,
  });
  const cookies = await chain.cookiesFor({
    hop: params.hop,
    url: current.url,
    withCookies: options.withCookies,
  });

  try {
    const response = await request(current.url, {
      dispatcher,
      signal,
      method: current.method,
      headers: { ...current.headers, ...cookies },
      ...(current.body !== null && { body: current.body }),
      headersTimeout: options.limits.requestTimeoutMs,
      bodyTimeout: 0,
    });
    const { location } = response.headers;
    const hopResponse = {
      status: response.statusCode,
      location: typeof location === 'string' ? location : null,
    };

    // The browser reads this response as the original address's: a hop of another origin than
    // the document's is read only when the server allows it, a redirect hop included.
    const shown = definedHeaders(response.headers);

    if (!chain.mayRead({ url: current.url, headers: singleValues(shown) })) {
      response.body.destroy();
      throw new StreamRefusedError();
    }

    if (!isRedirect(hopResponse)) {
      return {
        answer: {
          status: response.statusCode,
          // Given to the browser as the answer of the first address: what acts on an origin is
          // left out once the chain has left it, as on the buffered path.
          headers: chain.answerHeaders(shown),
          body: response.body,
          release: () => dispatcher.destroy(),
        },
      };
    }

    response.body.destroy();

    // A redirect response is never seen by the browser, so its cookies are kept here, on the
    // terms of a send: the request had cookies and every address so far is of the document's origin.
    if (chain.mayKeepCookies({ navigation: false, url: current.url })) {
      await options.storeCookies({ url: current.url, setCookies: setCookiesOf(response.headers) });
    }

    await dispatcher.destroy();

    const target = redirectTarget({ response: hopResponse, from: current.url });
    const next =
      target === null
        ? null
        : followingRequest({ request: current, response: hopResponse, target });

    if (next === null) {
      throw new StreamRefusedError();
    }

    const moved = redirectedHeaders({
      headers: withoutCookie(next.headers),
      from: current.url,
      to: next.url,
    });

    return {
      next: {
        ...next,
        headers: chain.followedBy({ from: current.url, to: next.url, headers: moved }),
      },
    };
  } catch (caughtError) {
    await dispatcher.destroy();

    throw caughtError;
  }
}

/**
 * Asks for the address of a ticket and follows what answers, hop by hop, as the buffered path
 * does: every address, the first and each redirect, is put to the guard and reached only as far as
 * the request may reach (the narrowest address passed so far), a redirect is followed here and
 * never handed to the browser, and the hop count and the cookies are the same. The body of the
 * final answer is not read: it is returned to be streamed. Throws a `StreamRefusedError` when an
 * address is refused or a redirect cannot be followed.
 */
export async function fetchStreamed(params: {
  ticket: StreamTicket;
  headers: Readonly<Record<string, string>>;
  body: Buffer | null;
  options: StreamProxyOptions;
  selfPort: number;
  signal: AbortSignal;
}): Promise<StreamedResponse> {
  const { ticket } = params;
  let current: HopRequest = {
    url: ticket.target,
    method: ticket.method,
    headers: params.headers,
    body: params.body,
  };
  let { reach, scope } = ticket;
  const chain = new FetchChain({
    context: ticket.context,
    request: { url: ticket.url, method: ticket.method, headers: params.headers },
  });

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    if (hop > 0) {
      const verdict = await ticket.decide({ url: current.url, reach });

      if (!verdict.allowed) {
        throw new StreamRefusedError();
      }

      current = { ...current, url: verdict.url };
      scope = verdict.scope;
    }

    if (isProxyItself({ url: current.url, selfPort: params.selfPort })) {
      throw new StreamRefusedError();
    }

    // The first address was asked about by the route; a redirect hop is asked about here.
    if (
      hop > 0 &&
      !(await hopPreflightPasses({
        chain,
        request: current,
        reach,
        fetchHop: (send) =>
          fetchOnce({
            request: send,
            network: params.options.network,
            maxBytes: params.options.limits.maxResponseBytes,
            timeoutMs: params.options.limits.requestTimeoutMs,
            signal: params.signal,
          }),
      }))
    ) {
      throw new StreamRefusedError();
    }

    const result = await askHop({
      current,
      hop,
      reach,
      options: params.options,
      chain,
      signal: params.signal,
    });

    if ('answer' in result) {
      return result.answer;
    }

    // The next hop reaches no further than the chain so far, as in the buffered path.
    reach = narrower({ first: reach, second: scope });
    current = result.next;
  }

  throw new StreamRefusedError();
}
