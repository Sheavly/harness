import type { IncomingHttpHeaders } from 'node:http';
import { isJsonContentType } from '../http-headers/content-type.utils.js';
import { headerValues } from '../http-headers/header-values.utils.js';
import { JSON_MEDIA_TYPE } from '../http-headers/http-headers.constants.js';
import type { FixedAnswerName } from '../refusal/refusal.types.js';
import type { ForwardedRoute } from '../route-access/route-access.types.js';
import { securityHeaders } from '../security-headers/security-headers.utils.js';
import { downloadDisposition } from './download-disposition.utils.js';
import {
  DIGITS_ONLY,
  DOWNLOAD_POLICY,
  MAX_FORWARDED_HEADER_LENGTH,
  PASSED_RESPONSE_HEADERS,
  PRINTABLE_HEADER_VALUE,
  REDIRECT_STATUS_RANGE,
  UNTRUSTED_STATUSES,
} from './proxy.constants.js';
import type { BodyFraming } from './proxy.types.js';

function isPlainValue(value: string): boolean {
  return value.length <= MAX_FORWARDED_HEADER_LENGTH && PRINTABLE_HEADER_VALUE.test(value);
}

function noBody(): BodyFraming {
  return { kind: 'ok', hasBody: false, contentType: undefined, contentLength: undefined };
}

/** What the request says about its length: a digit string, `chunked`, or nothing. */
function lengthOf(params: {
  rawHeaders: readonly string[];
}): { contentLength: string | undefined; chunked: boolean } | undefined {
  const lengths = headerValues({ rawHeaders: params.rawHeaders, name: 'content-length' });
  const encodings = headerValues({ rawHeaders: params.rawHeaders, name: 'transfer-encoding' });
  const [contentLength] = lengths;
  const [encoding] = encodings;

  if (lengths.length > 1 || encodings.length > 1) return undefined;

  if (contentLength !== undefined && !DIGITS_ONLY.test(contentLength)) return undefined;

  if (encoding !== undefined && encoding.toLowerCase() !== 'chunked') return undefined;

  return { contentLength, chunked: encoding !== undefined };
}

/**
 * Judges a request's body headers against its route: a route with no body takes none, a JSON
 * route takes only JSON, a raw route takes a plain content type, a declared length over the
 * route's limit is too large, and any header that is repeated, malformed or contradictory is
 * refused. The counted limit while the body streams is the body limiter's.
 */
export function readBodyFraming(params: {
  route: ForwardedRoute;
  rawHeaders: readonly string[];
}): BodyFraming {
  const { route, rawHeaders } = params;
  const length = lengthOf({ rawHeaders });
  const types = headerValues({ rawHeaders, name: 'content-type' });
  const [contentType] = types;

  if (length === undefined || types.length > 1) return { kind: 'refuse' };

  const declared = length.contentLength === undefined ? 0 : Number(length.contentLength);
  const hasBody = length.chunked || declared > 0;

  if (route.bodyKind === 'none') return hasBody ? { kind: 'refuse' } : noBody();

  if (declared > route.maxBodyBytes) return { kind: 'too_large' };

  if (!hasBody) return noBody();

  if (contentType !== undefined && !isPlainValue(contentType)) return { kind: 'refuse' };

  if (route.bodyKind === 'json' && !isJsonContentType({ contentType: contentType ?? '' })) {
    return { kind: 'refuse' };
  }

  return {
    kind: 'ok',
    hasBody,
    contentType: route.bodyKind === 'json' ? JSON_MEDIA_TYPE : contentType,
    contentLength: length.contentLength,
  };
}

/**
 * The headers of the request to the backend, built from nothing: its own Host, no content
 * encoding, an `Accept` when the browser sent one plain value, and the body's type and length. No
 * header of the browser's is copied but those: its Authorization, Cookie, Origin, Referer,
 * Sec-Fetch-*, forwarding headers and hop-by-hop headers never leave the gateway. The token is
 * added by the caller, from the backend target.
 */
export function upstreamHeaders(params: {
  rawHeaders: readonly string[];
  framing: Extract<BodyFraming, { kind: 'ok' }>;
  hostHeader: string;
}): Record<string, string> {
  const { rawHeaders, framing, hostHeader } = params;
  const accepts = headerValues({ rawHeaders, name: 'accept' });
  const [accept] = accepts;

  return {
    host: hostHeader,
    'accept-encoding': 'identity',
    ...(accepts.length === 1 && accept !== undefined && isPlainValue(accept) && { accept }),
    ...(framing.contentType !== undefined && { 'content-type': framing.contentType }),
    ...(framing.contentLength !== undefined && { 'content-length': framing.contentLength }),
  };
}

/**
 * The headers of the answer to the browser: the gateway's security headers (its own policy and
 * `nosniff` among them), then only the few of the backend's that describe the body. A
 * `Set-Cookie`, `Location`, `WWW-Authenticate`, `Server`, CORS, Content-Security-Policy or
 * Content-Disposition header of the backend is not among them, so none reaches the browser. A
 * stored file is always a sandboxed attachment, whatever type or disposition the backend gave it.
 */
export function downstreamHeaders(params: {
  route: ForwardedRoute;
  upstream: IncomingHttpHeaders;
}): Record<string, string> {
  const { route, upstream } = params;
  const headers = securityHeaders();

  for (const name of PASSED_RESPONSE_HEADERS) {
    const value = upstream[name];

    if (typeof value === 'string') headers[name] = value;
  }

  // The live frames are a stranger's bytes like a file: the same inert policy, and no disposition
  // since they are a stream and not a file.
  if (route.isFrames) headers['content-security-policy'] = DOWNLOAD_POLICY;

  if (route.isDownload) {
    headers['content-security-policy'] = DOWNLOAD_POLICY;
    headers['content-disposition'] = downloadDisposition({
      backendValue: upstream['content-disposition'],
    });
  }

  return headers;
}

/**
 * The values of the backend's own headers that `downstreamHeaders` passes on or builds from: what
 * the backend wrote, and so the only headers the token could be in by way of an echo. The
 * gateway's own security headers are not among them: the backend did not write them, and a short
 * token can be a substring of one (`ac` is inside `cache-control`) without having leaked.
 */
export function backendHeaderValues(params: {
  route: ForwardedRoute;
  upstream: IncomingHttpHeaders;
}): string[] {
  const { route, upstream } = params;
  const names = route.isDownload
    ? [...PASSED_RESPONSE_HEADERS, 'content-disposition']
    : PASSED_RESPONSE_HEADERS;

  return names.flatMap((name) => {
    const value = upstream[name];

    return typeof value === 'string' ? [value] : [];
  });
}

/**
 * What to do with the backend's status: pass it on, or answer with a fixed answer instead. A
 * redirect is never passed or followed, and a 401 or 407 means the token is stale or the backend
 * is not what was verified: both become the fixed 502, so neither status nor body of those
 * reaches the browser.
 */
export function answerFor(params: { status: number }): FixedAnswerName | undefined {
  const { status } = params;
  const [first, last] = REDIRECT_STATUS_RANGE;

  if ((status >= first && status <= last) || UNTRUSTED_STATUSES.includes(status)) {
    return 'backend_unavailable';
  }

  return undefined;
}
