import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { ROUTE_PREFIX } from './chat.constants.js';
import type { Route } from './chat.types.js';

/**
 * The route an address fragment names: a conversation that runs, a stored one, or the list for
 * anything else (no fragment, an unknown one, an id that is no conversation id). The id is parsed
 * here, once, and the screens trust it.
 */
export function parseRoute(hash: string): Route {
  for (const [kind, prefix] of [
    ['conversation', ROUTE_PREFIX.live],
    ['stored', ROUTE_PREFIX.stored],
  ] as const) {
    if (!hash.startsWith(prefix)) continue;

    const id = conversationIdSchema.safeParse(hash.slice(prefix.length));

    if (id.success) return { kind, id: id.data };
  }

  return { kind: 'list' };
}

/** The address fragment of a route: `parseRoute` of it is the route. */
export function routeHash(route: Route): string {
  switch (route.kind) {
    case 'list':
      return '#/';
    case 'conversation':
      return `${ROUTE_PREFIX.live}${route.id}`;
    case 'stored':
      return `${ROUTE_PREFIX.stored}${route.id}`;
  }
}
