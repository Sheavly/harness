/**
 * The built page is missing or unusable: its folder has no `index.html`, or holds more or larger
 * files than a page should. Raised at start, before the gateway listens; the message says what to
 * do and names no path.
 */
export class ClientNotBuiltError extends Error {
  override name = 'ClientNotBuiltError';
}

/**
 * The gateway was given a backend it must not talk to: not an `http` URL on this machine, or no
 * token. Raised before anything listens. The message holds no value, since one of them is the
 * token and the other tells where it goes.
 */
export class BackendTargetError extends Error {
  override name = 'BackendTargetError';
}

/**
 * The backend's answer carried the token verbatim, so it was not passed on. The message holds no
 * part of the answer, since that is where the token was.
 */
export class TokenInResponseError extends Error {
  override name = 'TokenInResponseError';
}

/** A request body grew past its route's limit while it streamed. It carries no request data. */
export class BodyTooLargeError extends Error {
  override name = 'BodyTooLargeError';
}

/** A request body stopped arriving for too long before it was complete. */
export class BodyIdleError extends Error {
  override name = 'BodyIdleError';
}

/**
 * The gateway could not start listening. The message names no address; the cause is the system's
 * error, which holds none of the gateway's secrets either.
 */
export class GatewayStartError extends Error {
  override name = 'GatewayStartError';
}

/**
 * The gateway was given a dev server it must not proxy to: not an `http` URL with a port on this
 * machine, or one that carries more than an address. Raised before anything listens; the message
 * names no value.
 */
export class DevServerError extends Error {
  override name = 'DevServerError';
}
