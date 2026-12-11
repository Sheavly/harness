import { mkdir, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { filesOf } from '../../testing/channel-migration.fake.js';
import { refusalOf } from '../../testing/format-world.fake.js';
import { openItemWorld, removeChannels } from '../../testing/item-world.fake.js';
import { settledSnapshotOf } from '../../testing/settled-snapshot.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import type { MigrationStepHook } from '../../conversation-store/channel-migration.types.js';
import {
  CHANNEL_LOG_SUFFIX,
  CHANNEL_TEMP_SUFFIX,
} from '../../conversation-store/conversation-store.constants.js';
import { FAILED_UPGRADE_MEMORY_MS } from '../format-chain.constants.js';
import { FORMAT_VERSION } from '../format-steps.helper.js';
import { readFormatVersion } from '../format-version.helper.js';
import { REPLACE_SUFFIX } from '../format-version.constants.js';
import { readUpgradeEvidence } from '../upgrade-evidence.helper.js';

const temp = useTempFolder('item-model-for-agent-channels-quota-');
const root = (name: string) => path.join(temp.path(), name);
const ACCESSES = 50;

const clock = useFixedClock();

/**
 * A world whose replacement writes the first new log, then fails while it writes the second, as a
 * quota does, until `lift()`: the step's own temporary log is written and taken away again.
 */
async function quotaWorld(name: string) {
  const writes: (string | undefined)[] = [];
  const duringSecond: string[][] = [];
  let failing = true;
  let folder = '';
  const step: MigrationStepHook = async (reached) => {
    if (reached.step !== 'write_temp') return;

    writes.push(reached.channel);

    if (reached.channel !== 'a2') return;

    duringSecond.push(await filesOf(folder));

    if (failing) throw new Error('quota reached');
  };
  const world = await openItemWorld({ root: root(name), step });

  folder = world.folder;

  return {
    world,
    /** How many logs the replacement began to write, by channel, over every access. */
    writes: (channel: string) => writes.filter((each) => each === channel).length,
    duringSecond,
    lift: () => {
      failing = false;
    },
  };
}

describe('an item model step that keeps failing after it wrote its temporary log', () => {
  it('is run once for many accesses, answered the same way, and tells its progress once', async () => {
    const { world, writes, duringSecond } = await quotaWorld('held');
    const messages = new Set<string>();

    for (let access = 0; access < ACCESSES; access += 1) {
      messages.add((await refusalOf(world.runner.makeCurrent(world.id))).message);
    }

    expect(messages.size).toBe(1);
    expect(writes('a1')).toBe(1);
    expect(world.progress).toHaveLength(1);
    // The temporary log was there while the step failed, and is gone: nothing is left behind.
    expect(duringSecond[0]).toContain(`channels/a1${CHANNEL_TEMP_SUFFIX}`);
    expect(await filesOf(world.folder)).not.toContain(`channels/a1${CHANNEL_TEMP_SUFFIX}`);
  });

  it('writes nothing at the accesses it answers from memory', async () => {
    const { world } = await quotaWorld('quiet');

    await refusalOf(world.runner.makeCurrent(world.id));

    const settled = await settledSnapshotOf(world.folder);

    for (let access = 0; access < 3; access += 1) {
      await refusalOf(world.runner.makeCurrent(world.id));
      expect(await settledSnapshotOf(world.folder)).toEqual(settled);
    }
  });

  it('converts at the next try once the failure is lifted and the memory has expired', async () => {
    const { world, lift } = await quotaWorld('lifted');

    await refusalOf(world.runner.makeCurrent(world.id));
    lift();
    clock.advance(FAILED_UPGRADE_MEMORY_MS);

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({
      to: FORMAT_VERSION,
      current: true,
    });
    expect(await readFormatVersion({ folder: world.folder })).toBe(FORMAT_VERSION);
  });

  it('is tried again at once when a channel file changes', async () => {
    const { world, writes } = await quotaWorld('changed');

    await refusalOf(world.runner.makeCurrent(world.id));
    await refusalOf(world.runner.makeCurrent(world.id));
    expect(writes('a1')).toBe(1);

    await utimes(path.join(world.folder, 'channels', 'a3.jsonl'), 1_000, 1_000);
    await refusalOf(world.runner.makeCurrent(world.id));

    expect(writes('a1')).toBe(2);
  });

  it('is tried again at once when a channel is removed', async () => {
    const { world, writes } = await quotaWorld('removed');

    await refusalOf(world.runner.makeCurrent(world.id));
    await removeChannels({ world, names: ['c4'] });
    await refusalOf(world.runner.makeCurrent(world.id));

    expect(writes('a1')).toBe(2);
  });
});

describe('the evidence a failed upgrade is remembered by', () => {
  it('does not move for a temporary log, and moves for a channel log added', async () => {
    const folder = root('evidence');
    const channels = path.join(folder, 'channels');

    await mkdir(channels, { recursive: true });
    await writeFile(path.join(channels, `a1${CHANNEL_LOG_SUFFIX}`), '{}\n');

    const before = await readUpgradeEvidence(folder);

    await writeFile(path.join(channels, `a1${CHANNEL_TEMP_SUFFIX}`), '{}\n');
    expect(await readUpgradeEvidence(folder)).toBe(before);

    await writeFile(path.join(channels, `a2${CHANNEL_LOG_SUFFIX}`), '{}\n');
    expect(await readUpgradeEvidence(folder)).not.toBe(before);
  });

  it('knows the replacement writes a name that is not a channel log', () => {
    expect(CHANNEL_TEMP_SUFFIX.endsWith(CHANNEL_LOG_SUFFIX)).toBe(false);
    expect(REPLACE_SUFFIX.endsWith(CHANNEL_LOG_SUFFIX)).toBe(false);
  });

  it('says none for a conversation with no channels folder at all', async () => {
    const folder = root('none');

    await mkdir(folder, { recursive: true });

    expect(await readUpgradeEvidence(folder)).toContain('channels:none');
  });
});
