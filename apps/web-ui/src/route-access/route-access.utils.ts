import { API_ROUTES } from '@sheavly/protocol/api/api.constants';
import type { ApiRoute, RouteName } from '@sheavly/protocol/api/api.types';
import { API_ROOT } from '../request-checks/request-checks.constants.js';
import {
  MAX_JSON_BODY_BYTES,
  MAX_QUERY_VALUE_LENGTH,
  PATH_PARAM_PATTERN,
  ROUTE_ACCESS,
} from './route-access.constants.js';
import type { ForwardedRoute, MatchedRoute } from './route-access.types.js';

function forwardedRouteOf(params: { name: RouteName; route: ApiRoute }): ForwardedRoute {
  const { name, route } = params;
  const hasRawBody = 'rawBody' in route && route.rawBody !== undefined;
  const hasBody = 'body' in route && route.body !== undefined;
  let bodyKind: ForwardedRoute['bodyKind'] = 'none';

  if (hasRawBody) bodyKind = 'raw';
  else if (hasBody) bodyKind = 'json';

  return {
    name,
    method: route.method.toUpperCase(),
    segments: route.path.slice(1).split('/'),
    bodyKind,
    maxBodyBytes: hasRawBody ? route.rawBody.maxBytes : MAX_JSON_BODY_BYTES,
    needsToken: route.public !== true,
    isStream: 'stream' in route.response || 'frames' in route.response,
    isFrames: 'frames' in route.response,
    isDownload: 'bytes' in route.response,
    queryKeys: hasRawBody ? Object.keys(route.rawBody.query.shape) : [],
  };
}

/** The forwarded routes, derived from the route table once: nothing here is written by hand. */
const FORWARDED_ROUTES: readonly ForwardedRoute[] = (
  Object.entries(API_ROUTES) as [RouteName, ApiRoute][]
)
  .filter(([name]) => ROUTE_ACCESS[name] === 'forward')
  .map(([name, route]) => forwardedRouteOf({ name, route }));

function isParam(segment: string): boolean {
  return segment.startsWith('{') && segment.endsWith('}');
}

/** The checked segments of a request against a route's, or undefined when they do not match. */
function matchSegments(params: {
  route: ForwardedRoute;
  requested: readonly string[];
}): string[] | undefined {
  const { route, requested } = params;

  if (route.segments.length !== requested.length) return undefined;

  const rebuilt: string[] = [];

  for (const [index, expected] of route.segments.entries()) {
    const actual = requested[index] ?? '';

    if (isParam(expected) ? !PATH_PARAM_PATTERN.test(actual) : actual !== expected) {
      return undefined;
    }

    rebuilt.push(actual);
  }

  return rebuilt;
}

/**
 * The query string to send, rebuilt from the route's declared keys, or undefined when the request
 * has one the route does not take: an unknown or repeated key, or a value that is too long. A
 * route with no declared keys takes no query at all.
 */
function queryFor(params: { route: ForwardedRoute; query: string }): string | undefined {
  const { route, query } = params;

  if (query === '') return '';

  if (route.queryKeys.length === 0) return undefined;

  const entries = [...new URLSearchParams(query.slice(1)).entries()];
  const keys = entries.map(([key]) => key);

  if (new Set(keys).size !== keys.length) return undefined;

  if (!keys.every((key) => route.queryKeys.includes(key))) return undefined;

  if (entries.some(([, value]) => value.length > MAX_QUERY_VALUE_LENGTH)) return undefined;

  return `?${new URLSearchParams(entries).toString()}`;
}

/**
 * Matches a request of the API (`/api/...`, already checked) to a forwarded route, or returns
 * undefined: the same answer for a withheld route, an unknown path, a wrong method, a parameter
 * that is not plain and a query the route does not take, so a caller cannot tell them apart. The
 * backend target is rebuilt from the route, never copied from the request.
 */
export function matchRoute(params: {
  method: string;
  path: string;
  query: string;
}): MatchedRoute | undefined {
  const { method, path, query } = params;

  if (!path.startsWith(`${API_ROOT}/`)) return undefined;

  const requested = path.slice(API_ROOT.length + 1).split('/');

  for (const route of FORWARDED_ROUTES) {
    if (route.method !== method) continue;

    const rebuilt = matchSegments({ route, requested });
    const rebuiltQuery = queryFor({ route, query });

    if (rebuilt !== undefined && rebuiltQuery !== undefined) {
      return { route, upstreamTarget: `/${rebuilt.join('/')}${rebuiltQuery}` };
    }
  }

  return undefined;
}
