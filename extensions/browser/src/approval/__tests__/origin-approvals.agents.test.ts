import { describe, expect, it } from 'vitest';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { decision, openTestGate, testCallId } from '../../testing/approvals.fake.js';

const first = sessionIdSchema.parse('agent-first');
const second = sessionIdSchema.parse('agent-second');
const PAGE = 'https://shop.example/cart';
const OTHER = 'https://tracker.example/pixel.gif';
const signal = new AbortController().signal;

const named = (url: string) => ({
  url,
  tool: 'browser_open' as const,
  callId: testCallId(),
  signal,
  named: true,
});

describe('the gates of two agents, with no question asked', () => {
  it('keep what each agent visited to itself: a request for it is first party for that agent only', async () => {
    const { gate } = openTestGate({
      answer: () => decision('skip'),
      ask: false,
      blockThirdParty: true,
    });
    const one = gate.forAgent(first);
    const two = gate.forAgent(second);

    expect((await one.check(named(OTHER))).allowed).toBe(true);

    expect(one.checkFirstParty({ url: OTHER, top: PAGE, reach: 'public' }).allowed).toBe(true);
    expect(two.checkFirstParty({ url: OTHER, top: PAGE, reach: 'public' })).toEqual({
      allowed: false,
      reason: 'third-party-blocked',
    });
  });
});

describe('the gates of two agents, with the user asked', () => {
  it('share what the user answered: an allowed origin and a refused one hold for both agents', async () => {
    const answers = new Map([
      ['https://yes.example', decision('allow_session')],
      ['https://no.example', decision('skip')],
    ]);
    const { gate, requests } = openTestGate({
      answer: (request) => answers.get(request.concerns?.[0]?.argument ?? '') ?? decision('skip'),
    });
    const one = gate.forAgent(first);
    const two = gate.forAgent(second);

    expect((await one.check(named('https://yes.example/'))).allowed).toBe(true);
    expect((await one.check(named('https://no.example/'))).allowed).toBe(false);
    expect(requests).toHaveLength(2);

    expect((await two.check(named('https://yes.example/'))).allowed).toBe(true);
    expect(await two.check(named('https://no.example/'))).toEqual({
      allowed: false,
      reason: 'approval-denied',
    });
    expect(requests).toHaveLength(2);
  });

  it('say which agent asks: each question is for the session of the browser that wants the visit', async () => {
    const { gate, requests } = openTestGate({ answer: () => decision('approve') });

    await gate.forAgent(first).check(named('https://shop.example/'));
    await gate.forAgent(second).check(named('https://shop.example/'));

    expect(requests.map((request) => request.sessionId)).toEqual([first, second]);
  });
});
