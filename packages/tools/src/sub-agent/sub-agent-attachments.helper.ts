import type { AttachmentReader } from '@sheavly/core/attachment/attachment.types';
import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import {
  NO_ATTACHMENTS_REFUSAL,
  unknownAttachmentRefusal,
  unreadableAttachmentRefusal,
} from './sub-agent.prompt.js';

/**
 * The files `references` name, as the store records them, in the order given and each once, for
 * the first message of a sub-agent. A reference that is not one of this conversation's files
 * (unknown, malformed, or another conversation's, which the reader does not tell apart) refuses
 * the whole call with a message that says what to do, and so does a run that keeps no
 * attachments; nothing is started in either case. The record comes from the store, never from the
 * caller, so a reference cannot claim to be another file.
 *
 * @throws ToolCallError for a refusal; the abort reason when `signal` aborts.
 */
export async function attachmentsFor(params: {
  reader: AttachmentReader | undefined;
  references: readonly string[];
  signal: AbortSignal;
}): Promise<StoredAttachment[]> {
  const { reader, references, signal } = params;
  const unique = [...new Set(references)];

  if (unique.length === 0) return [];

  if (!reader) throw new ToolCallError({ reason: 'unavailable', message: NO_ATTACHMENTS_REFUSAL });

  const files: StoredAttachment[] = [];
  // At once: the list is at most a message's worth, and one slow store must not add its deadline
  // to every other lookup. The answers are read in the order given, so the first refusal is the
  // first bad reference, as it would be one at a time.
  const answers = await Promise.all(
    unique.map((reference) => reader.describe({ attachment: reference, signal })),
  );

  for (const [index, described] of answers.entries()) {
    const reference = unique[index] ?? '';

    if (described.status === 'not_found') {
      throw new ToolCallError({
        reason: 'not_found',
        message: unknownAttachmentRefusal(reference),
      });
    }

    if (described.status === 'unavailable') {
      throw new ToolCallError({
        reason: 'unavailable',
        message: unreadableAttachmentRefusal(reference),
      });
    }

    files.push(described.attachment);
  }

  return files;
}
