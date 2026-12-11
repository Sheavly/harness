import { copyFile, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FormatStep } from '@sheavly/core/store/format.types';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { channelShapeOf } from '@sheavly/testing/store/channel-shape.fake';
import { dieAt, failAt, filesOf } from '../../testing/channel-migration.fake.js';
import { collect } from '../../testing/collect.fake.js';
import { refusalOf } from '../../testing/format-world.fake.js';
import { openItemWorld } from '../../testing/item-world.fake.js';
import { settledSnapshotOf } from '../../testing/settled-snapshot.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import type { MigrationStep } from '../../conversation-store/channel-migration.types.js';
import { FORMAT_STEPS, FORMAT_VERSION } from '../format-steps.helper.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('item-model-for-agent-channels-crash-');
const root = (name: string) => path.join(temp.path(), name);
const AGENTS = ['a1', 'a2', 'a3'];
const EVENT_FORM_ID = '00000000-0000-4000-8000-0000000000a1';

useFixedClock();

type ItemWorld = Awaited<ReturnType<typeof openItemWorld>>;

/** Every step a process can die at while the replacement runs, the way the replacement's own crash tests name them. */
const COMMIT_POINTS: Record<string, { step: MigrationStep; channel?: string }> = {
  'writing the second new log': { step: 'write_temp', channel: 'a2' },
  'before the marker': { step: 'marker' },
  'before the first original is moved': { step: 'move_original', channel: 'a1' },
  'after the first original is moved': { step: 'rename_temp', channel: 'a1' },
  'after the first log is in place': { step: 'move_original', channel: 'a2' },
  'after the second original is moved': { step: 'rename_temp', channel: 'a2' },
  'after every log is in place': { step: 'remove_index', channel: 'a1' },
  'before the marker is removed': { step: 'remove_marker' },
};

/** What a conversation that is never cut short ends with: its channels as the chain makes them. */
async function cleanShape() {
  const clean = await openItemWorld({ root: root('clean') });

  await clean.runner.makeCurrent(clean.id);

  return channelShapeOf({ store: clean.store, id: clean.id });
}

/** Whether every channel of the world is the earlier form whole or the item form whole, never part of either. */
async function everyChannelWhole(world: ItemWorld): Promise<boolean> {
  for (const channel of await world.store.channels(world.id)) {
    const entries = await collect(world.store.channel({ id: world.id, channel }).read());
    const lines = (await readFile(path.join(world.folder, 'channels', `${channel}.jsonl`), 'utf8'))
      .split('\n')
      .filter(Boolean);

    if (entries.length !== lines.length) return false;
  }

  return true;
}

/** A new process over what was left: it makes the conversation current, as a clean run does, and then writes nothing. */
async function restartedReachesCleanEnd(name: string): Promise<ItemWorld> {
  const restarted = await openItemWorld({ root: root(name), seed: false });

  await restarted.runner.makeCurrent(restarted.id);

  expect(await channelShapeOf({ store: restarted.store, id: restarted.id })).toEqual(
    await cleanShape(),
  );
  expect(await readFormatVersion({ folder: restarted.folder })).toBe(FORMAT_VERSION);
  expect(await filesOf(restarted.folder)).not.toContain('channels.migrating.json');

  const settled = await settledSnapshotOf(restarted.folder);

  await restarted.runner.makeCurrent(restarted.id);
  expect(await settledSnapshotOf(restarted.folder)).toEqual(settled);

  return restarted;
}

describe('a process that dies while the item model step replaces the channels', () => {
  it.each(Object.entries(COMMIT_POINTS))(
    'leaves the earlier form or a whole new one %s, with no version, and the next process finishes it',
    async (_name, at) => {
      const death = dieAt(at);
      const world = await openItemWorld({ root: root('dies'), step: death.step });

      void world.runner.makeCurrent(world.id);
      await death.reached;

      expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
      expect(await everyChannelWhole(world)).toBe(true);

      const restarted = await restartedReachesCleanEnd('dies');

      // The originals are the channels as they were, wherever the process died.
      for (const channel of AGENTS) {
        expect(
          await readFile(
            path.join(restarted.folder, 'channels.before-items', `${channel}.jsonl`),
            'utf8',
          ),
        ).toContain('"type":"opened"');
      }
    },
  );

  it('is finished by the marker-resume branch: the channels all start in the item form already, yet the originals are kept', async () => {
    const death = dieAt({ step: 'remove_marker' });
    const world = await openItemWorld({ root: root('resume'), step: death.step });

    void world.runner.makeCurrent(world.id);
    await death.reached;

    expect(await filesOf(world.folder)).toContain('channels.migrating.json');

    const restarted = await restartedReachesCleanEnd('resume');

    expect(await filesOf(restarted.folder)).toEqual(
      expect.arrayContaining(AGENTS.map((channel) => `channels.before-items/${channel}.jsonl`)),
    );
  });
});

