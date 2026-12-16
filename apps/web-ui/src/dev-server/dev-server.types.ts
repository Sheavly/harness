/** One kind of request the gateway forwards to the dev server: its path and its query, whole. */
export type DevAllowEntry = {
  /** What the entry is for, in words a test and a doc can use. */
  name: string;
  /**
   * Matches the whole path, as sent: a pattern, or `'vite-env'` for the one path that is not known
   * until the gateway starts (the URL of Vite's own `env.mjs`, compared whole, never as a pattern).
   */
  path: RegExp | 'vite-env';
  /** Matches the whole query string with its `?`, or the empty string. */
  query: RegExp;
};

/** The limits of the hot-update sockets; a test gives small ones. */
export type DevSocketLimits = {
  /** How many sockets one session may hold; past it the oldest is ended. */
  maxSocketsPerSession: number;
  /** How long a socket may carry no byte, in milliseconds. */
  socketIdleMs: number;
  /** The most bytes one socket may carry, both directions together. */
  socketMaxBytes: number;
};

/** Where the dev server is: a loopback address and port the gateway proxies the page to. */
export type DevServerAddress = {
  /** The host name to connect to, without the brackets of an IPv6 address. */
  host: string;
  port: number;
  /** The Host header the dev server gets: its own, never the browser's. */
  hostHeader: string;
};

/** The dev server and what the gateway needs to know about the Vite it runs. */
export type DevServerTarget = DevServerAddress & {
  /**
   * The exact path of the `env.mjs` of the Vite installed here, as Vite's client requests it
   * (`/@fs/<folder of the vite package>/dist/client/env.mjs`): the only `/@fs/` path forwarded.
   */
  viteEnvPath: string;
};
