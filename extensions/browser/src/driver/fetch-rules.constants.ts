/** The kinds of resource that are always fetched in CORS mode, whatever the address they start at. */
export const CORS_TYPES: readonly string[] = ['fetch', 'xhr', 'eventsource', 'font'];

/**
 * The response headers that act on the origin of the page once the browser reads the answer as that
 * origin's: they are not given to it from a chain that left the origin. `Set-Cookie` and
 * `Set-Cookie2` plant a cookie for the page's host; `Clear-Site-Data` wipes its cookies and
 * storage; `Strict-Transport-Security` pins its host to https; `Service-Worker-Allowed` widens
 * what a worker may control; `Accept-CH` and `Critical-CH` set which client hints the host is
 * sent; `NEL`, `Report-To` and `Reporting-Endpoints` send reports of the page's origin to the other
 * origin; `Refresh` and `Link` navigate or preload for the page; a `Content-Security-Policy` names
 * the other origin's report endpoint and sets the policy of a worker script it served.
 */
export const ORIGIN_ACTING_RESPONSE_HEADERS: readonly string[] = [
  'set-cookie',
  'set-cookie2',
  'clear-site-data',
  'strict-transport-security',
  'service-worker-allowed',
  'accept-ch',
  'critical-ch',
  'nel',
  'report-to',
  'reporting-endpoints',
  'refresh',
  'link',
  'content-security-policy',
  'content-security-policy-report-only',
];

/** The methods a cross-origin request may use without being allowed first. */
export const CORS_SAFELISTED_METHODS: readonly string[] = ['GET', 'HEAD', 'POST'];

/** The content types a cross-origin request may carry without being allowed first. */
export const CORS_SAFELISTED_CONTENT_TYPES: readonly string[] = [
  'application/x-www-form-urlencoded',
  'multipart/form-data',
  'text/plain',
];

/** The request headers the browser sets itself, which a page did not choose and no preflight asks about. */
export const BROWSER_SET_HEADERS: readonly string[] = [
  'accept',
  'accept-language',
  'content-language',
  'content-type',
  'content-length',
  'host',
  'connection',
  'user-agent',
  'referer',
  'origin',
  'cookie',
  'cache-control',
  'pragma',
  'range',
  'priority',
  'upgrade-insecure-requests',
  'accept-encoding',
];

/** The families of headers the browser sets itself (client hints and fetch metadata). */
export const BROWSER_SET_HEADER_PREFIXES: readonly string[] = ['sec-'];
