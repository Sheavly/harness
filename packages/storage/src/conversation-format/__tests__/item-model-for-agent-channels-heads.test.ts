import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationFiles } from '@sheavly/core/store/format.types';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { ItemModelForAgentChannelsStep } from '@sheavly/runtime/format-steps/item-model-for-agent-channels/item-model-for-agent-channels-step.service';
import { AgentChannelMigration } from '@sheavly/runtime/migration/agent-channel-migration.service';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { openFixtureWorld } from '../../testing/channels-world.fake.js';
import { EVENT_FORM_FIXTURE, ITEM_STEP_UPGRADE } from '../../testing/item-world.constants.js';
import {
  breakLine,
  expectSecondRunWritesNothing,
  openItemWorld,
  removeChannels,
} from '../../testing/item-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { conversationFilesOf } from '../conversation-files.helper.js';
import { FORMAT_VERSION } from '../format-steps.helper.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('item-model-for-agent-channels-heads-');
const root = (name: string) => path.join(temp.path(), name);

useFixedClock();

type ItemWorld = Awaited<ReturnType<typeof openItemWorld>>;

/** A world with the one agent channel `a2`, whose first entry `spoil` has damaged or removed. */
async function worldWithOnlyA2(params: {
  name: string;
  spoil: (world: ItemWorld) => Promise<void>;
}) {
  const world = await openItemWorld({ root: root(params.name) });

  await removeChannels({ world, names: ['a1', 'a3', 'c4'] });
  await params.spoil(world);

  return world;
}

const SPOILS: Record<string, (world: ItemWorld) => Promise<void>> = {
  'a first line that is not JSON': (world) => breakLine({ world, channel: 'a2', line: 0 }),
  'no byte at all': (world) =>
    writeFile(path.join(world.folder, 'channels', 'a2.jsonl'), '').then(() => undefined),
};

describe('an agent channel whose first entry cannot be told: damaged or empty', () => {
  it.each(Object.entries(SPOILS))(
    'with %s is left alone as the old path leaves it: not named, the version moves, and nothing more happens',
    async (_name, spoil) => {
      const world = await worldWithOnlyA2({ name: 'head', spoil });
      const old = await openFixtureWorld({ root: root('old'), fixture: EVENT_FORM_FIXTURE });

      await removeChannels({ world: old, names: ['a1', 'a3', 'c4'] });
      await spoil({ ...world, folder: old.folder });

      // The reference: the old path finds nothing to convert and names nothing.
      expect(await new AgentChannelMigration({ store: old.store, id: old.id }).run()).toMatchObject(
        {
          migrated: [],
          unreadable: [],
        },
      );

      expect(await world.runner.makeCurrent(world.id)).toEqual(ITEM_STEP_UPGRADE);
      expect(await readFormatVersion({ folder: world.folder })).toBe(FORMAT_VERSION);
      expect(await world.store.migrateChannels(world.id).unreadable()).toBeUndefined();
      expect(world.events.filter(({ kind }) => kind === 'refused')).toEqual([]);
      await expectSecondRunWritesNothing(world);
    },
  );
});

/** The step's questions about `world`, over files whose first read of `a1` fails with `error`. */
async function askedWhileHeadFails(params: { world: ItemWorld; error: StoreError }) {
  const step = new ItemModelForAgentChannelsStep();
  const files = conversationFilesOf({
    id: params.world.id,
    folder: params.world.folder,
    store: params.world.store,
  });
  const failing: ConversationFiles = {
    ...files,
    readChannel: (channel) =>
      channel === 'a1' ? refusingRead(params.error) : files.readChannel(channel),
  };

  return { applies: await step.applies(failing), satisfied: await step.satisfied(failing) };
}

function refusingRead(error: StoreError): AsyncIterable<ChannelEntry> {
  return { [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(error) }) };
}

describe('an agent channel whose first entry the disk refused to read', () => {
  it('is not damage: the step is not due, nothing is stamped, and it is asked again', async () => {
    const world = await openItemWorld({ root: root('io') });

    await removeChannels({ world, names: ['a2', 'a3', 'c4'] });

    expect(
      await askedWhileHeadFails({
        world,
        error: new StoreError({ reason: 'failed', message: 'permission denied' }),
      }),
    ).toEqual({ applies: false, satisfied: false });
  });

  it('is told apart from damage, which is left alone and stamped', async () => {
    const world = await openItemWorld({ root: root('damage') });

    await removeChannels({ world, names: ['a2', 'a3', 'c4'] });

    expect(
      await askedWhileHeadFails({
        world,
        error: new StoreError({ reason: 'failed', message: 'not JSON', damaged: true }),
      }),
    ).toEqual({ applies: false, satisfied: true });
  });
});

describe('an item model step whose progress callback throws', () => {
  it('leaves nothing for a later check: the check does not look for what the run did not finish telling', async () => {
    const world = await openItemWorld({ root: root('progress') });
    const step = new ItemModelForAgentChannelsStep();
    const files = conversationFilesOf({ id: world.id, folder: world.folder, store: world.store });

    await expect(
      step.run({
        files,
        context: {
          id: world.id,
          progress: ({ done }) => {
            if (done > 0) throw new Error('the progress sink failed');
          },
        },
      }),
    ).rejects.toThrow('the progress sink failed');

    // Had the run kept what it converted, losing an original would fail the check.
    await rm(path.join(world.folder, 'channels.before-items', 'a1.jsonl'));
    expect(await step.verify(files)).toBe(true);
  });

  it('is checked for what it converted when the progress does not throw', async () => {
    const world = await openItemWorld({ root: root('progress-ok') });
    const step = new ItemModelForAgentChannelsStep();
    const files = conversationFilesOf({ id: world.id, folder: world.folder, store: world.store });

    await step.run({ files, context: { id: world.id, progress: () => undefined } });
    await rm(path.join(world.folder, 'channels.before-items', 'a1.jsonl'));

    expect(await step.verify(files)).toBe(false);
  });
});
