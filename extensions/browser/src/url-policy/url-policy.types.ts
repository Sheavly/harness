/**
 * An origin in its one canonical form, `scheme://host[:port]`: lower case, the host in punycode,
 * no trailing dot, the default port left out, an IPv6 host in brackets. `about:blank` is the one
 * exception: it names no host, and stands for itself.
 */
export type BrowserOrigin = string;

/**
 * Where an address is: on this machine (`loopback`), on the local network (`lan`) or on the
 * public internet (`public`). It is also how far a request may reach (its initiator's `reach`):
 * a public page reaches only public addresses, a LAN page LAN and public ones, a loopback page
 * all three, as the browsers' Private Network Access does.
 */
export type AddressClass = 'public' | 'lan' | 'loopback';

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
  | 'address-not-reachable'
  | 'blocked-origin';

/**
 * The answer for one URL. `url` is the address to visit: the parsed and normalised form (no
 * fragment, no trailing dot on the host), and the only form a caller may use afterwards. The
 * string that was checked is never visited, so what was checked is what is requested. `scope` is
 * where the address is, which is how far anything it loads may reach in turn.
 */
export type UrlDecision =
  | { allowed: true; origin: BrowserOrigin; url: string; scope: AddressClass }
  | { allowed: false; reason: UrlRefusal };

/**
 * What a host is: where it is and how its addresses are found (`none`: it is an address, or a
 * name on this machine, and needs no lookup; `private`: it is looked up and every address must be
 * private or loopback; `public`: it is looked up and every address must be public), or why it is
 * never reached.
 */
export type HostClass =
  { scope: AddressClass; lookup: 'none' | 'private' | 'public' } | { refusal: UrlRefusal };

/** An origin list from the settings, read: the canonical origins and how many entries were not one. */
export type OriginList = {
  origins: readonly BrowserOrigin[];
  rejected: number;
};
