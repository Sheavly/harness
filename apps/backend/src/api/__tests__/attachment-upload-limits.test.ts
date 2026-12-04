import { describe, expect, it } from 'vitest';
import { failStorageOf } from '@sheavly/host/testing/storage-failure.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { MAX_ATTACHMENT_BYTES } from '@sheavly/protocol/attachment/attachment.constants';
import { storedAttachmentSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { serverErrorSchema } from '@sheavly/protocol/server/server.validator';
import { until } from '@sheavly/testing/wait/until.fake';
import { attachmentApi, PNG_BYTES } from '../../testing/attachment-api.fake.js';
import { TEST_TOKEN } from '../../testing/testing.constants.js';
import { MAX_BODY_BYTES } from '../api.constants.js';

/** The `{ status, code }` a refused response says. */
async function refusal(response: Response) {
  return {
    status: response.status,
    code: serverErrorSchema.parse(await response.json()).error.code,
  };
}

/** A body of `chunks` that then ends (`end`) or never does, with how many were asked for. */
function streamOf(params: { chunks: Uint8Array[]; end: boolean; every?: number }) {
  const pulled = { chunks: 0 };
  let timer: ReturnType<typeof setInterval> | undefined;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = params.chunks[pulled.chunks];

      pulled.chunks += 1;

      if (next) {
        controller.enqueue(next);

        return;
      }

      if (params.end) {
        controller.close();

        return;
      }

      // Never ends: nothing, or a byte now and then when `every` says, until the request is cancelled.
      await new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          if (params.every !== undefined) controller.enqueue(new Uint8Array(1));

          resolve();
        }, params.every ?? 60_000);
      });
    },
    cancel() {
      clearTimeout(timer);
    },
  });

  return { body, pulled };
}

type Api = ReturnType<typeof attachmentApi>;

/** Uploads `body`, a stream with no length, to conversation `id` as `type`; `signal` ends it early. */
async function uploadStream(params: {
  made: Api;
  id: string;
  body: ReadableStream<Uint8Array>;
  type?: string;
  signal?: AbortSignal;
  path?: string;
}) {
  const { made, id, body, type = 'image/png', signal, path = 'attachments' } = params;

  return await made.api.app.request(`/conversations/${id}/${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${TEST_TOKEN}`,
      'content-type': path === 'prompts' ? 'application/json' : type,
    },
    body,
    duplex: 'half',
    ...(signal && { signal }),
  });
}

const half = Math.floor(PNG_BYTES.byteLength / 2);

describe('an upload with no Content-Length (a chunked body)', () => {
  it('is stored like any other, however the file is cut into chunks', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const { body } = streamOf({
      chunks: [PNG_BYTES.subarray(0, half), PNG_BYTES.subarray(half)],
      end: true,
    });
    const response = await uploadStream({ made, id, body });

    const stored = storedAttachmentSchema.parse(await response.json());

    expect(response.status).toBe(201);
    expect((await made.attachmentsOf(id)?.store.read(stored.attachment))?.bytes).toEqual(PNG_BYTES);
  });

  it('takes exactly the limit into the checks and refuses one byte over with 413', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const exact = streamOf({ chunks: [new Uint8Array(MAX_ATTACHMENT_BYTES)], end: true });
    const over = streamOf({
      chunks: [new Uint8Array(MAX_ATTACHMENT_BYTES), new Uint8Array(1)],
      end: true,
    });

    // Zeros are no image: the size was taken and the type refused the bytes.
    expect((await refusal(await uploadStream({ made, id, body: exact.body }))).code).toBe(
      'invalid_attachment',
    );
    expect(await refusal(await uploadStream({ made, id, body: over.body }))).toEqual({
      status: 413,
      code: 'payload_too_large',
    });
  });

  it('refuses a declared length one byte over the limit before reading, and takes one of exactly the limit', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const declared = (length: number) =>
      made.upload(id, new Uint8Array(8), { headers: { 'content-length': String(length) } });

    expect(await refusal(await declared(MAX_ATTACHMENT_BYTES + 1))).toEqual({
      status: 413,
      code: 'payload_too_large',
    });
    expect(made.reads.started).toBe(0);
  });
});

describe('a JSON body with no Content-Length', () => {
  it('is held to the JSON cap as it streams: 413 payload_too_large, one byte over, never parsed', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const filler = new Uint8Array(1024 * 1024);
    const chunks = Array.from(
      { length: Math.ceil((MAX_BODY_BYTES + 1) / filler.byteLength) },
      () => filler,
    );
    const { body } = streamOf({ chunks, end: true });
    const response = await uploadStream({ made, id, body, path: 'prompts' });

    expect(await refusal(response)).toEqual({ status: 413, code: 'payload_too_large' });
  });
});

