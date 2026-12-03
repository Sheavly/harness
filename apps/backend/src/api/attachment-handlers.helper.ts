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
import type { ApiHandlers, AttachmentRouteName, UploadTimeouts } from './api.types.js';
import {
  UPLOAD_IDLE_TIMEOUT_MS,
  UPLOAD_MEDIA_TYPE_MESSAGE,
  UPLOAD_NAME_MESSAGE,
  UPLOAD_TIMEOUT_MESSAGE,
  UPLOAD_TOTAL_TIMEOUT_MS,
} from './attachment.constants.js';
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
 * Runs an upload of `request` under its deadline: the host is given a signal that aborts when the
 * request goes away or `totalMs` pass (waiting for a reader and reading the body included). An
 * upload that ends because the deadline passed is `request_timeout` (408), whatever the host or the
 * body reader made of the abort; one that ended because the client went away is the host's own
 * refusal.
 *
 * @throws HTTPException 408 when the deadline passed.
 */
async function withinDeadline<T>(params: {
  request: Request;
  totalMs: number;
  run: (signal: AbortSignal) => Promise<T>;
}): Promise<T> {
  const { request, totalMs, run } = params;
  const deadline = AbortSignal.timeout(totalMs);

  try {
    return await run(AbortSignal.any([request.signal, deadline]));
  } catch (caughtError) {
    if (deadline.aborted && !request.signal.aborted) {
      throw new HTTPException(408, { message: UPLOAD_TIMEOUT_MESSAGE, cause: caughtError });
    }

    throw caughtError;
  }
}

/**
 * The handlers of the attachment routes. An upload goes through the host (`uploadAttachment`: the
 * same type check and quota as a prompt's file), reading its body through the host's reader stage
 * before it takes an ingest turn, under an idle timeout and a total deadline (`timeouts`) and the
 * request's signal, so a slow client holds no ingest slot and one that goes away leaves nothing
 * stored. A download answers the stored record's own type and the safe headers (`downloadHeaders`).
 */
export function attachmentHandlers(params: {
  conversations: Conversations;
  /** Unset: the constants. */
  timeouts?: UploadTimeouts | undefined;
}): Pick<ApiHandlers, AttachmentRouteName> {
  const { conversations } = params;
  const timeouts = params.timeouts ?? {
    idleMs: UPLOAD_IDLE_TIMEOUT_MS,
    totalMs: UPLOAD_TOTAL_TIMEOUT_MS,
  };

  return {
    uploadAttachment: async ({ c, id }) => {
      const file = { mediaType: declaredMediaType(c), name: declaredName(c) };
      const request = c.req.raw;

      return c.json(
        await withinDeadline({
          request,
          totalMs: timeouts.totalMs,
          run: (signal) =>
            conversations.uploadAttachment({
              id,
              file,
              read: () =>
                readBoundedBody({
                  request,
                  maxBytes: ATTACHMENT_ROUTES.uploadAttachment.rawBody.maxBytes,
                  idleMs: timeouts.idleMs,
                  signal,
                }),
              signal,
            }),
        }),
        201,
      );
    },
    getAttachment: async ({ c, id }) => {
      const { attachment, bytes } = await readStoredAttachment({
        live: conversations.get(id),
        ref: c.req.param('attachment') ?? '',
      });

      // A view on the same memory: a copy of a 32 MiB file would double what one download holds.
      const body = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

      return new Response(body, { headers: downloadHeaders({ attachment, bytes }) });
    },
  };
}
