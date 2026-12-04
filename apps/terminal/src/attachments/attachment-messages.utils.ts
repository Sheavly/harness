import { describeAttachment } from '@sheavly/protocol/attachment/attachment.utils';
import { plainTerminalText } from '../render/terminal-text.utils.js';
import { MEDIA_TYPES_BY_EXTENSION } from './attachment-files.constants.js';
import type { StagedFile } from './attachments.types.js';

/** What the chat says when `/attach` staged a file. */
export function stagedLine(file: StagedFile): string {
  return `→ staged ${describeAttachment(file.label)}; it is sent with your next message`;
}

/** What the chat says when `/attach` refused a file: the path as typed, and why. */
export function refusedLine(params: { path: string; reason: string }): string {
  return `✗ ${plainTerminalText(params.path)}: ${params.reason}`;
}

/** The reason for a file whose extension names no media type, with the ones that do. */
export function unknownExtensionReason(extension: string): string {
  const shown = extension === '' ? 'no extension' : `"${plainTerminalText(extension)}"`;

  return `no media type for ${shown} (can attach: ${Object.keys(MEDIA_TYPES_BY_EXTENSION).join(' ')})`;
}

/**
 * The warning for images the model in use cannot see: they still reach it, as a placeholder line,
 * so the user may want that; it says how to change the model. `model` and `names` are shown as
 * they are, since the user chose the files and the profile named the model.
 */
export function unseenImagesWarning(params: { model: string; names: readonly string[] }): string {
  const { model, names } = params;
  const placeholder = names.length === 1 ? 'a placeholder' : 'placeholders';

  return `⚠ ${model} can't see images: ${names.join(', ')} will reach it as ${placeholder}. /model to switch.`;
}

/** What the chat says when the backend names attachments its model did not see (from the server). */
export function notSeenNotice(names: readonly string[]): string {
  const shown = names.map((name) => plainTerminalText(name)).join(', ');
  const placeholder = names.length === 1 ? 'a placeholder' : 'placeholders';

  return `⚠ The model can't see ${shown}: it reached it as ${placeholder}. /model to switch.`;
}

/** What `/attachments` prints: each staged file, or that none is. */
export function stagedList(files: readonly StagedFile[]): string {
  if (files.length === 0) {
    return 'No files are staged. /attach <path> stages one for your next message.';
  }

  return files.map((file) => `• ${describeAttachment(file.label)}`).join('\n');
}

/** What `/detach` says: the files it took off, or that it found none. */
export function detachedLine(params: {
  removed: readonly string[];
  asked: string | undefined;
}): string {
  const { removed, asked } = params;

  if (removed.length === 0) {
    return asked === undefined
      ? 'No files are staged.'
      : `No staged file is called ${plainTerminalText(asked)}; /attachments lists them.`;
  }

  return `→ detached ${removed.join(', ')}`;
}
