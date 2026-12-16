import { until } from '@sheavly/testing/wait/until.fake';
import { describe, expect, it } from 'vitest';
import {
  answerWhenUploadComplete,
  holdAndReadStream,
  threeBytesArrived,
} from '../../testing/stream-scenarios.fake.js';
import { useLoggedInGateway } from '../../testing/use-gateway-fixture.fake.js';

// Event streams and uploads through the whole gateway, with a session: the first bytes cross while
// the other side is still going, nothing is held to the end, and either side leaving ends the other.
const gateway = useLoggedInGateway();

const UPLOAD = '/api/conversations/c1/attachments?name=a.bin';
const UPLOAD_HEADERS = ['Content-Type', 'application/octet-stream', 'Content-Length', '6'];

function startUpload() {
  const call = gateway
    .current()
    .open({ method: 'POST', target: UPLOAD, cookie: gateway.cookie(), extra: UPLOAD_HEADERS });

  call.request.on('error', () => undefined);
  call.request.write('abc');

  return call;
}

describe('an event stream through the gateway', () => {
  it('reaches the page event by event while the backend holds the stream open', async () => {
    const fixture = gateway.current();
    const { first, headers, rest } = await holdAndReadStream({
      backend: fixture.backend,
      openSubscription: () => {
        const call = fixture.open({
          method: 'QUERY',
          target: '/api/conversations/c1/subscribe',
          cookie: gateway.cookie(),
          extra: ['Content-Type', 'application/json', 'Content-Length', '2'],
        });

        call.request.end('{}');

        return call;
      },
    });

    // The first event came while the backend still had more to send: nothing was held back.
    expect(first).toBe('data: {"n":1}\n\n');
    expect(rest).toBe(': heartbeat\n\ndata: {"n":2}\n\n');
    expect(headers['content-type']).toBe('text/event-stream');
    expect(headers['content-security-policy']).toContain("default-src 'self'");
    expect(headers['cache-control']).toBe('no-store');
  });

  it('ends at the backend when the page leaves', async () => {
    const fixture = gateway.current();
    const stream = await fixture.subscribe(gateway.cookie());

    expect(fixture.backend.requests[0]?.aborted).toBe(false);

    stream.response.destroy();

    await until(() => fixture.backend.requests[0]?.aborted === true);
  });

  it('ends at the page when the backend stops, and leaves the gateway serving', async () => {
    const fixture = gateway.current();
    const stream = await fixture.subscribe(gateway.cookie());

    fixture.backend.handle(({ response }) => response.end('{"ok":true}'));
    await fixture.backend.close();

    await until(stream.isClosed);

    const answer = await fixture.send({
      method: 'GET',
      target: '/api/conversations',
      cookie: gateway.cookie(),
    });

    expect(answer.status).toBe(502);
  });
});

describe('an upload through the gateway', () => {
  it('reaches the backend while the page is still sending it', async () => {
    const { backend } = gateway.current();

    answerWhenUploadComplete(backend);

    const call = startUpload();

    await until(() => threeBytesArrived(backend));

    // Three bytes are at the backend and the page has not finished: nothing is held to the end.
    expect(backend.requests[0]?.complete).toBe(false);
    expect(backend.requests[0]?.headers.authorization).toMatch(/^Bearer TOKEN-/);

    call.request.end('def');

    const response = await call.response;

    expect(response.statusCode).toBe(200);
    response.resume();
    await until(() => backend.requests[0]?.complete === true);
    expect(backend.bodyOf(backend.requests[0]!).toString()).toBe('abcdef');
  });

  it('ends at the backend, incomplete, when the page drops it', async () => {
    const fixture = gateway.current();

    answerWhenUploadComplete(fixture.backend);

    const call = startUpload();

    await until(() => threeBytesArrived(fixture.backend));

    call.request.destroy();

    await until(() => fixture.backend.requests[0]?.aborted === true);
    expect(fixture.backend.requests[0]?.complete).toBe(false);
    expect(fixture.unexpected).toEqual([]);
  });

  it('is refused before any byte is sent on when it declares more than the route allows', async () => {
    const fixture = gateway.current();
    const answer = await fixture.send({
      method: 'POST',
      target: UPLOAD,
      cookie: gateway.cookie(),
      extra: ['Content-Type', 'application/octet-stream', 'Content-Length', '33554433'],
      body: 'x',
    });

    expect(answer.status).toBe(413);
    expect(answer.body).toBe('{"error":{"code":"payload_too_large"}}');
    expect(fixture.backend.requests).toEqual([]);
  });
});
