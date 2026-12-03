import { PIXEL_PNG_BASE64 } from '@sheavly/host/testing/attachment-conversations.constants';
import { attachmentConversations } from '@sheavly/host/testing/attachment-conversations.fake';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { UploadTimeouts } from '../api/api.types.js';
import { testApiWith } from './api.fake.js';
import { TEST_TOKEN } from './testing.constants.js';
import { watchUploadReads } from './upload-reads.fake.js';

/** Test-only: a real 1x1 PNG, as bytes. */
export const PNG_BYTES = Uint8Array.from(Buffer.from(PIXEL_PNG_BASE64, 'base64'));

/** What an upload sends besides its bytes. */
type UploadInit = {
  type?: string | undefined;
  name?: string | undefined;
  headers?: Record<string, string>;
  /** Another token; `null` sends none. */
  token?: string | null;
};

/**
 * Test-only: the backend's API over conversations that keep attachments (`attachmentConversations`),
 * with `upload` and `download` as a client sends them: the bytes as the body, their media type as the
 * `Content-Type`, the name in the query. The bearer token is sent unless `token` is `null`.
 */
export function attachmentApi(
  params: Parameters<typeof attachmentConversations>[0] & {
    uploadTimeouts?: UploadTimeouts | undefined;
  } = {},
) {
  const { uploadTimeouts, ...conversationParams } = params;
  const made = attachmentConversations(conversationParams);
  const reads = watchUploadReads(made.conversations);
  const api = testApiWith({
    scripts: {},
    conversations: made.conversations,
    uploadTimeouts,
  });
  const authorization = (token: string | null) =>
    token === null ? {} : { authorization: `Bearer ${token}` };

  /** Uploads `body` to conversation `id`; an image/png file with the token unless told otherwise. */
  const upload = (id: string, body: Uint8Array, init: UploadInit = {}) => {
    const { type = 'image/png', name, headers, token = TEST_TOKEN } = init;
    const query = name === undefined ? '' : `?name=${encodeURIComponent(name)}`;

    return api.app.request(`/conversations/${id}/attachments${query}`, {
      method: 'POST',
      headers: { ...authorization(token), 'content-type': type, ...headers },
      body,
    });
  };

  /** Uploads the PNG to conversation `id` and returns what the API answered. */
  const uploadPixel = async (id: string, name = 'pixel.png'): Promise<StoredAttachment> => {
    const response = await upload(id, PNG_BYTES, { name });

    if (response.status !== 201) throw new Error(`uploading failed: ${String(response.status)}`);

    return (await response.json()) as StoredAttachment;
  };

  const download = (params: { id: string; ref: string; method?: string; token?: string | null }) =>
    api.app.request(`/conversations/${params.id}/attachments/${params.ref}`, {
      method: params.method ?? 'GET',
      headers: authorization(params.token === undefined ? TEST_TOKEN : params.token),
    });

  const start = async () => conversationIdSchema.parse(await api.start());

  return { ...made, api, reads, upload, uploadPixel, download, start };
}
