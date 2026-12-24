import { describe, expect, it } from 'vitest';
import { decision, openTestGate } from '../../testing/approvals.fake.js';

const PAGE = 'https://shop.example/cart?id=1';

function gateWith(params: { allowed?: readonly string[]; blocked?: readonly string[] } = {}) {
  return openTestGate({ answer: () => decision('allow_session'), ...params });
}

describe('strict mode: a request is for the page or it is refused', () => {
  it.each([
    ['the page itself', 'https://shop.example/logo.png'],
    ['the page with another path and a query', 'https://shop.example/a/b?c=d#e'],
    ['the page written in upper case, with the default port', 'HTTPS://SHOP.EXAMPLE:443/x'],
    ['a trailing dot after the host', 'https://shop.example./x'],
  ])('allows %s', (_name, url) => {
    const { gate } = gateWith();

    expect(gate.checkFirstParty({ url, top: PAGE, reach: 'public' })).toMatchObject({
      allowed: true,
      origin: 'https://shop.example',
    });
  });

  it.each([
    ['a subdomain of the page', 'https://cdn.shop.example/x.js'],
    ['the parent domain of the page', 'https://example/x.js'],
    ['a sibling domain', 'https://other.example/x.js'],
    ['the same host on another port', 'https://shop.example:8443/x.js'],
    ['the same host over http', 'http://shop.example/x.js'],
    ['a name that only starts like the page', 'https://shop.example.evil.test/x.js'],
    ['a name that has the page in its user part', 'https://shop.example@evil.test/x.js'],
  ])('refuses %s: the origin has to be equal, whole', (_name, url) => {
    const { gate } = gateWith();
    const answer = gate.checkFirstParty({ url, top: PAGE, reach: 'public' });

    expect(answer.allowed).toBe(false);
  });

  it('says why with a fixed code that holds no address', () => {
    const { gate } = gateWith();

    expect(
      gate.checkFirstParty({
        url: 'https://tracker.example/p?secret=1',
        top: PAGE,
        reach: 'public',
      }),
    ).toEqual({
      allowed: false,
      reason: 'third-party-blocked',
    });
  });

  it('allows an origin of the allowed origins, and only that one', () => {
    const { gate } = gateWith({ allowed: ['https://cdn.shop.example'] });

    expect(
      gate.checkFirstParty({ url: 'https://cdn.shop.example/a.js', top: PAGE, reach: 'public' })
        .allowed,
    ).toBe(true);
    expect(
      gate.checkFirstParty({ url: 'https://img.shop.example/a.js', top: PAGE, reach: 'public' })
        .allowed,
    ).toBe(false);
  });

  it('refuses the page own origin when the address is further than the request may reach', () => {
    const { gate } = gateWith();
    const top = 'http://localhost:3000/';
    const url = 'http://localhost:3000/api';

    expect(gate.checkFirstParty({ url, top, reach: 'public' })).toEqual({
      allowed: false,
      reason: 'address-not-reachable',
    });
    expect(gate.checkFirstParty({ url, top, reach: 'loopback' }).allowed).toBe(true);
  });

  it('allows an origin the user allowed for the session, and never one that was asked about once', async () => {
    const session = gateWith();
    const once = openTestGate({ answer: () => decision('approve') });

    await session.visit('https://partner.example/');
    await once.visit('https://partner.example/');

    expect(
      session.gate.checkFirstParty({
        url: 'https://partner.example/a.js',
        top: PAGE,
        reach: 'public',
      }).allowed,
    ).toBe(true);
    expect(
      once.gate.checkFirstParty({ url: 'https://partner.example/a.js', top: PAGE, reach: 'public' })
        .allowed,
    ).toBe(false);
  });

  it('never asks anyone', () => {
    const { gate, requests } = gateWith();

    gate.checkFirstParty({ url: 'https://tracker.example/', top: PAGE, reach: 'public' });
    gate.checkFirstParty({ url: 'https://shop.example/', top: PAGE, reach: 'public' });

    expect(requests).toEqual([]);
  });

  it('refuses what the URL policy and the block list refuse, whoever it is for', () => {
    const { gate } = gateWith({
      allowed: ['https://both.example'],
      blocked: ['https://both.example', 'https://shop.example'],
    });
    const own = (url: string, top: string) => gate.checkFirstParty({ url, top, reach: 'public' });

    // In both lists, blocked.
    expect(own('https://both.example/x', PAGE)).toEqual({
      allowed: false,
      reason: 'blocked-origin',
    });
    // The page's own origin, but blocked.
    expect(own('https://shop.example/x', PAGE)).toEqual({
      allowed: false,
      reason: 'blocked-origin',
    });
    // Addresses on the machine or its network, even when the page itself is one.
    expect(own('http://127.0.0.1:8080/x', 'http://127.0.0.1:8080/').allowed).toBe(false);
    expect(own('http://10.0.0.5/x', 'http://10.0.0.5/').allowed).toBe(false);
    expect(own('file:///etc/passwd', 'file:///etc/passwd').allowed).toBe(false);
    expect(own('not an address', PAGE)).toMatchObject({ allowed: false });
  });

  it.each([
    ['a blank page', 'about:blank'],
    ['no page', undefined],
    ['an address that is none', 'not an address'],
  ])(
    'measures against nothing for %s: everything but the lists is another origin',
    (_name, top) => {
      const { gate } = gateWith({ allowed: ['https://cdn.example'] });

      expect(
        gate.checkFirstParty({ url: 'https://shop.example/x', top, reach: 'public' }).allowed,
      ).toBe(false);
      expect(
        gate.checkFirstParty({ url: 'https://cdn.example/x', top, reach: 'public' }).allowed,
      ).toBe(true);
      expect(gate.checkFirstParty({ url: 'about:blank', top, reach: 'public' }).allowed).toBe(true);
    },
  );
});
