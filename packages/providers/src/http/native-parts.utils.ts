import type {
  ProviderMessage,
  ResolvedAttachment,
} from '@sheavly/core/attachment/attachment.types';
import { readImageHeader } from '@sheavly/core/attachment/inspect-image.utils';
import { ModelApiError } from '../errors/providers.errors.js';
import type { FileSplit, NativeFileRule } from './native-files.types.js';
import { IMAGE_HEADER_CHARS } from './http.constants.js';
import { renderUnsentFile } from './unsent-file.prompt.js';

/**
 * Whether an image states a side over `maxSide` in its own header. An image whose header cannot be
 * read is not past it: the API decides about what this cannot tell.
 */
function pastSideLimit(params: { file: ResolvedAttachment; maxSide: number | undefined }): boolean {
  const { file, maxSide } = params;

  if (maxSide === undefined) return false;

  const info = readImageHeader(Buffer.from(file.data.slice(0, IMAGE_HEADER_CHARS), 'base64'));

  return info !== undefined && Math.max(info.width, info.height) > maxSide;
}

/**
 * Splits the files a message carries into the ones to send as they are and the lines that name the
 * rest. A message only holds a native file when the provider listed its media type in `native`, so
 * one the API cannot map is a wiring mistake, and fails here instead of going out as a request
 * that silently lacks the file. A file past the API's size, and every file of a tool result that
 * is an error (the error is the result: its files are not shown), are named in text.
 *
 * @throws ModelApiError `bad_payload` for a file whose media type `rule` does not list.
 */
export function splitNativeFiles(params: {
  message: ProviderMessage;
  rule: NativeFileRule;
}): FileSplit {
  const { message, rule } = params;

  if (message.role === 'assistant') return { send: [], lines: [] };

  const split: FileSplit = { send: [], lines: [] };

  for (const file of message.attachments ?? []) {
    if (!rule.types.includes(file.mediaType)) {
      throw new ModelApiError({
        reason: 'bad_payload',
        message: `${rule.api} cannot send ${file.mediaType} as it is (it takes ${rule.types.join(', ')}). The provider listed it in its native media types by mistake: leave it out so the model is given text.`,
      });
    }

    if (message.role === 'tool' && message.isError) {
      split.lines.push(renderUnsentFile({ file, reason: 'tool_error' }));
    } else if (file.data.length > rule.maxDataChars) {
      split.lines.push(renderUnsentFile({ file, reason: 'too_large' }));
    } else if (pastSideLimit({ file, maxSide: rule.maxImageSide })) {
      split.lines.push(renderUnsentFile({ file, reason: 'too_many_pixels' }));
    } else {
      split.send.push(file);
    }
  }

  return split;
}

/** A file as a `data:` URL, the form Responses and Chat Completions take an image in. */
export function dataUrl(file: ResolvedAttachment): string {
  return `data:${file.mediaType};base64,${file.data}`;
}

/** `text` followed by `lines`, one per line; blank ones are left out. */
export function textWithLines(params: { text: string; lines: readonly string[] }): string {
  return [params.text, ...params.lines].filter((part) => part !== '').join('\n');
}
