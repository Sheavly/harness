import { describe, expect, it } from 'vitest';
import { decision, fakeApprovals, openTestGate } from '../../testing/approvals.fake.js';
import { openOriginApprovals } from '../origin-approvals.helper.js';

const SITE = 'https://example.com/';

function later<T>(value: T, ms: number): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}

describe('the approval gate when the user cannot be reached', () => {
  it('refuses the visit, reports the failure and asks again next time when the service throws', async () => {
    const failure = new Error('approvals are down');
    const { visit, requests, problems } = openTestGate({
      answer: () => {
        throw failure;
      },
    });

    expect(await visit(SITE)).toEqual({ allowed: false, reason: 'approval-unavailable' });
    expect(problems).toEqual([failure]);
    expect(await visit(SITE)).toEqual({ allowed: false, reason: 'approval-unavailable' });
    expect(requests).toHaveLength(2);
  });

  it('refuses the visit when the service rejects', async () => {
    const { visit, problems } = openTestGate({ answer: () => Promise.reject(new Error('no')) });

    expect(await visit(SITE)).toEqual({ allowed: false, reason: 'approval-unavailable' });
    expect(problems).toHaveLength(1);
  });

  it('stops waiting for a service that never answers, and withdraws the question', async () => {
    const { visit, requests } = openTestGate({
      answer: () => new Promise(() => undefined),
      timeoutMs: 30,
    });
    const started = performance.now();

    expect(await visit(SITE)).toEqual({ allowed: false, reason: 'approval-unavailable' });
    expect(performance.now() - started).toBeLessThan(2000);
    expect(requests[0]?.signal?.aborted).toBe(true);
  });

  it('does not keep a denial when nobody answered in time', async () => {
    let answers = 0;
    const { visit } = openTestGate({
      answer: () => {
        answers += 1;

        return answers === 1 ? new Promise(() => undefined) : decision('approve');
      },
      timeoutMs: 30,
    });

    expect((await visit(SITE)).allowed).toBe(false);
    expect((await visit(SITE)).allowed).toBe(true);
  });

  it('refuses a visit whose tool call is cancelled, and withdraws the question', async () => {
    const { visit, requests } = openTestGate({ answer: () => new Promise(() => undefined) });
    const cancel = new AbortController();
    const pending = visit(SITE, { signal: cancel.signal });

    await later(undefined, 10);
    cancel.abort();

    expect(await pending).toEqual({ allowed: false, reason: 'approval-unavailable' });
    expect(requests[0]?.signal?.aborted).toBe(true);
  });

  it('reports a bad entry of the origin settings and ignores it', () => {
    const problems: unknown[] = [];
    const fake = fakeApprovals({ answer: () => decision('approve') });

    openOriginApprovals({
      approvals: fake.approvals,
      onProblem: (caughtError) => problems.push(caughtError),
      settings: {
        headless: true,
        askBeforeVisit: true,
        allowedOrigins: ['https://good.example', 'secret-entry'],
        blockedOrigins: ['not an origin either'],
        blockThirdPartyRequests: false,
        executablePath: '',
        maxPageBytes: 1,
        maxScreenshotBytes: 1,
        maxPages: 1,
        actionTimeoutMs: 1,
      },
    });

    expect(problems.map((problem) => (problem as Error).message)).toEqual([
      '1 entries of browser.blocked-origins are not origins (scheme://host[:port]) and are ignored.',
      '1 entries of browser.allowed-origins are not origins (scheme://host[:port]) and are ignored.',
    ]);
  });
});

describe('the approval gate when visits arrive together', () => {
  it('asks once for visits to one new origin, and allows all of them on one yes', async () => {
    const { visit, requests } = openTestGate({
      answer: () => later(decision('allow_session'), 20),
    });
    const results = await Promise.all([visit(SITE), visit(`${SITE}a`), visit(`${SITE}b`)]);

    expect(results.map((result) => result.allowed)).toEqual([true, true, true]);
    expect(requests).toHaveLength(1);
  });

  it('refuses all of them on one no, and asks once', async () => {
    const { visit, requests } = openTestGate({ answer: () => later(decision('skip'), 20) });
    const results = await Promise.all([visit(SITE), visit(`${SITE}a`)]);

    expect(results.map((result) => result.allowed)).toEqual([false, false]);
    expect(requests).toHaveLength(1);
  });

  it('asks separately for separate origins', async () => {
    const { visit, requests } = openTestGate({
      answer: () => later(decision('allow_session'), 10),
    });

    await Promise.all([visit('https://one.example/'), visit('https://two.example/')]);

    expect(requests).toHaveLength(2);
  });

  it('keeps the question while one visit still waits, and withdraws it when none does', async () => {
    const { visit, requests } = openTestGate({ answer: () => new Promise(() => undefined) });
    const first = new AbortController();
    const second = new AbortController();
    const one = visit(SITE, { signal: first.signal });
    const two = visit(`${SITE}x`, { signal: second.signal });

    await later(undefined, 10);
    first.abort();
    await one;

    expect(requests).toHaveLength(1);
    expect(requests[0]?.signal?.aborted).toBe(false);

    second.abort();
    await two;

    expect(requests[0]?.signal?.aborted).toBe(true);
  });
});
