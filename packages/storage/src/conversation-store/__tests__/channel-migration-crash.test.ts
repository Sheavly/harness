import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { entryOf } from '@sheavly/testing/store/channel-entries.fake';
import { collectEntries, oldLog } from '@sheavly/testing/store/channel-migration-contract.fake';
import {
  dieAt,
  failAt,
  filesOf,
  openConversation,
  recomputed,
  seedChannels,
  sideLog,
  snapshotOf,
} from '../../testing/channel-migration.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import type { MigrationStep } from '../channel-migration.types.js';

const temp = useTempFolder('channel-migration-crash-');
const folder = () => path.join(temp.path(), 'conversation');

const MAIN = 'channels/main.jsonl';
const SIDE = 'channels/t1.jsonl';
const MAIN_NEW = 'channels/main.replace';
const SIDE_NEW = 'channels/t1.replace';
const MARKER = 'channels.migrating.json';
const MAIN_KEPT = 'channels.before-items/main.jsonl';
const SIDE_KEPT = 'channels.before-items/t1.jsonl';

/** The state a conversation ends in when nothing goes wrong: the one every redo must reach. */
async function cleanState() {
  const channels = openConversation({ folder: path.join(temp.path(), 'clean') });

  await seedChannels(channels);
  await channels.migrations().replace({ channels: await recomputed(channels) });

  return snapshotOf(path.join(temp.path(), 'clean'));
}

/** Redoes the replacement on a restarted process, and expects it to end where a clean run does. */
async function redoToCleanState(restarted: ReturnType<typeof openConversation>) {
  await restarted.migrations().replace({ channels: await recomputed(restarted) });

  expect(await snapshotOf(folder())).toEqual(await cleanState());
  expect(await restarted.migrations().unfinished()).toBe(false);
}

type Point = {
  at: { step: MigrationStep; channel?: string };
  /** The files on disk when the process died there. */
  files: string[];
  /** Whether a replacement is found unfinished, and the originals it holds. */
  unfinished: boolean;
};

/** Every step a process can die at, and what it leaves. A kept original is the kept file, else the live one. */
const CRASH_POINTS: Record<string, Point> = {
  'writing the second new log': {
    at: { step: 'write_temp', channel: 't1' },
    files: [MAIN, SIDE, MAIN_NEW],
    unfinished: false,
  },
  'before the marker': {
    at: { step: 'marker' },
    files: [MAIN, SIDE, MAIN_NEW, SIDE_NEW],
    unfinished: false,
  },
  'before the first original is moved': {
    at: { step: 'move_original', channel: 'main' },
    files: [MAIN, SIDE, MAIN_NEW, SIDE_NEW, MARKER],
    unfinished: true,
  },
  'after the first original is moved': {
    at: { step: 'rename_temp', channel: 'main' },
    files: [SIDE, MAIN_NEW, SIDE_NEW, MARKER, MAIN_KEPT],
    unfinished: true,
  },
  'after the first log is in place': {
    at: { step: 'move_original', channel: 't1' },
    files: [MAIN, SIDE, SIDE_NEW, MARKER, MAIN_KEPT],
    unfinished: true,
  },
  'after the second original is moved': {
    at: { step: 'rename_temp', channel: 't1' },
    files: [MAIN, SIDE_NEW, MARKER, MAIN_KEPT, SIDE_KEPT],
    unfinished: true,
  },
  'after every log is in place': {
    at: { step: 'remove_index', channel: 'main' },
    files: [MAIN, SIDE, MARKER, MAIN_KEPT, SIDE_KEPT],
    unfinished: true,
  },
  'before the marker is removed': {
    at: { step: 'remove_marker' },
    files: [MAIN, SIDE, MARKER, MAIN_KEPT, SIDE_KEPT],
    unfinished: true,
  },
};

describe('a replacement of channels that is cut short', () => {
  it.each(Object.entries(CRASH_POINTS))(
    'is redone to the same end after a process dies %s',
    async (_name, point) => {
      const dying = openConversation({ folder: folder() });

      await seedChannels(dying);

      const death = dieAt(point.at);

      void dying.migrations({ step: death.step }).replace({ channels: await recomputed(dying) });
      await death.reached;

      expect(await filesOf(folder())).toEqual(point.files.toSorted());

      const restarted = openConversation({ folder: folder() });
      const migrations = restarted.migrations();

      expect(await migrations.unfinished()).toBe(point.unfinished);
      expect((await migrations.originals()).toSorted()).toEqual(
        point.unfinished ? ['main', 't1'] : [],
      );

      // The original is the log that was there before: in every state a replacement can be cut at.
      if (point.unfinished) {
        expect(await collectEntries(migrations.readOriginal('main'))).toEqual(oldLog());
        expect(await collectEntries(migrations.readOriginal('t1'))).toEqual(sideLog());
      }

      await redoToCleanState(restarted);

      // The channel goes on from the new log's end, in a process that has loaded nothing.
      const next = openConversation({ folder: folder() });

      await next.logOf('main').append(entryOf({ type: 'updated', cursor: 's2' }));
    },
  );

  it('is redone for the channels it began with, and no others', async () => {
    const dying = openConversation({ folder: folder() });

    await seedChannels(dying);

    const death = dieAt({ step: 'rename_temp', channel: 'main' });

    void dying.migrations({ step: death.step }).replace({ channels: await recomputed(dying) });
    await death.reached;

    const before = await snapshotOf(folder());
    const restarted = openConversation({ folder: folder() });
    const [main] = await recomputed(restarted);

    await expect(
      restarted.migrations().replace({ channels: main ? [main] : [] }),
    ).rejects.toMatchObject({ name: 'StoreError', reason: 'failed' });
    expect(await snapshotOf(folder())).toEqual(before);
  });
});

