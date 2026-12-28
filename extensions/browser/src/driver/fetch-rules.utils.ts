import {
  BROWSER_SET_HEADERS,
  BROWSER_SET_HEADER_PREFIXES,
  CORS_SAFELISTED_CONTENT_TYPES,
  CORS_SAFELISTED_METHODS,
  CORS_TYPES,
} from './fetch-rules.constants.js';
import type { FetchContext } from './fetch-rules.types.js';

type Headers = Readonly<Record<string, string>>;

/** The origin of an address as a browser writes it, or `null` for one that has none (an opaque one). */
export function originOf(url: string): string {
  if (!URL.canParse(url)) {
    return 'null';
  }

  const parsed = new URL(url);

  return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : 'null';
}

/** The value of a header, whatever the case of its name. */
function headerOf(params: { headers: Headers; name: string }): string | undefined {
  return Object.entries(params.headers).find(([each]) => each.toLowerCase() === params.name)?.[1];
}

/** What the route shows of a request, as the rules need it. */
export function contextOf(params: {
  headers: Headers;
  resourceType: string;
  frameUrl: string;
  url: string;
  navigation: boolean;
}): FetchContext {
  const origin = headerOf({ headers: params.headers, name: 'origin' });

  const documentOrigin = origin ?? originOf(params.frameUrl);
  // A request to another origin is in CORS mode when the browser says so with an `Origin`. One that
  // starts at the document's own origin carries none, so what it is follows from its kind: a
  // fetch, an XHR, an event stream or a font is in CORS mode, and a redirect to another origin
  // is held to the same rules; an image or a script is not, which only a `crossorigin` attribute
  // changes and that is not shown (see the notes on what is looser).
  const startsHere = originOf(params.url) === documentOrigin;

  return {
    documentOrigin,
    cors:
      !params.navigation &&
      (origin !== undefined || (startsHere && CORS_TYPES.includes(params.resourceType))),
    cookie: headerOf({ headers: params.headers, name: 'cookie' }),
  };
}

/** The headers of a request a page set itself, which only a preflight can allow. */
export function pageSetHeaders(headers: Headers): string[] {
  return Object.keys(headers)
    .map((name) => name.toLowerCase())
    .filter(
      (name) =>
        !BROWSER_SET_HEADERS.includes(name) &&
        !BROWSER_SET_HEADER_PREFIXES.some((prefix) => name.startsWith(prefix)),
    );
}

/** Whether a cross-origin request in CORS mode must be allowed by the server before it is sent. */
export function needsPreflight(params: { method: string; headers: Headers }): boolean {
  const type = headerOf({ headers: params.headers, name: 'content-type' })
    ?.split(';')[0]
    ?.trim()
    .toLowerCase();

  return (
    !CORS_SAFELISTED_METHODS.includes(params.method) ||
    pageSetHeaders(params.headers).length > 0 ||
    (type !== undefined && !CORS_SAFELISTED_CONTENT_TYPES.includes(type))
  );
}

/** A comma separated header as a list of its values, trimmed. */
function listOf(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((each) => each.trim())
    .filter((each) => each !== '');
}

/**
 * Whether a page may read a response of another origin: the check of the Fetch standard. The
 * server must name the origin of the request (not `*` when the request carried cookies, and then
 * also allow credentials), or name every origin with `*` when it carried none. Credentials mode
 * itself is not shown to the route, so a request without cookies is taken as one without
 * credentials, which a wildcard may read: what it reads is what a request without credentials
 * gets, and no more.
 */
export function mayRead(params: {
  headers: Headers;
  origin: string;
  credentialed: boolean;
}): boolean {
  const allowed = headerOf({ headers: params.headers, name: 'access-control-allow-origin' });

  if (allowed === undefined) {
    return false;
  }

  if (allowed === '*') {
    return !params.credentialed;
  }

  if (allowed !== params.origin) {
    return false;
  }

  return (
    !params.credentialed ||
    headerOf({ headers: params.headers, name: 'access-control-allow-credentials' }) === 'true'
  );
}

/** Whether a preflight answer lets this request be sent. */
export function preflightAllows(params: {
  status: number;
  headers: Headers;
  origin: string;
  credentialed: boolean;
  method: string;
  names: readonly string[];
}): boolean {
  if (params.status < 200 || params.status > 299 || !mayRead(params)) {
    return false;
  }

  const wildcard = !params.credentialed;
  const methods = listOf(
    headerOf({ headers: params.headers, name: 'access-control-allow-methods' }),
  );
  const names = listOf(
    headerOf({ headers: params.headers, name: 'access-control-allow-headers' }),
  ).map((each) => each.toLowerCase());
  const methodOk =
    CORS_SAFELISTED_METHODS.includes(params.method) ||
    methods.includes(params.method) ||
    (wildcard && methods.includes('*'));
  const namesOk = params.names.every(
    (name) => names.includes(name) || (wildcard && names.includes('*')),
  );

  return methodOk && namesOk;
}

/**
 * Whether the origin of a request is tainted after a redirect: a redirect from an address that is
 * not of the document's origin to one of another origin, as the Fetch standard has it. A tainted
 * request is sent with `Origin: null`.
 */
export function taintedAfter(params: {
  tainted: boolean;
  documentOrigin: string;
  from: string;
  to: string;
}): boolean {
  return (
    params.tainted ||
    (originOf(params.from) !== params.documentOrigin &&
      originOf(params.from) !== originOf(params.to))
  );
}
