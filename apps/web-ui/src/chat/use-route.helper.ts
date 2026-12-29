import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { Route } from './chat.types.js';
import { parseRoute, routeHash } from './route.utils.js';

/** Calls `listener` when the address fragment changes: a link, the back button or `go`. */
function subscribeToHash(listener: () => void): () => void {
  window.addEventListener('hashchange', listener);

  return () => {
    window.removeEventListener('hashchange', listener);
  };
}

/**
 * Where the page is, from the address fragment, and how to go elsewhere. The place is the address
 * and nothing else (the page keeps nothing in web storage), so a reload, a bookmark and a second
 * tab all land on the same conversation.
 */
export function useRoute(): { route: Route; go: (route: Route) => void } {
  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash);
  const route = useMemo(() => parseRoute(hash), [hash]);
  const go = useCallback((next: Route) => {
    window.location.hash = routeHash(next);
  }, []);

  return { route, go };
}
