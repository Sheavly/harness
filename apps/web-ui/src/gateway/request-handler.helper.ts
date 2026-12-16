import type { IncomingMessage, ServerResponse } from 'node:http';
import { acknowledgeExpect } from '../http-headers/expect-continue.helper.js';
import { forwardRequest } from '../proxy/proxy.helper.js';
import { sendFixed } from '../refusal/refusal.helper.js';
import type { CheckedRequest } from '../request-checks/request-checks.types.js';
import { checkRequest } from '../request-checks/request-checks.utils.js';
import { matchRoute } from '../route-access/route-access.utils.js';
import { handleLogin, handleLogout } from '../session/exchange.routes.js';
import { readSessionKey } from '../session/session-cookie.utils.js';
import type { SessionStore } from '../session/session.service.js';
import { handlePage } from '../static-files/static.routes.js';
import type { HandlerParts } from './gateway.types.js';

/** The session key of a request that carries a live session, or undefined. */
function liveSessionKey(params: {
  request: IncomingMessage;
  store: SessionStore;
}): string | undefined {
  const sessionKey = readSessionKey({ rawHeaders: params.request.rawHeaders });

  if (sessionKey === undefined) return undefined;

  return params.store.authenticate({ sessionKey }) ? sessionKey : undefined;
}

/** Ends one request after a failure nothing expected: a fixed 500 if it can still be sent. */
function failRequest(params: { response: ServerResponse; parts: HandlerParts; error: unknown }) {
  const { response, parts, error } = params;

  parts.onUnexpectedError(error);

  if (response.writableEnded || response.destroyed) return;

  if (response.headersSent) response.destroy();
  else sendFixed({ response, answer: 'internal' });
}

function routeApi(params: {
  request: IncomingMessage;
  response: ServerResponse;
  checked: CheckedRequest;
  sessionKey: string;
  parts: HandlerParts;
}): void {
  const { request, response, checked, sessionKey, parts } = params;
  const matched = matchRoute({
    method: request.method ?? '',
    path: checked.path,
    query: checked.query,
  });

  if (matched === undefined) {
    sendFixed({ response, answer: 'not_found' });

    return;
  }

  if (matched.route.isStream) parts.streams.add({ sessionKey, response });

  forwardRequest({
    request,
    response,
    target: parts.target,
    matched,
    ...(parts.limits !== undefined && { limits: parts.limits }),
  });
}

/** The classes that need no session: the page, and the exchange that makes one. */
function routeWithoutSession(params: {
  request: IncomingMessage;
  response: ServerResponse;
  checked: CheckedRequest;
  parts: HandlerParts;
}): void {
  const { request, response, checked, parts } = params;

  if (checked.routeClass === 'login') {
    acknowledgeExpect({ request, response });
    handleLogin({ request, response, store: parts.store }).catch((caughtError: unknown) => {
      failRequest({ response, parts, error: caughtError });
    });

    return;
  }

  handlePage({ response, manifest: parts.manifest, path: checked.path });
}

/** Sends a checked request to the module of its class, with the session it needs. */
function route(params: {
  request: IncomingMessage;
  response: ServerResponse;
  checked: CheckedRequest;
  parts: HandlerParts;
}): void {
  const { request, response, checked, parts } = params;
  const { store, streams } = parts;

  if (!checked.sessionRequired) {
    routeWithoutSession(params);

    return;
  }

  const sessionKey = liveSessionKey({ request, store });

  if (sessionKey === undefined) {
    sendFixed({ response, answer: 'forbidden' });

    return;
  }

  if (checked.routeClass === 'logout') {
    streams.endAllFor({ sessionKey });
    handleLogout({ response, store, sessionKey });

    return;
  }

  routeApi({ request, response, checked, sessionKey, parts });
}

/**
 * The gateway's pipeline, in this order and no other: the request checks (target, Host, method,
 * Sec-Fetch-Site, Origin), then the session for every class that needs one, then the route of the
 * class. Nothing reaches a route, the file list or the backend before the first two have said
 * yes, and every refusal is the same fixed answer. A failure no check expected ends that one
 * request with a fixed 500 and is reported to `onUnexpectedError`; the gateway keeps running.
 */
export function createRequestHandler(
  parts: HandlerParts,
): (request: IncomingMessage, response: ServerResponse) => void {
  return (request, response) => {
    try {
      const check = checkRequest({
        method: request.method ?? '',
        url: request.url ?? '',
        rawHeaders: request.rawHeaders,
        port: parts.port(),
      });

      if (!check.allowed) {
        sendFixed({ response, answer: 'forbidden' });

        return;
      }

      route({ request, response, checked: check.request, parts });
    } catch (caughtError) {
      // The one place a failure of a request is caught: it ends that request and nothing else.
      failRequest({ response, parts, error: caughtError });
    }
  };
}
