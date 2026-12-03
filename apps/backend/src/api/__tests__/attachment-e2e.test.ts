import { createAdaptorServer } from '@hono/node-server';
import { readdir } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import {
  attachmentReference,
  inlineAttachment,
} from '@sheavly/client/attachment/attachment-input.helper';
import { AttachmentRefusedError } from '@sheavly/client/errors/attachment-refused.errors';
import { createClient } from '@sheavly/client/client/client.helper';
import { promptEntries } from '@sheavly/client/prompt/prompt.helper';
import { PIXEL_PNG_BASE64 } from '@sheavly/host/testing/attachment-conversations.constants';
import { MAX_ATTACHMENT_BYTES } from '@sheavly/protocol/attachment/attachment.constants';
import { fakeFetchSequence } from '@sheavly/testing/fetch/fake-fetch.fake';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import { PNG_BYTES } from '../../testing/attachment-api.fake.js';
import { testBackend } from '../../testing/backend.fake.js';
import { seedFakeModel } from '../../testing/seed-model.fake.js';
import { TEST_TOKEN } from '../../testing/testing.constants.js';
import { watchUploadReads } from '../../testing/upload-reads.fake.js';
import { allowedRequests } from '../request-origin.utils.js';

// End to end over real sockets: the real client, the real backend (its own attachment types and
// file store under a temporary home) and a fake model behind `fetch`.

const folders = useTempFolders({ prefix: 'attachment-e2e-', names: ['app'] });
const sheavly = () => path.join(folders.base, 'sheavly');
const say = (text: string) => [{ type: 'response.output_text.delta', delta: text }];

