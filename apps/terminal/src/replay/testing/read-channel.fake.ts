import { openChannel } from '../channel-reader.helper.js';
import { FilePool } from '../file-pool.service.js';
import { conversationChannels, editChannelLines, writeChannelFile } from './conversation.fake.js';

/** Test-only: a folder made by `temp`, holding the channels of `conversationChannels`. */
export async function fixtureFolder(temp: {
  make: (name: string) => Promise<string>;
}): Promise<string> {
  const folder = await temp.make('replay');

  for (const [channel, entries] of Object.entries(conversationChannels())) {
    await writeChannelFile({ folder, channel, entries });
  }

  return folder;
}

/** Test-only: puts `lines` into the file of `channel` right after its opening line. */
export async function insertAfterOpening(params: {
  folder: string;
  channel: string;
  lines: readonly string[];
}): Promise<void> {
  const { folder, channel, lines } = params;

  await editChannelLines({
    folder,
    channel,
    edit: ([first, ...rest]) => [first ?? '', ...lines, ...rest],
  });
}

/**
 * Test-only: opens the file of `channel` in the `channels/` of `folder` and reads every entry of
 * it, through `pool` (a pool of its own when none is given), with the damage found.
 */
export async function readAll(params: { folder: string; channel: string; pool?: FilePool }) {
  const { folder, channel, pool = new FilePool() } = params;
  const open = openChannel({
    channel: { channel, file: `${folder}/channels/${channel}.jsonl` },
    pool,
  });
  const entries = [];

  for await (const entry of open.entries) entries.push(entry);

  return { entries, damage: open.damage };
}
