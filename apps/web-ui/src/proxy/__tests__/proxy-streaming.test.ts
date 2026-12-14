import type { ClientRequest, IncomingMessage } from 'node:http';
import { until } from '@sheavly/testing/wait/until.fake';
import { afterEach, describe, expect, it } from 'vitest';
import { startProxyFixture } from '../../testing/proxy-fixture.fake.js';

let fixture: Awaited<ReturnType<typeof startProxyFixture>> | undefined;

afterEach(async () => {
  await fixture?.close();
  fixture = undefined;
});

async function start(params: Parameters<typeof startProxyFixture>[0] = {}) {
  fixture = await startProxyFixture(params);

  return fixture;
}

/** The next chunk of an answer, as text. */
function nextChunk(response: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    response.once('data', (chunk: Buffer) => resolve(chunk.toString('utf8')));
    response.once('error', reject);
    response.once('close', () => resolve(''));
  });
}

/** Reads an answer to its end, ignoring the reset a cut connection brings, and says when it closed. */
function watchClose(response: IncomingMessage): () => boolean {
  let closed = false;

  response.on('close', () => {
    closed = true;
  });
  response.on('error', () => undefined);
  response.resume();

  return () => closed;
}

/** An event-stream request with its small JSON body already sent. */
function subscribe(open: Awaited<ReturnType<typeof startProxyFixture>>['open']) {
  const call = open({
    method: 'QUERY',
    target: '/api/conversations/c1/subscribe',
    extra: ['Content-Type', 'application/json', 'Content-Length', '2'],
  });

  call.request.end('{}');

  return call;
}

/** Writes `count` chunks of a megabyte, and stops when the gateway closes the connection. */
async function writeMegabytes(params: { request: ClientRequest; count: number }) {
  const { request, count } = params;
  const chunk = Buffer.alloc(1_000_000, 0x61);
  const closed = new Promise((resolve) => request.once('close', resolve));

  for (let sent = 0; sent < count && !request.destroyed; sent += 1) {
    if (!request.write(chunk)) {
      // The gateway cuts the connection when it refuses, so a drain may never come.
      await Promise.race([new Promise((resolve) => request.once('drain', resolve)), closed]);
    }
  }
}

describe('an event stream', () => {
  it('starts at the browser as soon as the backend sends its headers, before any event', async () => {
    const { backend, open } = await start();

    backend.handle(({ response }) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.flushHeaders();
    });

    const call = subscribe(open);

    const response = await call.response;

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('text/event-stream');
    response.destroy();
  });

  it('reaches the browser event by event, while the backend still holds the stream open', async () => {
    const { backend, open } = await start();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    backend.handle(({ response }) => {
      response.writeHead(200, { 'content-type': 'text/event-stream', 'x-accel-buffering': 'no' });
      response.write('data: {"n":1}\n\n');
      void held.then(() => {
        response.write(': heartbeat\n\n');
        response.write('data: {"n":2}\n\n');
        response.end();
      });
    });

    const call = subscribe(open);

    const response = await call.response;
    const chunks = response[Symbol.asyncIterator]();
    const first = ((await chunks.next()).value as Buffer).toString('utf8');

    // The first event is here although the backend has not finished: nothing was buffered.
    expect(first).toBe('data: {"n":1}\n\n');
    expect(response.headers['content-type']).toBe('text/event-stream');
    expect(response.headers['content-length']).toBeUndefined();
    expect(backend.requests[0]?.url).toBe('/conversations/c1/subscribe');
    expect(backend.requests[0]?.method).toBe('QUERY');

    release();

    let rest = '';

    for await (const chunk of { [Symbol.asyncIterator]: () => chunks }) {
      rest += (chunk as Buffer).toString('utf8');
    }

    expect(rest).toBe(': heartbeat\n\ndata: {"n":2}\n\n');
  });

  it('ends at the backend when the browser leaves, within moments', async () => {
    const { backend, open } = await start();
    let backendResponseClosed = false;

    backend.handle(({ response }) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write('data: 1\n\n');
      response.on('close', () => {
        backendResponseClosed = true;
      });
    });

    const call = subscribe(open);

    const response = await call.response;

    await nextChunk(response);
    expect(backendResponseClosed).toBe(false);

    response.destroy();
    call.request.destroy();

    await until(() => backendResponseClosed);
  });

  it('ends at the browser when the backend dies mid-stream, instead of hanging', async () => {
    const { backend, open } = await start();

    backend.handle(({ response }) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write('data: 1\n\n');
      setTimeout(() => response.destroy(), 20);
    });

    const call = subscribe(open);

    const response = await call.response;
    const isClosed = watchClose(response);

    await until(isClosed);
  });
});

