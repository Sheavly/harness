import { describeAttachment } from '@sheavly/protocol/attachment/attachment.utils';
import { plainTerminalText, visibleControl } from '../render/terminal-text.utils.js';
import { MEDIA_TYPES_BY_EXTENSION } from './attachment-files.constants.js';
import type { StagedFile } from './attachments.types.js';

/**
 * The one way a name or path is printed here: every control and format character (escapes, C1
 * controls, bidi overrides) and the newline and tab too, so a name never ends or forges a line.
 * The protocol's name schema is no reason to skip it: a name comes from a file or a server.
 */
function printableName(text: string): string {
  return plainTerminalText(text).replace(/[\n\t]/g, visibleControl);
}

/** What the chat says when `/attach` staged a file. */
export function stagedLine(file: StagedFile): string {
  return `→ staged ${printableName(describeAttachment(file.label))}; it is sent with your next message`;
}

/**
 * What the chat says when `/attach` refused a file: the path as typed, and why. The reason may be
 * the backend's own words (an upload it refused), so it is printed as safely as the path is.
 */
export function refusedLine(params: { path: string; reason: string }): string {
  return `✗ ${printableName(params.path)}: ${printableName(params.reason)}`;
}

/** What `/paste` says when the clipboard holds no image and no files. */
export function nothingToPasteLine(): string {
  return 'Nothing to paste: the clipboard holds no image or files. /attach <path> stages a file.';
}

/** What `/paste` says when the clipboard cannot be read here, and what works instead. */
export function pasteUnavailableLine(reason: string): string {
  return `✗ Cannot paste: ${printableName(reason)}. /attach <path> stages a file instead.`;
}

/** The reason for a file whose extension names no media type, with the ones that do. */
export function unknownExtensionReason(extension: string): string {
  const shown = extension === '' ? 'no extension' : `"${printableName(extension)}"`;

  return `no media type for ${shown} (can attach: ${Object.keys(MEDIA_TYPES_BY_EXTENSION).join(' ')})`;
}

/**
 * The warning for images the model in use cannot see: they still reach it, as a placeholder line,
 * so the user may want that; it says how to change the model. `model` and `names` are printed
 * through `printableName`.
 */
export function unseenImagesWarning(params: { model: string; names: readonly string[] }): string {
  const { model, names } = params;
  const placeholder = names.length === 1 ? 'a placeholder' : 'placeholders';
  const shown = names.map((name) => printableName(name)).join(', ');

  return `⚠ ${printableName(model)} can't see images: ${shown} will reach it as ${placeholder}. /model to switch.`;
}

/** What the chat says when the backend names attachments its model did not see (from the server). */
export function notSeenNotice(names: readonly string[]): string {
  const shown = names.map((name) => printableName(name)).join(', ');
  const placeholder = names.length === 1 ? 'a placeholder' : 'placeholders';

  return `⚠ The model can't see ${shown}: it reached it as ${placeholder}. /model to switch.`;
}

/** What `/attachments` prints: each staged file, or that none is. */
export function stagedList(files: readonly StagedFile[]): string {
  if (files.length === 0) {
    return 'No files are staged. /attach <path> stages one for your next message.';
  }

  return files.map((file) => `• ${printableName(describeAttachment(file.label))}`).join('\n');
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
      : `No staged file is called ${printableName(asked)}; /attachments lists them.`;
  }

  return `→ detached ${removed.map((name) => printableName(name)).join(', ')}`;
}
