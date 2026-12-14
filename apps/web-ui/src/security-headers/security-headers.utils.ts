import {
  CONTENT_SECURITY_POLICY_DIRECTIVES,
  CONTENT_SECURITY_POLICY_HEADER,
  CONTENT_SECURITY_POLICY_SEPARATOR,
  DEV_CONTENT_SECURITY_POLICY_DIRECTIVES,
  FIXED_SECURITY_HEADERS,
} from './security-headers.constants.js';

/**
 * The security headers for one response, lower-case names. A fresh object every call, so a caller
 * that adds its own headers cannot change what the next response carries. `devServer` selects the
 * relaxed policy of a page served through a dev server; it is true only where the gateway was
 * started with one, never from anything a request says, and every other call gets the production
 * policy.
 */
export function securityHeaders(params: { devServer?: boolean } = {}): Record<string, string> {
  const directives = params.devServer
    ? DEV_CONTENT_SECURITY_POLICY_DIRECTIVES
    : CONTENT_SECURITY_POLICY_DIRECTIVES;

  return {
    ...FIXED_SECURITY_HEADERS,
    [CONTENT_SECURITY_POLICY_HEADER]: directives.join(CONTENT_SECURITY_POLICY_SEPARATOR),
  };
}
