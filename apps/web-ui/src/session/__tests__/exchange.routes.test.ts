import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { securityHeaders } from '../../security-headers/security-headers.utils.js';
import { countingRandom } from '../../testing/counting-random.fake.js';
import { startGuardedServer } from '../../testing/guarded-server.fake.js';
import { sendRaw } from '../../testing/raw-request.fake.js';
import { sendFixed } from '../../refusal/refusal.helper.js';
import { handleLogin, handleLogout } from '../exchange.routes.js';
import { readSessionKey } from '../session-cookie.utils.js';
import { SessionStore } from '../session.service.js';

// The pipeline of the gateway as far as it exists: the checks, then the session, then the route.
let port: number;
let close: () => Promise<void>;
let store: SessionStore;
let apiReached: number;
let now: number;

beforeEach(async () => {
  apiReached = 0;
  now = 1_000_000;
  store = new SessionStore({ now: () => now, randomBytes: countingRandom() });
  ({ port, close } = await startGuardedServer({
    onAllowed: ({ request, response, checked }) => {
      const sessionKey = readSessionKey({ rawHeaders: request.rawHeaders });
      const live = sessionKey !== undefined && store.authenticate({ sessionKey });

      if (checked.sessionRequired && !live) {
        sendFixed({ response, answer: 'forbidden' });
      } else if (checked.routeClass === 'login') {
        void handleLogin({ request, response, store });
      } else if (checked.routeClass === 'logout' && sessionKey !== undefined) {
        handleLogout({ response, store, sessionKey });
      } else {
        apiReached += 1;
        response.end('api');
      }
    },
  }));
});

afterEach(async () => {
  await close();
});

function headers(extra: string[] = []): string[] {
  return [
    'Host',
    `127.0.0.1:${port}`,
    'Origin',
    `http://127.0.0.1:${port}`,
    'Sec-Fetch-Site',
    'same-origin',
    ...extra,
  ];
}

/** A chunked body declares no length, so only the count of bytes actually read can refuse it. */
function login(params: { body: string; extra?: string[]; chunked?: boolean }) {
  const { body, extra = ['Content-Type', 'application/json'], chunked = false } = params;
  const framing = chunked
    ? ['Transfer-Encoding', 'chunked']
    : ['Content-Length', String(Buffer.byteLength(body))];

  return sendRaw({
    port,
    method: 'POST',
    target: '/session',
    headers: headers([...extra, ...framing]),
    body,
  });
}

function cookieOf(setCookie: string | string[] | undefined): string {
  return String(setCookie).split(';')[0] ?? '';
}

