import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { countingRandom } from '../../testing/counting-random.fake.js';
import {
  CODE_BYTES,
  CODE_TTL_MS,
  MAX_SESSIONS,
  SESSION_ABSOLUTE_MS,
  SESSION_IDLE_MS,
} from '../session.constants.js';
import { SessionStore } from '../session.service.js';

function setup() {
  const clock = { now: 1_000_000 };
  const store = new SessionStore({ now: () => clock.now, randomBytes: countingRandom() });

  return { clock, store };
}

describe('the one-time code', () => {
  it('is 256 random bits as 43 base64url characters', () => {
    const store = new SessionStore({ now: () => 0, randomBytes });
    const code = store.issueCode();

    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(code, 'base64url')).toHaveLength(CODE_BYTES);
    expect(store.issueCode()).not.toBe(code);
  });

  it('opens a session once and never a second time', () => {
    const { store } = setup();
    const code = store.issueCode();
    const sessionKey = store.exchange({ code });

    expect(sessionKey).toBeDefined();
    expect(store.authenticate({ sessionKey: sessionKey ?? '' })).toBe(true);
    expect(store.exchange({ code })).toBeUndefined();
    expect(store.size).toBe(1);
  });

  it('opens exactly one session when two exchanges of it run in the same tick', async () => {
    const { store } = setup();
    const code = store.issueCode();
    const results = await Promise.all([
      Promise.resolve().then(() => store.exchange({ code })),
      Promise.resolve().then(() => store.exchange({ code })),
    ]);

    expect(results.filter((id) => id !== undefined)).toHaveLength(1);
    expect(store.size).toBe(1);
  });

  it('fails for every guess: wrong, empty, short, long, wrong alphabet, right prefix', () => {
    const { store } = setup();
    const code = store.issueCode();
    const guesses = [
      'A'.repeat(43),
      '',
      code.slice(0, 42),
      `${code}A`,
      `${code.slice(0, 42)}!`,
      `${code.slice(0, 42)}B`,
      code.toUpperCase() === code ? code.toLowerCase() : code.toUpperCase(),
      ` ${code}`,
    ];

    for (const guess of guesses) expect(store.exchange({ code: guess })).toBeUndefined();

    expect(store.size).toBe(0);
  });

  it('survives a wrong guess: the real code still works, so a guess cannot burn the link', () => {
    const { store } = setup();
    const code = store.issueCode();

    expect(store.exchange({ code: 'A'.repeat(43) })).toBeUndefined();
    expect(store.exchange({ code })).toBeDefined();
  });

  it('works until its time to live is over and not at it', () => {
    const { clock, store } = setup();
    const first = store.issueCode();

    clock.now += CODE_TTL_MS - 1;
    expect(store.exchange({ code: first })).toBeDefined();

    const second = store.issueCode();

    clock.now += CODE_TTL_MS;
    expect(store.exchange({ code: second })).toBeUndefined();
  });

  it('is spent by an exchange that came too late, so it never works afterwards', () => {
    const { clock, store } = setup();
    const code = store.issueCode();

    clock.now += CODE_TTL_MS + 1;
    expect(store.exchange({ code })).toBeUndefined();

    clock.now -= CODE_TTL_MS;
    expect(store.exchange({ code })).toBeUndefined();
  });

  it('is replaced by a newer code, which makes the older one useless', () => {
    const { store } = setup();
    const older = store.issueCode();
    const newer = store.issueCode();

    expect(store.exchange({ code: older })).toBeUndefined();
    expect(store.exchange({ code: newer })).toBeDefined();
  });

  it('is not the session key it opens', () => {
    const { store } = setup();
    const code = store.issueCode();
    const sessionKey = store.exchange({ code });

    expect(sessionKey).not.toBe(code);
    expect(sessionKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe('a session', () => {
  function started() {
    const { clock, store } = setup();
    const sessionKey = store.exchange({ code: store.issueCode() }) ?? '';

    return { clock, store, sessionKey };
  }

  it('is recognised by its id and by nothing near it', () => {
    const { store, sessionKey } = started();

    expect(store.authenticate({ sessionKey })).toBe(true);
    expect(store.authenticate({ sessionKey: `${sessionKey.slice(0, 42)}A` })).toBe(false);
    expect(store.authenticate({ sessionKey: 'A'.repeat(43) })).toBe(false);
    expect(store.authenticate({ sessionKey: '' })).toBe(false);
    expect(store.authenticate({ sessionKey: sessionKey.slice(0, 42) })).toBe(false);
  });

  it('ends after the idle limit without a request, and a request keeps it alive', () => {
    const { clock, store, sessionKey } = started();

    clock.now += SESSION_IDLE_MS - 1;
    expect(store.authenticate({ sessionKey })).toBe(true);

    clock.now += SESSION_IDLE_MS - 1;
    expect(store.authenticate({ sessionKey })).toBe(true);

    clock.now += SESSION_IDLE_MS;
    expect(store.authenticate({ sessionKey })).toBe(false);
    expect(store.size).toBe(0);
  });

  it('ends at the absolute limit however busy it is', () => {
    const { clock, store, sessionKey } = started();
    const step = SESSION_IDLE_MS / 2;

    for (let elapsed = step; elapsed < SESSION_ABSOLUTE_MS; elapsed += step) {
      clock.now += step;
      expect(store.authenticate({ sessionKey })).toBe(true);
    }

    clock.now += step;
    expect(store.authenticate({ sessionKey })).toBe(false);
  });

  it('ends on logout, and ending an unknown id changes nothing', () => {
    const { store, sessionKey } = started();

    store.end({ sessionKey: 'A'.repeat(43) });
    expect(store.authenticate({ sessionKey })).toBe(true);

    store.end({ sessionKey });
    expect(store.authenticate({ sessionKey })).toBe(false);
  });

  it('is swept when expired, and the sweep leaves a live one alone', () => {
    const { clock, store } = setup();
    const old = store.exchange({ code: store.issueCode() }) ?? '';

    clock.now += SESSION_IDLE_MS - 1;

    const recent = store.exchange({ code: store.issueCode() }) ?? '';

    clock.now += 2;
    expect(store.sweepExpired()).toBe(1);
    expect(store.size).toBe(1);
    expect(store.authenticate({ sessionKey: old })).toBe(false);
    expect(store.authenticate({ sessionKey: recent })).toBe(true);
  });

  it('is limited in number: the oldest ends when one more starts', () => {
    const { store } = setup();
    const ids = Array.from(
      { length: MAX_SESSIONS + 1 },
      () => store.exchange({ code: store.issueCode() }) ?? '',
    );

    expect(store.size).toBe(MAX_SESSIONS);
    expect(store.authenticate({ sessionKey: ids[0] ?? '' })).toBe(false);
    expect(store.authenticate({ sessionKey: ids[MAX_SESSIONS] ?? '' })).toBe(true);
  });

  it('is gone with the code after a clear', () => {
    const { store, sessionKey } = started();
    const code = store.issueCode();

    store.clear();

    expect(store.authenticate({ sessionKey })).toBe(false);
    expect(store.exchange({ code })).toBeUndefined();
  });
});
