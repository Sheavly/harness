import { describe, expect, it } from 'vitest';
import { decideUrl, parseOriginList } from '../url-policy.utils.js';

type Allowed = readonly [input: string, origin: string, url: string];

const CANONICAL: readonly Allowed[] = [
  ['https://example.com', 'https://example.com', 'https://example.com/'],
  ['HTTPS://Example.COM/Path?q=1#frag', 'https://example.com', 'https://example.com/Path?q=1'],
  ['https://example.com:443/', 'https://example.com', 'https://example.com/'],
  ['http://example.com:80', 'http://example.com', 'http://example.com/'],
  ['http://example.com:8080/x', 'http://example.com:8080', 'http://example.com:8080/x'],
  ['https://example.com:65535/', 'https://example.com:65535', 'https://example.com:65535/'],
  ['https://example.com./', 'https://example.com', 'https://example.com/'],
  ['https://example.com../x', 'https://example.com', 'https://example.com/x'],
  ['https://example.com/a/../b', 'https://example.com', 'https://example.com/b'],
  ['http:example.com', 'http://example.com', 'http://example.com/'],
  ['http://@example.com/', 'http://example.com', 'http://example.com/'],
  ['https://sub.example.co.uk/a', 'https://sub.example.co.uk', 'https://sub.example.co.uk/a'],
  ['https://B\u00dcCHER.de/', 'https://xn--bcher-kva.de', 'https://xn--bcher-kva.de/'],
  ['https://xn--bcher-kva.de/', 'https://xn--bcher-kva.de', 'https://xn--bcher-kva.de/'],
  ['http://8.8.8.8/', 'http://8.8.8.8', 'http://8.8.8.8/'],
  ['http://0x8.8.8.8/', 'http://8.8.8.8', 'http://8.8.8.8/'],
  ['http://134744072/', 'http://8.8.8.8', 'http://8.8.8.8/'],
  [
    'https://[2606:4700:4700::1111]:8443/',
    'https://[2606:4700:4700::1111]:8443',
    'https://[2606:4700:4700::1111]:8443/',
  ],
  [
    'https://[2001:4860:4860::8888]/',
    'https://[2001:4860:4860::8888]',
    'https://[2001:4860:4860::8888]/',
  ],
  ['https://[2001:200::1]/', 'https://[2001:200::1]', 'https://[2001:200::1]/'],
  ['https://[2002:808:808::]/', 'https://[2002:808:808::]', 'https://[2002:808:808::]/'],
  ['https://[::ffff:808:808]/', 'https://[::ffff:808:808]', 'https://[::ffff:808:808]/'],
  ['https://[64:ff9b::808:808]/', 'https://[64:ff9b::808:808]', 'https://[64:ff9b::808:808]/'],
  ['about:blank', 'about:blank', 'about:blank'],
];

const PUBLIC_EDGES = [
  '9.255.255.255',
  '11.0.0.1',
  '100.63.255.255',
  '100.128.0.0',
  '126.255.255.255',
  '128.0.0.1',
  '169.253.0.1',
  '169.255.0.1',
  '172.15.255.255',
  '172.32.0.0',
  '192.167.1.1',
  '192.169.0.1',
  '198.17.255.255',
  '198.20.0.0',
  '223.255.255.255',
  '1.1.1.1',
];

describe('the URL policy allows a public page', () => {
  it.each(CANONICAL.map(([input, origin, url]) => ({ input, origin, url })))(
    'allows $input as the origin $origin and visits $url',
    ({ input, origin, url }) => {
      expect(decideUrl({ url: input, blockedOrigins: [] })).toMatchObject({
        allowed: true,
        origin,
        url,
        scope: 'public',
      });
    },
  );

  it.each(PUBLIC_EDGES)('allows the public address %s next to a refused range', (address) => {
    expect(decideUrl({ url: `http://${address}/`, blockedOrigins: [] }).allowed).toBe(true);
  });

  it('gives a visit address whose origin is the origin it reports', () => {
    for (const [input] of CANONICAL.filter(([, origin]) => origin !== 'about:blank')) {
      const decision = decideUrl({ url: input, blockedOrigins: [] });

      expect(decision.allowed && new URL(decision.url).origin).toBe(
        decision.allowed && new URL(decision.origin).origin,
      );
    }
  });

  it('visits the normalised address, not the string it was given', () => {
    const decision = decideUrl({ url: 'HTTP://Example.COM:80/a#secret', blockedOrigins: [] });

    expect(decision).toEqual({
      allowed: true,
      origin: 'http://example.com',
      url: 'http://example.com/a',
      scope: 'public',
    });
  });
});

