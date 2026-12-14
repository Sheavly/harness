import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROTOCOL_VERSION } from '@sheavly/protocol/version/protocol-version.constants';
import { instanceIdSchema } from '@sheavly/protocol/handshake/handshake.validator';
import { RefusedError } from '../../errors/client.errors.js';
import { createClient, createPublicClient } from '../client.helper.js';
import type { ClientOptions } from '../client.types.js';
import { verifyServer } from '../verify.helper.js';

const ID = '00000000-0000-4000-8000-0000000000ab';
const ATTACHMENT = '00000000-0000-4000-8000-0000000000cd';
const SECRET = 'a-secret-token-that-must-never-appear-0123456789';
const GATEWAY = 'http://127.0.0.1:4100/api';

type Seen = { url: string; init: RequestInit };

/** A `fetch` that keeps each request whole (its URL and its init) and refuses it. */
function recorder() {
  const seen: Seen[] = [];
  const fetch = (input: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: input instanceof Request ? input.url : input.toString(), init: init ?? {} });

    return Promise.resolve(
      Response.json({ error: { code: 'forbidden', message: 'no' } }, { status: 403 }),
    );
  };

  return { seen, fetch };
}

function isRefused(call: Promise<unknown>) {
  return expect(call).rejects.toBeInstanceOf(RefusedError);
}

/**
 * One call of each way a client reaches a route: JSON, no answer, upload, download, stream. Each
 * is refused by the recorder, and the refusals are answered.
 */
async function everyKindOfCall(client: ReturnType<typeof createClient>): Promise<unknown[]> {
  const file = { bytes: new Uint8Array([1, 2, 3]), mediaType: 'image/png', name: 'a b.png' };
  const calls = [
    client.call('listConversations', {}),
    client.call('startConversation', { body: {} }),
    client.send('stopPrompt', { id: ID }),
    client.upload('uploadAttachment', { id: ID, file }),
    client.download('getAttachment', { id: ID, attachment: ATTACHMENT }),
    client.open('streamChannels', { id: ID, body: { subscriptions: [] } }),
    client.call('getHealth', {}),
  ];

  const errors: unknown[] = [];

  for (const call of calls) {
    await isRefused(call);
    errors.push(await call.catch((caughtError: unknown) => caughtError));
  }

  return errors;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createClient with gateway: true', () => {
  it('sends no Authorization header on any route, public or private', async () => {
    const { seen, fetch } = recorder();

    await everyKindOfCall(createClient({ url: GATEWAY, gateway: true, fetch }));

    expect(seen).toHaveLength(7);

    for (const { init } of seen) {
      expect([...new Headers(init.headers).keys()]).not.toContain('authorization');
    }
  });

  it('sends the cookie to its own origin only, and follows no redirect', async () => {
    const { seen, fetch } = recorder();

    await isRefused(
      createClient({ url: GATEWAY, gateway: true, fetch }).call('listConversations', {}),
    );

    expect(seen[0]?.init).toMatchObject({ credentials: 'same-origin', redirect: 'error' });
  });

  it('keeps a public route un-redirected through its own policy, with the cookie', async () => {
    const { seen, fetch } = recorder();

    await isRefused(createClient({ url: GATEWAY, gateway: true, fetch }).call('getHealth', {}));

    expect(seen[0]?.init).toMatchObject({ credentials: 'same-origin', redirect: 'manual' });
  });

  it('puts every route under the path prefix of its URL', async () => {
    const { seen, fetch } = recorder();

    await everyKindOfCall(createClient({ url: `${GATEWAY}/`, gateway: true, fetch }));

    expect(seen.map(({ url }) => new URL(url).pathname)).toEqual([
      '/api/conversations',
      '/api/conversations',
      `/api/conversations/${ID}/stop`,
      `/api/conversations/${ID}/attachments`,
      `/api/conversations/${ID}/attachments/${ATTACHMENT}`,
      `/api/conversations/${ID}/subscribe`,
      '/api/health',
    ]);
    expect(new URL(seen[3]?.url ?? '').search).toBe('?name=a+b.png');
    expect(seen.every(({ url }) => url.startsWith('http://127.0.0.1:4100/api/'))).toBe(true);
  });

  it('answers a route as a token client does: parsed with the route’s schema', async () => {
    const fetch = () =>
      Promise.resolve(
        Response.json({ status: 'ok', serverVersion: '0.3.1', protocolVersion: PROTOCOL_VERSION }),
      );
    const client = createClient({ url: GATEWAY, gateway: true, fetch });

    expect((await client.call('getHealth', {})).status).toBe('ok');
  });

  it('has no way to be given a token: a type error', () => {
    // @ts-expect-error a gateway client holds no token.
    const options: Parameters<typeof createClient>[0] = {
      url: GATEWAY,
      gateway: true,
      token: SECRET,
    };

    expect(options.token).toBe(SECRET);
  });
});

