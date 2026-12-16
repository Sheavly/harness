/**
 * The page's Content-Security-Policy, one directive per entry so a review reads them one by one;
 * they are joined with `; `. A page that needs more than this is changed here, in review, never at
 * a call site.
 */
export const CONTENT_SECURITY_POLICY_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob:",
  'media-src blob:',
  "connect-src 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "require-trusted-types-for 'script'",
] as const;

/** The directive separator of a Content-Security-Policy header. */
export const CONTENT_SECURITY_POLICY_SEPARATOR = '; ';

/** The name of the Content-Security-Policy header. */
export const CONTENT_SECURITY_POLICY_HEADER = 'content-security-policy';

/**
 * The headers every gateway response carries, whatever its status: no sniffing, no referrer,
 * same-origin isolation, and no caching (a response may hold a conversation). No CORS header is
 * ever set: nothing cross-origin may read these responses.
 */
export const FIXED_SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'cache-control': 'no-store',
} as const;
