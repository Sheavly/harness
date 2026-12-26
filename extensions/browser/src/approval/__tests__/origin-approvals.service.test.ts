import { describe, expect, it } from 'vitest';
import { decision, openTestGate } from '../../testing/approvals.fake.js';

const SITE = 'https://example.com/page?token=secret-query#secret-fragment';

describe('the approval gate asks in this order: policy, session memory, allowed origins, the user', () => {
  it('refuses a URL the policy blocks without asking anyone', async () => {
    const { visit, requests } = openTestGate({ answer: () => decision('approve') });

    expect(await visit('http://169.254.169.254/admin')).toEqual({
      allowed: false,
      reason: 'non-public-address',
    });
    expect(await visit('file:///etc/passwd')).toEqual({
      allowed: false,
      reason: 'scheme-not-allowed',
    });
    expect(requests).toEqual([]);
  });

  it('refuses a blocked origin without asking, even when the same origin is allowed', async () => {
    const { visit, requests } = openTestGate({
      answer: () => decision('approve'),
      blocked: ['https://example.com'],
      allowed: ['https://example.com'],
    });

    expect(await visit(SITE)).toEqual({ allowed: false, reason: 'blocked-origin' });
    expect(requests).toEqual([]);
  });

  it('asks about a new origin and allows the visit at the address the policy normalised', async () => {
    const { visit, requests } = openTestGate({ answer: () => decision('approve') });

    expect(await visit(SITE)).toEqual({
      allowed: true,
      origin: 'https://example.com',
      url: 'https://example.com/page?token=secret-query',
      scope: 'public',
    });
    expect(requests).toHaveLength(1);
  });

  it('shows the user the origin and the tool, never the path, the query or the fragment', async () => {
    const { visit, requests } = openTestGate({ answer: () => decision('skip') });

    await visit(SITE, { tool: 'browser_navigate' });

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      command: 'browser_navigate: visit https://example.com',
      concerns: [{ argument: 'https://example.com' }],
      options: ['approve', 'allow_session', 'skip'],
      keeps: ['https://example.com'],
    });
    expect(JSON.stringify(requests[0])).not.toMatch(/secret|page/);
  });

  it('does not ask again once the user allowed the origin for the session, whichever tool visits', async () => {
    const { visit, requests } = openTestGate({ answer: () => decision('allow_session') });

    await visit(SITE);

    expect((await visit('https://example.com/other')).allowed).toBe(true);
    expect((await visit('https://example.com/x', { tool: 'browser_click' })).allowed).toBe(true);
    expect(requests).toHaveLength(1);
  });

  it('asks again after a plain approve, which allows one visit only', async () => {
    const { visit, requests } = openTestGate({ answer: () => decision('approve') });

    await visit(SITE);
    await visit(SITE);

    expect(requests).toHaveLength(2);
  });

  it('asks about every other origin, and about another port or scheme of the same host', async () => {
    const { visit, requests } = openTestGate({ answer: () => decision('allow_session') });

    await visit('https://example.com/');
    await visit('https://example.org/');
    await visit('https://example.com:8443/');
    await visit('http://example.com/');

    expect(requests.map((request) => request.concerns?.[0]?.argument)).toEqual([
      'https://example.com',
      'https://example.org',
      'https://example.com:8443',
      'http://example.com',
    ]);
  });

  it('keeps a denial for the session: the origin is refused again without asking', async () => {
    const { visit, requests } = openTestGate({ answer: () => decision('skip') });

    expect(await visit(SITE)).toEqual({ allowed: false, reason: 'approval-denied' });
    expect(await visit('https://example.com/else')).toEqual({
      allowed: false,
      reason: 'approval-denied',
    });
    expect(requests).toHaveLength(1);
  });

  it('reads a message that skips as a denial', async () => {
    const { visit } = openTestGate({
      answer: () => ({ decision: 'skip_with_message', message: 'no thanks' }),
    });

    expect(await visit(SITE)).toEqual({ allowed: false, reason: 'approval-denied' });
  });

  it('reads an answer it did not offer as a denial, never as a yes', async () => {
    const { visit } = openTestGate({ answer: () => decision('always_allow') });

    expect(await visit(SITE)).toEqual({ allowed: false, reason: 'approval-denied' });
  });

  it('lets an allowed origin in without asking, and the blank page too', async () => {
    const { visit, requests } = openTestGate({
      answer: () => decision('skip'),
      allowed: ['HTTPS://Example.com:443/'],
    });

    expect((await visit(SITE)).allowed).toBe(true);
    expect((await visit('about:blank')).allowed).toBe(true);
    expect(requests).toEqual([]);
  });

  it('never lets the allowed origins turn a policy refusal into a visit', async () => {
    const { visit, requests } = openTestGate({
      answer: () => decision('approve'),
      allowed: ['http://169.254.169.254', 'http://[fd00:ec2::254]', 'http://100.100.100.200'],
    });

    for (const url of [
      'http://169.254.169.254/latest/',
      'http://[fd00:ec2::254]/',
      'http://100.100.100.200/',
    ]) {
      expect(await visit(url)).toEqual({ allowed: false, reason: 'non-public-address' });
    }

    expect(requests).toEqual([]);
  });

  it.each([
    ['http://localhost:3000/', 'loopback'],
    ['http://127.0.0.1:5173/', 'loopback'],
    ['http://192.168.1.20/', 'lan'],
    ['http://nas.local/', 'lan'],
  ] as const)(
    'asks the user once per origin about %s, a %s address, port included',
    async (url, scope) => {
      const { visit, requests } = openTestGate({ answer: () => decision('allow_session') });

      expect(await visit(url)).toMatchObject({ allowed: true, scope });
      expect(await visit(url)).toMatchObject({ allowed: true });
      expect(requests).toHaveLength(1);

      const other = new URL(url);

      other.port = other.port === '9999' ? '9998' : '9999';

      expect((await visit(other.href)).allowed).toBe(true);
      expect(requests).toHaveLength(2);
    },
  );

  it('skips the question for a local address that is an allowed origin, and blocked wins', async () => {
    const allowed = openTestGate({
      answer: () => decision('skip'),
      allowed: ['http://localhost:3000', 'http://192.168.1.20'],
    });

    expect((await allowed.visit('http://localhost:3000/')).allowed).toBe(true);
    expect((await allowed.visit('http://192.168.1.20/')).allowed).toBe(true);
    expect(allowed.requests).toEqual([]);

    const blocked = openTestGate({
      answer: () => decision('approve'),
      allowed: ['http://localhost:3000'],
      blocked: ['http://localhost:3000'],
    });

    expect(await blocked.visit('http://localhost:3000/')).toEqual({
      allowed: false,
      reason: 'blocked-origin',
    });
  });

  it('refuses a new origin when nobody can answer, and asks no one', async () => {
    const { visit, requests } = openTestGate({ answer: () => decision('approve'), canAsk: false });

    expect(await visit(SITE)).toEqual({ allowed: false, reason: 'approval-unavailable' });
    expect(requests).toEqual([]);
  });

  it('still lets an allowed origin in when nobody can answer', async () => {
    const { visit } = openTestGate({
      answer: () => decision('skip'),
      canAsk: false,
      allowed: ['https://example.com'],
    });

    expect((await visit(SITE)).allowed).toBe(true);
  });
});
