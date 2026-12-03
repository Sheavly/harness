import type {
  AttachmentInput,
  AttachmentRef,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';

/** The inline base64 characters `inputs` hold together; a reference holds none. */
export function inlineBase64CharsOf(inputs: readonly AttachmentInput[]): number {
  return inputs.reduce(
    (sum, input) =>
      sum + ('data' in input && typeof input.data === 'string' ? input.data.length : 0),
    0,
  );
}

/**
 * The media type of the first inline input `takes` does not take, or `undefined` when it takes
 * them all. A reference has no declared type here: the store knows it.
 */
export function refusedMediaTypeIn(params: {
  inputs: readonly AttachmentInput[];
  takes: (mediaType: string) => boolean;
}): string | undefined {
  for (const input of params.inputs) {
    if (
      'mediaType' in input &&
      typeof input.mediaType === 'string' &&
      !params.takes(input.mediaType)
    ) {
      return input.mediaType;
    }
  }

  return undefined;
}

/**
 * The bytes the inline inputs of `inputs` declare once decoded; a reference declares none here
 * (the store knows its size). Counted from the text, so nothing is decoded to count it.
 */
export function inlineBytesOf(inputs: readonly AttachmentInput[]): number {
  return inputs.reduce(
    (sum, input) =>
      sum +
      ('data' in input && typeof input.data === 'string'
        ? Buffer.byteLength(input.data, 'base64')
        : 0),
    0,
  );
}

/**
 * The references of `stored` that `inputs` made by storing bytes, as opposed to naming a file that
 * was stored before. `stored` is what `ingestAttachments` returned for `inputs`: one for each, in
 * order.
 */
export function freshRefsOf(params: {
  inputs: readonly AttachmentInput[] | undefined;
  stored: readonly StoredAttachment[];
}): AttachmentRef[] {
  const { inputs = [], stored } = params;

  return stored.flatMap((file, index) => {
    const input = inputs[index];

    return input !== undefined && 'data' in input ? [file.attachment] : [];
  });
}

/** The references the user and tool messages of `messages` hold: files a message already owns. */
export function referencedRefsOf(messages: readonly HistoryMessage[]): Set<AttachmentRef> {
  const refs = new Set<AttachmentRef>();

  for (const message of messages) {
    if (message.role !== 'user' && message.role !== 'tool') continue;

    for (const { attachment } of message.attachments ?? []) refs.add(attachment);
  }

  return refs;
}

/** The bytes `attachments` hold together. */
export function totalBytesOf(attachments: readonly StoredAttachment[]): number {
  return attachments.reduce((sum, { bytes }) => sum + bytes, 0);
}