describe('an upload', () => {
  const UPLOAD = '/api/conversations/c1/attachments?name=a.bin';
  const HEADERS = ['Content-Type', 'application/octet-stream', 'Content-Length', '6'];

  type RecordingBackend = Awaited<ReturnType<typeof startProxyFixture>>['backend'];

  /** An upload of six bytes, three of them sent. */
  function startUpload(open: Awaited<ReturnType<typeof startProxyFixture>>['open']) {
    const call = open({ method: 'POST', target: UPLOAD, extra: HEADERS });

    call.request.write('abc');

    return call;
  }

  function threeBytesArrived(backend: RecordingBackend): boolean {
    const [seen] = backend.requests;

    return seen !== undefined && backend.bodyOf(seen).length === 3;
  }

  function answerWhenComplete(backend: RecordingBackend) {
    backend.handle(({ request, response }) => {
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end('{"stored":true}');
      });
      request.resume();
    });
  }

  it('reaches the backend as it is sent, before the browser has finished sending it', async () => {
    const { backend, open } = await start();

    answerWhenComplete(backend);

    const call = startUpload(open);

    await until(() => threeBytesArrived(backend));

    // Three bytes are at the backend and the request is still open: no buffering to the end.
    expect(backend.requests[0]?.complete).toBe(false);

    call.request.end('def');

    const response = await call.response;
    const body = await nextChunk(response);

    expect(response.statusCode).toBe(200);
    expect(body).toBe('{"stored":true}');
    expect(backend.bodyOf(backend.requests[0]!).toString()).toBe('abcdef');
    expect(backend.requests[0]?.complete).toBe(true);
  });

  it('is not cut as idle while the backend is slow to take it: only a silent browser is idle', async () => {
    const { backend, open } = await start({
      limits: { connectMs: 1_000, responseMs: 30_000, bodyIdleMs: 150 },
    });
    const size = 16 * 1024 * 1024;

    backend.handle(({ request, response }) => {
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end('{"stored":true}');
      });
      request.pause();
      setTimeout(() => request.resume(), 800);
    });

    const call = open({
      method: 'POST',
      target: UPLOAD,
      extra: ['Content-Type', 'application/octet-stream', 'Content-Length', String(size)],
    });

    call.request.on('error', () => undefined);
    call.request.end(Buffer.alloc(size, 0x62));

    const response = await call.response;

    // The backend held the bytes back for 800 ms, five times the idle limit, and the upload went on.
    expect(response.statusCode).toBe(200);
    expect(backend.requests[0]?.complete).toBe(true);
    response.resume();
  });

  it('ends at the backend, incomplete, when the browser drops the upload', async () => {
    const { backend, open } = await start();

    answerWhenComplete(backend);

    const call = startUpload(open);

    await until(() => threeBytesArrived(backend));

    call.request.destroy();

    await until(() => backend.requests[0]?.aborted === true);
    expect(backend.requests[0]?.complete).toBe(false);
  });

  it('is cut with the fixed 408 when the body stops arriving, and the backend sees it abandoned', async () => {
    const { backend, open } = await start({
      limits: { connectMs: 1_000, responseMs: 5_000, bodyIdleMs: 100 },
    });

    answerWhenComplete(backend);

    const call = startUpload(open);

    const response = await call.response;

    expect(response.statusCode).toBe(408);
    expect(await nextChunk(response)).toBe('{"error":{"code":"request_timeout"}}');
    await until(() => backend.requests[0]?.aborted === true);
  });
});

