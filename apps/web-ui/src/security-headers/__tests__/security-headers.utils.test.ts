import { describe, expect, it } from 'vitest';
import { securityHeaders } from '../security-headers.utils.js';

// The policy of the UI framework spec, written out in full so a change to the constant is a
// change to this test too.
const SPEC_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src blob:; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; require-trusted-types-for 'script'";

describe('the security headers', () => {
  it('carry the content security policy of the spec, verbatim', () => {
    expect(securityHeaders()['content-security-policy']).toBe(SPEC_POLICY);
  });

  it('carry no sniffing, no referrer, same-origin isolation and no caching', () => {
    expect(securityHeaders()).toEqual({
      'content-security-policy': SPEC_POLICY,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'no-store',
    });
  });

  it('never allow another origin: no CORS header, no inline script, no eval, no framing', () => {
    const headers = securityHeaders();
    const policy = headers['content-security-policy'] ?? '';

    expect(Object.keys(headers).filter((name) => name.startsWith('access-control-'))).toEqual([]);
    expect(policy).not.toContain('unsafe-inline');
    expect(policy).not.toContain('unsafe-eval');
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("require-trusted-types-for 'script'");
  });

  it('give each caller its own object, so one response cannot change the next', () => {
    const first = securityHeaders();

    first['content-security-policy'] = 'tampered';
    first['set-cookie'] = 'x=1';

    expect(securityHeaders()['content-security-policy']).toBe(SPEC_POLICY);
    expect(securityHeaders()['set-cookie']).toBeUndefined();
  });
});
