import type { RouteClass, RouteRule } from './request-checks.types.js';

/** The loopback address the gateway listens on and the only host name it answers to. */
export const GATEWAY_HOST_NAME = '127.0.0.1';

/** The longest request target the gateway looks at; a longer one is refused unread. */
export const MAX_TARGET_LENGTH = 2048;

/** Characters below this code are control characters, refused anywhere in a target. */
export const FIRST_PRINTABLE_CODE = 0x20;

/** DEL, the one control character above the printable range. */
export const DELETE_CODE = 0x7f;

/** Characters a target never holds: a backslash and a fragment mark. */
export const FORBIDDEN_TARGET_CHARACTERS = ['\\', '#'];

/**
 * Percent escapes a target never holds: a control character, `.`, `/`, `\` and DEL. The gateway
 * decodes nothing, so a path that needs one of these is not a path it serves.
 */
export const FORBIDDEN_ESCAPE = /%(?:[01][0-9a-f]|2e|2f|5c|7f)/i;

/** Methods of the page and its files; OPTIONS (a preflight), PATCH, TRACE and the rest are refused. */
export const PAGE_METHODS: readonly string[] = ['GET', 'HEAD'];

/** Methods of the API that change something or carry a body. */
export const API_WRITE_METHODS: readonly string[] = ['POST', 'PUT', 'DELETE', 'QUERY'];

/** The path prefix of the API, and the exact path of the API's root. */
export const API_ROOT = '/api';

/** The path of the code exchange and the logout. */
export const SESSION_PATH = '/session';

/** The value of Sec-Fetch-Site for a request the page sent to its own origin. */
export const FETCH_SITE_SAME_ORIGIN = 'same-origin';

/** The value of Sec-Fetch-Site for a navigation the user started (typing the address, a link). */
export const FETCH_SITE_NONE = 'none';

/** What each class of request demands of its headers; the one table the checks read. */
export const ROUTE_RULES: Record<RouteClass, RouteRule> = {
  page: { fetchSite: 'navigation', origin: 'ignored', sessionRequired: false },
  login: { fetchSite: 'same-origin', origin: 'required', sessionRequired: false },
  logout: { fetchSite: 'same-origin', origin: 'required', sessionRequired: true },
  'api-read': { fetchSite: 'same-origin', origin: 'if-present', sessionRequired: true },
  'api-write': { fetchSite: 'same-origin', origin: 'required', sessionRequired: true },
  'dev-socket': { fetchSite: 'same-origin-if-sent', origin: 'required', sessionRequired: true },
};

/**
 * The only path of a hot-update socket: Vite's, at the root. The path of an upgrade is judged
 * without its query, where Vite puts a token of its own.
 */
export const DEV_SOCKET_PATH = '/';
