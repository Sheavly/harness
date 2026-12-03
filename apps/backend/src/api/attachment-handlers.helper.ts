import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import type { Conversations } from '@sheavly/host/conversations/conversations.service';
import { readStoredAttachment } from '@sheavly/host/conversations/upload.helper';
import { ATTACHMENT_ROUTES } from '@sheavly/protocol/api/attachment-routes.constants';
import {
  attachmentUploadQuerySchema,
  mediaTypeSchema,
} from '@sheavly/protocol/attachment/attachment.validator';
import type { ApiHandlers, AttachmentRouteName } from './api.types.js';
import { UPLOAD_MEDIA_TYPE_MESSAGE, UPLOAD_NAME_MESSAGE } from './attachment.constants.js';
import { downloadHeaders } from './attachment-download.utils.js';
import { readBoundedBody } from './upload-body.helper.js';

/**
 * The media type the upload declares: its `Content-Type` without parameters, in lower case. A
 * request with none, or none that is a media type, is `unsupported_type`: no attachment type takes
 * a file that does not say what it is.
 */
function declaredMediaType(c: Context): string {
  const parsed = mediaTypeSchema.safeParse(
    (c.req.header('content-type') ?? '').split(';')[0]?.trim().toLowerCase(),
  );

  if (parsed.success) return parsed.data;

  throw new AttachmentError({ reason: 'unsupported_type', message: UPLOAD_MEDIA_TYPE_MESSAGE });
}

/** The `name` query parameter, checked as every attachment name is; none is fine. */
function declaredName(c: Context): string | undefined {
  const name = c.req.query('name');
  // The schema's name is exact-optional: an absent parameter is no key, not an undefined one.
  const parsed = attachmentUploadQuerySchema.safeParse(name === undefined ? {} : { name });

  if (parsed.success) return parsed.data.name;

  throw new HTTPException(400, { message: UPLOAD_NAME_MESSAGE });
}

/**
 * The handlers of the attachment routes. An upload goes through the host (`uploadAttachment`: the
 * same gate, type check and quota as a prompt's file), reading its body only once the host asks, and
 * with the request's signal, so a client that goes away leaves nothing stored. A download answers
 * the stored record's own type and the safe headers (`downloadHeaders`).
 */
export function attachmentHandlers(
  conversations: Conversations,
): Pick<ApiHandlers, AttachmentRouteName> {
  return {
    uploadAttachment: async ({ c, id }) =>
      c.json(
        await conversations.uploadAttachment({
          id,
          file: { mediaType: declaredMediaType(c), name: declaredName(c) },
          read: () =>
            readBoundedBody({
              request: c.req.raw,
              maxBytes: ATTACHMENT_ROUTES.uploadAttachment.rawBody.maxBytes,
            }),
          signal: c.req.raw.signal,
        }),
        201,
      ),
    getAttachment: async ({ c, id }) => {
      const { attachment, bytes } = await readStoredAttachment({
        live: conversations.get(id),
        ref: c.req.param('attachment') ?? '',
      });

      // A view on the same memory: a copy of a 32 MiB file would double what one download holds.
      const body = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

      return new Response(body, { headers: downloadHeaders(attachment) });
    },
  };
}
