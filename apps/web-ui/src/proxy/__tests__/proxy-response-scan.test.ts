import type { IncomingMessage, ServerResponse } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { until } from '@sheavly/testing/wait/until.fake';
import { describe, expect, it } from 'vitest';
import { securityHeaders } from '../../security-headers/security-headers.utils.js';
import { BACKEND_TOKEN } from '../../testing/backend-token.constants.js';
import { useProxyFixture } from '../../testing/use-proxy-fixture.fake.js';

// The backend is hostile or careless here: it echoes what it was sent, token included. Whatever it
// does, the token must not reach the browser, in a body or in a header, and the failure must be the
// fixed 502 when nothing was sent yet and a cut connection when something already was.
const fixture = useProxyFixture();

const FIXED_502 = '{"error":{"code":"backend_unavailable"}}';
const TOKEN = Buffer.from(BACKEND_TOKEN);
const DOWNLOAD = '/api/conversations/c1/attachments/a1';
const SUBSCRIBE = '/api/conversations/c1/subscribe';

type Outcome = {
  status: number;
  headers: IncomingMessage['headers'];
  text: string;
  /** Whether the whole answer arrived; false when the connection was cut part way. */
  complete: boolean;
};

/** Reads an answer to its end, or to the cut that ended it, as the page would see it. */
function drain(response: IncomingMessage): Promise<Outcome> {
  return new Promise((resolve) => {
    let text = '';

    response.on('data', (chunk: Buffer) => {
      text += chunk.toString('latin1');
    });
    response.on('error', () => undefined);
    response.on('close', () => {
      resolve({
        status: response.statusCode ?? 0,
        headers: response.headers,
        text,
        complete: response.complete,
      });
    });
  });
}

/** One request to the proxy, and what came back; `status` 0 means no answer started at all. */
async function ask(call: {
  method?: string;
  target: string;
  extra?: string[];
  body?: string;
}): Promise<Outcome> {
  const open = fixture.open({
    method: call.method ?? 'GET',
    target: call.target,
    extra: call.extra ?? (call.body === undefined ? ['Content-Length', '0'] : []),
  });

  open.request.on('error', () => undefined);
  open.request.end(call.body);

  const response = await open.response.catch((caughtError: unknown) => {
    // A connection reset before any answer is the one expected failure: no answer started.
    if ((caughtError as NodeJS.ErrnoException).code === 'ECONNRESET') return undefined;

    throw caughtError;
  });

  return response === undefined
    ? { status: 0, headers: {}, text: '', complete: false }
    : drain(response);
}

/** The page got the fixed 502 and nothing of the token. */
function expectRefusedWithFixed502(outcome: Outcome): void {
  expect(outcome.status).toBe(502);
  expect(outcome.text).toBe(FIXED_502);
  expectNoTokenInAnything(outcome);
}

/** The page got the fixed 502, and the short token is nowhere in what it got. */
function expectRefusedWithFixed502Without(outcome: Outcome, token: string): void {
  expect(outcome.status).toBe(502);
  expect(outcome.text).toBe(FIXED_502);
  expect(JSON.stringify(outcome.headers)).not.toContain(`x${token}x`);
  expect(outcome.text).not.toContain(token);
}

/** A subscription to the event stream, whose events the backend sends as `events` says. */
function askSubscription(events: (response: ServerResponse) => void): Promise<Outcome> {
  fixture.backend.handle(({ response }) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    events(response);
  });

  return ask({
    method: 'QUERY',
    target: SUBSCRIBE,
    extra: ['Content-Type', 'application/json', 'Content-Length', '2'],
    body: '{}',
  });
}

/** Nothing of the token, not even its first bytes, in anything the page was given. */
function expectNoTokenInAnything(outcome: Outcome): void {
  const everything = JSON.stringify(outcome);

  expect(everything).not.toContain(BACKEND_TOKEN);
  expect(everything).not.toContain(BACKEND_TOKEN.slice(0, 8));
}

/** The backend answers GET /api/conversations with `write`, in as many writes as it likes. */
function backendSends(write: (response: ServerResponse) => Promise<void> | void) {
  fixture.backend.handle(({ response }) => {
    void Promise.resolve(write(response));
  });
}

