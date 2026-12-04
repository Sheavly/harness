import type { AttachmentTextRead } from '@sheavly/extension/run-services/run-services.types';
import {
  DEFAULT_READ_LENGTH,
  MAX_READ_LENGTH,
  MIN_READ_LENGTH,
} from './read-attachment.constants.js';

export const READ_ATTACHMENT_PROMPTS = {
  description:
    'Read the text of a file attached to this conversation, in windows. ' +
    'Use it when a message says a file was cut and names a reference (attachment=<reference>) and an offset, ' +
    'or to read a file that was only named. Offsets and lengths count characters of the text as it was shown. ' +
    'It returns text only, never the file itself, and only files of this conversation.',
  attachment: 'The reference of the file, exactly as written after attachment= in the message',
  offset: 'Character to start from, 0-based (default 0)',
  length: `Characters to return (default ${DEFAULT_READ_LENGTH}, from ${MIN_READ_LENGTH} to ${MAX_READ_LENGTH})`,
};

/**
 * What the model reads for each answer of the attachments service. The refusals say the same for
 * every reference that is not one of this conversation's, so no answer tells which it was.
 * @system-prompt-review
 */
export function readAttachmentAnswerPrompt(answer: AttachmentTextRead): string {
  switch (answer.status) {
    case 'text':
      return answer.text;
    case 'past_end':
      return `[The text has ${answer.total} characters; the offset is past the end, so there is nothing to show. Use an offset from 0 to ${Math.max(answer.total - 1, 0)}.]`;
    case 'no_text_form':
      return '[This file has no text form to read. If it is an image, it was shown to you with the message.]';
    case 'not_found':
      return '[Not found: no file with that reference in this conversation. Use the reference exactly as written after attachment= in a message.]';
    case 'unavailable':
      return '[The text of this file could not be read right now. Try again, or go on without it.]';
  }
}
