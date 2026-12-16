import {
  request as httpRequest,
  type ClientRequest,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { pipeline } from 'node:stream';
import {
  BodyIdleError,
  BodyTooLargeError,
  TokenInResponseError,
} from '../errors/gateway.errors.js';
import { acknowledgeExpect } from '../http-headers/expect-continue.helper.js';
import { sendFixed } from '../refusal/refusal.helper.js';
import type { FixedAnswerName } from '../refusal/refusal.types.js';
import type { MatchedRoute } from '../route-access/route-access.types.js';
import { BodyLimiter } from './body-limiter.service.js';
import type { BackendTarget } from './backend-target.service.js';
import { PROXY_LIMITS } from './proxy.constants.js';
import type { ProxyLimits } from './proxy.types.js';
import {
  answerFor,
  backendHeaderValues,
  downstreamHeaders,
  readBodyFraming,
  upstreamHeaders,
} from './proxy-headers.utils.js';

/**
 * Ends the exchange with a fixed answer, or by destroying the response when its headers have
 * gone out already, and drops the request to the backend. Safe to call more than once: only the
 * first call has anything left to do. Nothing of the failure (its error, address or text) is
 * kept.
 */
function failExchange(params: {
  response: ServerResponse;
  upstream: ClientRequest;
  answer: FixedAnswerName;
}): void {
  const { response, upstream, answer } = params;

  upstream.destroy();

  if (response.writableEnded || response.destroyed) return;

  if (response.headersSent) {
    response.destroy();

    return;
  }

  // Headers of the backend's answer may be set but not sent yet (the proxy sends them with the
  // first body byte); none of them belongs on the fixed answer.
  for (const name of response.getHeaderNames()) response.removeHeader(name);

  sendFixed({ response, answer });
}

/**
 * Starts the two clocks of a request to the backend: it has to accept the connection soon, and
 * to start its answer within the route's allowance. Returns what stops them; they also stop when
 * the response closes, so no timer outlives the exchange.
 */
function startUpstreamClocks(params: {
  response: ServerResponse;
  upstream: ClientRequest;
  limits: ProxyLimits;
}): { stopResponseClock: () => void } {
  const { response, upstream, limits } = params;
  const connectClock = setTimeout(() => {
    failExchange({ response, upstream, answer: 'backend_unavailable' });
  }, limits.connectMs).unref();
  const responseClock = setTimeout(() => {
    failExchange({ response, upstream, answer: 'backend_timeout' });
  }, limits.responseMs).unref();
  const stopAll = () => {
    clearTimeout(connectClock);
    clearTimeout(responseClock);
  };

  upstream.once('socket', (socket) => {
    if (socket.connecting) socket.once('connect', () => clearTimeout(connectClock));
    else clearTimeout(connectClock);
  });
  response.once('close', stopAll);

  return { stopResponseClock: stopAll };
}

/** Sends the request body on to the backend as it arrives, counted and with an idle limit. */
function pipeBodyOn(params: {
  request: IncomingMessage;
  response: ServerResponse;
  upstream: ClientRequest;
  maxBytes: number;
  idleMs: number;
}): void {
  const { request, response, upstream, maxBytes, idleMs } = params;
  const limiter = new BodyLimiter({
    maxBytes,
    idleMs,
    sourceIsReady: () => !request.isPaused(),
  });

  // The browser's request is piped by hand and is not part of the pipeline below: a failing
  // pipeline destroys every stream in it, and destroying the request destroys its socket, which
  // would leave no way to send the fixed answer.
  request.pipe(limiter);
  request.once('error', () => limiter.destroy());
  request.once('close', () => {
    if (!request.complete) limiter.destroy();
  });

  pipeline(limiter, upstream, (error) => {
    const refusal = refusalFor(error);

    if (refusal === undefined) {
      // The browser went away mid-body, or the backend closed first: nobody is left to answer.
      if (error) upstream.destroy();

      return;
    }

    failExchange({ response, upstream, answer: refusal });
    request.unpipe(limiter);
    request.resume();
  });
}

/** The fixed answer for a body that broke its limits, or undefined for any other failure. */
function refusalFor(error: Error | null | undefined): FixedAnswerName | undefined {
  if (error instanceof BodyTooLargeError) return 'payload_too_large';

  if (error instanceof BodyIdleError) return 'request_timeout';

  return undefined;
}

/**
 * Passes the backend's body on through the token scanner. The scanner and the browser's response
 * are piped by hand, not by `pipeline`: a failing pipeline destroys the response, and with it the
 * socket, which would leave no way to answer with the fixed 502 when the body carries the token.
 */
function passBodyOn(params: {
  upstreamResponse: IncomingMessage;
  response: ServerResponse;
  upstream: ClientRequest;
  target: BackendTarget;
}): void {
  const { upstreamResponse, response, upstream, target } = params;
  const scanner = target.scanResponseBody();

  scanner.pipe(response);
  pipeline(upstreamResponse, scanner, (error) => {
    if (error instanceof TokenInResponseError) {
      scanner.unpipe(response);
      failExchange({ response, upstream, answer: 'backend_unavailable' });
    } else if (error) {
      // The backend stopped (before its first body byte: nothing was sent yet, so the fixed 502;
      // later: the response is destroyed), or the browser left and there is nobody to tell.
      failExchange({ response, upstream, answer: 'backend_unavailable' });
    }
  });
}

/**
 * Passes the backend's answer on: status and the few headers that describe the body, then the body
 * as a stream. Neither the headers nor the body may carry the token: a value of a backend header
 * that does is refused here (the gateway's own headers are not scanned, since the backend did not
 * write them), and a body is scanned as it streams (`passBodyOn`). The headers are set but sent
 * only with the first body byte (or the end), so a token in a small body can still get the fixed
 * 502; an event stream's headers are sent at once, so its first event is not held back, and a
 * token in one of its events can only cut the stream.
 */
function passAnswerOn(params: {
  matched: MatchedRoute;
  upstreamResponse: IncomingMessage;
  response: ServerResponse;
  upstream: ClientRequest;
  target: BackendTarget;
}): void {
  const { matched, upstreamResponse, response, upstream, target } = params;
  const status = upstreamResponse.statusCode ?? 0;
  const headers = downstreamHeaders({ route: matched.route, upstream: upstreamResponse.headers });
  const replacement = answerFor({ status });
  const leaksToken = backendHeaderValues({
    route: matched.route,
    upstream: upstreamResponse.headers,
  }).some((value) => target.appearsIn(value));

  if (replacement !== undefined || leaksToken) {
    upstreamResponse.destroy();
    failExchange({ response, upstream, answer: replacement ?? 'backend_unavailable' });

    return;
  }

  response.statusCode = status;

  for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);

  if (matched.route.isStream) response.flushHeaders();

  passBodyOn({ upstreamResponse, response, upstream, target });
}

