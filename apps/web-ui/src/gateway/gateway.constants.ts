import type { ServerLimits } from './gateway.types.js';

/** The only address the gateway listens on: this machine, nothing that can be reached from outside. */
export const LISTEN_ADDRESS = '127.0.0.1';

/** Port 0: the system picks a free port, so no other program can know it before the gateway runs. */
export const LISTEN_PORT = 0;

/**
 * The limits of the listener itself, by default. `headersTimeoutMs`: how long a connection has to
 * send its request headers, the backend's own limit (`HEADERS_TIMEOUT_MS` of its listen
 * constants), so the gateway is no more patient than it is. `requestTimeoutMs`: how long a whole
 * request may take to arrive, a little more than the backend's upload deadline
 * (`UPLOAD_REQUEST_TIMEOUT_MS`, 125 s), the longest it ever waits for one. `keepAliveTimeoutMs`:
 * how long an idle connection is kept for the next request, Node's own default made explicit.
 * `maxHeadersCount`: how many headers a request may have; Node refuses one with more by
 * answering 431 before any gateway code sees it, so no header past the limit is ever dropped and
 * left to be missed. `connectionsCheckIntervalMs`: how often the
 * server looks for a connection past its limit; Node's default of 30 s is too coarse for 10 s.
 */
export const DEFAULT_SERVER_LIMITS: ServerLimits = {
  headersTimeoutMs: 10_000,
  requestTimeoutMs: 125_000,
  keepAliveTimeoutMs: 5_000,
  maxHeadersCount: 2_000,
  connectionsCheckIntervalMs: 1_000,
};

/** How often expired sessions are swept, and the streams of ended sessions are ended. */
export const DEFAULT_SWEEP_INTERVAL_MS = 60_000;

/** The fragment key the one-time code travels in: a fragment is never sent to any server. */
export const LAUNCH_FRAGMENT_KEY = 'code';

/** The message when the gateway is not given exactly one source for its page. It names no value. */
export const PAGE_SOURCE_MESSAGE =
  'The web UI gateway needs exactly one page source: the folder of the built page, or a dev server.';

/**
 * Where `npm run build -w @sheavly/web-ui` writes the page, from the app's own folder: the same
 * folder as `build.outDir` of `vite.config.mjs`, which a test holds to this.
 */
export const BUILT_CLIENT_FOLDER = 'dist/client';

/** From a module of `src/gateway` or `dist/gateway` to the app's own folder. */
export const APP_FOLDER_FROM_GATEWAY = '../..';

/** The message when the gateway cannot listen. It names no address. */
export const LISTEN_FAILED_MESSAGE =
  'The web UI gateway could not start listening on this machine.';
