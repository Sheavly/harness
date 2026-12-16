import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { headerValues } from '../http-headers/header-values.utils.js';
import { REDIRECT_STATUS_RANGE, UNTRUSTED_STATUSES } from '../proxy/proxy.constants.js';
import { sendFixed } from '../refusal/refusal.helper.js';
import type { CheckedRequest } from '../request-checks/request-checks.types.js';
import { securityHeaders } from '../security-headers/security-headers.utils.js';
import { devAllowEntry } from './dev-allow-list.utils.js';
import {
  DEV_REQUEST_HEADERS,
  DEV_RESPONSE_HEADERS,
  DEV_RESPONSE_TIMEOUT_MS,
  MAX_DEV_HEADER_LENGTH,
  PRINTABLE_VALUE,
} from './dev-server.constants.js';
import type { DevServerTarget } from './dev-server.types.js';

/** A page request has no body; one that says it has is not forwarded. */
function declaresBody(rawHeaders: readonly string[]): boolean {
  const lengths = headerValues({ rawHeaders, name: 'content-length' });
  const encodings = headerValues({ rawHeaders, name: 'transfer-encoding' });

  return encodings.length > 0 || lengths.some((length) => length !== '0');
}

/** The headers the dev server gets: its own Host, no compression, and the few it reads. */
function upstreamHeaders(params: {
  rawHeaders: readonly string[];
  target: DevServerTarget;
}): Record<string, string> {
  const { rawHeaders, target } = params;
  const headers: Record<string, string> = {
    host: target.hostHeader,
    'accept-encoding': 'identity',
  };

  for (const name of DEV_REQUEST_HEADERS) {
    const values = headerValues({ rawHeaders, name });
    const [value] = values;

    if (
      values.length === 1 &&
      value !== undefined &&
      value.length <= MAX_DEV_HEADER_LENGTH &&
      PRINTABLE_VALUE.test(value)
    ) {
      headers[name] = value;
    }
  }

  return headers;
}

/** Whether the dev server's status is one that is never passed on. */
function isRefusedStatus(status: number): boolean {
  const [first, last] = REDIRECT_STATUS_RANGE;

  return (status >= first && status <= last) || UNTRUSTED_STATUSES.includes(status);
}

/** The headers the browser gets: the dev policy and the fixed headers, then the few passed on. */
function downstreamHeaders(answer: IncomingMessage): Record<string, string> {
  const headers = securityHeaders({ devServer: true });

  for (const name of DEV_RESPONSE_HEADERS) {
    const value = answer.headers[name];

    if (typeof value === 'string' && PRINTABLE_VALUE.test(value)) headers[name] = value;
  }

  return headers;
}

/** Ends the exchange after a failure: the fixed 502 if no header went out, else the connection. */
function failExchange(response: ServerResponse): void {
  if (response.destroyed || response.writableEnded) return;

  if (response.headersSent) response.destroy();
  else sendFixed({ response, answer: 'backend_unavailable' });
}

/**
 * Forwards a page request (GET or HEAD, already checked) to the dev server and streams the answer
 * back, but only when its path and query are on the allow-list: anything else is the fixed 404 and
 * the dev server is not asked. The dev server sees only its own Host and the few headers it reads,
 * never a cookie, an Origin or a token; the browser gets the dev policy, the fixed headers and the
 * type and length of the answer. A redirect, or an answer the backend trust rules refuse, is the
 * fixed 502, so a Location never reaches the browser. A browser that leaves ends the request to
 * the dev server.
 */
export function forwardDevPage(params: {
  request: IncomingMessage;
  response: ServerResponse;
  target: DevServerTarget;
  checked: CheckedRequest;
}): void {
  const { request, response, target, checked } = params;

  const entry = devAllowEntry({
    path: checked.path,
    query: checked.query,
    viteEnvPath: target.viteEnvPath,
  });

  if (entry === undefined) {
    sendFixed({ response, answer: 'not_found' });

    return;
  }

  if (declaresBody(request.rawHeaders)) {
    sendFixed({ response, answer: 'forbidden' });

    return;
  }

  const upstream = httpRequest(
    {
      host: target.host,
      port: target.port,
      method: request.method ?? 'GET',
      path: checked.path + checked.query,
      headers: upstreamHeaders({ rawHeaders: request.rawHeaders, target }),
      setHost: false,
      agent: false,
    },
    (answer) => {
      if (isRefusedStatus(answer.statusCode ?? 0)) {
        answer.resume();
        failExchange(response);

        return;
      }

      response.writeHead(answer.statusCode ?? 502, downstreamHeaders(answer));
      answer.on('error', () => response.destroy());
      response.on('close', () => answer.destroy());
      answer.pipe(response);
    },
  );

  upstream.setTimeout(DEV_RESPONSE_TIMEOUT_MS, () => upstream.destroy());
  upstream.on('error', () => failExchange(response));
  response.on('close', () => upstream.destroy());
  upstream.end();
}