describe.each([true, 1, 'yes', false, 0, ''])(
  'createClient with gateway: %j and a token (plain JavaScript)',
  (gateway) => {
    it('throws the same fixed TypeError, which does not name the token', () => {
      const options = { url: GATEWAY, gateway, token: SECRET } as unknown as ClientOptions;

      expect(() => createClient(options)).toThrow(new TypeError('A gateway client takes no token'));
    });
  },
);

/** What the console was told, as text. */
function consoleText(spies: { mock: { calls: unknown[][] } }[]) {
  return JSON.stringify(spies.map((spy) => spy.mock.calls));
}

/**
 * Builds a gateway client from options that ALSO hold the secret, calls every kind of route on it
 * if it was built, and keeps everything that left it or was said: the requests, the errors and
 * the console. With the guard in place nothing is built and nothing is sent.
 */
async function smuggledGatewayRun() {
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );
  const { seen, fetch } = recorder();
  // The types refuse a token beside `gateway: true`; plain JavaScript does not.
  const options = { url: GATEWAY, gateway: true, token: SECRET, fetch } as unknown as ClientOptions;
  const built = tryToCreate(options);
  const errors = 'client' in built ? await everyKindOfCall(built.client) : [built.refusal];

  return { seen, errors, built, console: consoleText(spies) };
}

function tryToCreate(options: ClientOptions) {
  try {
    return { client: createClient(options) };
  } catch (caughtError) {
    if (caughtError instanceof TypeError) return { refusal: caughtError };

    throw caughtError;
  }
}

/** Each place a secret can leave a client by: a header, a URL, an error's text, a console line. */
const LEAKS = {
  inHeaders: (seen: Seen[]) =>
    seen.some(({ init }) =>
      [...new Headers(init.headers)].some(
        ([name, value]) => name === 'authorization' || `${name}${value}`.includes(SECRET),
      ),
    ),
  inUrls: (seen: Seen[]) =>
    seen.some(({ url }) => url.includes(SECRET) || decodeURIComponent(url).includes(SECRET)),
  inErrors: (errors: unknown[]) =>
    errors.some((error) => `${(error as Error).message}${(error as Error).stack}`.includes(SECRET)),
  inConsole: (text: string) => text.includes(SECRET),
};

describe('a token handed to a gateway client by plain JavaScript', () => {
  it('is refused before any request: the constructor throws and the fetch is never called', async () => {
    const run = await smuggledGatewayRun();

    expect('refusal' in run.built).toBe(true);
    expect(run.seen).toEqual([]);
  });

  it('puts the secret in no header, and sends no Authorization header at all', async () => {
    const run = await smuggledGatewayRun();

    expect(LEAKS.inHeaders(run.seen)).toBe(false);
  });

  it('puts the secret in no URL', async () => {
    const run = await smuggledGatewayRun();

    expect(LEAKS.inUrls(run.seen)).toBe(false);
  });

  it('puts the secret in no error message or stack, and in no console line', async () => {
    const run = await smuggledGatewayRun();

    expect(run.errors.length).toBeGreaterThan(0);
    expect(LEAKS.inErrors(run.errors)).toBe(false);
    expect(LEAKS.inConsole(run.console)).toBe(false);
  });

  it('is told apart from a token client, whose requests do carry it: the checks can fail', async () => {
    const { seen, fetch } = recorder();

    const errors = await everyKindOfCall(createClient({ url: GATEWAY, token: SECRET, fetch }));

    expect(LEAKS.inHeaders(seen)).toBe(true);
    expect(LEAKS.inUrls([{ url: `${GATEWAY}/x?token=${SECRET}`, init: {} }])).toBe(true);
    expect(LEAKS.inErrors([new Error(`failed with ${SECRET}`)])).toBe(true);
    expect(LEAKS.inConsole(`["${SECRET}"]`)).toBe(true);
    expect(LEAKS.inErrors(errors)).toBe(false);
  });
});

