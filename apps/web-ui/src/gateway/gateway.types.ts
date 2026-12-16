import type { DevServerTarget, DevSocketLimits } from '../dev-server/dev-server.types.js';
import type { BackendTarget } from '../proxy/backend-target.service.js';
import type { ProxyLimits } from '../proxy/proxy.types.js';
import type { SessionStore } from '../session/session.service.js';
import type { StaticManifest } from '../static-files/static-files.types.js';
import type { LiveStreams } from './live-streams.service.js';

/** What the request handler works with: every piece of the gateway, already built. */
export type HandlerParts = {
  /** The port the gateway listens on, known once it listens. */
  port: () => number;
  store: SessionStore;
  manifest: StaticManifest;
  /**
   * The dev server the page is proxied to, when the gateway was started with one. It decides the
   * page route and the policy of the page, and it is set once at start, never by a request.
   */
  devServer?: DevServerTarget | undefined;
  /** The limits of the hot-update sockets; they matter only with a dev server. */
  devSocketLimits: DevSocketLimits;
  target: BackendTarget;
  streams: LiveStreams;
  limits?: ProxyLimits | undefined;
  onUnexpectedError: (error: unknown) => void;
};

/** The limits of the listener itself: time in milliseconds, and a count of headers. */
export type ServerLimits = {
  /** How long a connection has to send its request headers. */
  headersTimeoutMs: number;
  /** How long a whole request may take to arrive. */
  requestTimeoutMs: number;
  /** How long an idle connection is kept for the next request. */
  keepAliveTimeoutMs: number;
  /** How many headers a request may have; the ones past it are dropped. */
  maxHeadersCount: number;
  /** How often the server looks for connections past a limit. */
  connectionsCheckIntervalMs: number;
};

/** Every limit the gateway has; any of them can be given, and a test gives small ones. */
export type GatewayLimits = Partial<ProxyLimits & ServerLimits & DevSocketLimits>;

/**
 * Where the page comes from: the built page's folder, read once at start, or a dev server on this
 * machine that the page and its modules are proxied to. Exactly one, so dev mode is chosen by
 * naming a dev server and by nothing else.
 */
export type PageSource =
  | { clientDir: string; devServer?: undefined }
  | {
      /**
       * An `http` URL with a port on 127.0.0.1, localhost or [::1] and nothing after it. Every
       * request and the hot-update socket still run the checks and the session; the page then gets
       * a relaxed policy (`DEV_CONTENT_SECURITY_POLICY_DIRECTIVES`) that production never serves.
       */
      devServer: string;
      clientDir?: undefined;
    };

/** What `startGateway` is given. Everything it needs comes in here: it reads no environment. */
export type GatewayOptions = PageSource & {
  /** The backend, an `http` URL on this machine: the verified server's address. */
  backendUrl: string;
  /** The backend's token. It is held by the gateway and sent to the backend only. */
  token: string;
  /**
   * Called with what a request's handling threw that nothing expected; that request is answered
   * with a fixed 500 and the gateway goes on. The error never holds the token. A callback that
   * throws is ignored: the request is still answered and the gateway still serves.
   */
  onUnexpectedError: (error: unknown) => void;
  /** Milliseconds from any fixed point, for session lifetimes; a test supplies its own. */
  now?: () => number;
  /** Cryptographically random bytes; a test may supply a deterministic source. */
  randomBytes?: (size: number) => Buffer;
  /** How often expired sessions are swept and their streams ended, in milliseconds. */
  sweepEveryMs?: number;
  /** The limits of the listener and of forwarded requests; a test supplies small ones. */
  limits?: GatewayLimits;
};

/** Whether a report reached its callback, and what the callback threw when it did not. */
export type ReportOutcome = { reported: true } | { reported: false; failure: unknown };

/** What the gateway's socket is bound to, as the system reports it once it listens. */
export type BoundAddress = { address: string; family: string; port: number };

/** A running gateway. */
export type Gateway = {
  /** `http://127.0.0.1:<port>`: the one address the browser is sent to, built from `bound`. */
  origin: string;
  /** The address the socket is really bound to: always `127.0.0.1`, IPv4, and a port. */
  bound: BoundAddress;
  /**
   * The address that opens the page with a fresh one-time code in its fragment. Each call issues a
   * new code and the one before it stops working; a code works once, for 120 seconds.
   */
  issueLaunchUrl: () => string;
  /** Stops listening, ends every connection and stream, and forgets every session. */
  close: () => Promise<void>;
};
