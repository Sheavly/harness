import { CAUSE_CHAIN_LIMIT, HEADERS_TIMEOUT_CODE } from './migrate-stored.constants.js';

/**
 * Whether `error` is, or is caused by, a fetch that gave up waiting for the response headers. Node's
 * fetch throws `TypeError: fetch failed` with the undici error as its `cause`, which carries the
 * `code`, so the chain is followed instead of reading one level.
 */
export function isHeadersTimeout(error: unknown): boolean {
  let current = error;

  for (let depth = 0; depth < CAUSE_CHAIN_LIMIT; depth += 1) {
    if (typeof current !== 'object' || current === null) return false;
    if ('code' in current && current.code === HEADERS_TIMEOUT_CODE) return true;

    current = 'cause' in current ? current.cause : undefined;
  }

  return false;
}
