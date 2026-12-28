import { httpDateMs } from '@sheavly/core/clock/clock.helper';
import { MAX_COOKIE_LIFETIME_SECONDS, MAX_SET_COOKIE_LENGTH } from './driver.constants.js';
import type { StoredCookie } from './request-flow.types.js';

/** A control character in a cookie is how a header is split or smuggled: the cookie is refused. */
function hasControlCharacter(text: string): boolean {
  return Array.from(text).some((character) => {
    const code = character.codePointAt(0) ?? 0;

    return code < 0x20 || code === 0x7f;
  });
}

/** The path a cookie gets when it names none: the folder of the page that set it. */
function defaultPath(url: URL): string {
  const last = url.pathname.lastIndexOf('/');

  return last <= 0 ? '/' : url.pathname.slice(0, last);
}

function sameSiteOf(value: string): StoredCookie['sameSite'] | undefined {
  switch (value.toLowerCase()) {
    case 'strict':
      return 'Strict';
    case 'lax':
      return 'Lax';
    case 'none':
      return 'None';
    default:
      return undefined;
  }
}

type Attributes = {
  path: string | undefined;
  maxAge: number | undefined;
  expires: number | undefined;
  secure: boolean;
  httpOnly: boolean;
  sameSite: StoredCookie['sameSite'] | undefined;
  hasDomain: boolean;
  partitioned: boolean;
};

/** An attribute with a value: it is kept only when the value is one a browser would read. */
function applyValued(params: { attributes: Attributes; name: string; value: string }): void {
  const { attributes, name, value } = params;
  const date = name === 'expires' ? httpDateMs(value) : undefined;

  if (name === 'path' && value.startsWith('/')) {
    attributes.path = value;
  } else if (name === 'max-age' && /^-?\d{1,12}$/u.test(value)) {
    attributes.maxAge = Number(value);
  } else if (date !== undefined) {
    attributes.expires = Math.floor(date / 1000);
  } else if (name === 'samesite') {
    attributes.sameSite = sameSiteOf(value);
  }
}

function readAttributes(parts: readonly string[]): Attributes {
  const attributes: Attributes = {
    path: undefined,
    maxAge: undefined,
    expires: undefined,
    secure: false,
    httpOnly: false,
    sameSite: undefined,
    hasDomain: false,
    partitioned: false,
  };

  for (const part of parts) {
    const equals = part.indexOf('=');
    const name = (equals === -1 ? part : part.slice(0, equals)).trim().toLowerCase();
    const value = equals === -1 ? '' : part.slice(equals + 1).trim();

    switch (name) {
      case 'secure':
        attributes.secure = true;
        break;
      case 'httponly':
        attributes.httpOnly = true;
        break;
      case 'domain':
        attributes.hasDomain = true;
        break;
      case 'partitioned':
        attributes.partitioned = true;
        break;
      default:
        applyValued({ attributes, name, value });
    }
  }

  return attributes;
}

/**
 * When the cookie ends, in seconds, or -1 for the session. Max-Age wins over Expires; a time in the
 * past (1, the first second) is how a server deletes a cookie, and a Max-Age of zero or less
 * means exactly that. No cookie lives longer than a browser lets one (400 days): a larger value is
 * the limit, not an error, and not a number the browser cannot take.
 */
function expiryOf(params: { attributes: Attributes; nowSeconds: number }): number {
  const { attributes, nowSeconds } = params;
  const latest = nowSeconds + MAX_COOKIE_LIFETIME_SECONDS;

  if (attributes.maxAge === undefined) {
    return attributes.expires === undefined
      ? -1
      : Math.min(Math.max(attributes.expires, 1), latest);
  }

  return attributes.maxAge <= 0 ? 1 : Math.min(nowSeconds + attributes.maxAge, latest);
}

/** What the prefixes `__Secure-` and `__Host-` promise: a cookie that does not keep it is refused. */
function keepsItsPrefix(params: { name: string; attributes: Attributes; path: string }): boolean {
  const { name, attributes, path } = params;

  if (name.startsWith('__Secure-')) {
    return attributes.secure;
  }

  if (name.startsWith('__Host-')) {
    return attributes.secure && path === '/' && !attributes.hasDomain;
  }

  return true;
}

/** Whether a `Set-Cookie` header asks for a partitioned cookie (CHIPS). */
export function isPartitionedSetCookie(header: string): boolean {
  const [, ...parts] = header.split(';');

  return readAttributes(parts).partitioned;
}

/**
 * The `Set-Cookie` headers of a response the driver hands to the browser, without the partitioned
 * ones. A response handed over this way is not the browser's own: the browser keeps its cookies
 * without the partition of the page that asked, so a partitioned cookie would become one that goes
 * to every site (measured: it was sent by a page of another site). A page can still set one by
 * script, which the browser keeps in the right partition.
 */
export function withoutPartitionedCookies(setCookies: readonly string[]): string[] {
  return setCookies.filter((header) => !isPartitionedSetCookie(header));
}

/**
 * The cookie a `Set-Cookie` header of a redirect response sets, for the browser to keep, or null
 * when a browser would refuse it or it is not one this extension takes. A redirect is followed here
 * and never by the browser, so a response that sets a cookie and redirects (a login does) would
 * otherwise lose it. It is always a cookie of the host that sent it: a `Domain` attribute is
 * ignored, which is narrower than a browser's reading and so can never reach another site. A
 * `Secure` cookie from a page that is not https, one that breaks its prefix, and `SameSite=None`
 * without `Secure` are refused as a browser refuses them, and so is a `Partitioned` one (its
 * partition is not known here, and kept without it the cookie would be sent to every site). `nowSeconds` is the time in seconds, a
 * parameter so a test can fix it.
 */
export function parseSetCookie(params: {
  header: string;
  url: string;
  nowSeconds: number;
}): StoredCookie | null {
  const { header, nowSeconds } = params;

  if (
    header.length > MAX_SET_COOKIE_LENGTH ||
    hasControlCharacter(header) ||
    !URL.canParse(params.url)
  ) {
    return null;
  }

  const url = new URL(params.url);
  const [pair = '', ...parts] = header.split(';');
  const equals = pair.indexOf('=');
  const name = equals === -1 ? '' : pair.slice(0, equals).trim();

  if (name === '' || /[\s()<>@,:\\"/[\]?={}]/u.test(name)) {
    return null;
  }

  const attributes = readAttributes(parts);
  const path = attributes.path ?? defaultPath(url);
  const secureOrigin = url.protocol === 'https:';
  const refused =
    (attributes.secure && !secureOrigin) ||
    (attributes.sameSite === 'None' && !attributes.secure) ||
    // A partitioned cookie belongs to the top-level site of the request, which is not known here:
    // kept as an ordinary cookie it would reach every site, so it is not kept.
    attributes.partitioned ||
    !keepsItsPrefix({ name, attributes, path });

  if (refused || !['http:', 'https:'].includes(url.protocol)) {
    return null;
  }

  const expires = expiryOf({ attributes, nowSeconds });

  return {
    name,
    value: pair.slice(equals + 1).trim(),
    domain: url.hostname,
    path,
    expires,
    httpOnly: attributes.httpOnly,
    secure: attributes.secure,
    sameSite: attributes.sameSite ?? 'Lax',
  };
}
