/**
 * An origin in its one canonical form, `scheme://host[:port]`: lower case, the host in punycode,
 * no trailing dot, the default port left out, an IPv6 host in brackets. `about:blank` is the one
 * exception: it names no host, and stands for itself.
 */
export type BrowserOrigin = string;

/**
 * Why a URL is refused. Always one of these fixed codes: never the URL, a part of it or a
 * message, so a refusal can be shown, logged and sent to the model without leaking the query or
 * the page the URL came from.
 */
export type UrlRefusal =
  | 'invalid-url'
  | 'url-too-long'
  | 'scheme-not-allowed'
  | 'credentials-not-allowed'
  | 'local-host-name'
  | 'non-public-address'
  | 'blocked-origin';

/**
 * The answer for one URL. `url` is the address to visit: the parsed and normalised form (no
 * fragment, no trailing dot on the host), and the only form a caller may use afterwards. The
 * string that was checked is never visited, so what was checked is what is requested.
 */
export type UrlDecision =
  { allowed: true; origin: BrowserOrigin; url: string } | { allowed: false; reason: UrlRefusal };

/** An origin list from the settings, read: the canonical origins and how many entries were not one. */
export type OriginList = {
  origins: readonly BrowserOrigin[];
  rejected: number;
};
