import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '../../client/client.helper.js';
import { encodedFrame, liveFrameOf } from '../../testing/live-frames.fake.js';
import { followFrames } from '../follow-frames.helper.js';

// Leaving a followed stream must close the connection, whatever state the generator is in: a
// generator that never started runs no `finally`, and a connection left open holds the server's
// follower slot. These tests count the connections a REAL HTTP server still holds.

const ID = conversationIdSchema.parse('11111111-1111-4111-8111-111111111111');
const STREAM = 'cam.view';
const servers: Server[] = [];

/** Waits until `check` holds, or fails the test after three seconds. */
const until = async (check: () => boolean) =>
  vi.waitFor(
    () => {
      if (!check()) throw new Error('not yet');
    },
    { timeout: 3_000, interval: 10 },
  );

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

/** A server that answers the live route with one frame and then holds the stream open. */
async function holdingServer() {
  const open = new Set<unknown>();
  const server = createServer((_request, response) => {
    open.add(response);
    response.on('close', () => open.delete(response));
    response.writeHead(200, { 'content-type': 'application/octet-stream' });
    response.write(encodedFrame(liveFrameOf({ stream: STREAM, seq: 0 })));
  });

  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;

  return {
    open: () => open.size,
    follow: (signal?: AbortSignal) =>
      followFrames({
        client: createClient({ url, token: 'secret-token-0123456789' }),
        id: ID,
        streams: [STREAM],
        ...(signal && { signal }),
      }),
  };
}

describe('leaving a followed stream closes its connection', () => {
  it('when the generator is returned before the first read', async () => {
    const server = await holdingServer();
    const frames = await server.follow();

    await until(() => server.open() === 1);
    await frames.return(undefined);
    await until(() => server.open() === 0);
  });

  it('when the loop breaks after a read', async () => {
    const server = await holdingServer();

    for await (const _frame of await server.follow()) break;

    await until(() => server.open() === 0);
  });

  it('when the loop body throws', async () => {
    const server = await holdingServer();

    await expect(
      (async () => {
        for await (const _frame of await server.follow()) throw new Error('the page failed');
      })(),
    ).rejects.toThrow('the page failed');
    await until(() => server.open() === 0);
  });

  it('when it is thrown into before the first read', async () => {
    const server = await holdingServer();
    const frames = await server.follow();

    await until(() => server.open() === 1);
    await expect(frames.throw(new Error('stop'))).rejects.toThrow('stop');
    await until(() => server.open() === 0);
  });

  it('when it is never iterated and its signal aborts', async () => {
    const server = await holdingServer();
    const controller = new AbortController();

    await server.follow(controller.signal);
    await until(() => server.open() === 1);
    controller.abort();
    await until(() => server.open() === 0);
  });
});
