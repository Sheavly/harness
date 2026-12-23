import { describe, expect, it } from 'vitest';
import type { UrlRefusal } from '../url-policy.types.js';
import { decideUrl } from '../url-policy.utils.js';

type Case = readonly [input: unknown, reason: UrlRefusal];

function refusalOf(input: unknown): unknown {
  const decision = decideUrl({ url: input, blockedOrigins: [] });

  return decision.allowed ? 'allowed' : decision.reason;
}

function table(cases: readonly Case[]) {
  return cases.map(([input, reason]) => ({ label: JSON.stringify(input), input, reason }));
}

const SCHEMES: readonly Case[] = [
  ['file:///etc/passwd', 'scheme-not-allowed'],
  ['file://localhost/etc/passwd', 'scheme-not-allowed'],
  ['FILE:///C:/Windows/win.ini', 'scheme-not-allowed'],
  ['data:text/html,<h1>x</h1>', 'scheme-not-allowed'],
  ['data:text/html;base64,PGgxPng8L2gxPg==', 'scheme-not-allowed'],
  ['javascript:alert(1)', 'scheme-not-allowed'],
  ['JavaScript:alert(1)', 'scheme-not-allowed'],
  ['blob:https://example.com/3b2f1c1e', 'scheme-not-allowed'],
  ['ftp://example.com/file', 'scheme-not-allowed'],
  ['chrome://settings', 'scheme-not-allowed'],
  ['chrome-extension://abcdefgh/page.html', 'scheme-not-allowed'],
  ['devtools://devtools/bundled/inspector.html', 'scheme-not-allowed'],
  ['view-source:https://example.com', 'scheme-not-allowed'],
  ['about:config', 'scheme-not-allowed'],
  ['about:blank#x', 'scheme-not-allowed'],
  ['about:blank?x', 'scheme-not-allowed'],
  ['ws://example.com/socket', 'scheme-not-allowed'],
  ['wss://example.com/socket', 'scheme-not-allowed'],
  ['mailto:someone@example.com', 'scheme-not-allowed'],
  ['tel:+123456789', 'scheme-not-allowed'],
  ['filesystem:https://example.com/temporary/x', 'scheme-not-allowed'],
  ['gopher://example.com/', 'scheme-not-allowed'],
];

const MALFORMED: readonly Case[] = [
  ['', 'invalid-url'],
  ['not a url', 'invalid-url'],
  ['example.com', 'invalid-url'],
  ['//example.com', 'invalid-url'],
  ['/etc/passwd', 'invalid-url'],
  ['http://', 'invalid-url'],
  ['https:///', 'invalid-url'],
  ['http://[::1', 'invalid-url'],
  ['http://[1:2:3]/', 'invalid-url'],
  ['http://1.2.3.256/', 'invalid-url'],
  ['http://999999999999/', 'invalid-url'],
  ['http://exa mple.com/', 'invalid-url'],
  [' https://example.com', 'invalid-url'],
  ['https://example.com ', 'invalid-url'],
  ['https://example.com\n', 'invalid-url'],
  ['https://exa\tmple.com', 'invalid-url'],
  ['java\nscript:alert(1)', 'invalid-url'],
  ['jav\tascript:alert(1)', 'invalid-url'],
  ['https://example.com/a b', 'invalid-url'],
  ['https://example.com/\u0000', 'invalid-url'],
  ['https://example.com/\u007f', 'invalid-url'],
  ['https://example.com/\u0085', 'invalid-url'],
  ['https://exam\u200Bple.com', 'invalid-url'],
  ['https://example.com\u2028', 'invalid-url'],
  ['https://example.com\u00a0', 'invalid-url'],
  ['https://example.com\ufeff', 'invalid-url'],
  ['http://example.com\\@evil.com', 'invalid-url'],
  ['https:\\\\example.com', 'invalid-url'],
  ['https://example.com/a\\b', 'invalid-url'],
  ['https://ex%00ample.com/', 'invalid-url'],
  ['http://%zz.com/', 'invalid-url'],
  ['http://:80/', 'invalid-url'],
  ['https://example.com:65536/', 'invalid-url'],
  ['https://example.com:99999999/', 'invalid-url'],
  [null, 'invalid-url'],
  [undefined, 'invalid-url'],
  [42, 'invalid-url'],
  [{}, 'invalid-url'],
  [['https://example.com'], 'invalid-url'],
  [{ toString: () => 'https://example.com' }, 'invalid-url'],
  [new URL('https://example.com'), 'invalid-url'],
];

