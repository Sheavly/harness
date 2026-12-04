import { MAX_ATTACHMENT_BYTES } from '../attachment/attachment.constants.js';
import {
  attachmentUploadQuerySchema,
  storedAttachmentSchema,
} from '../attachment/attachment.validator.js';
import type { ApiRoute } from './api.types.js';

/**
 * The routes on a conversation's attachments, part of `API_ROUTES`. They carry a file's bytes as
 * the body or the answer, not JSON; a prompt names an uploaded file by the reference this answers.
 */
export const ATTACHMENT_ROUTES = {
  uploadAttachment: {
    effect: 'change',
    method: 'post',
    path: '/conversations/{id}/attachments',
    summary:
      'Upload one file as the raw request body (its Content-Type is the file’s media type, its name the `name` query parameter); it is checked by the conversation’s attachment type for that media type and stored, and the answer is its reference, to send in a prompt. A file no prompt names stays with the conversation until it is deleted',
    rawBody: { maxBytes: MAX_ATTACHMENT_BYTES, query: attachmentUploadQuerySchema },
    response: { status: 201, schema: storedAttachmentSchema },
  },
  getAttachment: {
    effect: 'read',
    method: 'get',
    path: '/conversations/{id}/attachments/{attachment}',
    summary:
      'Download a file of the conversation by its reference, as an attachment: its Content-Type is the one stored when it was checked, never one a request chose. A reference of another conversation is not_found, as one that never was',
    response: { status: 200, bytes: true },
  },
} as const satisfies Record<string, ApiRoute>;
