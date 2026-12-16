/**
 * What a request is for, decided from its method and path alone. The session, the route access and
 * the body limits are checked after this, per class.
 */
export type RouteClass =
  /** The page and its files: read-only, no session. */
  | 'page'
  /** The one-time code exchange: no session yet. */
  | 'login'
  /** The logout: needs the session it ends. */
  | 'logout'
  /** A read of the API: needs a session. */
  | 'api-read'
  /** A write, an upload or a stream of the API: needs a session. */
  | 'api-write'
  /** The dev server's hot-update socket, an upgrade request: needs a session. Dev mode only. */
  | 'dev-socket';

/** How the Sec-Fetch-Site header is judged for a class. */
export type FetchSiteRule =
  /** A top-level navigation: absent, `same-origin` or `none` pass. */
  | 'navigation'
  /** A request the page itself sent: `same-origin` only, and the header must be there. */
  | 'same-origin'
  /**
   * A WebSocket handshake: `same-origin` when the header is sent, and absent is allowed. Chrome
   * sends no Sec-Fetch-Site on a handshake, so the header cannot be demanded; what keeps another
   * site out is the Origin header, which a page cannot choose or leave out and which is required.
   */
  | 'same-origin-if-sent';

/** How the Origin header is judged for a class. */
export type OriginRule =
  /** Not looked at. */
  | 'ignored'
  /** Must be present and be the gateway's own origin. */
  | 'required'
  /** May be absent, but when sent must be the gateway's own origin. */
  | 'if-present';

/** What a class demands of a request's headers. */
export type RouteRule = {
  fetchSite: FetchSiteRule;
  origin: OriginRule;
  sessionRequired: boolean;
};

/** A request that passed the checks, split once so no later stage parses the target again. */
export type CheckedRequest = {
  routeClass: RouteClass;
  /** The path with no query string, as sent: nothing is decoded. */
  path: string;
  /** The query string with its `?`, or an empty string. */
  query: string;
  /** Whether the next stage must find a valid session before it goes on. */
  sessionRequired: boolean;
};

/** The answer of the checks: refuse (always the same fixed 403) or go on with the request. */
export type RequestCheck = { allowed: false } | { allowed: true; request: CheckedRequest };
