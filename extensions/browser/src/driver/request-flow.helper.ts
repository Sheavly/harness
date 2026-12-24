import { narrower } from '../url-policy/ip-address.utils.js';
import type { RequestKind } from './browser-driver.types.js';
import { REDIRECT_STATUSES } from './driver.constants.js';
import { redirectedHeaders, withoutCookie } from './redirect-headers.utils.js';
import type { FlowOutcome, HopRequest, HopResponse, ServeParams } from './request-flow.types.js';

/** What the guard is told a request is: the page, a frame of it, or something the page loads. */
function kindOf(params: { navigation: boolean; subframe: boolean }): RequestKind {
  if (!params.navigation) {
    return 'subresource';
  }

  return params.subframe ? 'frame' : 'navigation';
}

function isRedirect(response: HopResponse): boolean {
  return REDIRECT_STATUSES.includes(response.status);
}

/** Where a redirect points, resolved against the address that sent it, or null when it points nowhere. */
function redirectTarget(params: { response: HopResponse; from: string }): string | null {
  const { response, from } = params;

  if (!response.location || !URL.canParse(response.location, from)) {
    return null;
  }

  return new URL(response.location, from).href;
}

/**
 * The request a redirect leads to, as a browser would send it: 301, 302 and 303 turn a request
 * with a body into a GET; 307 and 308 keep the method and body, which is refused here (null)
 * unless the body is empty, so no form is sent twice to somewhere the user never saw.
 */
function followingRequest(params: {
  request: HopRequest;
  response: HopResponse;
  target: string;
}): HopRequest | null {
  const { request, response, target } = params;
  const plain = ['GET', 'HEAD'].includes(request.method);

  if (plain) {
    return { ...request, url: target };
  }

  if (response.status === 307 || response.status === 308) {
    return null;
  }

  return { ...request, url: target, method: 'GET', body: null };
}

/**
 * Serves one request of the browser. Every address it goes to, the first and each redirect hop, is
 * put to the guard first (a refusal sends nothing); a navigation's redirect is handed back rather
 * than followed, since the page it ends on must be loaded under its own address. The hop count is
 * bounded. A request that fails on the network throws: the caller refuses it.
 */
export async function serveRequest(params: ServeParams): Promise<FlowOutcome> {
  const { navigation, guard, fetchHop, maxHops, withCookies } = params;
  let current = params.request;
  let { reach } = params;

  for (let hop = 0; hop <= maxHops; hop += 1) {
    const verdict = await guard({
      url: current.url,
      kind: kindOf({ navigation, subframe: params.subframe ?? false }),
      reach,
      ...(params.top !== undefined && { top: params.top }),
    });

    if (!verdict.allowed) {
      return { kind: 'refused' };
    }

    const sent = { ...current, url: verdict.url };
    const cookies = await withCookies(verdict.url);
    const response = await fetchHop({
      ...sent,
      reach,
      headers: { ...withoutCookie(sent.headers), ...cookies },
    });

    if (!isRedirect(response)) {
      return { kind: 'response', response };
    }

    await params.storeCookies({ url: verdict.url, setCookies: response.setCookies });

    const target = redirectTarget({ response, from: verdict.url });

    if (target === null) {
      return { kind: 'refused' };
    }

    // The next hop reaches no further than this one's address does: a chain that went through a
    // public address never comes back to the local network or to this machine, nor one that went
    // through the local network back to this machine.
    reach = narrower({ first: reach, second: verdict.scope });

    if (navigation) {
      return { kind: 'redirect', to: target, reach };
    }

    const next = followingRequest({ request: sent, response, target });

    if (next === null) {
      return { kind: 'refused' };
    }

    current = {
      ...next,
      headers: redirectedHeaders({ headers: next.headers, from: verdict.url, to: next.url }),
    };
  }

  return { kind: 'refused' };
}