describe('the URL of a gateway client', () => {
  it.each([
    '/api',
    'api',
    '',
    'not a url',
    'ftp://host/api',
    'file:///api',
    'ws://host/api',
    `http://user:${SECRET}@host/api`,
    'http://user@host/api',
    'http://host/api?next=1',
    'http://host/api?',
    'http://host/api#section',
  ])('is refused with a fixed TypeError that does not echo it: %j', (url) => {
    const refusal = tryToCreate({ url, gateway: true });

    expect(refusal).toEqual({
      refusal: new TypeError(
        'A gateway URL must be an absolute http(s) URL with no credentials, query or fragment',
      ),
    });
  });

  it('names no part of a URL that holds a credential, in the message or the stack', () => {
    const built = tryToCreate({ url: `http://user:${SECRET}@host/api`, gateway: true });
    const refusal = 'refusal' in built ? built.refusal : new Error('built');

    expect(`${refusal.message}${refusal.stack}`).not.toContain(SECRET);
    expect(`${refusal.message}${refusal.stack}`).not.toContain('host');
  });

  it.each([
    'http://127.0.0.1:4100/api',
    'https://host',
    'https://host/',
    'https://host/a/b/',
    'http://localhost:3000/prefix',
  ])('is accepted when it is an http(s) base with no extras: %j', (url) => {
    expect(tryToCreate({ url, gateway: true })).toHaveProperty('client');
  });

  it('keeps the behaviour of a client with a token: userinfo, query and fragment are not refused', async () => {
    const { seen, fetch } = recorder();
    const client = createClient({ url: 'http://u:p@host/api?x=1#f', token: SECRET, fetch });

    await isRefused(client.call('listConversations', {}));

    expect(new URL(seen[0]?.url ?? '').pathname).toBe('/api/conversations');
    expect(new URL(seen[0]?.url ?? '').search).toBe('');
  });
});

describe('createClient with a token', () => {
  it('still sends the token as the Authorization header of a private route only', async () => {
    const { seen, fetch } = recorder();

    await everyKindOfCall(createClient({ url: 'http://server.test', token: SECRET, fetch }));

    const auth = seen.map(({ init }) => new Headers(init.headers).get('authorization'));

    expect(auth).toEqual([...Array<string>(6).fill(`Bearer ${SECRET}`), null]);
    expect(seen.map(({ url }) => new URL(url).origin)).toEqual(
      Array<string>(7).fill('http://server.test'),
    );
  });

  it('sets no credentials mode and leaves a private route’s redirect policy as it was', async () => {
    const { seen, fetch } = recorder();

    await isRefused(
      createClient({ url: 'http://server.test', token: SECRET, fetch }).call(
        'listConversations',
        {},
      ),
    );

    expect(seen[0]?.init).not.toHaveProperty('credentials');
    expect(seen[0]?.init).not.toHaveProperty('redirect');
  });

  it('puts a URL that has a path prefix under it too, as a gateway client does', async () => {
    const { seen, fetch } = recorder();

    await isRefused(
      createClient({ url: GATEWAY, token: SECRET, fetch }).call('listConversations', {}),
    );

    expect(seen[0]?.url).toBe('http://127.0.0.1:4100/api/conversations');
  });
});

describe('the public client and the handshake under a path prefix', () => {
  it('asks the public routes under the prefix', async () => {
    const { seen, fetch } = recorder();

    await isRefused(createPublicClient({ url: GATEWAY, fetch }).call('getHealth', {}));
    await verifyServer({
      url: GATEWAY,
      token: SECRET,
      instanceId: instanceIdSchema.parse('B'.repeat(43)),
      fetch,
    });

    expect(seen.map(({ url }) => new URL(url).pathname)).toEqual(['/api/health', '/api/handshake']);
    expect(JSON.stringify(seen)).not.toContain(SECRET);
  });
});
