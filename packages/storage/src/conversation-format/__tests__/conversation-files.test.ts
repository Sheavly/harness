import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { second } from '@sheavly/testing/store/channel-entries.fake';
import { logOf, newChannel } from '@sheavly/testing/store/channel-set-contract.fake';
import { indexOf } from '@sheavly/testing/store/store-contract.fake';
import { filesOf, snapshotOf } from '../../testing/channel-migration.fake.js';
import { notesFile } from '../../testing/format-steps.fake.js';
import { openFormatWorld } from '../../testing/format-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { conversationFilesOf } from '../conversation-files.helper.js';

const temp = useTempFolder('conversation-files-');
const NOTES = notesFile();

async function filesWorld() {
  const world = await openFormatWorld({ root: temp.path(), steps: [] });

  return {
    world,
    files: conversationFilesOf({ id: world.id, folder: world.folder, store: world.store }),
  };
}

async function collect(lines: AsyncIterable<unknown>): Promise<unknown[]> {
  const all: unknown[] = [];

  for await (const line of lines) all.push(line);

  return all;
}

describe('the files of one conversation', () => {
  it('says whether a file is there, and reads a file that is not there as no lines', async () => {
    const { files } = await filesWorld();

    expect(await files.exists(NOTES)).toBe(true);
    expect(await files.exists('missing.jsonl')).toBe(false);
    expect(await collect(files.readJsonLines('missing.jsonl'))).toEqual([]);
  });

  it('reads the lines of a file as parsed JSON, in order', async () => {
    const { files } = await filesWorld();

    expect(await collect(files.readJsonLines(NOTES))).toEqual([
      { text: 'one' },
      { text: 'two' },
      { text: 'three' },
    ]);
  });

  it('names the file and never the line when a line is not JSON', async () => {
    const { world, files } = await filesWorld();

    await writeFile(path.join(world.folder, 'bad.jsonl'), '{"text":"secret"}\nnot json secret\n');

    const failure = await collect(files.readJsonLines('bad.jsonl')).catch(
      (caughtError: unknown) => caughtError,
    );

    expect(failure).toMatchObject({ name: 'StoreError', reason: 'failed', damaged: true });
    expect(failure).toHaveProperty('message', expect.not.stringContaining('secret'));
  });

  it('replaces a file whole with the lines given, leaving no temporary file', async () => {
    const { world, files } = await filesWorld();

    await files.replaceJsonLines({
      name: NOTES,
      values: (async function* () {
        yield { text: 'new', n: 1 };
        yield { text: 'newer', n: 2 };
      })(),
    });

    expect(await readFile(path.join(world.folder, NOTES), 'utf8')).toBe(
      '{"text":"new","n":1}\n{"text":"newer","n":2}\n',
    );
    expect(await filesOf(world.folder)).toEqual(['index.json', NOTES].toSorted());
  });

  it('keeps the old file when the new lines fail half way, and removes what it wrote', async () => {
    const { world, files } = await filesWorld();
    const before = await readFile(path.join(world.folder, NOTES), 'utf8');

    await expect(
      files.replaceJsonLines({
        name: NOTES,
        values: (async function* () {
          yield { text: 'new' };
          await Promise.resolve();
          throw new Error('source failed');
        })(),
      }),
    ).rejects.toMatchObject({ name: 'StoreError' });

    expect(await readFile(path.join(world.folder, NOTES), 'utf8')).toBe(before);
    expect(await filesOf(world.folder)).toEqual(['index.json', NOTES].toSorted());
  });

  it('reads a file one folder down, as an agent history is kept', async () => {
    const { world, files } = await filesWorld();

    await mkdir(path.join(world.folder, 'agents'));
    await writeFile(path.join(world.folder, 'agents', 'a1.history.jsonl'), '{"seq":0}\n');

    expect(await collect(files.readJsonLines('agents/a1.history.jsonl'))).toEqual([{ seq: 0 }]);
  });
});

describe('a name a step may not use', () => {
  it.each([
    ['a parent folder', '../index.json'],
    ['a name that climbs from a folder', 'agents/../../x'],
    ['an absolute path', '/etc/passwd'],
    ['a name with a backslash', 'a\\b'],
    ['a name in capitals', 'NOTES.jsonl'],
    ['a name that starts with a dot', '.hidden'],
    ['an empty name', ''],
    ['more than one folder down', 'a/b/c.jsonl'],
    ['dots that climb', '..'],
  ])('is refused before anything is read or written: %s', async (_name, name) => {
    const { files } = await filesWorld();
    const before = await snapshotOf(temp.path());

    await expect(files.exists(name)).rejects.toMatchObject({ name: 'StoreError' });
    await expect(collect(files.readJsonLines(name))).rejects.toMatchObject({ name: 'StoreError' });
    await expect(
      files.replaceJsonLines({ name, values: ReadableStream.from([{ text: 'x' }]) }),
    ).rejects.toMatchObject({ name: 'StoreError' });
    expect(await snapshotOf(temp.path())).toEqual(before);
  });
});

describe('the channels of one conversation', () => {
  it('are made and added for this conversation only, and say when there was nothing to do', async () => {
    const { world, files } = await filesWorld();

    await world.store.writeIndex(indexOf(second, 2));

    const channel = (name: string, count: number) =>
      newChannel({ channel: name, entries: logOf({ channel: name, count }) });

    expect(await files.channels()).toEqual([]);
    expect(await files.createChannels([channel('main', 2)])).toEqual({ created: true });

    const added = [await files.addChannel(channel('tree', 1))];

    added.push(await files.addChannel(channel('tree', 1)));

    expect(added).toEqual([{ created: true }, { created: false }]);
    expect((await files.channels()).toSorted()).toEqual(['main', 'tree']);
    expect(await world.store.channels(second)).toEqual([]);
  });

  it('give the migration of this conversation', async () => {
    const { world, files } = await filesWorld();

    expect(await files.migrateChannels().unfinished()).toBe(false);
    expect(await world.store.migrateChannels(world.id).pending()).toEqual([]);
  });
});
