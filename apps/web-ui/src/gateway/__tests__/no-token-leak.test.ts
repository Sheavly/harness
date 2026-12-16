import { createHash } from 'node:crypto';
import { inspect } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BACKEND_TOKEN } from '../../testing/backend-token.constants.js';
import { startGatewayFixture } from '../../testing/gateway-fixture.fake.js';
import { routeCalls } from '../../testing/route-calls.fake.js';

// One scripted session through the real gateway, every byte of it recorded: the page, the code
// exchange, every forwarded and withheld route, refusals of every kind, a stream, an upload, a
// download, the backend's hostile answers, the logout and a dead backend. The token must be in
// none of it, in any of the forms a leak could take, and not in what the process printed.
let fixture: Awaited<ReturnType<typeof startGatewayFixture>>;
const seen: string[] = [];
const printed: string[] = [];
const restores: (() => void)[] = [];
let cookie = '';

const SPIED = ['log', 'info', 'warn', 'error', 'debug'] as const;

/** Everything a leak could hide in: status, every header, every byte of the body. */
function recordAnswer(answer: { status: number; headers: unknown; body: string }) {
  seen.push(JSON.stringify(answer));
}

/** Reads a stream until `last` has arrived, however the chunks fall, and records all of it. */
async function readStream(call: ReturnType<typeof fixture.open>, last: string) {
  call.request.end('{}');

  const response = await call.response;

  expect(response.statusCode).toBe(200);
  const iterator = response[Symbol.asyncIterator]();
  let text = '';

  while (!text.includes(last)) {
    const step = await iterator.next();

    if (step.done === true) break;

    text += (step.value as Buffer).toString('utf8');
  }

  seen.push(JSON.stringify({ status: response.statusCode, headers: response.headers, text }));
  response.destroy();
}

beforeAll(async () => {
  for (const method of SPIED) {
    const spy = vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      printed.push(args.map(String).join(' '));
    });

    restores.push(() => spy.mockRestore());
  }

  for (const stream of [process.stdout, process.stderr]) {
    const spy = vi.spyOn(stream, 'write').mockImplementation((chunk: unknown) => {
      printed.push(String(chunk));

      return true;
    });

    restores.push(() => spy.mockRestore());
  }

  fixture = await startGatewayFixture();
});

afterAll(async () => {
  for (const restore of restores) restore();

  await fixture.close();
});

const FORMS = (token: string) => {
  const sha = createHash('sha256').update(token);

  return {
    raw: token,
    base64: Buffer.from(token).toString('base64'),
    base64url: Buffer.from(token).toString('base64url'),
    hex: Buffer.from(token).toString('hex'),
    urlEncoded: encodeURIComponent(token),
    reversed: Array.from(token).reverse().join(''),
    sha256Hex: sha.copy().digest('hex'),
    sha256Base64: sha.copy().digest('base64'),
    sha256Base64Url: sha.copy().digest('base64url'),
  };
};

