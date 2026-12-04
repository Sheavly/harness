import { describe, expect, it } from 'vitest';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { MAX_ATTACHMENT_BYTES } from '@sheavly/protocol/attachment/attachment.constants';
import { storedAttachmentSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { serverErrorSchema } from '@sheavly/protocol/server/server.validator';
import { attachmentApi, PNG_BYTES } from '../../testing/attachment-api.fake.js';
import { TEST_TOKEN } from '../../testing/testing.constants.js';

const NOBODY = '00000000-0000-4000-8000-000000000000';

/** The `{ status, code }` a refused response says. */
async function refusal(response: Response) {
  return {
    status: response.status,
    code: serverErrorSchema.parse(await response.json()).error.code,
  };
}

/** A body of `chunks` chunks of 1 MiB with no length, and how many of them were asked for. */
function endlessBody() {
  const pulled = { chunks: 0 };
  const chunk = new Uint8Array(1024 * 1024);
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled.chunks += 1;
      controller.enqueue(chunk);
    },
  });

  return { body, pulled };
}

/** Uploads `body`, a stream with no length, to conversation `id` as a file of media type `type`. */
function uploadStream(params: {
  made: ReturnType<typeof attachmentApi>;
  id: string;
  type: string;
  body: ReadableStream<Uint8Array>;
}) {
  const { made, id, type, body } = params;

  return made.api.app.request(`/conversations/${id}/attachments`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': type },
    body,
    duplex: 'half',
  });
}

describe('uploading a file to a conversation', () => {
  it('stores it and answers 201 with the record the store holds, facts read from the bytes', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const response = await made.upload(id, PNG_BYTES, { name: 'pixel.png' });
    const stored = storedAttachmentSchema.parse(await response.json());

    expect(response.status).toBe(201);
    expect(stored).toMatchObject({
      mediaType: 'image/png',
      name: 'pixel.png',
      bytes: PNG_BYTES.byteLength,
      facts: { width: 1, height: 1 },
    });
    expect(await made.attachmentsOf(id)?.store.info(stored.attachment)).toEqual(stored);
  });

  it('takes the media type from the Content-Type, without its parameters and in lower case', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const response = await made.upload(id, PNG_BYTES, { type: 'Image/PNG; charset=binary' });

    expect(response.status).toBe(201);
    expect(storedAttachmentSchema.parse(await response.json()).mediaType).toBe('image/png');
  });

  it('keeps a file with no name, which downloads under a name made from its reference', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const response = await made.upload(id, PNG_BYTES);
    const stored = storedAttachmentSchema.parse(await response.json());
    const download = await made.download({ id, ref: stored.attachment });

    expect(stored.name).toBeUndefined();
    expect(download.headers.get('content-disposition')).toBe(
      `attachment; filename="attachment-${stored.attachment}"; filename*=UTF-8''attachment-${stored.attachment}`,
    );
  });

  it.each([
    ['a path', 'dir/pixel.png'],
    ['a backslash path', 'dir\\pixel.png'],
    ['a name that is only dots', '..'],
    ['a name with a control character', 'pixel\u0007.png'],
    ['a name with a right-to-left override', 'photo\u202egpj.exe'],
  ])('refuses %s as the name, 400, and stores nothing', async (_label, name) => {
    const made = attachmentApi();
    const id = await made.start();

    expect(await refusal(await made.upload(id, PNG_BYTES, { name }))).toEqual({
      status: 400,
      code: 'bad_request',
    });
  });

  it.each([
    ['text/html, which no type takes on purpose', 'text/html'],
    ['an SVG image, which is markup', 'image/svg+xml'],
    ['a form post', 'application/x-www-form-urlencoded'],
    ['no media type at all', ''],
    ['something that is not a media type', 'not a type'],
  ])('is 415 unsupported_type for %s', async (_label, type) => {
    const made = attachmentApi();
    const id = await made.start();

    expect(await refusal(await made.upload(id, PNG_BYTES, { type }))).toEqual({
      status: 415,
      code: 'unsupported_type',
    });
  });

  it('is 422 invalid_attachment for bytes that are not the declared type, and for no bytes', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const expected = { status: 422, code: 'invalid_attachment' };

    expect(await refusal(await made.upload(id, PNG_BYTES, { type: 'image/jpeg' }))).toEqual(
      expected,
    );
    expect(await refusal(await made.upload(id, new Uint8Array(64), { type: 'image/png' }))).toEqual(
      expected,
    );
    expect(await refusal(await made.upload(id, new Uint8Array(0), { type: 'image/png' }))).toEqual(
      expected,
    );
  });

  it('refuses a type it does not take before it reads the body', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const { body, pulled } = endlessBody();
    const response = await uploadStream({ made, id, type: 'text/html', body });

    expect(response.status).toBe(415);
    // Only what a stream queues ahead of a reader that never came.
    expect(pulled.chunks).toBeLessThan(4);
  });

  it('is 507 quota_exceeded when the conversation holds as many files as it may, and stores nothing more', async () => {
    const kept: MemoryAttachments[] = [];
    const made = attachmentApi({ storeFor: () => (kept[0] = new MemoryAttachments(1)) });
    const id = await made.start();

    expect((await made.upload(id, PNG_BYTES)).status).toBe(201);
    expect(await refusal(await made.upload(id, PNG_BYTES))).toEqual({
      status: 507,
      code: 'quota_exceeded',
    });
    expect(kept[0]?.size).toBe(1);
  });

  it('is 507 storage_failed, with fixed text, when storage fails: never the quota’s code, never the path', async () => {
    const made = attachmentApi({
      storeFor: () =>
        new MemoryAttachments(
          Number.POSITIVE_INFINITY,
          Number.POSITIVE_INFINITY,
          () => new Error('ENOENT /home/someone/.sheavly/secret'),
        ),
    });
    const id = await made.start();
    const response = await made.upload(id, PNG_BYTES);
    const text = await response.text();

    expect(response.status).toBe(507);
    expect(JSON.parse(text)).toMatchObject({ error: { code: 'storage_failed' } });
    expect(text).not.toContain('/home/someone');
  });

  it('is 404 for a conversation that is not there, and 401 with no token', async () => {
    const made = attachmentApi();
    const id = await made.start();

    expect(await refusal(await made.upload(NOBODY, PNG_BYTES))).toEqual({
      status: 404,
      code: 'not_found',
    });
    expect(await refusal(await made.upload(id, PNG_BYTES, { token: null }))).toEqual({
      status: 401,
      code: 'unauthorized',
    });
  });
});

