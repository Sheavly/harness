import {
  CONTENT_SECURITY_POLICY_DIRECTIVES,
  CONTENT_SECURITY_POLICY_HEADER,
  CONTENT_SECURITY_POLICY_SEPARATOR,
  FIXED_SECURITY_HEADERS,
} from './security-headers.constants.js';

/**
 * The security headers for one response, lower-case names. A fresh object every call, so a caller
 * that adds its own headers cannot change what the next response carries.
 */
export function securityHeaders(): Record<string, string> {
  return {
    ...FIXED_SECURITY_HEADERS,
    [CONTENT_SECURITY_POLICY_HEADER]: CONTENT_SECURITY_POLICY_DIRECTIVES.join(
      CONTENT_SECURITY_POLICY_SEPARATOR,
    ),
  };
}
