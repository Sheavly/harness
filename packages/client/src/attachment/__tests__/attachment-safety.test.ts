import { describe, expect, it, vi } from 'vitest';
import { API_ROUTES } from '@sheavly/protocol/api/api.constants';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { createClient } from '../../client/client.helper.js';
import { AttachmentRefusedError } from '../../errors/attachment-refused.errors.js';
import { InvalidParamError } from '../../errors/invalid-param.errors.js';
import { RefusedError } from '../../errors/client.errors.js';
import { clientOn, fakeServer } from '../../testing/fake-server.fake.js';

const ID = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000ab');
const REF = attachmentRefSchema.parse('00000000-0000-4000-8000-0000000000ac');
const BYTES = Uint8Array.from([1, 2, 3]);
const OVER = API_ROUTES.uploadAttachment.rawBody.maxBytes + 1;

describe('the ids of an attachment request', () => {
  it.each([
    ['download', '..', REF, 'id'],
    ['download', '.', REF, 'id'],
    ['download', ID, '..', 'attachment'],
    ['download', ID, '../../x', 'attachment'],
    ['download', ID, REF.toUpperCase(), 'attachment'],
    ['upload', '..', REF, 'id'],
  ])(
    'refuses a %s with id %s and reference %s before any request',
    async (kind, id, ref, param) => {
      const fetch = vi.fn<typeof globalThis.fetch>();
      const client = createClient({ url: 'http://backend.test', token: 't', fetch });
      const call =
        kind === 'download'
          ? client.download('getAttachment', { id, attachment: ref })
          : client.upload('uploadAttachment', {
              id,
              file: { bytes: BYTES, mediaType: 'image/png' },
            });

      await expect(call).rejects.toBeInstanceOf(InvalidParamError);
      await expect(call).rejects.toMatchObject({ param });
      expect(fetch).not.toHaveBeenCalled();
    },
  );
});

describe('the file name of a download', () => {
  const download = (name: string) =>
    clientOn(
      fakeServer({ getAttachment: () => ({ bytes: BYTES, mediaType: 'image/png', name }) }),
    ).download('getAttachment', { id: ID, attachment: REF });

  it('returns a name above U+00FF as the backend encoded it', async () => {
    expect((await download("日本 (1)*'.png")).name).toBe("日本 (1)*'.png");
  });

  it('returns only the last component of a name with path separators', async () => {
    expect((await download('../../etc/passwd')).name).toBe('passwd');
    expect((await download('..')).name).toBeUndefined();
  });

  it('reads the plain filename the backend adds beside filename*', async () => {
    const fetch = async () =>
      new Response(BYTES, {
        headers: {
          'content-type': 'image/png',
          'content-disposition': 'attachment; filename="plain.png"',
        },
      });
    const client = createClient({ url: 'http://backend.test', token: 't', fetch });

    expect((await client.download('getAttachment', { id: ID, attachment: REF })).name).toBe(
      'plain.png',
    );
  });
});

describe('the fake server, as the real routes behave', () => {
  it('refuses an upload over the route limit with payload_too_large, before its handler', async () => {
    const handler = vi.fn();
    const server = fakeServer({ uploadAttachment: handler });
    const failure = await clientOn(server)
      .upload('uploadAttachment', {
        id: ID,
        file: { bytes: new Uint8Array(OVER), mediaType: 'image/png' },
      })
      .catch((caughtError: unknown) => caughtError);

    expect(failure).toBeInstanceOf(AttachmentRefusedError);
    expect(failure).toMatchObject({ reason: 'payload_too_large', status: 413 });
    expect(handler).not.toHaveBeenCalled();
  });

  it('gives a handler the Content-Type lower-cased and without parameters', async () => {
    const server = fakeServer({
      uploadAttachment: () => ({ refuse: { status: 404, code: 'not_found' } }),
    });
    const failure = await clientOn(server)
      .upload('uploadAttachment', {
        id: ID,
        file: { bytes: BYTES, mediaType: 'IMAGE/PNG; charset=binary' },
      })
      .catch((caughtError: unknown) => caughtError);

    expect(failure).toMatchObject({ code: 'not_found' });

    expect(server.calls[0]?.call.body).toMatchObject({ mediaType: 'image/png' });
  });

  it("sends the name as the backend does: quotes and non-ASCII in the fallback, '()* percent-encoded", async () => {
    const server = fakeServer({
      getAttachment: () => ({ bytes: BYTES, mediaType: 'image/png', name: 'é"a\\b(1)\'*.png' }),
    });
    const response = await server.fetch(
      `http://server.test/conversations/${ID}/attachments/${REF}`,
    );
    const disposition = response.headers.get('content-disposition');

    expect(disposition).toContain('filename="__a_b(1)\'*.png"');
    expect(disposition).toContain("filename*=UTF-8''%C3%A9%22a%5Cb%281%29%27%2A.png");
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin');
  });
});

describe('which routes refuse a file', () => {
  it.each([
    ['request_timeout', 408],
    ['busy', 503],
  ] as const)('keeps an upload refused with %s a plain RefusedError', async (code, status) => {
    const server = fakeServer({ uploadAttachment: () => ({ refuse: { status, code } }) });
    const failure = await clientOn(server)
      .upload('uploadAttachment', { id: ID, file: { bytes: BYTES, mediaType: 'image/png' } })
      .catch((caughtError: unknown) => caughtError);

    expect(failure).toBeInstanceOf(RefusedError);
    expect(failure).not.toBeInstanceOf(AttachmentRefusedError);
    expect(failure).toMatchObject({ code, status });
  });

  it('keeps the same code a plain RefusedError on a route that is not an attachment route', async () => {
    const server = fakeServer({
      sendPrompt: () => ({ refuse: { status: 413, code: 'payload_too_large' } }),
    });
    const failure = await clientOn(server)
      .call('sendPrompt', { id: ID, body: { text: 'x' } })
      .catch((caughtError: unknown) => caughtError);

    expect(failure).toBeInstanceOf(RefusedError);
    expect(failure).not.toBeInstanceOf(AttachmentRefusedError);
    expect(failure).toMatchObject({ code: 'payload_too_large', status: 413 });
  });
});
