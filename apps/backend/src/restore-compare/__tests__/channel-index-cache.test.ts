import { rm } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';
import { isChannelIndexCache } from '@sheavly/storage/conversation-store/channel-cache.utils';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import {
  bytesOf,
  chainStore,
  expectSecondRunChangesNothing,
  settledBytesOf,
} from '../../testing/chain-copies.fake.js';
import { appendLongChannel } from '../../testing/long-channel.fake.js';
import { useCopyFolders } from '../../testing/restore-copies.fake.js';

const { keptOnDisk } = useCopyFolders();

useFixedClock();

const LONG = 'weeks-old-agent';
/** Well over the lines of one index block of the channel reader, so its first scan has an index to write. */
const COUNT = 2_000;

/** A kept conversation that also has an agent channel of `COUNT` lines, written by a store of its own. */
async function withLongChannel(): Promise<{ workspace: string; id: ConversationId }> {
  const { workspace, id } = await keptOnDisk();
  const store = new FileConversationStore({ folder: workspace, onProblem: () => undefined });
  const main = (await store.channels(id)).find((name) => !isConversationChannel(name)) ?? '';
  const [opened] = await readChannel({ store, id, channel: main });

  if (!opened) throw new Error('the main agent has no channel');

  await appendLongChannel({ store, id, channel: LONG, count: COUNT, opened });

  // The writer's appends kept a cache; a copy of a conversation (or one an older release wrote) has
  // none, and the first reader makes it.
  await rm(path.join(workspace, 'conversations', id, 'channels', `${LONG}.idx`));

  return { workspace, id };
}

async function readWhole(params: { workspace: string; id: ConversationId }): Promise<number> {
  let count = 0;

  const log = chainStore({ workspace: params.workspace }).channel({
    id: params.id,
    channel: LONG,
  });

  // `head` is what a restore asks first: it loads the file, which scans it and saves the index.
  expect((await log.head()).count).toBe(COUNT);

  for await (const entry of log.read()) count += entry.at > 0 ? 1 : 0;

  return count;
}

describe('the index cache of a channel of more than one index block', () => {
  it('is written by the first read, and a second access through the chain writes nothing more', async () => {
    const { workspace, id } = await withLongChannel();
    const folder = path.join(workspace, 'conversations', id);
    const cache = path.join('channels', `${LONG}.idx`);
    const before = await bytesOf(folder);

    expect(before).not.toHaveProperty(cache);
    expect(await readWhole({ workspace, id })).toBe(COUNT);

    const read = await bytesOf(folder);

    expect(read).toHaveProperty(cache);
    expect(read).not.toEqual(before);
    // The chain's first access also wrote the version file, and no other file but the cache.
    const { 'format.json': version = '', ...others } = await settledBytesOf(folder);

    expect(JSON.parse(version)).toEqual({ version: 4 });
    expect(others).toEqual(
      Object.fromEntries(Object.entries(before).filter(([name]) => !isChannelIndexCache(name))),
    );

    await expectSecondRunChangesNothing({ id, workspace });
    expect(await bytesOf(folder)).toEqual(read);
  });

  it('may appear between the two accesses the second-run check compares, which is why it is left out', async () => {
    const { workspace, id } = await withLongChannel();

    await expectSecondRunChangesNothing({
      id,
      workspace,
      between: async () => readWhole({ workspace, id }),
    });
  });

  it('is the one thing the settled bytes leave out: every other file is kept, the logs included', async () => {
    const { workspace, id } = await withLongChannel();
    const folder = path.join(workspace, 'conversations', id);

    await readWhole({ workspace, id });

    const everything = Object.keys(await bytesOf(folder));
    const settled = Object.keys(await settledBytesOf(folder));

    expect(everything.filter((name) => !settled.includes(name))).toEqual([
      path.join('channels', `${LONG}.idx`),
    ]);
    expect(settled).toContain(path.join('channels', `${LONG}.jsonl`));
  });
});
