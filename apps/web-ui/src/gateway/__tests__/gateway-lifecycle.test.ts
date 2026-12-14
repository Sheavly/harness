import { networkInterfaces } from 'node:os';
import { until } from '@sheavly/testing/wait/until.fake';
import { describe, expect, it } from 'vitest';
import { BackendTargetError, ClientNotBuiltError } from '../../errors/gateway.errors.js';
import { BACKEND_TOKEN } from '../../testing/backend-token.constants.js';
import { randomBytesFailingOnSecondCall } from '../../testing/failing-random.fake.js';
import { startGatewayFixture } from '../../testing/gateway-fixture.fake.js';
import { canConnect, rawExchange } from '../../testing/raw-socket.fake.js';
import { useGatewayFixtures } from '../../testing/use-gateway-fixture.fake.js';
import { startGateway } from '../start-gateway.helper.js';

const start = useGatewayFixtures();

describe('where the gateway listens', () => {
  it('is on 127.0.0.1 and a port the system picks, a different one each time', async () => {
    const first = await start();
    const second = await start();

    expect(first.gateway.origin).toMatch(/^http:\/\/127\.0\.0\.1:[1-9]\d*$/);
    expect(second.gateway.origin).toMatch(/^http:\/\/127\.0\.0\.1:[1-9]\d*$/);
    expect(first.port).not.toBe(second.port);
  });

  it('has a socket bound to exactly 127.0.0.1, IPv4, on a port, as the system reports it', async () => {
    const { gateway, port } = await start();

    // What `server.address()` says, not what the code meant: a wildcard bind reads 0.0.0.0 here.
    expect(gateway.bound).toEqual({ address: '127.0.0.1', family: 'IPv4', port });
    expect(port).toBeGreaterThan(0);
    expect(gateway.origin).toBe(`http://127.0.0.1:${String(port)}`);
  });

  it('is on no other address of this machine, so no other host can reach it', async () => {
    const { port } = await start();
    const external = Object.values(networkInterfaces())
      .flat()
      .find((address) => address?.family === 'IPv4' && !address.internal);

    expect(await canConnect({ host: '127.0.0.1', port })).toBe(true);

    // A machine with no address but loopback has nothing to try; the assertion above holds anyway.
    if (external !== undefined) {
      expect(await canConnect({ host: external.address, port })).toBe(false);
    }
  });
});

describe('a gateway that is given what it must not take', () => {
  const page = async () => (await startGatewayFixture()).page;

  it.each([
    ['a backend on another machine', 'http://192.168.1.5:4310', BACKEND_TOKEN],
    ['a public name', 'http://example.com', BACKEND_TOKEN],
    ['TLS', 'https://127.0.0.1:4310', BACKEND_TOKEN],
    ['credentials in the URL', 'http://user:pw@127.0.0.1:4310', BACKEND_TOKEN],
    ['an empty token', 'http://127.0.0.1:4310', ''],
  ])('refuses %s with an error that holds neither', async (_name, backendUrl, token) => {
    const folder = await page();
    const error = await startGateway({
      backendUrl,
      token,
      clientDir: folder.clientDir,
      onUnexpectedError: () => undefined,
    }).catch((caughtError: unknown) => caughtError);

    await folder.remove();

    expect(error).toBeInstanceOf(BackendTargetError);
    expect(`${String(error)} ${(error as Error).stack ?? ''}`).not.toContain(BACKEND_TOKEN);
    expect(String(error)).not.toContain('192.168');
  });

  it('refuses a page that is not built, naming no path', async () => {
    const error = await startGateway({
      backendUrl: 'http://127.0.0.1:4310',
      token: BACKEND_TOKEN,
      clientDir: '/nonexistent/for/the/gateway/test',
      onUnexpectedError: () => undefined,
    }).catch((caughtError: unknown) => caughtError);

    expect(error).toBeInstanceOf(ClientNotBuiltError);
    expect((error as Error).message).not.toContain('nonexistent');
  });
});

describe('closing', () => {
  it('stops answering at once, frees the port, and may be called again', async () => {
    const fixture = await start();

    await fixture.gateway.close();
    await fixture.gateway.close();

    expect(await canConnect({ host: '127.0.0.1', port: fixture.port })).toBe(false);
  });

  it('ends the event streams that are open', async () => {
    const fixture = await start();
    const { cookie } = await fixture.login();
    const stream = await fixture.subscribe(cookie);

    expect(stream.isClosed()).toBe(false);

    await fixture.gateway.close();

    await until(stream.isClosed);
  });
});

describe('what the server is never asked to do', () => {
  it('drops an upgrade request without an answer: no protocol the checks never saw can start', async () => {
    const { port } = await start();
    const received = await rawExchange({
      port,
      bytes: `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: x\r\nSec-WebSocket-Version: 13\r\n\r\n`,
    });

    expect(received).toBe('');
  });

  it('drops a CONNECT request without an answer', async () => {
    const { port } = await start();
    const received = await rawExchange({
      port,
      bytes: `CONNECT 127.0.0.1:${port} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`,
    });

    expect(received).toBe('');
  });
});

describe('a failure nothing expected', () => {
  it('ends that request with the fixed 500, is reported, and leaves the gateway serving', async () => {
    const fixture = await start({ randomBytes: randomBytesFailingOnSecondCall() });
    const { answer } = await fixture.login();

    expect(answer.status).toBe(500);
    expect(answer.body).toBe('{"error":{"code":"internal"}}');
    expect(answer.headers['content-security-policy']).toBeDefined();
    expect(fixture.unexpected).toHaveLength(1);
    expect((fixture.unexpected[0] as Error).message).toContain('random key');
    expect(
      (await fixture.send({ method: 'GET', target: '/', origin: null, site: 'none' })).status,
    ).toBe(200);
  });

  it('is caught in the pipeline too, not only in a route that waits: a clock that fails mid-request', async () => {
    const fixture = await start();
    const { cookie } = await fixture.login();

    const answer = await fixture.sendWithFailingClock({
      method: 'GET',
      target: '/api/conversations',
      cookie,
    });

    expect(answer.status).toBe(500);
    expect(answer.body).toBe('{"error":{"code":"internal"}}');
    expect(fixture.unexpected).toHaveLength(1);
    expect(fixture.backend.requests).toEqual([]);
    expect(
      (await fixture.send({ method: 'GET', target: '/api/conversations', cookie })).status,
    ).toBe(200);
  });
});
