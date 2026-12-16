import type { DevSocketLimits } from './dev-server.types.js';

/** Where `env.mjs` is, relative to the folder of the `vite` package. */
export const VITE_ENV_FILE = 'dist/client/env.mjs';

/** The message when Vite is not installed where the gateway can resolve it. It names no path. */
export const VITE_NOT_FOUND_MESSAGE =
  'The web UI dev mode needs the `vite` package, which could not be found next to the gateway.';

/** The only scheme of a dev server: it shares the machine with the gateway, so there is no TLS. */
export const DEV_SERVER_PROTOCOL = 'http:';

/** The message when the dev server is not one the gateway may proxy to. It names no value. */
export const DEV_SERVER_NOT_LOCAL_MESSAGE =
  'The web UI proxies only to a dev server on this machine: an http URL on 127.0.0.1, localhost or [::1] with a port, and nothing after it.';

/**
 * The request headers passed to the dev server, and nothing else: what Vite reads to answer a page
 * or a module (what the browser accepts, the cache validators, what the request is for). The
 * browser's cookie, Origin, Referer, Authorization and every other header stay at the gateway.
 */
export const DEV_REQUEST_HEADERS: readonly string[] = [
  'accept',
  'if-none-match',
  'if-modified-since',
  'sec-fetch-dest',
  'sec-fetch-mode',
];

/** The longest request header value passed on. */
export const MAX_DEV_HEADER_LENGTH = 256;

/** Printable ASCII only: a header value with anything else is not passed on. */
export const PRINTABLE_VALUE = /^[\x20-\x7e]*$/;

/**
 * The dev server's response headers that are passed on, besides the gateway's own. Caching headers
 * are not among them: the gateway sends `no-store` on everything, so a reload always asks Vite.
 */
export const DEV_RESPONSE_HEADERS: readonly string[] = ['content-type', 'content-length'];

/** How long the dev server has to start its answer: its first request may optimise dependencies. */
export const DEV_RESPONSE_TIMEOUT_MS = 130_000;

/** How long the dev server has to accept a socket for the hot-update connection. */
export const DEV_CONNECT_TIMEOUT_MS = 5_000;

/**
 * The limits of the hot-update sockets, by default. `maxSocketsPerSession`: one page holds one
 * socket, a reload leaves the old one for a moment, so a session that opens more than this loses
 * its oldest. `socketIdleMs`: how long a socket may carry no byte either way; Vite's client pings
 * every 30 seconds, so a live one is never idle for this long. `socketMaxBytes`: what one socket
 * may carry in both directions together before it is ended; an update is a few kilobytes.
 */
export const DEFAULT_DEV_SOCKET_LIMITS: DevSocketLimits = {
  maxSocketsPerSession: 8,
  socketIdleMs: 120_000,
  socketMaxBytes: 16 * 1024 * 1024,
};

/** What a hot-update handshake must say it asks for. */
export const DEV_SOCKET_UPGRADE = 'websocket';

/** The WebSocket handshake headers passed on, by name, with what each value may look like. */
export const DEV_SOCKET_HEADERS: Record<string, RegExp> = {
  'sec-websocket-key': /^[A-Za-z0-9+/]{22}==$/,
  'sec-websocket-version': /^13$/,
  'sec-websocket-protocol': /^vite-(?:hmr|ping)$/,
};

/** The line ending of an HTTP head. */
export const CRLF = '\r\n';
