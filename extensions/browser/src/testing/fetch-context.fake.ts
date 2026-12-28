import type { FetchContext } from '../driver/fetch-rules.types.js';

/** A request that is not in CORS mode and carries no cookies: the rules of the Fetch standard ask nothing of it. */
export function plainContext(): FetchContext {
  return { documentOrigin: 'http://page.test', cors: false, cookie: undefined };
}