describe('a backend that echoes what it was sent', () => {
  it.each([
    ['a 200 JSON body', 200, 'application/json', (echo: string) => echo],
    ['a 500 JSON body', 500, 'application/json', (echo: string) => echo],
    ['a 404 text/html body', 404, 'text/html', (echo: string) => `<pre>${echo}</pre>`],
    ['a 400 plain-text body', 400, 'text/plain', (echo: string) => `bad request: ${echo}`],
    ['a 201 body', 201, 'application/json', (echo: string) => `{"seen":${echo}}`],
  ])(
    'is answered with the fixed 502, with the token nowhere: %s',
    async (_name, status, type, wrap) => {
      fixture.backend.handle(({ request, response }) => {
        response.writeHead(status, { 'content-type': type });
        response.end(wrap(JSON.stringify(request.headers)));
      });

      const outcome = await ask({ target: '/api/conversations' });

      expect(outcome.status).toBe(502);
      expect(outcome.text).toBe(FIXED_502);
      expect(outcome.complete).toBe(true);
      expectNoTokenInAnything(outcome);
      // The backend did get the token, so the echo was real.
      expect(fixture.backend.requests[0]?.headers.authorization).toBe(`Bearer ${BACKEND_TOKEN}`);
    },
  );

  it('is answered with the fixed 502 for an upload and for a prompt, which are not GET reads', async () => {
    fixture.backend.handle(({ request, response }) => {
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(request.headers));
      });
      request.resume();
    });

    const upload = await ask({
      method: 'POST',
      target: '/api/conversations/c1/attachments?name=a.bin',
      extra: ['Content-Type', 'application/octet-stream', 'Content-Length', '3'],
      body: 'abc',
    });
    const prompt = await ask({
      method: 'POST',
      target: '/api/conversations/c1/prompts',
      extra: ['Content-Type', 'application/json', 'Content-Length', '2'],
      body: '{}',
    });

    for (const outcome of [upload, prompt]) {
      expect(outcome.status).toBe(502);
      expect(outcome.text).toBe(FIXED_502);
      expectNoTokenInAnything(outcome);
    }
  });

  it('is answered with the fixed 502 on a download route too, and the stored-file headers are not sent', async () => {
    backendSends((response) => {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(`PNG${BACKEND_TOKEN}`);
    });

    const outcome = await ask({ target: DOWNLOAD });

    expect(outcome.status).toBe(502);
    expect(outcome.text).toBe(FIXED_502);
    expect(outcome.headers['content-disposition']).toBeUndefined();
    expectNoTokenInAnything(outcome);
  });

  it('sends nothing of the backend headers with the fixed 502 that replaces its answer', async () => {
    backendSends((response) => {
      response.writeHead(200, {
        'content-type': 'application/json',
        'x-accel-buffering': 'no',
        'set-cookie': 'a=b',
      });
      response.end(`{"t":"${BACKEND_TOKEN}"}`);
    });

    const outcome = await ask({ target: '/api/conversations' });

    expect(outcome.status).toBe(502);
    expect(outcome.headers['x-accel-buffering']).toBeUndefined();
    expect(outcome.headers['set-cookie']).toBeUndefined();
    expect(outcome.headers['content-type']).toBe('application/json; charset=utf-8');
  });
});

describe('a token in a header value the gateway would have passed on', () => {
  it.each([
    ['Content-Type', { 'content-type': `text/plain; note=${BACKEND_TOKEN}` }],
    ['X-Accel-Buffering', { 'content-type': 'text/plain', 'x-accel-buffering': BACKEND_TOKEN }],
  ])('is answered with the fixed 502: %s', async (_name, headers) => {
    backendSends((response) => {
      response.writeHead(200, headers);
      response.end('{"fine":true}');
    });

    expectRefusedWithFixed502(await ask({ target: '/api/conversations' }));
  });

  it('is answered with the fixed 502 for a download whose file name is the token', async () => {
    // The token is made of characters a file name may have, so only the scan of the finished
    // headers stops it.
    backendSends((response) => {
      response.writeHead(200, {
        'content-type': 'image/png',
        'content-disposition': `attachment; filename="${BACKEND_TOKEN}"`,
      });
      response.end('PNGBYTES');
    });

    const outcome = await ask({ target: DOWNLOAD });

    expect(outcome.status).toBe(502);
    expect(outcome.text).toBe(FIXED_502);
    expectNoTokenInAnything(outcome);
  });
});

