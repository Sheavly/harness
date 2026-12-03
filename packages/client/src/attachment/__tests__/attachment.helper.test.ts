import { describe, expect, it } from 'vitest';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { ServerErrorCode } from '@sheavly/protocol/server/server.types';
import { createClient } from '../../client/client.helper.js';
import { AttachmentRefusedError } from '../../errors/attachment-refused.errors.js';
import { AnswerTooLargeError, RefusedError } from '../../errors/client.errors.js';
import { clientOn, fakeServer } from '../../testing/fake-server.fake.js';
import { attachmentReference, inlineAttachment } from '../attachment-input.helper.js';

const ID = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000ab');
const REF = attachmentRefSchema.parse('00000000-0000-4000-8000-0000000000ac');
const BYTES = Uint8Array.from([137, 80, 78, 71, 0, 1, 2, 255]);
const STORED: StoredAttachment = {
  attachment: REF,
  mediaType: 'image/png',
  name: 'pixel.png',
  bytes: BYTES.byteLength,
  facts: { width: 1, height: 1 },
};

/** What an upload throws when the backend refuses it with `status` and `code`. */
async function refusedUpload(refuse: { status: number; code: ServerErrorCode }) {
  const server = fakeServer({ uploadAttachment: () => ({ refuse }) });

  return clientOn(server)
    .upload('uploadAttachment', { id: ID, file: { bytes: BYTES, mediaType: 'image/png' } })
    .catch((caughtError: unknown) => caughtError);
}

describe('uploading a file through the client', () => {
  it('sends the bytes as the body with their media type as the Content-Type and the name in the query, and returns the record', async () => {
    const server = fakeServer({ uploadAttachment: () => STORED });
    const stored = await clientOn(server).upload('uploadAttachment', {
      id: ID,
      file: { bytes: BYTES, mediaType: 'image/png', name: 'a b&c.png' },
    });

    expect(stored).toEqual(STORED);
    expect(server.calls).toEqual([
      {
        name: 'uploadAttachment',
        call: {
          params: { id: ID },
          body: { bytes: BYTES, mediaType: 'image/png', name: 'a b&c.png' },
        },
      },
    ]);
  });

  it('sends a file with no name without a name query', async () => {
    const server = fakeServer({ uploadAttachment: () => ({ ...STORED }) });

    await clientOn(server).upload('uploadAttachment', {
      id: ID,
      file: { bytes: BYTES, mediaType: 'image/png' },
    });

    expect(server.calls[0]?.call.body).toMatchObject({ name: undefined });
  });

  it.each([
    ['payload_too_large', 413],
    ['unsupported_type', 415],
    ['invalid_attachment', 422],
    ['quota_exceeded', 507],
  ] as const)(
    'throws AttachmentRefusedError with reason %s for a %s refusal',
    async (code, status) => {
      const failure = await refusedUpload({ code, status });

      expect(failure).toBeInstanceOf(AttachmentRefusedError);
      expect(failure).toBeInstanceOf(RefusedError);
      expect(failure).toMatchObject({ reason: code, code, status });
    },
  );

  it.each<[ServerErrorCode, number]>([
    ['storage_failed', 507],
    ['not_found', 404],
    ['unauthorized', 401],
  ])(
    'keeps a %s refusal a plain RefusedError, so a failing disk is not read as a bad file',
    async (code, status) => {
      const failure = await refusedUpload({ code, status });

      expect(failure).toBeInstanceOf(RefusedError);
      expect(failure).not.toBeInstanceOf(AttachmentRefusedError);
      expect(failure).toMatchObject({ code, status });
    },
  );

  it('refuses an answer that is not an attachment record, as it does any answer off the contract', async () => {
    const fetch = async () => Response.json({ attachment: 'not-a-reference' }, { status: 201 });
    const client = createClient({ url: 'http://backend.test', token: 't', fetch });

    await expect(
      client.upload('uploadAttachment', {
        id: ID,
        file: { bytes: BYTES, mediaType: 'image/png' },
      }),
    ).rejects.toMatchObject({ name: 'AnswerError' });
  });
});