describe('the URL policy block list', () => {
  const blocked = ['https://evil.com', 'https://evil.com:8443', 'https://xn--bcher-kva.de'];

  it.each([
    'https://evil.com',
    'https://EVIL.com/path?x=1',
    'https://evil.com.',
    'https://evil.com:443/',
    'https://evil.com#frag',
    'https://evil.com:8443/',
    'https://B\u00dcCHER.de/',
  ])('refuses %s as a blocked origin', (url) => {
    expect(decideUrl({ url, blockedOrigins: blocked })).toEqual({
      allowed: false,
      reason: 'blocked-origin',
    });
  });

  it.each(['http://evil.com', 'https://sub.evil.com', 'https://evil.com:9000', 'https://evil.org'])(
    'does not refuse %s, which is another origin',
    (url) => {
      expect(decideUrl({ url, blockedOrigins: blocked }).allowed).toBe(true);
    },
  );

  it('wins over everything the policy would allow, a local address too, and a built-in refusal is not turned into one', () => {
    expect(decideUrl({ url: 'http://127.0.0.1/', blockedOrigins: ['http://127.0.0.1'] })).toEqual({
      allowed: false,
      reason: 'blocked-origin',
    });
    expect(
      decideUrl({ url: 'http://169.254.169.254/', blockedOrigins: ['http://169.254.169.254'] }),
    ).toEqual({ allowed: false, reason: 'non-public-address' });
  });
});

describe('reading an origin setting', () => {
  it('reads each entry into its canonical origin', () => {
    expect(
      parseOriginList([
        'HTTPS://Example.com:443/',
        'http://example.com:8080',
        'https://B\u00dcCHER.de',
        'https://[2606:4700:4700::1111]/',
      ]),
    ).toEqual({
      origins: [
        'https://example.com',
        'http://example.com:8080',
        'https://xn--bcher-kva.de',
        'https://[2606:4700:4700::1111]',
      ],
      rejected: 0,
    });
  });

  it.each([
    'example.com',
    'https://example.com/path',
    'https://example.com/?q=1',
    'https://example.com?',
    'https://example.com/#frag',
    'https://user@example.com',
    'ftp://example.com',
    'file:///etc/passwd',
    'https://exa mple.com',
    '',
    '*',
  ])('rejects %j, which is not exactly an origin, and counts it', (entry) => {
    expect(parseOriginList([entry])).toEqual({ origins: [], rejected: 1 });
  });

  it('keeps a localhost entry as an origin, and the page is a loopback one', () => {
    expect(parseOriginList(['http://localhost:3000']).origins).toEqual(['http://localhost:3000']);
    expect(decideUrl({ url: 'http://localhost:3000/', blockedOrigins: [] })).toMatchObject({
      allowed: true,
      scope: 'loopback',
    });
  });
});

/** Every string made by taking one option from each list in turn. */
function combine(lists: readonly (readonly string[])[]): string[] {
  return lists.reduce<string[]>(
    (prefixes, options) => prefixes.flatMap((prefix) => options.map((option) => prefix + option)),
    [''],
  );
}

describe('the URL policy on hostile input of every shape', () => {
  const schemes = ['http', 'https', 'file', 'javascript', 'data', 'HTTP', 'hTTps', ''];
  const separators = [':', '://', ':/', ':\\\\', ':///', '://@', '://x@', '://[', '://%'];
  const hosts = [
    '127.1',
    'localhost',
    'a.b',
    '[::1]',
    '0x7f.1',
    'ex ample.com',
    '%7f.1',
    '\u3002',
    '',
  ];
  const tails = ['', '/', '/a?b=c#d', ':80', ':0', ':-1', '\\x', '/%00', '/\u0000', '?', '#'];

  it('never throws and only allows a canonical http(s) origin', () => {
    const generated = combine([schemes, separators, hosts, tails]);

    expect(generated.length).toBeGreaterThan(5000);

    for (const url of generated) {
      const decision = decideUrl({ url, blockedOrigins: [] });

      if (decision.allowed) {
        expect(decision.origin).toMatch(/^https?:\/\/[^\s/@\\]+$/);
        expect(decision.origin).not.toMatch(/\/\/169\.254\.|\/\/0\.0\.0\.0|\/\/\[fe80|\/\/\[::\]/);
        expect(decision.url).not.toContain('#');
      }
    }
  });
});
