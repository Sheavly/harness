import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { storedConversationSchema } from '@sheavly/protocol/store/store.validator';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { INDEX_FILE, MAX_INDEX_BYTES } from './replay.constants.js';
import type { ChannelsSummary } from './replay.types.js';

/**
 * Only the title is read of `index.json`: the part of the stored conversation's schema (the
 * protocol's) that says it, so a rename, which rewrites the index and never the channels, shows.
 * The storage package's reader of the whole index (which also reads the `mode` an older release
 * wrote for `effort`) is not public, and the title is the same in every form.
 */
const titleOnly = storedConversationSchema.pick({ title: true });

/**
 * What `lstat` says of `file`: `missing`, `unreadable` for anything but a regular file (a link
 * could point anywhere), `too large` past `MAX_INDEX_BYTES`, or `fine`.
 */
async function indexFileState(
  file: string,
): Promise<'missing' | 'unreadable' | 'too large' | 'fine'> {
  try {
    const found = await lstat(file);

    if (!found.isFile()) return 'unreadable';

    return found.size > MAX_INDEX_BYTES ? 'too large' : 'fine';
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return 'missing';

    // A file that cannot even be examined is not a reason to stop the summary.
    return 'unreadable';
  }
}

/**
 * The title of a conversation as its `index.json` says it, and whether the file was read: `missing`
 * when it is not there, `unreadable` when it is not a regular file (never followed), not JSON or
 * holds no title, `too large` over `MAX_INDEX_BYTES` (never quoted: a stored conversation is
 * private). Reads that one file and nothing else, and never throws for what it holds.
 */
export async function readIndexTitle(
  folder: string,
): Promise<Pick<ChannelsSummary, 'index' | 'title'>> {
  const file = path.join(folder, INDEX_FILE);
  const state = await indexFileState(file);

  if (state !== 'fine') return { index: state };

  let text: string;

  try {
    text = await readFile(file, 'utf8');
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return { index: 'missing' };

    return { index: 'unreadable' };
  }

  let json: unknown;

  try {
    json = JSON.parse(text);
  } catch (caughtError) {
    if (!(caughtError instanceof SyntaxError)) throw caughtError;

    return { index: 'unreadable' };
  }

  const index = titleOnly.safeParse(json);

  return index.success ? { index: 'read', title: index.data.title } : { index: 'unreadable' };
}