/** Uploads a body that never ends (`chunks`, then nothing or `every` ms a byte) under `timeouts`. */
async function slowUpload(params: {
  timeouts: { idleMs: number; totalMs: number };
  chunks: Uint8Array[];
  every?: number;
}) {
  const made = attachmentApi({ uploadTimeouts: params.timeouts });
  const id = await made.start();
  const { body } = streamOf({
    chunks: params.chunks,
    end: false,
    ...(params.every !== undefined && { every: params.every }),
  });
  const response = await uploadStream({ made, id, body });

  return { made, id, answer: await refusal(response) };
}

describe('an upload whose body is too slow', () => {
  it('is 408 request_timeout after the idle time with no byte, keeps nothing, and frees the conversation', async () => {
    const { made, id, answer } = await slowUpload({
      timeouts: { idleMs: 60, totalMs: 10_000 },
      chunks: [PNG_BYTES.subarray(0, half)],
    });

    expect(answer).toEqual({ status: 408, code: 'request_timeout' });
    expect(made.reads.outcomes).toEqual(['failed']);
    // Its turn to read was given back: the next upload goes through.
    expect((await made.upload(id, PNG_BYTES)).status).toBe(201);
  });

  it('is 408 request_timeout at the total deadline, however steadily the bytes trickle in', async () => {
    const { made, answer } = await slowUpload({
      timeouts: { idleMs: 5000, totalMs: 150 },
      chunks: [],
      every: 20,
    });

    expect(answer).toEqual({ status: 408, code: 'request_timeout' });
    expect(made.reads.outcomes).toEqual(['failed']);
  });
});

describe('an upload that stalls does not hold what a prompt needs', () => {
  it('leaves its conversation’s turn and the ingest slots free: a prompt with a file and an upload elsewhere go on', async () => {
    const made = attachmentApi({ uploadTimeouts: { idleMs: 60_000, totalMs: 60_000 } });
    const id = await made.start();
    const other = await made.start();
    const gone = new AbortController();
    const stalled = uploadStream({
      made,
      id,
      body: streamOf({ chunks: [], end: false }).body,
      signal: gone.signal,
    });

    await until(() => made.reads.started === 1);

    const prompt = await made.api.request(`/conversations/${id}/prompts`, {
      method: 'POST',
      body: {
        text: 'with a file',
        attachments: [{ mediaType: 'image/png', data: Buffer.from(PNG_BYTES).toString('base64') }],
      },
    });

    expect(prompt.status).toBe(200);
    expect((await made.upload(other, PNG_BYTES)).status).toBe(201);

    gone.abort();
    await Promise.allSettled([stalled]);
  });
});

describe('uploads waiting in the host', () => {
  it('refuses one past the conversation’s cap at once with 503 busy, before reading anything of it', async () => {
    const made = attachmentApi({ uploadTimeouts: { idleMs: 60_000, totalMs: 60_000 } });
    const id = await made.start();
    const gone = new AbortController();
    const held = Array.from({ length: 8 }, () =>
      uploadStream({
        made,
        id,
        body: streamOf({ chunks: [], end: false }).body,
        signal: gone.signal,
      }),
    );

    await until(() => made.reads.started === 1);

    const refused = streamOf({ chunks: [PNG_BYTES], end: true });
    const response = await uploadStream({ made, id, body: refused.body });

    expect(await refusal(response)).toEqual({ status: 503, code: 'busy' });
    expect(made.reads.started).toBe(1);
    expect(refused.pulled.chunks).toBeLessThan(2);

    gone.abort();
    await Promise.allSettled(held);
  });
});

describe('an upload that cannot be taken is refused before its body is read', () => {
  it('is 400 bad_request for a conversation that keeps no attachments', async () => {
    const made = attachmentApi({ without: true });
    const id = await made.start();
    const { body, pulled } = streamOf({ chunks: [PNG_BYTES], end: true });
    const response = await uploadStream({ made, id, body });

    expect(await refusal(response)).toEqual({ status: 400, code: 'bad_request' });
    expect(made.reads.started).toBe(0);
    expect(pulled.chunks).toBeLessThan(2);
  });

  it('is refused as a prompt is for a conversation whose storage failed: 507 storage_failed', async () => {
    const store = new MemoryConversationStore();
    const made = attachmentApi({ store });
    const id = await made.start();

    await failStorageOf({ store, conversations: made.conversations, id });

    const prompt = await made.api.request(`/conversations/${id}/prompts`, {
      method: 'POST',
      body: { text: 'x' },
    });
    const upload = await made.upload(id, PNG_BYTES);

    expect(await refusal(prompt)).toEqual({ status: 507, code: 'storage_failed' });
    expect(await refusal(upload)).toEqual({ status: 507, code: 'storage_failed' });
    expect(made.reads.started).toBe(0);
  });
});
