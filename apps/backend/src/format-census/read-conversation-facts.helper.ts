import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { StorageFileError } from '@sheavly/storage/errors/storage.errors';
import { detectFormat } from '@sheavly/storage/conversation-format/format-detect.utils';
import { readFormatEvidence } from '@sheavly/storage/conversation-format/format-evidence.helper';
import { FORMAT_VERSION } from '@sheavly/storage/conversation-format/format-steps.helper';
import type { FormatEvidence } from '@sheavly/storage/conversation-format/format-upgrade.types';
import { readFormatVersion } from '@sheavly/storage/conversation-format/format-version.helper';
import { assertReadableFolder } from './assert-readable-folder.helper.js';
import {
  CHANNEL_LOG_SUFFIX_NAME,
  CHANNELS_NAME,
  STREAM_NAME,
  TREE_LOG_NAME,
} from './format-census.constants.js';
import type { ConversationFacts, VersionFact } from './format-census.types.js';
import { newestMtimeMs, treeIsUsable } from './read-form-files.helper.js';

/**
 * The version of a conversation: its version file's, else the detector's from the names its folder
 * holds (`evidence`). A version file that cannot be used is its own answer, as it refuses the
 * conversation in the chain; any other failure is not ours to hide.
 */
async function versionOf(params: {
  folder: string;
  evidence: FormatEvidence;
}): Promise<VersionFact> {
  try {
    const stored = await readFormatVersion({ folder: params.folder });

    return stored === undefined
      ? {
          kind: 'inferred',
          version: detectFormat({ evidence: params.evidence, latest: FORMAT_VERSION }),
        }
      : { kind: 'stamped', version: stored };
  } catch (caughtError) {
    if (caughtError instanceof StorageFileError) return { kind: 'unreadable' };
    throw caughtError;
  }
}

/** Whether the names hold a channel's log: a `.jsonl` file inside `channels`. */
function hasChannelLog(names: ReadonlySet<string>): boolean {
  return [...names].some(
    (name) => name.startsWith(`${CHANNELS_NAME}/`) && name.endsWith(CHANNEL_LOG_SUFFIX_NAME),
  );
}

/**
 * What conversation `id`'s folder `folder` shows: its version (the version file, else the detector's
 * answer), what it holds by name, the two ends of the tree channel and the file times. The folder is
 * checked first (`assertReadableFolder`), so a link or a pipe in it is refused before a read follows
 * it. Writes nothing, and opens no store, so no step runs.
 */
export async function readConversationFacts(params: {
  folder: string;
  id: ConversationId;
}): Promise<ConversationFacts> {
  const { folder, id } = params;

  await assertReadableFolder(folder);

  const evidence = await readFormatEvidence({ folder });
  const { names } = evidence;
  const hasTreeFile = names.has(TREE_LOG_NAME);

  return {
    id,
    version: await versionOf({ folder, evidence }),
    hasStream: names.has(STREAM_NAME),
    hasChannels: hasChannelLog(names),
    hasTreeFile,
    treeUsable: hasTreeFile && (await treeIsUsable(folder)),
    newestMtimeMs: await newestMtimeMs({ folder, names }),
  };
}
