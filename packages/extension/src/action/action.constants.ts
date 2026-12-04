/**
 * How long one action may run before the call is answered as `timeout` and the handler's signal
 * aborts. A handler that ignores the signal keeps running in the background; the call does not wait
 * for it.
 */
export const ACTION_TIMEOUT_MS = 30_000;

/**
 * The most bytes an action's answer may hold once serialized as JSON: the same bound a request body
 * has on the server, so what one side may send the other may send back.
 */
export const MAX_ACTION_RESPONSE_BYTES = 5_000_000;

/** What a failed call says of itself in its message: nothing of the cause, which is in `cause`. */
export const REASON_TEXT = {
  timeout: 'ran past its time',
  aborted: 'was cancelled by its caller',
  failed: 'failed',
} as const;

/** The most schema issues a refused request's message lists; the rest are only counted. */
export const MAX_REPORTED_ISSUES = 10;