describe('a token the backend sends in pieces', () => {
  const pause = () => sleep(15);

  /** Whether the page was kept from the token: refused outright, or cut before the end. */
  function expectKeptFrom(outcome: Outcome): void {
    expect(outcome.status === 502 || !outcome.complete).toBe(true);
    expectNoTokenInAnything(outcome);
  }

  it('is cut when it comes in two chunks', async () => {
    backendSends(async (response) => {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.write(Buffer.concat([Buffer.from('...'), TOKEN.subarray(0, 25)]));
      await pause();
      response.end(Buffer.concat([TOKEN.subarray(25), Buffer.from('...')]));
    });

    const outcome = await ask({ target: '/api/conversations' });

    // The dots before the token were sent, so the headers were: the cut is all that is left.
    expect(outcome.status).toBe(200);
    expect(outcome.complete).toBe(false);
    expect(outcome.text).toBe('...');
    expectNoTokenInAnything(outcome);
  });

  it('is cut when it comes in three chunks', async () => {
    backendSends(async (response) => {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.write(Buffer.concat([Buffer.from('..'), TOKEN.subarray(0, 10)]));
      await pause();
      response.write(TOKEN.subarray(10, 40));
      await pause();
      response.end(Buffer.concat([TOKEN.subarray(40), Buffer.from('..')]));
    });

    const outcome = await ask({ target: '/api/conversations' });

    expect(outcome.complete).toBe(false);
    expect(outcome.text).toBe('..');
    expectNoTokenInAnything(outcome);
  });

  it('is cut when it comes one byte at a time', async () => {
    backendSends(async (response) => {
      response.writeHead(200, { 'content-type': 'text/plain' });

      for (const byte of Buffer.concat([Buffer.from('.'), TOKEN, Buffer.from('.')])) {
        response.write(Buffer.from([byte]));
        await sleep(2);
      }

      response.end();
    });

    const outcome = await ask({ target: '/api/conversations' });

    expect(outcome.complete).toBe(false);
    expect(outcome.text).toBe('.');
    expectNoTokenInAnything(outcome);
  });

  it('gets the fixed 502 when it is the very start of the body, since nothing was sent before it', async () => {
    backendSends(async (response) => {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.write(TOKEN.subarray(0, 10));
      await pause();
      response.end(Buffer.concat([TOKEN.subarray(10), Buffer.from('...')]));
    });

    expectRefusedWithFixed502(await ask({ target: '/api/conversations' }));
  });

  it('is cut when it is the very end of the body', async () => {
    backendSends(async (response) => {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.write('...');
      await pause();
      response.end(TOKEN);
    });

    expectKeptFrom(await ask({ target: '/api/conversations' }));
  });

  it('passes a body with the token minus its last byte, which is held until the body ends', async () => {
    const body = Buffer.concat([Buffer.from('...'), TOKEN.subarray(0, TOKEN.length - 1)]);

    backendSends(async (response) => {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.write(body.subarray(0, 30));
      await pause();
      response.end(body.subarray(30));
    });

    const outcome = await ask({ target: '/api/conversations' });

    expect(outcome.status).toBe(200);
    expect(outcome.complete).toBe(true);
    expect(outcome.text).toBe(body.toString('latin1'));
  });
});

describe('an event stream with the token in it', () => {
  it('is cut at the event that carries it, after the events before it arrived', async () => {
    const outcome = await askSubscription((response) => {
      response.write('data: {"n":1}\n\n');
      void sleep(20).then(() => response.write(`data: ${BACKEND_TOKEN}\n\n`));
    });

    expect(outcome.status).toBe(200);
    expect(outcome.complete).toBe(false);
    expect(outcome.text).toBe('data: {"n":1}\n\n');
    expectNoTokenInAnything(outcome);
  });

  it('is cut when the token arrives split across two events, and its first half is not sent', async () => {
    const outcome = await askSubscription((response) => {
      response.write(`data: ${BACKEND_TOKEN.slice(0, 20)}`);
      void sleep(20).then(() => response.write(`${BACKEND_TOKEN.slice(20)}\n\n`));
    });

    expect(outcome.complete).toBe(false);
    expect(outcome.text).toBe('data: ');
    expectNoTokenInAnything(outcome);
  });

  it('passes an event that only looks like the token, as soon as it is sent', async () => {
    const outcome = await askSubscription((response) => {
      response.write(`data: ${BACKEND_TOKEN.slice(0, -1)}\n\n`);
      response.write(': heartbeat\n\n');
      void sleep(20).then(() => response.end());
    });

    expect(outcome.complete).toBe(true);
    expect(outcome.text).toBe(`data: ${BACKEND_TOKEN.slice(0, -1)}\n\n: heartbeat\n\n`);
  });
});

describe('a download', () => {
  it('passes a stored file that only looks like the token, with the headers of a sandboxed attachment', async () => {
    const file = Buffer.concat([
      Buffer.from('PNG'),
      TOKEN.subarray(0, TOKEN.length - 1),
      Buffer.from('xyz'),
    ]);

    backendSends((response) => {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(file);
    });

    const outcome = await ask({ target: DOWNLOAD });

    expect(outcome.status).toBe(200);
    expect(outcome.text).toBe(file.toString('latin1'));
    expect(outcome.headers['content-security-policy']).toBe("sandbox; default-src 'none'");
    expect(outcome.headers['content-disposition']).toBe('attachment; filename="download"');
    expect(outcome.headers['x-content-type-options']).toBe('nosniff');
  });

  it('is cut part way when the token is deep inside it, with everything before it delivered', async () => {
    backendSends(async (response) => {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.write(Buffer.alloc(100_000, 0x2e));
      await sleep(15);
      response.end(Buffer.concat([Buffer.from('xx'), TOKEN]));
    });

    const outcome = await ask({ target: DOWNLOAD });

    expect(outcome.status).toBe(200);
    expect(outcome.complete).toBe(false);
    expect(outcome.text).toHaveLength(100_000);
    expectNoTokenInAnything({ ...outcome, text: '' });
  });
});