describe('the code exchange', () => {
  it('answers a good code with 204, the session cookie and the security headers, and nothing else', async () => {
    const code = store.issueCode();
    const answer = await login({ body: JSON.stringify({ code }) });

    expect(answer.status).toBe(204);
    expect(answer.body).toBe('');
    expect(String(answer.headers['set-cookie'])).toMatch(
      /^sheavly_ui=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=43200$/,
    );

    for (const [name, value] of Object.entries(securityHeaders())) {
      expect(answer.headers[name]).toBe(value);
    }
  });

  it('gives a session that the API then accepts, and a missing or forged cookie is refused', async () => {
    const answer = await login({ body: JSON.stringify({ code: store.issueCode() }) });
    const cookie = cookieOf(answer.headers['set-cookie']);
    const read = (extra: string[]) =>
      sendRaw({ port, method: 'GET', target: '/api/health', headers: headers(extra) });

    expect((await read(['Cookie', cookie])).status).toBe(200);
    expect((await read([])).status).toBe(403);
    expect((await read(['Cookie', `sheavly_ui=${'A'.repeat(43)}`])).status).toBe(403);
    expect(apiReached).toBe(1);
  });

  it('works once: a second use of the same code gets the fixed 403', async () => {
    const body = JSON.stringify({ code: store.issueCode() });

    expect((await login({ body })).status).toBe(204);

    const second = await login({ body });

    expect(second.status).toBe(403);
    expect(second.body).toBe('{"error":{"code":"forbidden"}}');
    expect(second.headers['set-cookie']).toBeUndefined();
  });

  it('opens one session when two exchanges of the same code run at the same time', async () => {
    const body = JSON.stringify({ code: store.issueCode() });
    const answers = await Promise.all([login({ body }), login({ body })]);

    expect(answers.map((answer) => answer.status).sort()).toEqual([204, 403]);
    expect(store.size).toBe(1);
  });

  it('refuses a guessed code with the same fixed 403 and leaves the real code usable', async () => {
    const code = store.issueCode();
    const guessed = await login({ body: JSON.stringify({ code: 'A'.repeat(43) }) });

    expect(guessed.status).toBe(403);
    expect(guessed.body).toBe('{"error":{"code":"forbidden"}}');
    expect(guessed.headers['set-cookie']).toBeUndefined();
    expect((await login({ body: JSON.stringify({ code }) })).status).toBe(204);
  });

  it('refuses every malformed body with that same 403', async () => {
    const code = store.issueCode();
    const bodies = [
      '',
      'not json',
      '[]',
      'null',
      '"x"',
      '{}',
      JSON.stringify({ code: 7 }),
      JSON.stringify({ code, extra: 1 }),
      JSON.stringify({ Code: code }),
      JSON.stringify({ code: [code] }),
      `{"code":"${code}"} trailing`,
    ];

    for (const body of bodies) {
      const answer = await login({ body });

      expect(answer.status).toBe(403);
      expect(answer.body).toBe('{"error":{"code":"forbidden"}}');
    }

    expect((await login({ body: JSON.stringify({ code }) })).status).toBe(204);
  });

  it('refuses a body over the limit, and a content type that is not JSON, without spending the code', async () => {
    const code = store.issueCode();
    // Valid JSON with just the code, padded with blanks: only its size can refuse it.
    const big = `${JSON.stringify({ code })}${' '.repeat(400)}`;
    const form = await login({
      body: JSON.stringify({ code }),
      extra: ['Content-Type', 'application/x-www-form-urlencoded'],
    });
    const none = await login({ body: JSON.stringify({ code }), extra: [] });

    expect((await login({ body: big })).status).toBe(403);
    expect((await login({ body: big, chunked: true })).status).toBe(403);
    expect(form.status).toBe(403);
    expect(none.status).toBe(403);
    expect((await login({ body: JSON.stringify({ code }), chunked: true })).status).toBe(204);
  });

  it('refuses a code that arrived after its time to live', async () => {
    const code = store.issueCode();

    now += 120_000;
    expect((await login({ body: JSON.stringify({ code }) })).status).toBe(403);
  });

  it('refuses the exchange from a foreign origin or a cross-site request before looking at the code', async () => {
    const code = store.issueCode();
    const body = JSON.stringify({ code });
    const cross = await sendRaw({
      port,
      method: 'POST',
      target: '/session',
      headers: [
        'Host',
        `127.0.0.1:${port}`,
        'Origin',
        'http://evil.test',
        'Sec-Fetch-Site',
        'cross-site',
        'Content-Type',
        'application/json',
        'Content-Length',
        String(Buffer.byteLength(body)),
      ],
      body,
    });

    expect(cross.status).toBe(403);
    expect((await login({ body })).status).toBe(204);
  });
});

describe('the logout', () => {
  it('ends the session, expires the cookie and refuses the old cookie afterwards', async () => {
    const answer = await login({ body: JSON.stringify({ code: store.issueCode() }) });
    const cookie = cookieOf(answer.headers['set-cookie']);
    const out = await sendRaw({
      port,
      method: 'DELETE',
      target: '/session',
      headers: headers(['Cookie', cookie]),
    });
    const after = await sendRaw({
      port,
      method: 'GET',
      target: '/api/health',
      headers: headers(['Cookie', cookie]),
    });

    expect(out.status).toBe(204);
    expect(String(out.headers['set-cookie'])).toBe(
      'sheavly_ui=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0',
    );
    expect(after.status).toBe(403);
    expect(store.size).toBe(0);
  });

  it('is refused without a session', async () => {
    const out = await sendRaw({ port, method: 'DELETE', target: '/session', headers: headers() });

    expect(out.status).toBe(403);
  });
});
