import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { channelShapeOf } from '@sheavly/testing/store/channel-shape.fake';
import {
  bytesOf,
  chainStore,
  copiesOf,
  expectSecondRunChangesNothing,
  hostOverChain,
  migrateBothWays,
  migrateStoredThenAgain,
  settledBytesOf,
} from '../../testing/chain-copies.fake.js';
import { useCopyFolders } from '../../testing/restore-copies.fake.js';
import { compareStoredRestores } from '../compare-stored-restores.helper.js';

const { tempFolder, keptOnDisk } = useCopyFolders();

useFixedClock();

const folderOf = (params: { workspace: string; id: ConversationId }) =>
  path.join(params.workspace, 'conversations', params.id);

/** The version file of conversation `id`, as `bytesOf` keys it. */
const versionFileOf = (id: ConversationId) => path.join('conversations', id, 'format.json');

/** Expects that the chain wrote the version file, at the version this program reads, and nothing else. */
function expectOnlyVersionWritten(params: {
  id: ConversationId;
  before: Record<string, string>;
  after: Record<string, string>;
}): void {
  const { id, before, after } = params;
  const version = versionFileOf(id);

  expect(JSON.parse(after[version] ?? '')).toEqual({ version: 5 });
  expect({ ...after, [version]: '' }).toEqual({ ...before, [version]: '' });
}

/**
 * The files of conversation `id` under `workspace` but the tree, the version file and the `.idx`
 * caches a read of a long channel leaves, as bytes.
 */
async function withoutTree(params: { workspace: string; id: ConversationId }) {
  const files = await settledBytesOf(folderOf(params));

  return Object.fromEntries(
    Object.entries(files).filter(
      ([name]) => name !== path.join('channels', 'tree.jsonl') && name !== 'format.json',
    ),
  );
}

/**
 * A conversation the real runtime ran, with its stream and its channels, kept whole as `pristine`
 * and copied with its tree file removed, as an earlier release left it, onto `oldPath` (for the old
 * path) and `chain` (for the chain).
 */
async function treelessWorld() {
  const { workspace, id } = await keptOnDisk();
  const [pristine = ''] = await copiesOf({ workspace, count: 1, tempFolder });

  await rm(path.join(folderOf({ workspace, id }), 'channels', 'tree.jsonl'));

  const [oldPath = '', chain = ''] = await copiesOf({ workspace, count: 2, tempFolder });

  return { id, pristine, oldPath, chain };
}

describe('the chain and the old path on a conversation with channels and a stream but no tree', () => {
  it('give the same tree, and leave every channel byte for byte', async () => {
    const { id, oldPath, chain } = await treelessWorld();
    const untouched = await withoutTree({ workspace: oldPath, id });
    const { raw, opened } = await migrateBothWays({ id, oldPath, chain });
    const [tree] = await channelShapeOf({ store: opened, id });

    expect(await channelShapeOf({ store: raw, id })).toEqual(
      await channelShapeOf({ store: opened, id }),
    );
    expect(tree?.channel).toBe('tree');
    expect(tree?.entries.length).toBeGreaterThan(1);
    expect(await withoutTree({ workspace: oldPath, id })).toEqual(untouched);
    expect(await withoutTree({ workspace: chain, id })).toEqual(untouched);
  });

  it('give the tree the pristine conversation had: restores equal, the old path with no format.json and the chain with version 4', async () => {
    const { id, pristine, oldPath, chain } = await treelessWorld();

    await migrateBothWays({ id, oldPath, chain });

    for (const workspace of [oldPath, chain, pristine]) {
      expect(await compareStoredRestores({ workspace, id, env: {} })).toMatchObject({
        result: 'equal',
      });
    }

    const written = await bytesOf(folderOf({ workspace: chain, id }));

    expect(await bytesOf(folderOf({ workspace: oldPath, id }))).not.toHaveProperty('format.json');
    expect(JSON.parse(written['format.json'] ?? '')).toEqual({ version: 5 });
  });

  it('change nothing in a second run, leave no staging folder, and the host then finds the conversation has its channels', async () => {
    const { id, chain } = await treelessWorld();

    await expectSecondRunChangesNothing({ id, workspace: chain });
    expect(
      (await readdir(folderOf({ workspace: chain, id }))).filter((name) =>
        name.startsWith('channels.'),
      ),
    ).toEqual([]);
  });
});

describe('a conversation that already has its tree', () => {
  it('is not changed by the chain but for its version file: it reads as version 2, and only the last step, which finds its agent channels in the item form, writes it', async () => {
    const { id, pristine } = await treelessWorld();
    const before = await bytesOf(pristine);

    expect(before).not.toHaveProperty(versionFileOf(id));
    expect(await chainStore({ workspace: pristine }).channels(id)).toContain('tree');
    expectOnlyVersionWritten({ id, before, after: await bytesOf(pristine) });
  });
});

describe('the half form: channels and no tree and no stream, which no step can repair', () => {
  it("is left as it was and still opens: the chain writes only the version file (its index is in today's shape), and the host has nothing to migrate", async () => {
    const { id, chain } = await treelessWorld();

    await rm(path.join(folderOf({ workspace: chain, id }), 'stream.jsonl'));

    const before = await bytesOf(chain);

    expect(await hostOverChain(chain).conversations.migrateStored(id)).toEqual({
      outcome: 'has_channels',
    });
    expect(await chainStore({ workspace: chain }).channels(id)).not.toContain('tree');

    // It has an index and no tree, so it reads as version 3 and only the index step is asked,
    // which finds the index in today's shape and moves the version.
    expectOnlyVersionWritten({ id, before, after: await bytesOf(chain) });
  });
});

describe('the command that migrates a stored conversation, over the chain', () => {
  it('answers migrated for the conversation whose tree it made, then has_channels, and shows the progress', async () => {
    const { id, chain } = await treelessWorld();
    const statuses = await migrateStoredThenAgain({ workspace: chain, id });

    expect(statuses.length).toBeGreaterThan(0);
    expect(statuses.at(-1)).toMatchObject({ state: 'running', phase: 'writing' });
  });

  it('answers has_channels for a conversation an earlier access gave its tree', async () => {
    const { id, chain } = await treelessWorld();

    await chainStore({ workspace: chain }).channels(id);

    expect(await hostOverChain(chain).conversations.migrateStored(id)).toEqual({
      outcome: 'has_channels',
    });
  });
});
