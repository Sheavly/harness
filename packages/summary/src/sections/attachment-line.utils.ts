import { namedLine } from '@sheavly/core/attachment/attachment.utils';
import { neutralize } from '@sheavly/core/text/text.utils';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';

/**
 * The line a summary holds for an attachment: its placeholder with its reference, redacted when
 * the caller has a `redact` for what it sends to a model, and with its tags neutralized. Every
 * place a summary names a file goes through this, so none writes a name the others would clean.
 */
export function attachmentLine(params: {
  file: StoredAttachment;
  redact?: ((text: string) => string) | undefined;
}): string {
  const { file, redact } = params;
  const line = namedLine(file);

  return neutralize(redact ? redact(line) : line);
}