describe('a body that outgrows its limit while it streams', () => {
  it('is cut at the limit with the fixed 413, and the backend never gets a byte past it', async () => {
    const { backend, open } = await start();

    // A backend that answers only once it has the whole body, so the early answer cannot hide
    // what the gateway does with a body that keeps coming.
    backend.handle(({ request }) => {
      request.resume();
    });

    const call = open({
      method: 'POST',
      target: '/api/conversations/c1/prompts',
      extra: ['Content-Type', 'application/json', 'Transfer-Encoding', 'chunked'],
    });
    let status = 0;

    call.request.on('error', () => undefined);
    void call.response.then((response) => {
      status = response.statusCode ?? 0;
      response.resume();
    });

    await writeMegabytes({ request: call.request, count: 7 });

    await until(() => backend.requests[0]?.aborted === true);
    await until(() => status !== 0);

    const [seen] = backend.requests;

    expect(status).toBe(413);
    expect(seen && backend.bodyOf(seen).length).toBeLessThanOrEqual(5_000_000);
    expect(seen?.complete).toBe(false);
  });

  it('ends an answer already under way instead of adding a second one', async () => {
    const { backend, open } = await start();

    backend.handle(({ request, response }) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write('data: 1\n\n');
      request.resume();
    });

    const call = open({
      method: 'QUERY',
      target: '/api/conversations/c1/subscribe',
      extra: ['Content-Type', 'application/json', 'Transfer-Encoding', 'chunked'],
    });

    call.request.on('error', () => undefined);
    // A chunked request sends nothing until its first chunk, so the backend would not answer.
    call.request.write('{"pad":"');

    const response = await call.response;
    const isClosed = watchClose(response);

    // The answer is streaming; the body then outgrows its limit.
    await writeMegabytes({ request: call.request, count: 7 });
    await until(isClosed);
    await until(() => backend.requests[0]?.aborted === true);

    expect(response.statusCode).toBe(200);
  });
});

describe('a backend that does not answer', () => {
  it('is given up on with the fixed 504 after the response time, and the request to it is dropped', async () => {
    const { backend, send } = await start({
      limits: { connectMs: 1_000, responseMs: 150, bodyIdleMs: 1_000 },
    });

    backend.handle(() => undefined);

    const answer = await send({ method: 'GET', target: '/api/conversations' });

    expect(answer.status).toBe(504);
    expect(answer.body).toBe('{"error":{"code":"backend_timeout"}}');
    await until(() => backend.requests[0]?.aborted === true);
  });

  it('is dropped at once when the browser leaves before any answer, not after the response time', async () => {
    const { backend, open } = await start({
      limits: { connectMs: 600_000, responseMs: 600_000, bodyIdleMs: 600_000 },
    });

    backend.handle(({ request }) => {
      request.resume();
    });

    const call = open({ method: 'GET', target: '/api/conversations', extra: [] });

    call.request.end();
    await until(() => backend.requests[0] !== undefined);

    call.request.destroy();

    await until(() => backend.requests[0]?.aborted === true);
  });

  it('still serves the next request afterwards: a failed exchange leaves nothing behind', async () => {
    const { backend, send } = await start({
      limits: { connectMs: 1_000, responseMs: 100, bodyIdleMs: 1_000 },
    });

    backend.handle(() => undefined);
    await send({ method: 'GET', target: '/api/conversations' });
    backend.handle(({ response }) => response.end('{"ok":true}'));

    const answer = await send({ method: 'GET', target: '/api/conversations' });

    expect(answer.status).toBe(200);
  });
});
