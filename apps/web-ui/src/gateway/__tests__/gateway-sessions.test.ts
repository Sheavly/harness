import { until } from '@sheavly/testing/wait/until.fake';
import { describe, expect, it } from 'vitest';
import { useGatewayFixtures } from '../../testing/use-gateway-fixture.fake.js';

const HOUR_MS = 60 * 60 * 1000;
const start = useGatewayFixtures();

type GatewayFixture = Awaited<ReturnType<typeof start>>;

function codeOf(fixture: GatewayFixture): string {
  return new URL(fixture.gateway.issueLaunchUrl()).hash.slice('#code='.length);
}

function exchange(params: { fixture: GatewayFixture; code: string }) {
  const body = JSON.stringify({ code: params.code });

  return params.fixture.send({
    method: 'POST',
    target: '/session',
    extra: ['Content-Type', 'application/json', 'Content-Length', String(Buffer.byteLength(body))],
    body,
  });
}

function whoAmI(params: { fixture: GatewayFixture; cookie: string }) {
  return params.fixture.send({
    method: 'GET',
    target: '/api/conversations',
    cookie: params.cookie,
  });
}

describe('the launch address', () => {
  it('carries a one-time code of 256 bits in its fragment, which no request ever sends', async () => {
    const fixture = await start();
    const url = new URL(fixture.gateway.issueLaunchUrl());

    expect(url.origin).toBe(fixture.gateway.origin);
    expect(url.pathname).toBe('/');
    expect(url.search).toBe('');
    expect(url.hash).toMatch(/^#code=[A-Za-z0-9_-]{43}$/);

    // The fragment stays in the browser: a request for the page names no code.
    const page = await fixture.send({ method: 'GET', target: '/', origin: null, site: 'none' });

    expect(page.status).toBe(200);
    expect(JSON.stringify(fixture.backend.requests)).not.toContain(url.hash.slice(6));
  });
});

describe('the code exchange through the whole gateway', () => {
  it('opens a session once: a second use of the same code, and any guess, get the fixed 403', async () => {
    const fixture = await start();
    const code = codeOf(fixture);
    const first = await exchange({ fixture, code });
    const again = await exchange({ fixture, code });
    const guessed = await exchange({ fixture, code: 'A'.repeat(43) });

    expect(first.status).toBe(204);
    expect(String(first.headers['set-cookie'])).toMatch(
      /^sheavly_ui=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=43200$/,
    );

    for (const refused of [again, guessed]) {
      expect(refused.status).toBe(403);
      expect(refused.body).toBe('{"error":{"code":"forbidden"}}');
      expect(refused.headers['set-cookie']).toBeUndefined();
    }
  });

  it('opens exactly one session when two exchanges of the same code arrive together', async () => {
    const fixture = await start();
    const code = codeOf(fixture);
    const answers = await Promise.all([exchange({ fixture, code }), exchange({ fixture, code })]);

    expect(answers.map((answer) => answer.status).sort()).toEqual([204, 403]);
  });

  it('stops working for an earlier code when a newer one is issued', async () => {
    const fixture = await start();
    const older = codeOf(fixture);
    const newer = codeOf(fixture);

    expect((await exchange({ fixture, code: older })).status).toBe(403);
    expect((await exchange({ fixture, code: newer })).status).toBe(204);
  });

  it('works for 120 seconds and not at the 120th', async () => {
    const fixture = await start();
    const inTime = codeOf(fixture);

    fixture.clock.now += 119_999;
    expect((await exchange({ fixture, code: inTime })).status).toBe(204);

    const late = codeOf(fixture);

    fixture.clock.now += 120_000;
    expect((await exchange({ fixture, code: late })).status).toBe(403);
  });

  it('is refused from another site, another origin or without fetch metadata, and keeps the code', async () => {
    const fixture = await start();
    const code = codeOf(fixture);
    const body = JSON.stringify({ code });
    const post = (choices: Record<string, unknown>) =>
      fixture.send({
        method: 'POST',
        target: '/session',
        extra: [
          'Content-Type',
          'application/json',
          'Content-Length',
          String(Buffer.byteLength(body)),
        ],
        body,
        ...choices,
      });

    for (const choices of [
      { site: 'cross-site' },
      { site: 'same-site' },
      { site: null },
      { origin: 'http://evil.test' },
      { origin: null },
      { host: 'evil.test' },
    ]) {
      expect((await post(choices)).status).toBe(403);
    }

    expect((await post({})).status).toBe(204);
  });
});

describe('a session', () => {
  it('ends after two idle hours, and each request starts the two hours again', async () => {
    const fixture = await start();
    const { cookie } = await fixture.login();

    fixture.clock.now += 2 * HOUR_MS - 1;
    expect((await whoAmI({ fixture, cookie })).status).toBe(200);

    fixture.clock.now += 2 * HOUR_MS - 1;
    expect((await whoAmI({ fixture, cookie })).status).toBe(200);

    fixture.clock.now += 2 * HOUR_MS;
    expect((await whoAmI({ fixture, cookie })).status).toBe(403);
  });

  it('ends at twelve hours however busy it is', async () => {
    const fixture = await start();
    const { cookie } = await fixture.login();

    for (let hour = 1; hour < 12; hour += 1) {
      fixture.clock.now += HOUR_MS;
      expect((await whoAmI({ fixture, cookie })).status).toBe(200);
    }

    fixture.clock.now += HOUR_MS;
    expect((await whoAmI({ fixture, cookie })).status).toBe(403);
  });

  it('is ended by the logout, which expires the cookie, and the old cookie is dead', async () => {
    const fixture = await start();
    const { cookie } = await fixture.login();
    const out = await fixture.send({ method: 'DELETE', target: '/session', cookie });

    expect(out.status).toBe(204);
    expect(String(out.headers['set-cookie'])).toBe(
      'sheavly_ui=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0',
    );
    expect((await whoAmI({ fixture, cookie })).status).toBe(403);
  });

  it('cannot be logged out of without one', async () => {
    const fixture = await start();

    expect((await fixture.send({ method: 'DELETE', target: '/session' })).status).toBe(403);
  });

  it('is one of many: a second login does not end the first', async () => {
    const fixture = await start();
    const first = await fixture.login();
    const second = await fixture.login();

    expect(first.cookie).not.toBe(second.cookie);
    expect((await whoAmI({ fixture, cookie: first.cookie })).status).toBe(200);
    expect((await whoAmI({ fixture, cookie: second.cookie })).status).toBe(200);
  });
});

describe('the event streams of a session', () => {
  it('end with the logout, and with it only', async () => {
    const fixture = await start();
    const mine = await fixture.login();
    const other = await fixture.login();
    const stream = await fixture.subscribe(mine.cookie);
    const otherStream = await fixture.subscribe(other.cookie);

    await fixture.send({ method: 'DELETE', target: '/session', cookie: mine.cookie });

    await until(stream.isClosed);
    expect(otherStream.isClosed()).toBe(false);
  });

  it('end when the session passes its absolute limit, found by the sweep', async () => {
    const fixture = await start({ sweepEveryMs: 20 });
    const { cookie } = await fixture.login();
    const stream = await fixture.subscribe(cookie);

    fixture.clock.now += 12 * HOUR_MS;

    await until(stream.isClosed);
  });

  it('keep their session in use: an open stream outlasts the idle limit, not the absolute one', async () => {
    const fixture = await start({ sweepEveryMs: 20 });
    const { cookie } = await fixture.login();
    const stream = await fixture.subscribe(cookie);

    // The stream is open; every other request gets an ordinary answer.
    fixture.backend.handle(({ response }) => response.end('{}'));

    for (let hour = 0; hour < 5; hour += 1) {
      fixture.clock.now += HOUR_MS;
      await new Promise((resolve) => setTimeout(resolve, 60));
    }

    expect(stream.isClosed()).toBe(false);
    expect((await whoAmI({ fixture, cookie })).status).toBe(200);
  });

  it('end with an idle session that has no stream, which the sweep forgets', async () => {
    const fixture = await start({ sweepEveryMs: 20 });
    const { cookie } = await fixture.login();

    fixture.clock.now += 3 * HOUR_MS;
    await new Promise((resolve) => setTimeout(resolve, 80));

    expect((await whoAmI({ fixture, cookie })).status).toBe(403);
  });
});
