import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { inlineAttachment } from '@sheavly/client/attachment/attachment-input.helper';
import { attachmentNameSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { describeAttachments } from '@sheavly/protocol/attachment/attachment.utils';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { WorkbookAttachmentError } from '../errors/workbook.errors.js';
import {
  MAX_ATTACHMENT_FILE_BYTES,
  MAX_ATTACHMENT_TOTAL_BYTES,
  MEDIA_TYPES_BY_EXTENSION,
} from './workbook.constants.js';
import type { LoadedAttachment, PromptAttachment } from './workbook.types.js';

/**
 * Reads the files a prompt attaches from `dir` (`workbook/attachments/`), before any backend or
 * model exists, so a bad entry fails the run with nothing spent. A file must resolve (symlinks
 * included) to a regular file inside `dir`, hold 1 byte to `MAX_ATTACHMENT_FILE_BYTES`, and have a
 * media type, from the entry or its extension. Throws `WorkbookAttachmentError`.
 */
export async function loadPromptAttachments(params: {
  dir: string;
  entries: readonly PromptAttachment[];
}): Promise<LoadedAttachment[]> {
  const { dir, entries } = params;

  if (entries.length === 0) return [];

  const root = await resolveRoot({ dir, file: entries[0]?.file ?? '' });
  const loaded: LoadedAttachment[] = [];
  let total = 0;

  for (const entry of entries) {
    const file = await resolveInside({ root, entry });
    const mediaType = mediaTypeFor(entry);
    const name = nameFor(entry);
    const bytes = await readSized({ file, entry });

    total += bytes.byteLength;

    if (total > MAX_ATTACHMENT_TOTAL_BYTES) {
      throw new WorkbookAttachmentError({
        file: entry.file,
        reason: `the files of one prompt may hold ${String(MAX_ATTACHMENT_TOTAL_BYTES)} bytes together`,
      });
    }

    loaded.push({
      input: inlineAttachment({ bytes, mediaType, name }),
      label: { mediaType, name, bytes: bytes.byteLength },
    });
  }

  return loaded;
}

/** The transcript line for what a run sends: `name (type, size)` for each file, no bytes. */
export function attachmentsLine(loaded: readonly LoadedAttachment[]): string {
  return `→ attachments: ${describeAttachments(loaded.map(({ label }) => label))}`;
}

async function resolveRoot(params: { dir: string; file: string }): Promise<string> {
  try {
    return await realpath(params.dir);
  } catch (caughtError) {
    throw new WorkbookAttachmentError({
      file: params.file,
      reason: `the folder ${path.basename(params.dir)}/ of the workbook cannot be read`,
      cause: caughtError,
    });
  }
}

/** The real path of the entry's file, refused when it leaves `root` (a `..`, a symlink out). */
async function resolveInside(params: { root: string; entry: PromptAttachment }): Promise<string> {
  const { root, entry } = params;
  let real: string;

  try {
    real = await realpath(path.join(root, entry.file));
  } catch (caughtError) {
    throw new WorkbookAttachmentError({
      file: entry.file,
      reason: isMissingPath(caughtError)
        ? 'no such file in workbook/attachments/'
        : 'cannot be read',
      cause: caughtError,
    });
  }

  if (!real.startsWith(`${root}${path.sep}`)) {
    throw new WorkbookAttachmentError({
      file: entry.file,
      reason: 'resolves outside workbook/attachments/',
    });
  }

  return real;
}

async function readSized(params: { file: string; entry: PromptAttachment }): Promise<Uint8Array> {
  const { file, entry } = params;
  const info = await stat(file);

  if (!info.isFile()) {
    throw new WorkbookAttachmentError({ file: entry.file, reason: 'is not a regular file' });
  }

  if (info.size === 0 || info.size > MAX_ATTACHMENT_FILE_BYTES) {
    throw new WorkbookAttachmentError({
      file: entry.file,
      reason: `holds ${String(info.size)} bytes; a file must hold 1 to ${String(MAX_ATTACHMENT_FILE_BYTES)}`,
    });
  }

  return new Uint8Array(await readFile(file));
}

function mediaTypeFor(entry: PromptAttachment): string {
  if (entry.mediaType !== undefined) return entry.mediaType;

  const extension = path.extname(entry.file).toLowerCase();
  const known = Object.hasOwn(MEDIA_TYPES_BY_EXTENSION, extension)
    ? MEDIA_TYPES_BY_EXTENSION[extension]
    : undefined;

  if (known === undefined) {
    throw new WorkbookAttachmentError({
      file: entry.file,
      reason: `no media type for "${extension}": name one with { file, mediaType }`,
    });
  }

  return known;
}

function nameFor(entry: PromptAttachment): string {
  const parsed = attachmentNameSchema.safeParse(entry.name ?? path.basename(entry.file));

  if (!parsed.success) {
    throw new WorkbookAttachmentError({
      file: entry.file,
      reason: 'its name is not a valid attachment name: set `name`',
    });
  }

  return parsed.data;
}
