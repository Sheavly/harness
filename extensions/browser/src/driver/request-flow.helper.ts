import { narrower } from '../url-policy/ip-address.utils.js';
import type { AddressClass } from '../url-policy/url-policy.types.js';
import type { RequestKind } from './browser-driver.types.js';
import { FetchChain } from './fetch-chain.service.js';
import type { FetchContext } from './fetch-rules.types.js';
import { needsPreflight, pageSetHeaders, preflightAllows } from './fetch-rules.utils.js';
import { followingRequest, isRedirect, redirectTarget } from './redirect-follow.utils.js';
import { redirectedHeaders, withoutCookie } from './redirect-headers.utils.js';
import type { FlowOutcome, HopRequest, HopResponse, ServeParams } from './request-flow.types.js';

/** What the guard is told a request is: the page, a frame of it, or something the page loads. */
function kindOf(params: { navigation: boolean; subframe: boolean }): RequestKind {
  if (!params.navigation) {
    return 'subresource';
  }

  return params.subframe ? 'frame' : 'navigation';
}

/** Whether the server lets the request be sent: asks it, with the preflight of the Fetch standard. */
export async function preflightPasses(params: {
  request: HopRequest;
  reach: AddressClass;
  context: FetchContext;
  fetchHop: ServeParams['fetchHop'];
}): Promise<boolean> {
  const { request, context } = params;
  const names = pageSetHeaders(request.headers);
  const answer = await params.fetchHop({
    url: request.url,
    method: 'OPTIONS',
    body: null,
    reach: params.reach,
    headers: {
      accept: '*/*',
      origin: context.documentOrigin,
      'access-control-request-method': request.method,
      ...(names.length > 0 && { 'access-control-request-headers': names.join(',') }),
    },
  });

  return preflightAllows({
    status: answer.status,
    headers: answer.headers,
    origin: context.documentOrigin,
    credentialed: context.cookie !== undefined,
    method: request.method,
    names,
  });
}

/**
 * Whether a request of a chain may be sent: one that goes to another origin than its document's, in
 * CORS mode, and needs a preflight (a method that is not simple, a header the page set, a content
 * type that is not simple) is sent only after the server has allowed it. This is asked of every
 * hop of a redirect and not only of the first: a request that began on the document's own origin
 * and was redirected to another is preflighted for the new address, as the browser does (for what
 * the page asked, though the hop that follows is plainer), and its `Origin` is the chain's (`null`
 * once it was tainted).
 */
export async function hopPreflightPasses(params: {
  chain: FetchChain;
  request: HopRequest;
  reach: AddressClass;
  fetchHop: ServeParams['fetchHop'];
}): Promise<boolean> {
  const { chain } = params;
  // What is asked is what the page asked for: the method it used and the headers it set, and not
  // what a redirect left of them (a request turned into a GET, its headers dropped on another origin).
  const request = {
    ...params.request,
    method: chain.start.method,
    headers: { ...chain.start.headers, ...params.request.headers },
  };

  if (!chain.isCrossOrigin(request.url) || !needsPreflight(request)) {
    return true;
  }

  return preflightPasses({
    request,
    reach: params.reach,
    context: { ...chain.context, documentOrigin: chain.origin },
    fetchHop: params.fetchHop,
  });
}

/** One request of a chain, sent: asks first when the server must allow it, and says nothing for a refusal. */
async function sendHop(params: {
  chain: FetchChain;
  hop: number;
  sent: HopRequest;
  reach: AddressClass;
  serve: ServeParams;
}): Promise<HopResponse | null> {
  const { chain, hop, sent, reach, serve } = params;
  const { fetchHop } = serve;

  if (!(await hopPreflightPasses({ chain, request: sent, reach, fetchHop }))) {
    return null;
  }

  const cookies = await chain.cookiesFor({ hop, url: sent.url, withCookies: serve.withCookies });
  const response = await fetchHop({
    ...sent,
    reach,
    headers: hop === 0 ? sent.headers : { ...withoutCookie(sent.headers), ...cookies },
  });

  return chain.mayRead({ url: sent.url, headers: response.headers }) ? response : null;
}

/** What follows a redirect response: where the chain goes next, or the end of it. */
type Next = FlowOutcome | { kind: 'next'; request: HopRequest; reach: AddressClass };

/** Follows a redirect: keeps its cookies where the browser would, and makes the next request. */
async function followRedirect(params: {
  chain: FetchChain;
  serve: ServeParams;
  sent: HopRequest;
  response: HopResponse;
  scope: AddressClass;
  reach: AddressClass;
}): Promise<Next> {
  const { chain, serve, sent, response } = params;

  if (chain.mayKeepCookies({ navigation: serve.navigation, url: sent.url })) {
    await serve.storeCookies({ url: sent.url, setCookies: response.setCookies });
  }

  const target = redirectTarget({ response, from: sent.url });

  if (target === null) {
    return { kind: 'refused' };
  }

  // The next hop reaches no further than this one's address does: a chain that went through a
  // public address never comes back to the local network or to this machine, nor one that went
  // through the local network back to this machine.
  const reach = narrower({ first: params.reach, second: params.scope });

  if (serve.navigation) {
    return { kind: 'redirect', to: target, reach };
  }

  const next = followingRequest({ request: sent, response, target });

  if (next === null) {
    return { kind: 'refused' };
  }

  const moved = redirectedHeaders({ headers: next.headers, from: sent.url, to: next.url });

  return {
    kind: 'next',
    reach,
    request: {
      ...next,
      headers: chain.followedBy({ from: sent.url, to: next.url, headers: moved }),
    },
  };
}

/**
 * Serves one request of the browser. Every address it goes to, the first and each redirect hop, is
 * put to the guard first (a refusal sends nothing); a navigation's redirect is handed back rather
 * than followed, since the page it ends on must be loaded under its own address. The hop count is
 * bounded. A request that fails on the network throws: the caller refuses it.
 *
 * The browser does not check a response it is handed, so the rules of the Fetch standard are
 * held to here, through a `FetchChain`: a request in CORS mode that goes to another origin than its
 * document's is sent only when the server allows it (a preflight for what needs one), and its
 * response, a redirect included, is read only when the server names the origin; the cookies of the
 * first request are the browser's own, and a later hop gets and keeps cookies only where the
 * browser would.
 */
export async function serveRequest(params: ServeParams): Promise<FlowOutcome> {
  const chain = new FetchChain({ context: params.context, request: params.request });
  let current = params.request;
  let { reach } = params;

  for (let hop = 0; hop <= params.maxHops; hop += 1) {
    const verdict = await params.guard({
      url: current.url,
      kind: kindOf({ navigation: params.navigation, subframe: params.subframe ?? false }),
      reach,
      ...(params.top !== undefined && { top: params.top }),
    });

    if (!verdict.allowed) {
      return { kind: 'refused' };
    }

    const sent = { ...current, url: verdict.url };
    const response = await sendHop({ chain, hop, sent, reach, serve: params });

    if (response === null) {
      return { kind: 'refused' };
    }

    if (!isRedirect(response)) {
      return { kind: 'response', response: chain.answer(response) };
    }

    const next = await followRedirect({
      chain,
      serve: params,
      sent,
      response,
      scope: verdict.scope,
      reach,
    });

    if (next.kind !== 'next') {
      return next;
    }

    current = next.request;
    ({ reach } = next);
  }

  return { kind: 'refused' };
}
