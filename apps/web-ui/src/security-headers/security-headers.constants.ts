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

/**
 * The Content-Security-Policy of a page served through a dev server, and of nothing else: the
 * gateway uses it only when it was started with a dev server, and never because of anything a
 * request says. It is the policy above with exactly three differences, each of which Vite's own
 * output needs; every other directive is the same string on purpose.
 *
 * - `script-src 'self' 'unsafe-inline'`: `@vitejs/plugin-react` writes a module script into
 *   `index.html` that installs React Refresh before the page's own modules run. A hash would
 *   change with the plugin, so the policy allows inline script.
 * - `style-src 'self' 'unsafe-inline'`: Vite's client puts a page's styles in `<style>` elements
 *   as it loads and updates them, and its error overlay styles itself inline.
 * - `require-trusted-types-for 'script'` is left out: the error overlay assigns `innerHTML`, a
 *   sink Trusted Types would refuse. The page's own source is held to that by the lint rules
 *   and by the production build, which runs under the full policy.
 *
 * `connect-src 'self'` is kept: the hot-update socket opens to the gateway's own origin, so the
 * browser is never allowed to talk to the dev server directly.
 */
export const DEV_CONTENT_SECURITY_POLICY_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob:",
  'media-src blob:',
  "connect-src 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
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
