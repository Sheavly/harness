import type { AttachmentLabel } from './attachment.types.js';

/** `1536` as `1.5 KB`: a size a person or a model can read at a glance. */
export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = bytes;
  let unit = 0;

  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }

  const shown = unit === 0 || Number.isInteger(size) ? String(size) : size.toFixed(1);

  return `${shown} ${units[unit]}`;
}

/**
 * An attachment as a person reads it in a list, a title or a preview: `photo.png (image/png,
 * 1.5 KB)`. Plain text for a UI, never for a model (see `attachmentPlaceholder`): it always has
 * the name (`unnamed` when the file had none), the media type and the size.
 */
export function describeAttachment(attachment: AttachmentLabel): string {
  const { mediaType, name, bytes } = attachment;

  return `${name ?? 'unnamed'} (${mediaType}, ${formatBytes(bytes)})`;
}

/** `describeAttachment` of each of `attachments`, joined by `, `; empty for none. */
export function describeAttachments(attachments: readonly AttachmentLabel[]): string {
  return attachments.map(describeAttachment).join(', ');
}

/**
 * The text that stands in for an attachment where its bytes cannot go: to a model that cannot
 * take it, in a summary, in a UI. An image whose type kept its size reads `[image: 1280x800 png]`;
 * any other file names itself, its type and its size, so the run goes on knowing it was there.
 */
export function attachmentPlaceholder(attachment: AttachmentLabel): string {
  const { mediaType, name, bytes, facts } = attachment;
  const { width, height } = facts ?? {};

  if (mediaType.startsWith('image/') && typeof width === 'number' && typeof height === 'number') {
    return `[image: ${width}x${height} ${mediaType.slice(mediaType.indexOf('/') + 1)}]`;
  }

  return `[attachment: ${name ?? 'unnamed'}, ${mediaType}, ${formatBytes(bytes)}]`;
}