describe('downloading a file through the client', () => {
  it('returns the bytes, the stored media type and the name the backend gave', async () => {
    const server = fakeServer({
      getAttachment: () => ({ bytes: BYTES, mediaType: 'image/png', name: 'fotö (1).png' }),
    });
    const file = await clientOn(server).download('getAttachment', { id: ID, attachment: REF });

    expect(file).toEqual({ bytes: BYTES, mediaType: 'image/png', name: 'fotö (1).png' });
    expect(server.calls[0]).toMatchObject({
      name: 'getAttachment',
      call: { params: { id: ID, attachment: REF } },
    });
  });

  it('has no name when the backend gave none', async () => {
    const server = fakeServer({
      getAttachment: () => ({ bytes: BYTES, mediaType: 'image/png', name: undefined }),
    });
    const file = await clientOn(server).download('getAttachment', { id: ID, attachment: REF });

    expect(file.name).toBeUndefined();
  });

  it('throws RefusedError not_found for a reference the conversation does not have', async () => {
    const server = fakeServer({
      getAttachment: () => ({ refuse: { status: 404, code: 'not_found' } }),
    });

    await expect(
      clientOn(server).download('getAttachment', { id: ID, attachment: REF }),
    ).rejects.toMatchObject({ status: 404, code: 'not_found' });
  });

  it('refuses a body larger than a file may be, without reading it', async () => {
    const fetch = async () =>
      new Response(BYTES, {
        headers: { 'content-type': 'image/png', 'content-length': String(33 * 1024 * 1024) },
      });
    const client = createClient({ url: 'http://backend.test', token: 't', fetch });

    await expect(
      client.download('getAttachment', { id: ID, attachment: REF }),
    ).rejects.toBeInstanceOf(AnswerTooLargeError);
  });

  it('refuses an answer with no content type', async () => {
    const fetch = async () => new Response(BYTES);
    const client = createClient({ url: 'http://backend.test', token: 't', fetch });

    await expect(
      client.download('getAttachment', { id: ID, attachment: REF }),
    ).rejects.toMatchObject({ name: 'AnswerError' });
  });
});

describe('sending a prompt with attachments through the client', () => {
  it('names inline files and uploaded ones, and the backend gets them as sent', async () => {
    const server = fakeServer({
      sendPrompt: () => ({
        status: 'started',
        node: nodeIdSchema.parse('agent-1'),
        messageId: messageIdSchema.parse('00000000-0000-4000-8000-0000000000cd'),
        queued: [],
      }),
    });
    const attachments = [
      inlineAttachment({ bytes: BYTES, mediaType: 'image/png', name: 'inline.png' }),
      attachmentReference(STORED),
    ];

    await clientOn(server).call('sendPrompt', { id: ID, body: { text: 'look', attachments } });

    expect(server.calls[0]?.call.body).toEqual({
      text: 'look',
      attachments: [
        { mediaType: 'image/png', name: 'inline.png', data: 'iVBORwABAv8=' },
        { attachment: REF },
      ],
    });
  });

  it('keeps the attachments of a queued line when it replaces the queue', async () => {
    const server = fakeServer({ setQueue: () => undefined });

    await clientOn(server).send('setQueue', {
      id: ID,
      body: { queued: ['later'], queuedAttachments: [[STORED]] },
    });

    expect(server.calls[0]?.call.body).toEqual({
      queued: ['later'],
      queuedAttachments: [[STORED]],
    });
  });
});

describe('building an inline attachment', () => {
  it('encodes any bytes as base64 that decodes back to them, however large the file', () => {
    const large = Uint8Array.from({ length: 300_000 }, (_value, index) => index % 256);
    const { data } = inlineAttachment({ bytes: large, mediaType: 'image/png' });

    expect(Buffer.from(data, 'base64').equals(large)).toBe(true);
  });

  it('leaves the name out when there is none, and holds only the reference of an uploaded file', () => {
    expect(inlineAttachment({ bytes: BYTES, mediaType: 'image/png' })).not.toHaveProperty('name');
    expect(attachmentReference(STORED)).toEqual({ attachment: REF });
  });
});