describe('a second replacement cut short, after an earlier one finished', () => {
  it('is redone for the channels of its marker alone, and leaves the channel an earlier run kept as it is', async () => {
    const dying = openConversation({ folder: folder() });

    await seedChannels(dying);

    // A finishes (its original is kept); B's run is then cut short: marker {t1}, A is not in it.
    const [first] = await recomputed(dying);

    await dying.migrations().replace({ channels: first ? [first] : [] });

    const kept = await readFile(path.join(folder(), MAIN));
    const second = (await recomputed(dying)).find((each) => each.channel === 't1');
    const death = dieAt({ step: 'rename_temp', channel: 't1' });

    void dying.migrations({ step: death.step }).replace({ channels: second ? [second] : [] });
    await death.reached;

    const restarted = openConversation({ folder: folder() });
    const migrations = restarted.migrations();

    expect(await migrations.pending()).toEqual(['t1']);
    expect((await migrations.originals()).toSorted()).toEqual(['main', 't1']);

    // The redo is for exactly the marker's channels: the same set, not the originals kept.
    await migrations.replace({ channels: await recomputed(restarted) });

    expect(await migrations.unfinished()).toBe(false);
    expect(await migrations.pending()).toEqual([]);
    expect(await readFile(path.join(folder(), MAIN))).toEqual(kept);
    expect((await filesOf(folder())).toSorted()).toEqual(
      [MAIN, SIDE, MAIN_KEPT, SIDE_KEPT].toSorted(),
    );
  });
});

describe('a marker that cannot be used', () => {
  const markerFile = () => path.join(folder(), MARKER);

  it('is removed when it is empty and no original was moved, and the next run goes on', async () => {
    const channels = openConversation({ folder: folder() });

    await seedChannels(channels);
    // A process stopped between creating the marker and writing it.
    await writeFile(markerFile(), '');

    expect(await channels.migrations().unfinished()).toBe(false);
    expect(await filesOf(folder())).not.toContain(MARKER);

    await channels.migrations().replace({ channels: await recomputed(channels) });
    expect(await snapshotOf(folder())).toEqual(await cleanState());
  });

  it('is still an error when it is not valid and an original is kept', async () => {
    const channels = openConversation({ folder: folder() });

    await seedChannels(channels);
    await mkdir(path.join(folder(), 'channels.before-items'));
    await writeFile(path.join(folder(), MAIN_KEPT), '');
    await writeFile(markerFile(), '{not json');

    await expect(channels.migrations().unfinished()).rejects.toMatchObject({
      name: 'StoreError',
    });
    expect(await readFile(markerFile(), 'utf8')).toBe('{not json');
  });
});

describe('a replacement that fails', () => {
  it.each<[string, Point['at']]>([
    ['writing the second new log', { step: 'write_temp', channel: 't1' }],
    ['making the marker', { step: 'marker' }],
    ['moving the first original', { step: 'move_original', channel: 'main' }],
  ])(
    'before the first original is moved, leaves the conversation as it was: %s',
    async (_name, at) => {
      const channels = openConversation({ folder: folder() });

      await seedChannels(channels);

      const before = await snapshotOf(folder());

      await expect(
        channels.migrations({ step: failAt(at) }).replace({ channels: await recomputed(channels) }),
      ).rejects.toMatchObject({ name: 'StoreError', reason: 'failed' });

      expect(await snapshotOf(folder())).toEqual(before);
      expect(await channels.migrations().unfinished()).toBe(false);

      // And can be run again, to the same end as ever.
      await channels.migrations().replace({ channels: await recomputed(channels) });
      expect(await snapshotOf(folder())).toEqual(await cleanState());
    },
  );

  it.each<[string, Point['at']]>([
    ['renaming the first new log', { step: 'rename_temp', channel: 'main' }],
    ['moving the second original', { step: 'move_original', channel: 't1' }],
    ['renaming the second new log', { step: 'rename_temp', channel: 't1' }],
    ['removing the first index', { step: 'remove_index', channel: 'main' }],
    ['removing the second index', { step: 'remove_index', channel: 't1' }],
    ['removing the marker', { step: 'remove_marker' }],
  ])('after it, leaves the marker, and the redo finishes it: %s', async (_name, at) => {
    const channels = openConversation({ folder: folder() });

    await seedChannels(channels);

    await expect(
      channels.migrations({ step: failAt(at) }).replace({ channels: await recomputed(channels) }),
    ).rejects.toMatchObject({ name: 'StoreError', reason: 'failed' });

    const restarted = openConversation({ folder: folder() });

    expect(await restarted.migrations().unfinished()).toBe(true);
    expect(await filesOf(folder())).toContain(MARKER);

    await redoToCleanState(restarted);
  });
});
