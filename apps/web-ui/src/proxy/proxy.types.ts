/** The time limits of one forwarded request, in milliseconds; a test passes small ones. */
export type ProxyLimits = {
  /** How long the backend has to accept the connection. */
  connectMs: number;
  /** How long the backend has to start its answer. */
  responseMs: number;
  /** How long a request body may go without a byte. */
  bodyIdleMs: number;
};

/** What a request's headers say about its body, judged against the route. */
export type BodyFraming =
  /** The headers break the route's rules: refuse with the fixed 403. */
  | { kind: 'refuse' }
  /** The body is declared larger than the route allows: refuse with the fixed 413. */
  | { kind: 'too_large' }
  /** The body may go on; `hasBody` says whether any is coming. */
  | {
      kind: 'ok';
      hasBody: boolean;
      contentType: string | undefined;
      contentLength: string | undefined;
    };
