import type {
  AttachmentInput,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';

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

/** The bytes `attachments` hold together. */
export function totalBytesOf(attachments: readonly StoredAttachment[]): number {
  return attachments.reduce((sum, { bytes }) => sum + bytes, 0);
}