/**
 * Forwards one checked request of a forwarded route to the backend and streams its answer back,
 * with nothing buffered. The request to the backend is built from nothing (`upstreamHeaders`),
 * carries the token only when the route needs it, goes to the path rebuilt by the matcher, and
 * the answer is passed through `downstreamHeaders`. A browser that leaves, or a backend that
 * stops, ends the other side at once. Every failure is a fixed answer.
 */
export function forwardRequest(params: {
  request: IncomingMessage;
  response: ServerResponse;
  target: BackendTarget;
  matched: MatchedRoute;
  limits?: ProxyLimits;
}): void {
  const { request, response, target, matched, limits = PROXY_LIMITS } = params;
  const { route } = matched;
  const framing = readBodyFraming({ route, rawHeaders: request.rawHeaders });

  if (framing.kind !== 'ok') {
    sendFixed({
      response,
      answer: framing.kind === 'too_large' ? 'payload_too_large' : 'forbidden',
    });

    return;
  }

  acknowledgeExpect({ request, response });

  const headers = upstreamHeaders({
    rawHeaders: request.rawHeaders,
    framing,
    hostHeader: target.hostHeader,
  });
  const upstream = httpRequest({
    host: target.host,
    port: target.port,
    method: route.method,
    path: matched.upstreamTarget,
    headers: route.needsToken ? target.withAuthorization({ headers }) : headers,
    agent: false,
    setHost: false,
  });
  const { stopResponseClock } = startUpstreamClocks({ response, upstream, limits });

  upstream.once('response', (upstreamResponse) => {
    stopResponseClock();
    passAnswerOn({ matched, upstreamResponse, response, upstream, target });
  });
  // `on`, not `once`: destroying the request can raise a second error, and an error with no
  // listener would take the process down.
  upstream.on('error', () => {
    failExchange({ response, upstream, answer: 'backend_unavailable' });
  });
  response.once('close', () => {
    if (!response.writableFinished) upstream.destroy();
  });
  request.once('close', () => {
    if (!request.complete) upstream.destroy();
  });

  if (framing.hasBody) {
    pipeBodyOn({
      request,
      response,
      upstream,
      maxBytes: route.maxBodyBytes,
      idleMs: limits.bodyIdleMs,
    });
  } else {
    upstream.end();
  }
}
