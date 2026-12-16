/**
 * What a gateway client adds to every request: the session cookie goes to the page's own origin
 * and no other (the only credential it has), and a redirect is an error, since a gateway never
 * sends one and following it would carry the cookie's request somewhere else.
 */
export const GATEWAY_REQUEST_INIT = {
  credentials: 'same-origin',
  redirect: 'error',
} as const satisfies RequestInit;