// A short token can be a substring of a header the gateway sets itself (`ac` is inside
// `cache-control`). That is no leak: the backend did not write those headers, so they are not
// scanned, and an ordinary answer must pass whatever the token is.
describe('a token that is a substring of a header the gateway sets itself', () => {
  const BACKEND_OWN_TEXT = ['application/json', '{"ok":true}', '2', 'Bearer'];
  const ownHeaders = Object.entries(securityHeaders());

  /** Three characters of `value` that the answer's own backend-written text does not contain. */
  function tokenInside(value: string): string {
    for (let start = 0; start + 3 <= value.length; start += 1) {
      const candidate = value.slice(start, start + 3);

      if (!candidate.includes(' ') && !BACKEND_OWN_TEXT.some((text) => text.includes(candidate))) {
        return candidate;
      }
    }

    throw new Error('No usable token in the header value');
  }

  it.each(ownHeaders.map(([name, value]) => [name, value] as const))(
    'lets an ordinary answer through: %s',
    async (name, value) => {
      const token = tokenInside(value);

      await fixture.restart({ token });
      backendSends((response) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end('{"ok":true}');
      });

      const outcome = await ask({ target: '/api/conversations' });

      expect(securityHeaders()[name]).toContain(token);
      expect(outcome.status).toBe(200);
      expect(outcome.text).toBe('{"ok":true}');
      expect(outcome.headers[name]).toBe(value);
    },
  );

  it('still cuts a token that the backend wrote in a header value of its own', async () => {
    await fixture.restart({ token: 'ac1' });
    backendSends((response) => {
      response.writeHead(200, { 'content-type': 'text/plain; note=xac1x' });
      response.end('{}');
    });

    expectRefusedWithFixed502Without(await ask({ target: '/api/conversations' }), 'ac1');
  });

  it('still cuts a token that the backend hid in a folded continuation line of a header', async () => {
    await fixture.restart({ token: 'ac1' });
    fixture.backend.handle(({ response }) => {
      // Written to the socket as it is: node's own writer would not send a folded header.
      response.socket?.end(
        'HTTP/1.1 200 OK\r\ncontent-type: text/plain;\r\n note=xac1x\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{}',
      );
    });

    expectRefusedWithFixed502Without(await ask({ target: '/api/conversations' }), 'ac1');
  });
});

describe('a backend that stops after its headers and before any body byte', () => {
  const stopsAfterHeaders = (contentType: string) =>
    fixture.backend.handle(({ response }) => {
      response.writeHead(200, { 'content-type': contentType });
      response.flushHeaders();
      void sleep(20).then(() => response.destroy());
    });

  it('gets the page the fixed 502, since nothing had been sent to it yet', async () => {
    stopsAfterHeaders('application/json');

    expectRefusedWithFixed502(await ask({ target: '/api/conversations' }));
  });

  it('cuts an event stream, whose headers the page already has', async () => {
    stopsAfterHeaders('text/event-stream');

    const outcome = await ask({
      method: 'QUERY',
      target: SUBSCRIBE,
      extra: ['Content-Type', 'application/json', 'Content-Length', '2'],
      body: '{}',
    });

    expect(outcome.status).toBe(200);
    expect(outcome.complete).toBe(false);
  });
});

describe('the scan does not break either side leaving', () => {
  it('ends the backend answer when the page leaves a long download', async () => {
    let backendClosed = false;

    fixture.backend.handle(({ response }) => {
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.on('close', () => {
        backendClosed = true;
      });

      const timer = setInterval(() => response.write(Buffer.alloc(32_768, 0x2e)), 5);

      response.on('close', () => clearInterval(timer));
    });

    const open = fixture.open({ method: 'GET', target: DOWNLOAD, extra: ['Content-Length', '0'] });

    open.request.end();

    const response = await open.response;

    await new Promise((resolve) => response.once('data', resolve));
    response.destroy();
    open.request.destroy();

    await until(() => backendClosed);
  });

  it('ends the page answer when the backend dies in the middle of a long download', async () => {
    fixture.backend.handle(({ response }) => {
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.write(Buffer.alloc(32_768, 0x2e));
      void sleep(30).then(() => response.destroy());
    });

    const outcome = await ask({ target: DOWNLOAD });

    expect(outcome.status).toBe(200);
    expect(outcome.complete).toBe(false);
  });
});