describe('a whole scripted session', () => {
  it('runs: page, exchange, every route, refusals, streams, an upload, a download, hostile answers', async () => {
    // The page, its files, and what is not there; a navigation carries no Origin.
    const navigation = { origin: null, site: 'none' };

    for (const target of ['/', '/index.html', '/assets/app.js', '/assets/app.css', '/missing.js']) {
      recordAnswer(await fixture.send({ method: 'GET', target, ...navigation }));
    }

    recordAnswer(await fixture.send({ method: 'HEAD', target: '/', ...navigation }));

    // The exchange: the code opens a session once, and a second use fails.
    const code = new URL(fixture.gateway.issueLaunchUrl()).hash.slice('#code='.length);
    const body = JSON.stringify({ code });
    const exchange = {
      method: 'POST',
      target: '/session',
      body,
      extra: [
        'Content-Type',
        'application/json',
        'Content-Length',
        String(Buffer.byteLength(body)),
      ],
    };
    const first = await fixture.send(exchange);

    cookie = String(first.headers['set-cookie']).split(';')[0] ?? '';
    recordAnswer(first);
    recordAnswer(await fixture.send(exchange));

    // Every route of the API: forwarded and withheld, with the session.
    const { forwarded, withheld } = routeCalls();

    for (const call of [...forwarded, ...withheld]) {
      recordAnswer(await fixture.send({ ...call, cookie }));
    }

    // Refusals of each kind, on a route that would otherwise work.
    for (const choices of [
      { cookie: undefined },
      { cookie: `sheavly_ui=${'A'.repeat(43)}` },
      { site: 'cross-site' },
      { host: 'evil.test' },
      { origin: 'http://evil.test' },
    ]) {
      recordAnswer(
        await fixture.send({ method: 'GET', target: '/api/conversations', cookie, ...choices }),
      );
    }

    expect(cookie).toMatch(/^sheavly_ui=[A-Za-z0-9_-]{43}$/);
    // One request to the backend for each forwarded route and none for anything else.
    expect(fixture.backend.requests).toHaveLength(forwarded.length);
  });

  it('streams, uploads and downloads without the token in what the browser gets', async () => {
    fixture.backend.handle(({ request, response, record }) => {
      if (record.url.endsWith('/subscribe')) {
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.write('data: {"n":1}\n\n');
        response.write(': heartbeat\n\n');
      } else if (record.url.includes('/attachments/')) {
        response.writeHead(200, {
          'content-type': 'image/png',
          'content-disposition': 'attachment; filename="a.png"',
          'content-security-policy': "sandbox; default-src 'none'",
        });
        response.end('PNGBYTES');
      } else {
        request.on('end', () => {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end('{"stored":true}');
        });
        request.resume();
      }
    });

    await readStream(
      fixture.open({
        method: 'QUERY',
        target: '/api/conversations/c1/subscribe',
        cookie,
        extra: ['Content-Type', 'application/json', 'Content-Length', '2'],
      }),
      ': heartbeat',
    );
    recordAnswer(
      await fixture.send({ method: 'GET', target: '/api/conversations/c1/attachments/a1', cookie }),
    );

    const upload = fixture.open({
      method: 'POST',
      target: '/api/conversations/c1/attachments?name=a.bin',
      cookie,
      extra: ['Content-Type', 'application/octet-stream', 'Content-Length', '6'],
    });

    upload.request.write('abc');
    upload.request.end('def');

    const answer = await upload.response;

    seen.push(JSON.stringify({ status: answer.statusCode, headers: answer.headers }));
    answer.resume();
  });

  it('keeps the token out of what it says about a hostile or failing backend', async () => {
    const hostile = [
      { status: 302, headers: { location: `http://evil.test/?t=${BACKEND_TOKEN}` } },
      { status: 401, headers: { 'www-authenticate': `Bearer ${BACKEND_TOKEN}` } },
      { status: 200, headers: { 'set-cookie': `leak=${BACKEND_TOKEN}`, server: BACKEND_TOKEN } },
    ];

    for (const { status, headers } of hostile) {
      fixture.backend.handle(({ response }) => {
        response.writeHead(status, headers);
        response.end(status === 200 ? '{}' : `the token is ${BACKEND_TOKEN}`);
      });
      recordAnswer(await fixture.send({ method: 'GET', target: '/api/conversations', cookie }));
    }

    await fixture.send({ method: 'DELETE', target: '/session', cookie }).then(recordAnswer);
    recordAnswer(await fixture.send({ method: 'GET', target: '/api/conversations', cookie }));
    await fixture.backend.close();
    recordAnswer(await fixture.send({ method: 'GET', target: '/api/health', cookie }));
  });
});

describe('what the session left behind', () => {
  it('holds the token in no response, header, body, cookie, stream chunk or fragment', () => {
    const everything = seen.join('\n');

    expect(seen.length).toBeGreaterThan(70);

    for (const [form, value] of Object.entries(FORMS(BACKEND_TOKEN))) {
      expect([form, everything.includes(value)]).toEqual([form, false]);
    }
  });

  it('holds it in no line the process printed, no argument, no environment variable, no error', () => {
    const where = [
      printed.join('\n'),
      process.argv.join(' '),
      JSON.stringify(process.env),
      inspect(fixture.unexpected, { depth: 6 }),
      JSON.stringify(fixture.gateway),
      inspect(fixture.gateway, { depth: 6 }),
      fixture.gateway.close.toString(),
      fixture.gateway.issueLaunchUrl.toString(),
    ].join('\n');

    for (const [form, value] of Object.entries(FORMS(BACKEND_TOKEN))) {
      expect([form, where.includes(value)]).toEqual([form, false]);
    }

    expect(fixture.unexpected).toEqual([]);
  });

  it('shows the scan can see a leak: the backend did get the token, in its Authorization header', () => {
    const backendSaw = JSON.stringify(fixture.backend.requests.map((record) => record.headers));

    expect(backendSaw).toContain(BACKEND_TOKEN);
    expect(seen.join('\n')).not.toContain(BACKEND_TOKEN);
  });

  it('never let a browser-chosen Authorization through: the backend saw the token or nothing', () => {
    const values = new Set(
      fixture.backend.requests.map((record) => record.headers.authorization ?? 'none'),
    );

    expect([...values].sort()).toEqual([`Bearer ${BACKEND_TOKEN}`, 'none'].sort());
  });

  it('made a cookie that is not made of the token', () => {
    const key = cookie.slice('sheavly_ui='.length);

    expect(BACKEND_TOKEN).not.toContain(key);
    expect(key).not.toContain(BACKEND_TOKEN.slice(6, 26));
    expect(FORMS(BACKEND_TOKEN).sha256Base64Url).not.toBe(key);
  });
});
