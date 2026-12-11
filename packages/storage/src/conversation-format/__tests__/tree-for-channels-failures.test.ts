import { rm, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { collect } from '../../testing/collect.fake.js';
import { expectTreeGiven, openChannelsWorld } from '../../testing/channels-world.fake.js';
import { refusalOf } from '../../testing/format-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('tree-for-channels-failures-');
const root = (name: string) => path.join(temp.path(), name);

useFixedClock();

async function* entriesOf(entries: readonly ChannelEntry[]): AsyncGenerator<ChannelEntry> {
  yield* entries;
}

type ChannelsWorld = Awaited<ReturnType<typeof openChannelsWorld>>;

/** Adds a copy of channel `a2` as `zz9`: a second life of the same session with the same start. */
async function addAmbiguousCopy(world: ChannelsWorld): Promise<void> {
  const copied = (await collect(world.store.channel({ id: world.id, channel: 'a2' }).read())).map(
    (entry) => ({ ...entry, channel: 'zz9' }),
  );

  await world.store.addChannel({
    id: world.id,
    channel: { channel: 'zz9', entries: entriesOf(copied) },
  });
}

describe('a conversation whose tree cannot be made because two channels fit one life of a session', () => {
  it('is refused as failed with the closed reason in its log and no tree, and the folder is left as it was', async () => {
    const world = await openChannelsWorld({ root: root('ambiguous') });

    await addAmbiguousCopy(world);

    const before = await snapshotOf(world.folder);
    const refusal = await refusalOf(world.upgrading.channels(world.id));

    expect(refusal.format).toBe('upgrade_failed');
    expect(refusal.message).toContain('from format 1 to 2');
    expect(refusal.message).not.toContain('a2');
    expect(await snapshotOf(world.folder)).toEqual(before);
    expect(world.events).toEqual([{ kind: 'refused', id: world.id, reason: 'upgrade_failed' }]);
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
  });

  it('is answered again from memory while the folder is unchanged: its stream is not read again', async () => {
    const world = await openChannelsWorld({ root: root('remembered') });

    await addAmbiguousCopy(world);
    await refusalOf(world.upgrading.channels(world.id));

    const reads = world.store.streamReads;

    for (let call = 0; call < 3; call += 1) {
      expect((await refusalOf(world.upgrading.channels(world.id))).format).toBe('upgrade_failed');
    }

    expect(world.store.streamReads).toBe(reads);
    expect(world.events).toHaveLength(1);
  });

  it('is retried and given its tree at the next access once the extra channel is removed', async () => {
    const world = await openChannelsWorld({ root: root('repaired') });
    const channels = path.join(world.folder, 'channels');

    await addAmbiguousCopy(world);
    await refusalOf(world.upgrading.channels(world.id));
    await rm(path.join(channels, 'zz9.jsonl'));
    // A repair within the same millisecond of the refusal would leave the folder's time as it was.
    await utimes(channels, 1_000_000_000, 1_000_000_000);
    await expectTreeGiven({ world });
  });
});

describe('a conversation whose stream cannot be read', () => {
  it('is refused as failed when its first entry is damaged, which the one-line peek meets: nothing is written', async () => {
    const world = await openChannelsWorld({ root: root('peek') });

    await writeFile(path.join(world.folder, 'stream.jsonl'), 'not json\n{"seq":1}\n');

    const before = await snapshotOf(world.folder);

    expect((await refusalOf(world.upgrading.channels(world.id))).format).toBe('upgrade_failed');
    expect(await snapshotOf(world.folder)).toEqual(before);
  });

  it('is refused as failed when a later entry is damaged, which the tree build meets: no tree and no version', async () => {
    const world = await openChannelsWorld({ root: root('gap') });

    await writeFile(
      path.join(world.folder, 'stream.jsonl'),
      '{"seq":0,"sessionId":"s","at":1,"kind":"update","update":{"type":"session_started","session":{"id":"s","rootId":"s","depth":1,"title":"T","state":"running","startedAt":1}}}\nnot json\n{"seq":2}\n',
    );

    expect((await refusalOf(world.upgrading.channels(world.id))).format).toBe('upgrade_failed');
    expect(await world.store.channels(world.id)).not.toContain('tree');
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
  });
});
