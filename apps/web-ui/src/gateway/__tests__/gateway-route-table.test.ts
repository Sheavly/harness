import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BACKEND_TOKEN } from '../../testing/backend-token.constants.js';
import { startGatewayFixture } from '../../testing/gateway-fixture.fake.js';
import { routeCalls } from '../../testing/route-calls.fake.js';

// The real gateway in front of a recording backend, driven over every route of the backend's API.
// The routes come from the route table, so a new route is a row here without anyone adding it.
let fixture: Awaited<ReturnType<typeof startGatewayFixture>>;
let cookie: string;

beforeAll(async () => {
  fixture = await startGatewayFixture();
  ({ cookie } = await fixture.login());
});

afterAll(async () => {
  await fixture.close();
});

const { forwarded, withheld } = routeCalls();
const rowsOf = (calls: typeof forwarded) => calls.map((call) => [call.name, call] as const);

describe('every route the gateway forwards', () => {
  it.each(rowsOf(forwarded))(
    'reaches the backend once with the server-side token and nothing of the browser: %s',
    async (_name, call) => {
      const before = fixture.backend.requests.length;
      const answer = await fixture.send({
        method: call.method,
        target: call.target,
        extra: [
          ...call.extra,
          'Authorization',
          'Bearer browser-supplied',
          'Referer',
          fixture.gateway.origin,
        ],
        cookie,
        body: call.body,
      });
      const reached = fixture.backend.requests.slice(before);

      expect(answer.status).toBe(200);
      expect(reached).toHaveLength(1);
      expect(reached[0]?.method).toBe(call.method);
      expect(reached[0]?.url).toBe(call.target.slice('/api'.length));
      expect(reached[0]?.headers.authorization).toBe(
        call.needsToken ? `Bearer ${BACKEND_TOKEN}` : undefined,
      );
      expect(reached[0]?.headers.host).toBe(`127.0.0.1:${fixture.backend.port}`);

      for (const name of ['cookie', 'origin', 'referer', 'sec-fetch-site']) {
        expect(reached[0]?.headers[name]).toBeUndefined();
      }
    },
  );
});

describe('every route the gateway withholds', () => {
  it.each(rowsOf(withheld))(
    'is answered as if it did not exist, with a valid session, and never reaches the backend: %s',
    async (_name, call) => {
      const before = fixture.backend.requests.length;
      const answer = await fixture.send({
        method: call.method,
        target: call.target,
        extra: call.extra,
        cookie,
        body: call.body,
      });

      expect(answer.status).toBe(404);
      expect(answer.body).toBe('{"error":{"code":"not_found"}}');
      expect(fixture.backend.requests).toHaveLength(before);
    },
  );
});

describe('every route, forwarded or not, before any forwarding', () => {
  // Each defect is what a hostile page or program sends; every one is refused by the checks or
  // the session before the route is looked at, so a withheld route answers 403 too, not 404.
  const defects = (port: number) => [
    { name: 'no session', choices: { cookie: undefined } },
    { name: 'a forged session', choices: { cookie: `sheavly_ui=${'A'.repeat(43)}` } },
    { name: 'a cross-site request', choices: { site: 'cross-site' } },
    { name: 'a same-site request from another local port', choices: { site: 'same-site' } },
    { name: 'a navigation instead of a fetch', choices: { site: 'none' } },
    { name: 'no fetch metadata', choices: { site: null } },
    { name: 'a foreign Host', choices: { host: 'evil.test' } },
    { name: 'a DNS-rebound name on the right port', choices: { host: `rebind.test:${port}` } },
    { name: 'localhost instead of the address', choices: { host: `localhost:${port}` } },
    { name: 'the right Host twice', choices: { host: [`127.0.0.1:${port}`, `127.0.0.1:${port}`] } },
    { name: 'a foreign Origin', choices: { origin: 'http://evil.test' } },
    { name: 'a null Origin', choices: { origin: 'null' } },
  ];
  const all = [...forwarded, ...withheld];

  it.each(rowsOf(all))('refuses every defect with the fixed 403: %s', async (_name, call) => {
    const before = fixture.backend.requests.length;

    for (const defect of defects(fixture.port)) {
      const answer = await fixture.send({
        method: call.method,
        target: call.target,
        extra: call.extra,
        body: call.body,
        cookie,
        ...defect.choices,
      });

      expect([defect.name, answer.status, answer.body]).toEqual([
        defect.name,
        403,
        '{"error":{"code":"forbidden"}}',
      ]);
    }

    expect(fixture.backend.requests).toHaveLength(before);
  });

  it.each(rowsOf(all.filter((call) => call.method !== 'GET')))(
    'refuses a write with no Origin at all: %s',
    async (_name, call) => {
      const before = fixture.backend.requests.length;
      const answer = await fixture.send({
        method: call.method,
        target: call.target,
        extra: call.extra,
        body: call.body,
        cookie,
        origin: null,
      });

      expect(answer.status).toBe(403);
      expect(fixture.backend.requests).toHaveLength(before);
    },
  );
});

describe('the longest target the gateway looks at', () => {
  const targetOfLength = (length: number) => `/api/${'a'.repeat(length - '/api/'.length)}`;

  it('is 2048 characters: that one is let through the checks (and then found to name no route)', async () => {
    const target = targetOfLength(2048);
    const answer = await fixture.send({ method: 'GET', target, cookie });

    expect(target).toHaveLength(2048);
    expect(answer.status).toBe(404);
    expect(answer.body).toBe('{"error":{"code":"not_found"}}');
  });

  it('is refused with the fixed 403 at 2049 characters, before the session or any route is looked at', async () => {
    const target = targetOfLength(2049);
    const answer = await fixture.send({ method: 'GET', target, cookie });

    expect(target).toHaveLength(2049);
    expect(answer.status).toBe(403);
    expect(answer.body).toBe('{"error":{"code":"forbidden"}}');
  });
});

describe('a session that is kept busy until its absolute limit', () => {
  const HOUR_MS = 60 * 60 * 1000;

  it.each(rowsOf(forwarded))(
    'works at eleven hours and is refused at twelve, on every forwarded route: %s',
    async (_name, call) => {
      const session = await fixture.login();
      const send = () =>
        fixture.send({
          method: call.method,
          target: call.target,
          extra: call.extra,
          body: call.body,
          cookie: session.cookie,
        });

      // An hour at a time, each answered, so the idle limit (two hours) never ends it.
      for (let hour = 1; hour <= 11; hour += 1) {
        fixture.clock.now += HOUR_MS;
        expect((await send()).status).toBe(200);
      }

      const before = fixture.backend.requests.length;

      fixture.clock.now += HOUR_MS;

      expect((await send()).status).toBe(403);
      expect(fixture.backend.requests).toHaveLength(before);
    },
  );
});

// Last, because it ages the session every row above shares.
describe('a session that has expired', () => {
  it.each(rowsOf(forwarded))('is refused on every forwarded route: %s', async (_name, call) => {
    const before = fixture.backend.requests.length;
    const session = await fixture.login();

    fixture.clock.now += 3 * 60 * 60 * 1000;

    const answer = await fixture.send({
      method: call.method,
      target: call.target,
      extra: call.extra,
      body: call.body,
      cookie: session.cookie,
    });

    expect(answer.status).toBe(403);
    expect(fixture.backend.requests).toHaveLength(before);
  });
});