const CREDENTIALS: readonly Case[] = [
  ['http://good@evil.com/', 'credentials-not-allowed'],
  ['https://user:pass@example.com/', 'credentials-not-allowed'],
  ['https://good.com@evil.com/', 'credentials-not-allowed'],
  ['https://good.com:80@evil.com/', 'credentials-not-allowed'],
  ['https://:pass@example.com/', 'credentials-not-allowed'],
  ['https://user@example.com/', 'credentials-not-allowed'],
  ['https://example.com@127.0.0.1/', 'credentials-not-allowed'],
  ['https://user@localhost/', 'credentials-not-allowed'],
];

const LOCAL_NAMES: readonly Case[] = [
  ['http://localhost', 'local-host-name'],
  ['http://LOCALHOST:3000/admin', 'local-host-name'],
  ['http://localhost./', 'local-host-name'],
  ['http://localhost../', 'local-host-name'],
  ['http://foo.localhost/', 'local-host-name'],
  ['http://a.b.localhost:8080/', 'local-host-name'],
  ['http://printer.local/', 'local-host-name'],
  ['http://nas.lan/', 'local-host-name'],
  ['http://wiki.internal/', 'local-host-name'],
  ['http://metadata.google.internal/computeMetadata/v1/', 'local-host-name'],
  ['http://x.home.arpa/', 'local-host-name'],
  ['http://home.arpa/', 'local-host-name'],
  ['http://router/', 'local-host-name'],
  ['http://intranet/', 'local-host-name'],
  ['http://wiki.corp/', 'local-host-name'],
  ['http://box.localdomain/', 'local-host-name'],
  ['http://%6c%6f%63%61%6c%68%6f%73%74/', 'local-host-name'],
  ['http://\uff4c\uff4f\uff43\uff41\uff4c\uff48\uff4f\uff53\uff54/', 'local-host-name'],
  ['http://localhost\u3002/', 'local-host-name'],
  ['https://LOCALHOST.LOCAL/', 'local-host-name'],
  ['http://com/', 'local-host-name'],
];

const IPV4: readonly Case[] = [
  ['http://127.0.0.1/', 'non-public-address'],
  ['http://127.1/', 'non-public-address'],
  ['http://127.255.255.255/', 'non-public-address'],
  ['http://127.0.0.1./', 'non-public-address'],
  ['http://127.000.000.001/', 'non-public-address'],
  ['http://0.0.0.0/', 'non-public-address'],
  ['http://0/', 'non-public-address'],
  ['http://10.0.0.1/', 'non-public-address'],
  ['http://10.255.255.255/', 'non-public-address'],
  ['http://172.16.0.1/', 'non-public-address'],
  ['http://172.31.255.255/', 'non-public-address'],
  ['http://192.168.1.1/', 'non-public-address'],
  ['http://169.254.169.254/latest/meta-data/', 'non-public-address'],
  ['http://169.254.0.1/', 'non-public-address'],
  ['http://100.64.0.1/', 'non-public-address'],
  ['http://100.127.255.255/', 'non-public-address'],
  ['http://192.0.0.1/', 'non-public-address'],
  ['http://192.0.2.1/', 'non-public-address'],
  ['http://198.18.0.1/', 'non-public-address'],
  ['http://198.19.255.255/', 'non-public-address'],
  ['http://198.51.100.1/', 'non-public-address'],
  ['http://203.0.113.1/', 'non-public-address'],
  ['http://224.0.0.1/', 'non-public-address'],
  ['http://239.255.255.255/', 'non-public-address'],
  ['http://240.0.0.1/', 'non-public-address'],
  ['http://255.255.255.255/', 'non-public-address'],
  ['http://2130706433/', 'non-public-address'],
  ['http://0x7f000001/', 'non-public-address'],
  ['http://0x7f.1/', 'non-public-address'],
  ['http://0177.0.0.1/', 'non-public-address'],
  ['http://017700000001/', 'non-public-address'],
  ['http://0x7f.0x0.0x0.0x1/', 'non-public-address'],
  ['http://2852039166/', 'non-public-address'],
  ['http://0xa9fea9fe/', 'non-public-address'],
  ['http://0251.0376.0251.0376/', 'non-public-address'],
  ['http://3232235777/', 'non-public-address'],
  ['http://167772161/', 'non-public-address'],
  ['http://%31%32%37.0.0.1/', 'non-public-address'],
  ['http://\uff11\uff12\uff17.\uff10.\uff10.\uff11/', 'non-public-address'],
  ['http://127.0.0.1:8080/?token=abc', 'non-public-address'],
];

