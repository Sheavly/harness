import { createAdaptorServer } from '@hono/node-server';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { AttachmentStore } from '@sheavly/core/attachment/attachment.types';
import { until } from '@sheavly/testing/wait/until.fake';
import { attachmentApi, PNG_BYTES } from '../../testing/attachment-api.fake.js';
import { TEST_TOKEN } from '../../testing/testing.constants.js';

// Over a real socket: the signal of `c.req.raw.signal` in @hono/node-server must fire when the
// client goes away, and only then. A completed request whose body was already read must not abort
// its own ingest, and one that disconnects while it is stored must leave no file.

const STORING_MS = 250;

/** An attachment API whose store takes `STORING_MS` to put, recording what happened to each file. */
function slowStoreApi() {
  const events: string[] = [];
  const held = new Set<string>();
  const made = attachmentApi({
    storeFor: ({ kept }): AttachmentStore => ({
      put: async (params) => {
        events.push('put');
        await sleep(STORING_MS);

        const stored = await kept.put(params);

        held.add(stored.attachment);
        events.push('stored');

        return stored;
      },
      info: (ref) => kept.info(ref),
      read: (ref) => kept.read(ref),
      delete: async (ref) => {
        events.push('deleted');
        held.delete(ref);
        await kept.delete(ref);
      },
    }),
  });

  return { ...made, events, held };
}

/** Serves `api`'s app as `serve.ts` does, on a free port, and gives where it listens. */
async function listening(api: ReturnType<typeof slowStoreApi>) {
  const server = createAdaptorServer({
    fetch: api.api.app.fetch,
    hostname: '127.0.0.1',
  }) as http.Server;
  const listens = once(server, 'listening');

  server.listen(0, '127.0.0.1');
  await listens;
  onTestFinished(async () => {
    const closes = once(server, 'close');

    server.close();
    server.closeAllConnections();
    await closes;
  });

  return { port: (server.address() as AddressInfo).port };
}

/** A served API with a slow store, and an upload of `declared` bytes to a new conversation of it. */
async function uploading(declared: number) {
  const api = slowStoreApi();
  const { port } = await listening(api);
  const id = await api.start();

  return { api, ...uploadRequest({ port, id, declared }), port, id };
}

/**
 * Sends the start of a long body, waits until the server has started reading it (so the abort is
 * of a read in progress, not of a request that never got that far), then goes away: the socket
 * closes with the body unfinished. Gives the client's view of the answer once the read has ended.
 */
async function disconnectMidBody(sent: Awaited<ReturnType<typeof uploading>>) {
  sent.request.write(Buffer.alloc(100_000));
  await until(() => sent.api.reads.started === 1);
  sent.request.destroy();
  await until(() => sent.api.reads.outcomes.length === 1);

  return sent.answered;
}

/** An upload request of `declared` bytes to conversation `id`; the caller writes the body. */
function uploadRequest(params: { port: number; id: string; declared: number }) {
  const request = http.request({
    host: '127.0.0.1',
    port: params.port,
    method: 'POST',
    path: `/conversations/${params.id}/attachments?name=pixel.png`,
    headers: {
      authorization: `Bearer ${TEST_TOKEN}`,
      'content-type': 'image/png',
      'content-length': String(params.declared),
    },
  });
  const answered = new Promise<{ status: number; body: string }>((resolve, reject) => {
    request.on('response', (response) => {
      const chunks: Buffer[] = [];

      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () =>
        resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString() }),
      );
    });
    // A client that destroys its own request is not a failure of the test: it sees the socket close.
    request.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ECONNRESET') resolve({ status: 0, body: '' });
      else reject(error);
    });
  });

  return { request, answered };
}

describe('a request that goes away during an upload, over a real socket', () => {
  it('does not abort its own ingest once its body is read: a completed upload is stored and answered 201', async () => {
    const { api, request, answered } = await uploading(PNG_BYTES.byteLength);

    request.end(PNG_BYTES);

    expect((await answered).status).toBe(201);
    expect(api.events).toEqual(['put', 'stored']);
    expect(api.held.size).toBe(1);
  });

  it('stops the ingest and takes the file back when the client disconnects while it is stored', async () => {
    const { api, request, answered } = await uploading(PNG_BYTES.byteLength);

    // The whole body is sent, so the server has read it and the store is putting the file.
    request.end(PNG_BYTES);
    await until(() => api.events.includes('put'));
    request.destroy();

    expect((await answered).status).toBe(0);
    await until(() => api.events.includes('deleted'));

    expect(api.events).toEqual(['put', 'stored', 'deleted']);
    expect(api.held.size).toBe(0);
  });

  it('stores nothing, and never starts the ingest, when the client disconnects mid-body', async () => {
    const sent = await uploading(1_000_000);

    expect((await disconnectMidBody(sent)).status).toBe(0);

    const { api } = sent;

    // The read has ended, failed, and the upload with it: nothing can reach the store any more.
    expect(api.reads.outcomes).toEqual(['failed']);
    expect(api.events).toEqual([]);
    expect(api.held.size).toBe(0);
  });

  it('serves the next upload of the conversation after one that disconnected: its turn in the gate is given back', async () => {
    const first = await uploading(1_000_000);
    const { port, id } = first;

    await disconnectMidBody(first);

    const second = uploadRequest({ port, id, declared: PNG_BYTES.byteLength });

    second.request.end(PNG_BYTES);

    expect((await second.answered).status).toBe(201);
  });
});