/** A backend served on a free port, a client of it, the model's requests, and a hold on its replies. */
async function served() {
  const model = fakeFetchSequence({ responses: [say('ok')] });
  let gate: Promise<void> | undefined;
  const made = testBackend({
    home: sheavly(),
    workspace: folders.app,
    allowed: allowedRequests(),
    fetch: async (input, init) => {
      await gate;

      return model.fetch(input, init);
    },
  });

  await seedFakeModel(made);

  const server = createAdaptorServer({ fetch: made.app.fetch, hostname: '127.0.0.1' });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(async () => {
    (server as http.Server).closeAllConnections();
    await made.conversations.closeAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const port = (server.address() as AddressInfo).port;
  const url = `http://127.0.0.1:${String(port)}`;

  return {
    ...made,
    reads: watchUploadReads(made.conversations),
    port,
    url,
    requests: model.requests,
    client: createClient({ url, token: TEST_TOKEN }),
    hold: () => {
      let open: () => void = () => undefined;

      gate = new Promise<void>((resolve) => (open = resolve));

      return open;
    },
  };
}

type Served = Awaited<ReturnType<typeof served>>;

/** Every path under the user's folder, relative to it. */
const everyPath = async () => (await readdir(sheavly(), { recursive: true })).map(String);

/**
 * The paths made since `before` that are not the conversation's own index, which is written a
 * moment after it starts: a file an upload left behind would be one of them.
 */
async function newPathsSince(before: string[]): Promise<string[]> {
  return (await everyPath()).filter(
    (each) => !before.includes(each) && !each.endsWith('index.json'),
  );
}

/** The images the model was sent, as the data URLs of its requests' `input_image` parts. */
function imagesSent(requests: Served['requests']): string[] {
  return requests.flatMap(
    (request) =>
      JSON.stringify(request.body).match(/data:image\/png;base64,[A-Za-z0-9+/=]+/g) ?? [],
  );
}

const PIXEL_URL = `data:image/png;base64,${PIXEL_PNG_BASE64}`;

const upload = (world: Served, id: string) =>
  world.client.upload('uploadAttachment', {
    id,
    file: { bytes: PNG_BYTES, mediaType: 'image/png', name: 'pixel.png' },
  });

describe('an uploaded file, end to end', () => {
  it('is uploaded, named in a prompt, seen by the model as a native image, and kept out of every stream as a reference', async () => {
    const world = await served();
    const { id } = await world.client.call('startConversation', { body: {} });
    const stored = await upload(world, id);

    expect(stored).toMatchObject({ mediaType: 'image/png', name: 'pixel.png', bytes: 70 });
    expect(stored.facts).toEqual({ width: 1, height: 1 });

    const entries = [];

    for await (const entry of promptEntries({
      client: world.client,
      id,
      prompt: { text: 'look', attachments: [attachmentReference(stored)] },
    })) {
      entries.push(entry);
    }

    const { messages } = await world.client.call('getMessages', { id });
    const [first] = messages;

    expect(first?.role === 'user' ? first.attachments : undefined).toEqual([stored]);
    expect(imagesSent(world.requests)).toEqual([PIXEL_URL]);
    // The run and the stream carry the reference, never the bytes.
    expect(entries.some((entry) => entry.kind === 'queue')).toBe(true);
    expect(JSON.stringify(entries)).toContain(stored.attachment);
    expect(JSON.stringify(entries)).not.toContain(PIXEL_PNG_BASE64);
    expect(JSON.stringify(messages)).not.toContain(PIXEL_PNG_BASE64);
  });

  it('is downloaded as the identical bytes, with the safe headers, under the type stored for it', async () => {
    const world = await served();
    const { id } = await world.client.call('startConversation', { body: {} });
    const stored = await upload(world, id);
    const file = await world.client.download('getAttachment', {
      id,
      attachment: stored.attachment,
    });
    const raw = await fetch(`${world.url}/conversations/${id}/attachments/${stored.attachment}`, {
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
    });

    expect(file).toEqual({ bytes: PNG_BYTES, mediaType: 'image/png', name: 'pixel.png' });
    expect(Object.fromEntries(raw.headers)).toMatchObject({
      'content-type': 'image/png',
      'content-length': '70',
      'content-disposition': `attachment; filename="pixel.png"; filename*=UTF-8''pixel.png`,
      'cross-origin-resource-policy': 'same-origin',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox; default-src 'none'",
      'cache-control': 'private, no-store',
    });
    await raw.arrayBuffer();
  });

  it('is another conversation’s: 404 to download and 404 to name in a prompt, with nothing sent to the model', async () => {
    const world = await served();
    const mine = await world.client.call('startConversation', { body: {} });
    const theirs = await world.client.call('startConversation', { body: {} });
    const stored = await upload(world, mine.id);

    await expect(
      world.client.download('getAttachment', { id: theirs.id, attachment: stored.attachment }),
    ).rejects.toMatchObject({ status: 404, code: 'not_found' });
    await expect(
      world.client.call('sendPrompt', {
        id: theirs.id,
        body: { text: 'theirs', attachments: [attachmentReference(stored)] },
      }),
    ).rejects.toMatchObject({ status: 404, code: 'not_found' });
    expect(world.requests).toEqual([]);
  });

  it('is refused by its own code: bytes that are not the type 422, a type nothing takes 415, and no token 401', async () => {
    const world = await served();
    const { id } = await world.client.call('startConversation', { body: {} });
    const refused = (file: { bytes: Uint8Array; mediaType: string }) =>
      world.client
        .upload('uploadAttachment', { id, file })
        .catch((caughtError: unknown) => caughtError);

    expect(await refused({ bytes: PNG_BYTES, mediaType: 'image/jpeg' })).toMatchObject({
      status: 422,
      reason: 'invalid_attachment',
    });
    expect(await refused({ bytes: new Uint8Array(40), mediaType: 'image/png' })).toBeInstanceOf(
      AttachmentRefusedError,
    );
    expect(await refused({ bytes: PNG_BYTES, mediaType: 'text/plain' })).toMatchObject({
      status: 415,
      reason: 'unsupported_type',
    });

    const anonymous = await fetch(`${world.url}/conversations/${id}/attachments`, {
      method: 'POST',
      headers: { 'content-type': 'image/png' },
      body: PNG_BYTES,
    });

    expect(anonymous.status).toBe(401);
    expect(await everyPath()).not.toContainEqual(expect.stringContaining('attachments'));
  });

  it('is deleted with its conversation: 404 once closed, and no file left once the conversation is deleted', async () => {
    const world = await served();
    const { id } = await world.client.call('startConversation', { body: {} });
    const stored = await upload(world, id);

    expect((await everyPath()).some((each) => each.includes(stored.attachment))).toBe(true);

    await world.client.send('closeConversation', { id });
    await expect(
      world.client.download('getAttachment', { id, attachment: stored.attachment }),
    ).rejects.toMatchObject({ status: 404 });
    await world.client.send('deleteStoredConversation', { id });

    expect((await everyPath()).filter((each) => each.includes(stored.attachment))).toEqual([]);
    expect((await everyPath()).filter((each) => each.includes(id))).toEqual([]);
  });
});

describe('a queued prompt with an attachment, end to end', () => {
  it('shows only references in the queue, then drains into a run whose model call carries the image', async () => {
    const world = await served();
    const release = world.hold();
    const { id } = await world.client.call('startConversation', { body: {} });

    await world.client.call('sendPrompt', { id, body: { text: 'first' } });

    const queued = await world.client.call('sendPrompt', {
      id,
      body: {
        text: 'second',
        attachments: [
          inlineAttachment({ bytes: PNG_BYTES, mediaType: 'image/png', name: 's.png' }),
        ],
      },
    });
    const view = await world.client.call('getQueue', { id });
    const [ref] = view.queuedAttachments?.[0] ?? [];

    expect(queued.status).toBe('queued');
    expect(ref).toMatchObject({ mediaType: 'image/png', name: 's.png', bytes: 70 });
    expect(view.queued).toEqual(['second']);
    expect(JSON.stringify([queued, view])).not.toContain(PIXEL_PNG_BASE64);
    expect(JSON.stringify(await world.client.call('getMessages', { id }))).not.toContain('s.png');

    release();
    await until(() => world.conversations.get(id).conversation.state === 'idle');
    await until(() => world.requests.length === 2);

    // Besides the prompts, the history holds the instruction context the harness added.
    const users = (await world.client.call('getMessages', { id })).messages.flatMap((message) =>
      message.role === 'user' && !message.content.startsWith('<instruction-context')
        ? [message]
        : [],
    );

    expect(users.map((user) => user.content)).toEqual(['first', 'second']);
    expect(users[1]?.attachments).toEqual([ref]);
    expect(imagesSent(world.requests)).toEqual([PIXEL_URL]);
    expect((await world.client.call('getQueue', { id })).queued).toEqual([]);
  });
});

describe('the size limits, over a real socket', () => {
  /** Writes 1 MiB chunks to an upload until the server answers or `limit` bytes are out. */
  async function overflow(params: { world: Served; id: string; limit: number }) {
    const { world, id, limit } = params;
    const request = http.request({
      host: '127.0.0.1',
      port: world.port,
      method: 'POST',
      path: `/conversations/${id}/attachments`,
      headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'image/png' },
    });
    const chunk = Buffer.alloc(1024 * 1024);
    let written = 0;
    let answered: number | undefined;
    let ended = 'open';
    // Settles on the answer, or on the socket going away without one: a write that waits for a
    // 'drain' the server's close makes impossible must not outlive either.
    const over = Promise.withResolvers<string>();
    const end = (how: string) => {
      if (ended === 'open') ended = how;

      over.resolve(how);
    };

    request.on('response', (response) => {
      answered = response.statusCode;
      response.resume();
      end('answered');
    });
    request.on('error', (caughtError: NodeJS.ErrnoException) =>
      end(`error ${caughtError.code ?? caughtError.message}`),
    );
    request.on('close', () => end('closed'));

    const deadline = setTimeout(() => end('no answer within 10 s'), 10_000);

    try {
      while (ended === 'open' && written < limit) {
        written += chunk.byteLength;

        // The wait for room is raced against the end of the request: after the server answers and
        // closes, a 'drain' may never come.
        if (!request.write(chunk)) {
          await Promise.race([
            new Promise((resolve) => request.once('drain', resolve)),
            over.promise,
          ]);
        }
      }
    } finally {
      clearTimeout(deadline);
      request.destroy();
    }

    // Written all of `limit` with no answer: the server never refused it.
    return { answered, written, ended };
  }

  it('answers 413 as soon as an upload without a length passes the limit, and has read no more than the socket held', async () => {
    const world = await served();
    const { id } = await world.client.call('startConversation', { body: {} });
    const before = await everyPath();
    const { answered, written, ended } = await overflow({
      world,
      id,
      limit: MAX_ATTACHMENT_BYTES * 4,
    });

    expect(answered, `no 413: written ${String(written)} bytes, request ${ended}`).toBe(413);
    // The client stopped writing when the answer came: the server never took the rest in.
    expect(written).toBeLessThan(MAX_ATTACHMENT_BYTES + 24 * 1024 * 1024);
    expect(await newPathsSince(before)).toEqual([]);
  });

  it('answers 413 payload_too_large for a prompt body over 5 MB, before it is parsed', async () => {
    const world = await served();
    const { id } = await world.client.call('startConversation', { body: {} });
    const response = await fetch(`${world.url}/conversations/${id}/prompts`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'x'.repeat(5_000_001) }),
    });

    expect(response.status).toBe(413);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
      'payload_too_large',
    );
  });

  it('stores nothing when a client goes away in the middle of an upload', async () => {
    const world = await served();
    const { id } = await world.client.call('startConversation', { body: {} });
    const before = await everyPath();
    const request = http.request({
      host: '127.0.0.1',
      port: world.port,
      method: 'POST',
      path: `/conversations/${id}/attachments`,
      headers: {
        authorization: `Bearer ${TEST_TOKEN}`,
        'content-type': 'image/png',
        'content-length': '1000000',
      },
    });

    request.on('error', () => undefined);
    request.write(Buffer.alloc(100_000));
    // The read has started when the client goes away, and has ended, failed, once it has.
    await until(() => world.reads.started === 1);
    request.destroy();
    await until(() => world.reads.outcomes.length === 1);

    expect(world.reads.outcomes).toEqual(['failed']);
    expect(await newPathsSince(before)).toEqual([]);
    // The conversation still takes an upload afterwards.
    expect((await upload(world, id)).bytes).toBe(70);
  });
});
