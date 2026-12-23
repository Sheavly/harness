import type { RouteName } from '@sheavly/protocol/api/api.types';

/** Whether the gateway passes a route of the API on to the backend. */
export type RouteAccess =
  /** The web UI needs it: the gateway forwards it, with the token. */
  | 'forward'
  /** The web UI does not need it: the gateway answers as if it did not exist. */
  | 'withhold';

/** What the body of a request to a route is, from the route's own declaration. */
export type BodyKind =
  /** None: a request with a body is refused. */
  | 'none'
  /** JSON, as the route's schema says; the backend validates it. */
  | 'json'
  /** A file's bytes, its name in the query string. */
  | 'raw';

/** A forwarded route, as the matcher and the proxy need it, derived from the route table. */
export type ForwardedRoute = {
  name: RouteName;
  /** Upper case, as the browser sends it. */
  method: string;
  /** The path split on `/`, a `{param}` kept as written. */
  segments: readonly string[];
  bodyKind: BodyKind;
  /** The most body bytes accepted, declared or counted. */
  maxBodyBytes: number;
  /** Whether the backend wants the token: false for a route that answers without one. */
  needsToken: boolean;
  /**
   * Whether the answer is a stream with no end of its own: server-sent events, or the live frames'
   * binary stream. Its headers are sent at once, and it ends with the session that opened it.
   */
  isStream: boolean;
  /**
   * Whether the answer is the live frames' binary stream: a stranger's bytes that no page ever
   * renders, so it carries a download's inert policy though it is no file.
   */
  isFrames: boolean;
  /** Whether the answer is a stored file, whose own Content-Security-Policy is kept. */
  isDownload: boolean;
  /** The only query keys the route takes; empty for a route that takes none. */
  queryKeys: readonly string[];
};

/** A request matched to a forwarded route: what to ask the backend for. */
export type MatchedRoute = {
  route: ForwardedRoute;
  /**
   * The backend path and query, rebuilt from the route, its checked params and its declared query
   * keys: never the string the browser sent.
   */
  upstreamTarget: string;
};
