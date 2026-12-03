import { formatBytes } from '@sheavly/protocol/attachment/attachment.utils';

export const ATTACH_FILE_PROMPTS = {
  description:
    'Bring one file from disk into the conversation as an attachment, so you can see it (an image) or read its text ' +
    '(a document) without the user pasting it. Paths are relative to the working folder. ' +
    'The file must be a regular file inside it, within the size limit, of a kind this run takes; ' +
    'secrets such as .env files and links out of the folder are refused. ' +
    'An image is then shown to you directly; a file with a text form then appears as text whose header names its ' +
    'reference (attachment=<reference>), which read_attachment takes with an offset to read on.',
  path: 'File path, relative to the working folder',
  name: 'Name to show for the file (default: its own name)',
};

/**
 * What the model reads when a file is attached: its name, type and size. `name` is already made
 * safe to put in a message by the caller.
 * @system-prompt-review
 */
export function attachedPrompt(params: { name: string; mediaType: string; bytes: number }): string {
  const { name, mediaType, bytes } = params;

  return `Attached ${name} (${mediaType}, ${formatBytes(bytes)})`;
}

/**
 * What the model reads when a file's kind is not one the run takes, or not one its name tells.
 * `extension` is what the model's own path ended in, cleaned by the caller.
 * @system-prompt-review
 */
export function unsupportedFilePrompt(extension: string): string {
  return extension === ''
    ? 'This file has no extension, so its kind cannot be told and it cannot be attached.'
    : `This run does not take ${extension} files, so it cannot be attached.`;
}