describe('an item model step whose replacement fails', () => {
  it.each(Object.entries(COMMIT_POINTS))(
    'is refused as failed %s, leaves no version, and the next run finishes it',
    async (_name, at) => {
      const world = await openItemWorld({ root: root('fails'), step: failAt(at) });

      expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('upgrade_failed');
      expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
      expect(await everyChannelWhole(world)).toBe(true);

      await restartedReachesCleanEnd('fails');
    },
  );

  it('before the first original is moved leaves the conversation byte for byte as it was, at every access', async () => {
    const world = await openItemWorld({
      root: root('unchanged'),
      step: failAt({ step: 'marker' }),
    });
    const before = await settledSnapshotOf(world.folder);

    for (let call = 0; call < 2; call += 1) {
      expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('upgrade_failed');
      expect(await settledSnapshotOf(world.folder)).toEqual(before);
    }
  });
});

/** What a run that converted could then lose or undo, which the step's check must see. */
const SPOILS: Record<string, (folder: string) => Promise<void>> = {
  'the original of a channel it converted': async (folder) =>
    rm(path.join(folder, 'channels.before-items', 'a1.jsonl')),
  'the original of a command whose position it moved': async (folder) =>
    rm(path.join(folder, 'channels.before-items', 'c4.jsonl')),
  'the item form of a channel it converted': async (folder) =>
    copyFile(
      path.join(folder, 'channels.before-items', 'a2.jsonl'),
      path.join(folder, 'channels', 'a2.jsonl'),
    ),
};

describe('an item model step whose result does not pass its check', () => {
  it.each(Object.entries(SPOILS))(
    'is refused as failed its check when the run loses %s, and the version stays',
    async (_name, spoil) => {
      const [first, second, step] = FORMAT_STEPS;

      if (!first || !second || !step) throw new Error('the chain has no item model step');

      const folder = path.join(root('check'), 'workspace', 'conversations', EVENT_FORM_ID);
      const spoiling: FormatStep = {
        name: step.name,
        from: step.from,
        to: step.to,
        applies: async (files) => (await step.applies?.(files)) === true,
        satisfied: async (files) => (await step.satisfied?.(files)) === true,
        verify: async (files) => step.verify(files),
        run: async (params) => {
          await step.run(params);
          await spoil(folder);
        },
      };
      const world = await openItemWorld({ root: root('check'), steps: [first, second, spoiling] });

      const refusal = await refusalOf(world.runner.makeCurrent(world.id));

      expect(refusal).toMatchObject({ format: 'step_check_failed' });
      expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
    },
  );
});

describe('the version file', () => {
  it('is written only after the replacement is whole, its originals kept and its marker gone', async () => {
    const seen: { files: string[]; version: number | undefined }[] = [];
    const [, , step] = FORMAT_STEPS;
    const { folder } = await openItemWorld({ root: root('after'), seed: false });
    const world = await openItemWorld({
      root: root('after'),
      hook: async (reached) => {
        if (reached.point !== 'before_version' || reached.step !== step?.name) return;

        seen.push({
          files: await filesOf(folder),
          version: await readFormatVersion({ folder }),
        });
      },
    });

    await world.runner.makeCurrent(world.id);

    expect(seen).toHaveLength(1);
    expect(seen[0]?.version).toBeUndefined();
    expect(seen[0]?.files).toContain('channels.before-items/a1.jsonl');
    expect(seen[0]?.files).not.toContain('channels.migrating.json');
    expect(await readFormatVersion({ folder })).toBe(FORMAT_VERSION);
  });
});
