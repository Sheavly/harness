import type { DevAllowEntry } from './dev-server.types.js';

/**
 * Everything the gateway forwards to the dev server, and nothing else: a path that matches no entry
 * (with a query that matches the same entry's) is the fixed 404 and Vite is never asked. The list
 * is what the page's own module graph requests, measured in a real browser: the page, Vite's
 * client and the React Refresh runtime, the page's source folders, Vite's one `env.mjs` and the
 * dependency cache. Vite itself serves much more (any file under its root, any file on disk with
 * `/@fs/`, a launcher for the editor at `/__open-in-editor`, a raw view of any file with `?raw`),
 * and none of it is on the list. Case, escapes and dots never reach these patterns: the request
 * checks have refused a dot segment, an escaped dot, slash or backslash and a control character
 * before, and the patterns accept no `%` at all.
 *
 * None of these needs a session. The page's own code trades the launch code for one, so every file
 * it is made of is fetched before a session can exist; the hot-update socket, which is not fetched
 * by the page's code, is the one thing here that asks for one.
 *
 * A name that starts with a dot is never matched, and neither is a file in a folder these patterns
 * do not name (`src/gateway`, `src/proxy`, a `__tests__` folder), which is Node code the page does
 * not use. A new folder the page's graph reaches is a new entry here, reviewed.
 */
export const DEV_ALLOW_LIST: readonly DevAllowEntry[] = [
  // The page: Vite answers `/` with `index.html`, transformed.
  { name: 'the page', path: /^\/(?:index\.html)?$/, query: /^$/ },
  // Vite's client, which opens the hot-update socket and applies updates.
  { name: "Vite's client", path: /^\/@vite\/client$/, query: /^$/ },
  // The React Refresh runtime the dev build of the page imports.
  { name: 'the React Refresh runtime', path: /^\/@react-refresh$/, query: /^$/ },
  // Vite's own `env.mjs`, which its client imports, under `/@fs/`. Not a pattern: the one URL of
  // the Vite installed here, worked out when the gateway starts (`resolveViteEnvPath`).
  { name: "Vite's env module", path: 'vite-env', query: /^$/ },
  // The page's own source: one file in `src/shell` or `src/errors`. `?t=<digits>` is what Vite's
  // client adds to fetch an update of a file.
  {
    name: "the page's source",
    path: /^\/src\/(?:shell|errors)\/[A-Za-z0-9_][A-Za-z0-9._-]*\.tsx?$/,
    query: /^(?:\?t=\d{1,16})?$/,
  },
  // The catalogue's one stylesheet, which the page's entry imports. Vite serves it as a module that
  // adds the style, and `?t=<digits>` fetches an update of it. Not the folder: the catalogue's
  // components are not reached by the page yet, and a file added there is not forwarded.
  {
    name: "the catalogue's stylesheet",
    path: /^\/src\/catalogue\/catalogue\.css$/,
    query: /^(?:\?t=\d{1,16})?$/,
  },
  // Vite's cache of bundled dependencies (React, zod, the client): `?v=` is the hash of the cache.
  {
    name: 'the dependency cache',
    path: /^\/node_modules\/\.vite\/deps\/[A-Za-z0-9_@][A-Za-z0-9_@.-]*\.js$/,
    query: /^\?v=[0-9a-f]{8}$/,
  },
];
