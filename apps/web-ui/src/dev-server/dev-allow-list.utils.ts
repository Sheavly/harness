import { DEV_ALLOW_LIST } from './dev-allow-list.constants.js';
import type { DevAllowEntry } from './dev-server.types.js';

/**
 * The entry of the allow-list a request matches, or undefined when the dev server must not be asked.
 * `path` and `query` are the two halves of a checked target, as sent: nothing is decoded or
 * normalised here, so a spelling Vite would read as another file matches nothing. `viteEnvPath` is
 * the one `/@fs/` path of the list, compared whole.
 */
export function devAllowEntry(params: {
  path: string;
  query: string;
  viteEnvPath: string;
}): DevAllowEntry | undefined {
  const { path, query, viteEnvPath } = params;

  return DEV_ALLOW_LIST.find((entry) => {
    const pathMatches = entry.path === 'vite-env' ? path === viteEnvPath : entry.path.test(path);

    return pathMatches && entry.query.test(query);
  });
}