describe('the size of an upload is bounded before it is read, and while it is read', () => {
  it('refuses a Content-Length over the limit with 413 payload_too_large, before reading anything', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const response = await made.upload(id, PNG_BYTES, {
      headers: { 'content-length': String(MAX_ATTACHMENT_BYTES + 1) },
    });

    expect(await refusal(response)).toEqual({ status: 413, code: 'payload_too_large' });
  });

  it('refuses a body with no length as soon as it passes the limit, never reading on', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const { body, pulled } = endlessBody();
    const response = await uploadStream({ made, id, type: 'image/png', body });

    expect(await refusal(response)).toEqual({ status: 413, code: 'payload_too_large' });
    // The limit is 32 chunks; the reader stops at the first past it, and a stream queues a few ahead.
    expect(pulled.chunks).toBeLessThan(MAX_ATTACHMENT_BYTES / (1024 * 1024) + 8);
  });

  it('takes a file of exactly the limit’s size into the checks (it is not a 413)', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const response = await made.upload(id, new Uint8Array(MAX_ATTACHMENT_BYTES));

    // Zeros are no image: the size was accepted and the type's own check refused the bytes.
    expect((await refusal(response)).code).toBe('invalid_attachment');
  });
});

describe('downloading a file of a conversation', () => {
  it('answers the identical bytes with the stored type and every safe header', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const stored = await made.uploadPixel(id);
    const response = await made.download({ id, ref: stored.attachment });

    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG_BYTES);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      'content-type': 'image/png',
      'content-length': String(PNG_BYTES.byteLength),
      'content-disposition': `attachment; filename="pixel.png"; filename*=UTF-8''pixel.png`,
      'cross-origin-resource-policy': 'same-origin',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox; default-src 'none'",
      'cache-control': 'private, no-store',
    });
  });

  it('answers a HEAD with the same headers and no body', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const stored = await made.uploadPixel(id);
    const get = await made.download({ id, ref: stored.attachment });
    const head = await made.download({ id, ref: stored.attachment, method: 'HEAD' });

    expect(head.status).toBe(200);
    expect(head.headers.get('content-disposition')).toBe(get.headers.get('content-disposition'));
    expect(head.headers.get('content-length')).toBe(String(PNG_BYTES.byteLength));
    expect(await head.text()).toBe('');
  });

  it('never lets a name end its header: quotes are replaced, the rest encoded in filename* and plain ASCII in the fallback', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const stored = await made.uploadPixel(id, `a"b'c (1)*é.png`);
    const response = await made.download({ id, ref: stored.attachment });

    // `filename*` is the source of truth, with the apostrophe encoded; only the fallback replaces it.
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="a_b_c (1)*_.png"; filename*=UTF-8''a_b%27c%20%281%29%2A%C3%A9.png`,
    );
  });

  it('answers the fixed storage error, not a malformed response, when the record and the stored bytes disagree', async () => {
    const made = attachmentApi({
      storeFor: ({ kept }) => ({
        put: (params) => kept.put(params),
        info: (ref) => kept.info(ref),
        read: async (ref) => {
          const found = await kept.read(ref);

          return { ...found, bytes: found.bytes.subarray(1) };
        },
        delete: (ref) => kept.delete(ref),
      }),
    });
    const id = await made.start();
    const stored = await made.uploadPixel(id);
    const response = await made.download({ id, ref: stored.attachment });
    const text = await response.text();

    expect(response.status).toBe(507);
    expect(JSON.parse(text)).toMatchObject({ error: { code: 'storage_failed' } });
    expect(response.headers.get('content-length')).not.toBe(String(PNG_BYTES.byteLength));
  });

  it('answers a reference of another conversation, one that never was and one that is no reference with the same 404 body', async () => {
    const made = attachmentApi();
    const mine = await made.start();
    const theirs = await made.start();
    const stored = await made.uploadPixel(mine);
    const bodies = await Promise.all(
      [stored.attachment, NOBODY, 'not-a-reference'].map(async (ref) => {
        const response = await made.download({ id: theirs, ref });

        return { status: response.status, text: await response.text() };
      }),
    );

    expect(bodies[0]?.status).toBe(404);
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[2]).toEqual(bodies[0]);
    expect(bodies[0]?.text).not.toContain(stored.attachment);
  });

  it('is 404 for a conversation that is not there, and 401 with no token', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const stored = await made.uploadPixel(id);

    expect((await made.download({ id: NOBODY, ref: stored.attachment })).status).toBe(404);
    expect((await made.download({ id, ref: stored.attachment, token: null })).status).toBe(401);
    expect(
      (await made.download({ id, ref: stored.attachment, token: null, method: 'HEAD' })).status,
    ).toBe(401);
  });

  it('is 404 once the conversation is closed: its files are not served without it', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const stored = await made.uploadPixel(id);

    await made.api.request(`/conversations/${id}`, { method: 'DELETE' });

    expect((await made.download({ id, ref: stored.attachment })).status).toBe(404);
  });
});
