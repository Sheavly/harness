import { describe, expect, it } from 'vitest';
import { decision, openTestGate } from '../../testing/approvals.fake.js';
import { toolWorld } from '../../testing/tool-world.fake.js';

const NOBODY = { answer: () => decision('skip'), canAsk: false, ask: false } as const;

describe('a gate that asks nobody (the setting is off)', () => {
  it.each([
    ['a public website', 'https://example.com/page?token=secret'],
    ['this machine', 'http://localhost:3000/app'],
    ['a port of this machine', 'http://127.0.0.1:5173/'],
    ['a device on the local network', 'http://192.168.1.20/'],
    ['a name on the local network', 'http://nas.local/'],
  ])('lets %s in with no question, though no one could answer', async (_name, url) => {
    const { visit, requests } = openTestGate(NOBODY);

    expect((await visit(url)).allowed).toBe(true);
    expect(requests).toEqual([]);
  });

  it('lets a visit in by every route: a tool, and a page that goes on its own with no tool running', async () => {
    const { gate, visit } = openTestGate(NOBODY);

    expect(gate.checkKnown({ url: 'https://other.example/', reach: 'public' }).allowed).toBe(true);
    await expect(visit('https://example.com/')).resolves.toMatchObject({ allowed: true });
  });

  it('still refuses what the policy refuses, and what the block list names, with nobody to ask', async () => {
    const { visit, gate } = openTestGate({ ...NOBODY, blocked: ['https://evil.example'] });

    expect(await visit('http://169.254.169.254/latest/')).toEqual({
      allowed: false,
      reason: 'non-public-address',
    });
    expect(await visit('https://evil.example/')).toEqual({
      allowed: false,
      reason: 'blocked-origin',
    });
    expect(gate.checkKnown({ url: 'https://evil.example/', reach: 'public' })).toEqual({
      allowed: false,
      reason: 'blocked-origin',
    });
  });

  it('still keeps a public page from this machine and the local network, and the local network from this machine', async () => {
    const { visit } = openTestGate(NOBODY);

    expect(await visit('http://localhost:3000/', { reach: 'public' })).toEqual({
      allowed: false,
      reason: 'address-not-reachable',
    });
    expect(await visit('http://192.168.1.20/', { reach: 'public' })).toEqual({
      allowed: false,
      reason: 'address-not-reachable',
    });
    expect(await visit('http://localhost:3000/', { reach: 'lan' })).toEqual({
      allowed: false,
      reason: 'address-not-reachable',
    });
  });

  it('keeps strict mode a restriction: the page and the origins the agent went to are first party, others are not', async () => {
    const { gate, visit } = openTestGate({ ...NOBODY, blockThirdParty: true });

    await visit('https://shop.example/', { named: true });
    await visit('https://login.example/', { named: true });

    const from = (url: string) =>
      gate.checkFirstParty({ url, top: 'https://shop.example/', reach: 'public' });

    expect(from('https://shop.example/logo.png').allowed).toBe(true);
    expect(from('https://login.example/token').allowed).toBe(true);
    expect(from('https://tracker.example/pixel.gif')).toEqual({
      allowed: false,
      reason: 'third-party-blocked',
    });
  });

  it('counts only an address the agent itself named, not one a page navigated to or a redirect led to', async () => {
    const { gate, visit } = openTestGate({ ...NOBODY, blockThirdParty: true });

    // A page navigates to the tracker during a tool call, and a redirect of the agent's own visit
    // leads to the CDN: both are allowed to be visited, neither becomes the page itself.
    expect((await visit('https://tracker.example/landing')).allowed).toBe(true);
    expect((await visit('https://cdn.example/redirected', { named: false })).allowed).toBe(true);
    await visit('https://shop.example/', { named: true });

    const from = (url: string) =>
      gate.checkFirstParty({ url, top: 'https://shop.example/', reach: 'public' });

    expect(from('https://shop.example/logo.png').allowed).toBe(true);

    for (const url of ['https://tracker.example/pixel.gif', 'https://cdn.example/lib.js']) {
      expect(from(url)).toEqual({ allowed: false, reason: 'third-party-blocked' });
    }
  });

  it('does not count an origin the agent never went to as first party, however the page was reached', () => {
    const { gate } = openTestGate({ ...NOBODY, blockThirdParty: true });

    expect(
      gate.checkFirstParty({
        url: 'https://never-visited.example/x',
        top: 'https://shop.example/',
        reach: 'public',
      }),
    ).toEqual({ allowed: false, reason: 'third-party-blocked' });
  });
});

describe('the same gate with the setting on', () => {
  it('asks, refuses with nobody to answer, and refuses a page that goes on its own to an origin nobody knows', async () => {
    const asking = openTestGate({ answer: () => decision('skip'), canAsk: false });

    expect(await asking.visit('https://example.com/')).toEqual({
      allowed: false,
      reason: 'approval-unavailable',
    });
    expect(asking.gate.checkKnown({ url: 'https://other.example/', reach: 'public' })).toEqual({
      allowed: false,
      reason: 'approval-unavailable',
    });
  });
});

describe('the browser tools with nobody to ask', () => {
  it('open a public website, this machine and the local network without a question', async () => {
    const world = toolWorld(NOBODY);

    for (const url of ['https://example.com/', 'http://localhost:3000/', 'http://192.168.1.20/']) {
      expect((await world.call('browser_open', { url })).isError).toBe(false);
    }

    expect(world.gate.requests).toEqual([]);
    expect(world.page().visited).toEqual([
      'https://example.com/',
      'http://localhost:3000/',
      'http://192.168.1.20/',
    ]);
  });

  it('let a page go on its own to an origin nobody was asked about, which asking refuses', async () => {
    const quiet = toolWorld(NOBODY);
    const asking = toolWorld({ answer: () => decision('approve') });

    await quiet.call('browser_open', { url: 'https://example.com/' });
    await asking.call('browser_open', { url: 'https://example.com/' });

    expect(await quiet.page().request({ url: 'https://other.example/', kind: 'navigation' })).toBe(
      true,
    );
    expect(await asking.page().request({ url: 'https://other.example/', kind: 'navigation' })).toBe(
      false,
    );
  });

  it('still refuse the metadata address, and a blocked origin', async () => {
    const world = toolWorld({ ...NOBODY, blocked: ['https://evil.example'] });

    expect((await world.call('browser_open', { url: 'http://169.254.169.254/' })).isError).toBe(
      true,
    );
    expect((await world.call('browser_open', { url: 'https://evil.example/' })).isError).toBe(true);
    expect(world.gate.requests).toEqual([]);
  });
});
