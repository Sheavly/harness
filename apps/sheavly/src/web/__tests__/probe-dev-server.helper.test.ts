import { createServer } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { useRecordingServers } from '@sheavly/backend/testing/recording-server.fake';
import { WebError } from '../../errors/cli.errors.js';
import { probeDevServer } from '../probe-dev-server.helper.js';

const listeners = useRecordingServers();
const sockets: ReturnType<typeof createServer>[] = [];

afterEach(() => {
  for (const server of sockets.splice(0)) server.close();
});

/** The host and port of a listener's URL, as the Host header the probe is given. */
function hostOf(url: string): string {
  return new URL(url).host;
}

/** A TCP listener that accepts a connection and never answers, and its address. */
async function silentServer(): Promise<string> {
  const server = createServer(() => undefined);

  sockets.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const address = server.address();

  return typeof address === 'object' && address !== null ? `127.0.0.1:${String(address.port)}` : '';
}

/** An address on this machine where nothing listens: a port that was just free. */
async function closedAddress(): Promise<string> {
  const server = createServer();

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const address = server.address();

  await new Promise<void>((resolve) => server.close(() => resolve()));

  return typeof address === 'object' && address !== null ? `127.0.0.1:${String(address.port)}` : '';
}

describe('probeDevServer', () => {
  it('accepts any answer, an error status included: something listens', async () => {
    for (const status of [200, 404, 500]) {
      const dev = await listeners.start(() => ({ status }));

      await expect(probeDevServer({ hostHeader: hostOf(dev.url) }), String(status)).resolves.toBe(
        undefined,
      );
      expect(dev.requests().map(({ method, path }) => `${method} ${path}`)).toEqual(['GET /']);
    }
  });

  it('fails with a fixed WebError naming nothing when nothing listens', async () => {
    const hostHeader = await closedAddress();
    const error = await probeDevServer({ hostHeader }).catch((caughtError: unknown) => caughtError);

    expect(error).toBeInstanceOf(WebError);
    expect((error as WebError).message).toContain('npm run dev -w @sheavly/web-ui');
    expect((error as WebError).message).not.toContain(hostHeader);
  });

  it('gives up on a server that accepts and never answers, after its time', async () => {
    const hostHeader = await silentServer();
    const error = await probeDevServer({ hostHeader, timeoutMs: 150 }).catch(
      (caughtError: unknown) => caughtError,
    );

    expect(error).toBeInstanceOf(WebError);
    expect((error as WebError).message).not.toContain(hostHeader);
  });

  it('does not follow a redirect: the place it names is never asked', async () => {
    const elsewhere = await listeners.start(() => ({ status: 200 }));
    // A listener that answers 302 to `elsewhere`, written out by hand: the recording server has no
    // way to set a header, so a raw one stands in.
    const server = createServer((socket) => {
      socket.end(`HTTP/1.1 302 Found\r\nLocation: ${elsewhere.url}/\r\nContent-Length: 0\r\n\r\n`);
    });

    sockets.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    const address = server.address();
    const hostHeader =
      typeof address === 'object' && address !== null ? `127.0.0.1:${String(address.port)}` : '';

    await expect(probeDevServer({ hostHeader })).resolves.toBeUndefined();
    expect(elsewhere.requests()).toEqual([]);
  });
});
