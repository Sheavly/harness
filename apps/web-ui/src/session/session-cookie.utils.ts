import {
  SESSION_COOKIE_ATTRIBUTES,
  SESSION_COOKIE_MAX_AGE_SECONDS,
  SESSION_COOKIE_NAME,
  SESSION_KEY_PATTERN,
} from './session.constants.js';

/**
 * The session key the request carries, or undefined. Strict on purpose: a request with no Cookie
 * header, two of them, the session cookie twice or a key of the wrong shape has no session, so a
 * second cookie planted by another local server cannot pick which one is read.
 */
export function readSessionKey(params: { rawHeaders: readonly string[] }): string | undefined {
  const { rawHeaders } = params;
  const headers: string[] = [];

  for (let index = 0; index + 1 < rawHeaders.length; index += 2) {
    if (rawHeaders[index]?.toLowerCase() === 'cookie') headers.push(rawHeaders[index + 1] ?? '');
  }

  const [header] = headers;

  if (headers.length !== 1 || header === undefined) return undefined;

  const values = header
    .split(';')
    .map((pair) => pair.trim())
    .filter((pair) => pair.startsWith(`${SESSION_COOKIE_NAME}=`))
    .map((pair) => pair.slice(SESSION_COOKIE_NAME.length + 1));
  const [value] = values;

  if (values.length !== 1 || value === undefined) return undefined;

  return SESSION_KEY_PATTERN.test(value) ? value : undefined;
}

/** The Set-Cookie value that starts a session: HttpOnly, SameSite=Strict, Path=/, no Domain. */
export function sessionCookie(params: { key: string }): string {
  return [
    `${SESSION_COOKIE_NAME}=${params.key}`,
    ...SESSION_COOKIE_ATTRIBUTES,
    `Max-Age=${SESSION_COOKIE_MAX_AGE_SECONDS}`,
  ].join('; ');
}

/** The Set-Cookie value that ends the cookie in the browser, with the same attributes. */
export function expiredSessionCookie(): string {
  return [`${SESSION_COOKIE_NAME}=`, ...SESSION_COOKIE_ATTRIBUTES, 'Max-Age=0'].join('; ');
}
