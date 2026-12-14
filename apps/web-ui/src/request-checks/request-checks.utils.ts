import { headerValues } from '../http-headers/header-values.utils.js';
import {
  API_ROOT,
  API_WRITE_METHODS,
  DELETE_CODE,
  DEV_SOCKET_PATH,
  FETCH_SITE_NONE,
  FETCH_SITE_SAME_ORIGIN,
  FIRST_PRINTABLE_CODE,
  FORBIDDEN_ESCAPE,
  FORBIDDEN_TARGET_CHARACTERS,
  GATEWAY_HOST_NAME,
  MAX_TARGET_LENGTH,
  PAGE_METHODS,
  ROUTE_RULES,
  SESSION_PATH,
} from './request-checks.constants.js';
import type { RequestCheck, RouteClass, RouteRule } from './request-checks.types.js';

function hasControlCharacter(target: string): boolean {
  for (let index = 0; index < target.length; index += 1) {
    const code = target.charCodeAt(index);

    if (code < FIRST_PRINTABLE_CODE || code === DELETE_CODE) return true;
  }

  return false;
}

function splitTarget(target: string): { path: string; query: string } {
  const queryStart = target.indexOf('?');

  if (queryStart === -1) return { path: target, query: '' };

  return { path: target.slice(0, queryStart), query: target.slice(queryStart) };
}

/**
 * A target is clean when it is an origin-form path with nothing to decode or resolve: node:http
 * accepts the absolute form, `//`, `..` and escaped slashes, and nothing past this check would
 * look at them again.
 */
function isCleanTarget(target: string): boolean {
  if (target.length > MAX_TARGET_LENGTH) return false;

  if (!target.startsWith('/') || target.startsWith('//')) return false;

  if (hasControlCharacter(target) || FORBIDDEN_ESCAPE.test(target)) return false;

  if (FORBIDDEN_TARGET_CHARACTERS.some((character) => target.includes(character))) return false;

  const { path } = splitTarget(target);

  if (path === '/') return true;

  return path
    .slice(1)
    .split('/')
    .every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/**
 * The route class of a method and path, or undefined when the class does not take that method.
 * An upgrade request has one class, the hot-update socket, on its one path, and a request that is
 * not an upgrade never has it.
 */
function classify(params: {
  method: string;
  path: string;
  upgrade: boolean;
}): RouteClass | undefined {
  const { method, path, upgrade } = params;

  if (upgrade) return method === 'GET' && path === DEV_SOCKET_PATH ? 'dev-socket' : undefined;

  if (path === API_ROOT || path.startsWith(`${API_ROOT}/`)) {
    if (method === 'GET') return 'api-read';

    return API_WRITE_METHODS.includes(method) ? 'api-write' : undefined;
  }

  if (path === SESSION_PATH) {
    if (method === 'POST') return 'login';

    return method === 'DELETE' ? 'logout' : undefined;
  }

  return PAGE_METHODS.includes(method) ? 'page' : undefined;
}

function fetchSiteAllows(params: { rule: RouteRule; values: string[] }): boolean {
  const { rule, values } = params;

  if (values.length > 1) return false;

  const [value] = values;

  if (rule.fetchSite === 'same-origin') return value === FETCH_SITE_SAME_ORIGIN;

  if (rule.fetchSite === 'same-origin-if-sent') {
    return value === undefined || value === FETCH_SITE_SAME_ORIGIN;
  }

  return value === undefined || value === FETCH_SITE_SAME_ORIGIN || value === FETCH_SITE_NONE;
}

function originAllows(params: { rule: RouteRule; values: string[]; origin: string }): boolean {
  const { rule, values, origin } = params;

  if (rule.origin === 'ignored') return true;

  if (values.length > 1) return false;

  if (values.length === 0) return rule.origin === 'if-present';

  return values[0] === origin;
}

/**
 * Judges a request before any route sees it, from what the socket delivered: the raw target, the
 * method and the raw headers. Refuses a target that is not a plain origin-form path, a Host that
 * is not `127.0.0.1:<port>` (or is sent twice), a method the class does not take, and a missing,
 * repeated or foreign Sec-Fetch-Site or Origin where the class demands one. The answer for every
 * refusal is the same, so it names no cause. `upgrade` is true for a request Node delivered as an
 * upgrade (a WebSocket handshake): it is judged as the hot-update socket or not at all.
 */
export function checkRequest(params: {
  method: string;
  url: string;
  rawHeaders: readonly string[];
  port: number;
  upgrade?: boolean;
}): RequestCheck {
  const { method, url, rawHeaders, port, upgrade = false } = params;
  const hosts = headerValues({ rawHeaders, name: 'host' });

  if (!isCleanTarget(url)) return { allowed: false };

  if (hosts.length !== 1 || hosts[0] !== `${GATEWAY_HOST_NAME}:${port}`) return { allowed: false };

  const { path, query } = splitTarget(url);
  const routeClass = classify({ method, path, upgrade });

  if (routeClass === undefined) return { allowed: false };

  const rule = ROUTE_RULES[routeClass];
  const fetchSite = headerValues({ rawHeaders, name: 'sec-fetch-site' });
  const origin = headerValues({ rawHeaders, name: 'origin' });

  if (!fetchSiteAllows({ rule, values: fetchSite })) return { allowed: false };

  if (!originAllows({ rule, values: origin, origin: `http://${GATEWAY_HOST_NAME}:${port}` })) {
    return { allowed: false };
  }

  return {
    allowed: true,
    request: { routeClass, path, query, sessionRequired: rule.sessionRequired },
  };
}
