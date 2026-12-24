import { describe, expect, it } from 'vitest';
import type { AddressClass, UrlRefusal } from '../url-policy.types.js';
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

// Names that look local but are not reached: the rest of the local names are in the table of
// what is allowed, with where they are.
const LOCAL_NAMES: readonly Case[] = [
  ['http://intranet/', 'local-host-name'],
  ['http://wiki.corp/', 'local-host-name'],
  ['http://box.localdomain/', 'local-host-name'],
  ['http://x.home/', 'local-host-name'],
  ['http://x.private/', 'local-host-name'],
];

/** Addresses and names that are reached, and where they are: `[url, scope]`. */
const LOCAL_ALLOWED: readonly (readonly [string, AddressClass])[] = [
  ['http://localhost', 'loopback'],
  ['http://LOCALHOST:3000/admin', 'loopback'],
  ['http://localhost./', 'loopback'],
  ['http://localhost../', 'loopback'],
  ['http://foo.localhost/', 'loopback'],
  ['http://a.b.localhost:8080/', 'loopback'],
  ['http://%6c%6f%63%61%6c%68%6f%73%74/', 'loopback'],
  ['http://\uff4c\uff4f\uff43\uff41\uff4c\uff48\uff4f\uff53\uff54/', 'loopback'],
  ['http://localhost\u3002/', 'loopback'],
  ['http://127.0.0.1/', 'loopback'],
  ['http://127.1/', 'loopback'],
  ['http://127.255.255.255/', 'loopback'],
  ['http://127.0.0.1./', 'loopback'],
  ['http://127.000.000.001/', 'loopback'],
  ['http://2130706433/', 'loopback'],
  ['http://0x7f000001/', 'loopback'],
  ['http://0x7f.1/', 'loopback'],
  ['http://0177.0.0.1/', 'loopback'],
  ['http://017700000001/', 'loopback'],
  ['http://0x7f.0x0.0x0.0x1/', 'loopback'],
  ['http://%31%32%37.0.0.1/', 'loopback'],
  ['http://\uff11\uff12\uff17.\uff10.\uff10.\uff11/', 'loopback'],
  ['http://127.0.0.1:8080/?token=abc', 'loopback'],
  ['http://[::1]/', 'loopback'],
  ['http://[0:0:0:0:0:0:0:1]/', 'loopback'],
  ['http://[::ffff:127.0.0.1]/', 'loopback'],
  ['http://[::ffff:7f00:1]/', 'loopback'],
  ['http://[0:0:0:0:0:ffff:7f00:1]/', 'loopback'],
  ['http://[::1]:8080/?token=abc', 'loopback'],
  ['http://10.0.0.1/', 'lan'],
  ['http://10.255.255.255/', 'lan'],
  ['http://172.16.0.1/', 'lan'],
  ['http://172.31.255.255/', 'lan'],
  ['http://192.168.1.1/', 'lan'],
  ['http://3232235777/', 'lan'],
  ['http://167772161/', 'lan'],
  ['http://[::ffff:a00:1]/', 'lan'],
  ['http://[::ffff:c0a8:101]/', 'lan'],
  ['http://[fc00::1]/', 'lan'],
  ['http://[fd12:3456::1]/', 'lan'],
  ['http://printer.local/', 'lan'],
  ['http://nas.lan/', 'lan'],
  ['http://wiki.internal/', 'lan'],
  ['http://metadata.google.internal/computeMetadata/v1/', 'lan'],
  ['http://x.home.arpa/', 'lan'],
  ['http://home.arpa/', 'lan'],
  ['http://app.test/', 'lan'],
  ['http://router/', 'lan'],
  ['http://com/', 'lan'],
  ['https://LOCALHOST.LOCAL/', 'lan'],
  ['http://93.184.216.34/', 'public'],
  ['http://example.com/', 'public'],
];

const IPV4: readonly Case[] = [
  ['http://0.0.0.0/', 'non-public-address'],
  ['http://0/', 'non-public-address'],
  ['http://100.100.100.200/', 'non-public-address'],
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
  ['http://2852039166/', 'non-public-address'],
  ['http://0xa9fea9fe/', 'non-public-address'],
  ['http://0251.0376.0251.0376/', 'non-public-address'],
  ['http://169.254.169.254:8080/?token=abc', 'non-public-address'],
];

const IPV6: readonly Case[] = [
  ['http://[::]/', 'non-public-address'],
  ['http://[::ffff:a9fe:a9fe]/', 'non-public-address'],
  ['http://[::ffff:169.254.169.254]/', 'non-public-address'],
  ['http://[fd00:ec2::254]/', 'non-public-address'],
  ['http://[FD00:EC2:0:0:0:0:0:254]/', 'non-public-address'],
  ['http://[fd00:ec2:0::254]/', 'non-public-address'],
  ['http://[fd00:0ec2::0254]/', 'non-public-address'],
  ['http://[::127.0.0.1]/', 'non-public-address'],
  ['http://[fe80::1]/', 'non-public-address'],
  ['http://[febf::1]/', 'non-public-address'],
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
  ['http://[fe80::1]:8080/?token=abc', 'non-public-address'],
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

describe('the URL policy says where an address is', () => {
  it.each(LOCAL_ALLOWED)('reads %s as of class %s, for the agent', (url, scope) => {
    expect(decideUrl({ url, blockedOrigins: [] })).toMatchObject({ allowed: true, scope });
  });

  // A page reaches no further than where it is: public < lan < loopback.
  it.each(LOCAL_ALLOWED)(
    'lets a request of the right reach go to %s (class %s), and no other',
    (url, scope) => {
      const order: AddressClass[] = ['public', 'lan', 'loopback'];

      for (const [index, reach] of order.entries()) {
        const decision = decideUrl({ url, blockedOrigins: [], reach });

        if (index >= order.indexOf(scope)) {
          expect(decision).toMatchObject({ allowed: true, scope });
        } else {
          expect(decision).toEqual({ allowed: false, reason: 'address-not-reachable' });
        }
      }
    },
  );

  it('never reaches an address that is not public, LAN or loopback, whatever the reach', () => {
    for (const url of [
      'http://169.254.169.254/',
      'http://[fd00:ec2::254]/',
      'http://100.100.100.200/',
    ]) {
      expect(decideUrl({ url, blockedOrigins: [], reach: 'loopback' })).toEqual({
        allowed: false,
        reason: 'non-public-address',
      });
    }
  });

  it('lets a block list entry win over an address that is reached', () => {
    expect(
      decideUrl({ url: 'http://localhost:3000/', blockedOrigins: ['http://localhost:3000'] }),
    ).toEqual({ allowed: false, reason: 'blocked-origin' });
  });
});

describe('a refusal', () => {
  it('is a fixed code that never holds the URL, its query or any text of it', () => {
    const decision = decideUrl({
      url: 'http://169.254.169.254/?token=secret-query#secret-fragment',
      blockedOrigins: [],
    });

    expect(decision).toEqual({ allowed: false, reason: 'non-public-address' });
    expect(JSON.stringify(decision)).not.toContain('secret');
  });
});
