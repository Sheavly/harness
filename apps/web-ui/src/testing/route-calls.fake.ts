import { API_ROUTES } from '@sheavly/protocol/api/api.constants';
import type { ApiRoute, RouteName } from '@sheavly/protocol/api/api.types';
import { ROUTE_ACCESS } from '../route-access/route-access.constants.js';

/** One request a page could make to a route of the API, as the gateway receives it. */
type RouteCall = {
  name: RouteName;
  method: string;
  /** The path under `/api`, with every parameter filled in and an upload's name in its query. */
  target: string;
  extra: string[];
  body: string | undefined;
  needsToken: boolean;
};

function callOf(params: { name: RouteName; route: ApiRoute }): RouteCall {
  const { name, route } = params;
  const path = route.path.replace(/\{\w+\}/g, 'abc-123');
  const hasRawBody = 'rawBody' in route && route.rawBody !== undefined;
  const hasBody = 'body' in route && route.body !== undefined;
  const type = hasRawBody ? 'application/octet-stream' : 'application/json';
  let body: string | undefined;

  if (hasRawBody) body = 'xyz';
  else if (hasBody) body = '{}';

  return {
    name,
    method: route.method.toUpperCase(),
    target: `/api${path}${hasRawBody ? '?name=a.bin' : ''}`,
    // A write with no body declares an empty one, as a browser's fetch does; node would otherwise
    // send it chunked, which a route that takes no body refuses.
    extra:
      body === undefined
        ? ['Content-Length', '0']
        : ['Content-Type', type, 'Content-Length', String(Buffer.byteLength(body))],
    body,
    needsToken: route.public !== true,
  };
}

/** A call to every route of the API, derived from the route table, split by what the gateway does. */
export function routeCalls(): { forwarded: RouteCall[]; withheld: RouteCall[] } {
  const calls = (Object.entries(API_ROUTES) as [RouteName, ApiRoute][]).map(([name, route]) => ({
    access: ROUTE_ACCESS[name],
    call: callOf({ name, route }),
  }));

  return {
    forwarded: calls.filter(({ access }) => access === 'forward').map(({ call }) => call),
    withheld: calls.filter(({ access }) => access === 'withhold').map(({ call }) => call),
  };
}