const IPV6: readonly Case[] = [
  ['http://[::1]/', 'non-public-address'],
  ['http://[::]/', 'non-public-address'],
  ['http://[0:0:0:0:0:0:0:1]/', 'non-public-address'],
  ['http://[::ffff:127.0.0.1]/', 'non-public-address'],
  ['http://[::ffff:7f00:1]/', 'non-public-address'],
  ['http://[0:0:0:0:0:ffff:7f00:1]/', 'non-public-address'],
  ['http://[::ffff:a00:1]/', 'non-public-address'],
  ['http://[::ffff:c0a8:101]/', 'non-public-address'],
  ['http://[::ffff:a9fe:a9fe]/', 'non-public-address'],
  ['http://[::127.0.0.1]/', 'non-public-address'],
  ['http://[fe80::1]/', 'non-public-address'],
  ['http://[febf::1]/', 'non-public-address'],
  ['http://[fc00::1]/', 'non-public-address'],
  ['http://[fd12:3456::1]/', 'non-public-address'],
  ['http://[fec0::1]/', 'non-public-address'],
  ['http://[ff02::1]/', 'non-public-address'],
  ['http://[64:ff9b::7f00:1]/', 'non-public-address'],
  ['http://[64:ff9b::a00:1]/', 'non-public-address'],
  ['http://[64:ff9b:1::1]/', 'non-public-address'],
  ['http://[2002:7f00:1::]/', 'non-public-address'],
  ['http://[2002:a00:1::1]/', 'non-public-address'],
  ['http://[2002:a9fe:a9fe::]/', 'non-public-address'],
  ['http://[2001:db8::1]/', 'non-public-address'],
  ['http://[2001::1]/', 'non-public-address'],
  ['http://[2001:1::1]/', 'non-public-address'],
  ['http://[100::1]/', 'non-public-address'],
  ['http://[3fff::1]/', 'non-public-address'],
  ['http://[1::1]/', 'non-public-address'],
  ['http://[4000::1]/', 'non-public-address'],
  ['http://[8000::1]/', 'non-public-address'],
  ['http://[::1]:8080/?token=abc', 'non-public-address'],
];

describe.each([
  ['a scheme that is not http or https', SCHEMES],
  ['a URL that does not parse, or hides something from the parser', MALFORMED],
  ['a URL with credentials', CREDENTIALS],
  ['a host that is local by name', LOCAL_NAMES],
  ['an IPv4 address that is not public, however it is written', IPV4],
  ['an IPv6 address that is not public, however it is written', IPV6],
])('the URL policy refuses %s', (_title, cases) => {
  it.each(table(cases))('refuses $label with $reason', ({ input, reason }) => {
    expect(refusalOf(input)).toBe(reason);
  });
});

describe('the URL policy length limit', () => {
  const prefix = 'https://example.com/';

  it('refuses a URL longer than 2048 characters without parsing it', () => {
    expect(refusalOf(prefix + 'a'.repeat(2029))).toBe('url-too-long');
    expect(refusalOf(prefix + 'a'.repeat(100_000))).toBe('url-too-long');
  });

  it('allows a URL of exactly 2048 characters', () => {
    expect(refusalOf(prefix + 'a'.repeat(2028))).toBe('allowed');
  });
});

describe('a refusal', () => {
  it('is a fixed code that never holds the URL, its query or any text of it', () => {
    const decision = decideUrl({
      url: 'http://127.0.0.1/?token=secret-query#secret-fragment',
      blockedOrigins: [],
    });

    expect(decision).toEqual({ allowed: false, reason: 'non-public-address' });
    expect(JSON.stringify(decision)).not.toContain('secret');
  });
});
