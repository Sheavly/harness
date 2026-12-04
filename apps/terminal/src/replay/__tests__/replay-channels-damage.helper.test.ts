import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeFetch } from '@sheavly/testing/fetch/fake-fetch.fake';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import { editChannelLines, writeConversation } from '../testing/conversation.fake.js';
import { runReplay } from '../testing/replay-run.fake.js';

const temp = useTempFolders();

afterEach(() => vi.unstubAllGlobals());

async function conversation(): Promise<string> {
  const folder = await temp.make('replay');

  await writeConversation({ folder });

  return folder;
}

/** Every file under `folder`, with its text, so a replay that wrote or changed one shows. */
async function snapshotOf(folder: string): Promise<Record<string, string>> {
  const files = await readdir(folder, { recursive: true, withFileTypes: true });
  const entries = await Promise.all(
    files
      .filter((file) => file.isFile())
      .map(async (file) => {
        const where = path.join(file.parentPath, file.name);

        return [path.relative(folder, where), await readFile(where, 'utf8')] as const;
      }),
  );

  return Object.fromEntries(entries);
}

describe('a conversation whose channels are damaged', () => {
  it('draws what is whole and says on warn that a crash cut the last line off', async () => {
    const folder = await conversation();
    const whole = await runReplay({ folder });

    await editChannelLines({ folder, channel: 'a2', tail: '{"channel":"a2","cursor":"s5","at' });

    const { out, warned } = await runReplay({ folder, options: { node: 'a2' } });

    expect(out).toContain('Found a.ts.');
    expect(whole.out).not.toContain('Found a.ts.');
    expect(warned).toBe(
      '✗ channels/a2.jsonl: the last line is cut off (a write a crash interrupted); it was not read\n',
    );
  });

  it('skips a line that is not an entry and goes on, counting it without quoting it', async () => {
    const folder = await conversation();

    await editChannelLines({
      folder,
      channel: 'a1',
      edit: ([first, ...rest]) => [
        first ?? '',
        'not json: secret-token',
        '{"channel":"a1","cursor":"s9"}',
        ...rest,
      ],
    });

    const { out, warned } = await runReplay({ folder });

    expect(out).toContain('Trying.');
    expect(warned).toContain('channels/a1.jsonl: 2 line(s) are not an entry of this channel');
    expect(warned).toContain('line(s) 2, 3');
    expect(warned).not.toContain('secret-token');
  });

  it('does not stop at the first bad line of a long file: it names the first hundred and counts the rest', async () => {
    const folder = await conversation();

    await editChannelLines({
      folder,
      channel: 'a2',
      edit: (lines) => [...lines, ...Array.from({ length: 150 }, () => 'bad')],
    });

    const { warned } = await runReplay({ folder, options: { node: 'a2' } });

    expect(warned).toContain('150 line(s) are not an entry');
    expect(warned).toContain('and 50 more');
  });
});

describe('what replay never does', () => {
  it('makes no network call', async () => {
    const { fetch, requests } = fakeFetch([]);
    const folder = await conversation();

    vi.stubGlobal('fetch', fetch);

    for (const options of [{}, { json: true }, { node: 'a2' }]) {
      await runReplay({ folder, options });
    }

    expect(requests).toHaveLength(0);
  });

  it('writes nothing: the folder is the same after every kind of replay', async () => {
    const folder = await conversation();
    const before = await snapshotOf(folder);

    for (const options of [{}, { json: true }, { node: 'c3' }, { node: 'a1', from: 's2' }]) {
      await runReplay({ folder, options });
    }

    expect(await snapshotOf(folder)).toEqual(before);
  });

  it('does not read the files a migration or a log leaves beside the channels', async () => {
    const folder = await conversation();
    const clean = await runReplay({ folder, options: { json: true } });
    const bait = [
      'channels/a1.jsonl.idx',
      'channels/a1.full',
      'channels/tree.jsonl.replace',
      'channels/notes.txt',
      'channels.importing/a1.jsonl',
      'channels.before-items/a1.jsonl',
      'channels.migrating.json',
      'channels.unreadable.json',
    ];

    for (const name of bait) {
      await mkdir(path.dirname(path.join(folder, name)), { recursive: true });
      await writeFile(path.join(folder, name), 'not json: secret-token\n');
    }

    const { out, warned } = await runReplay({ folder, options: { json: true } });

    expect(warned).toBe('');
    expect(out).toBe(clean.out);
  });

  it('escapes what a stored text holds as the chat does: a terminal never gets its escapes', async () => {
    const folder = await conversation();

    await editChannelLines({
      folder,
      channel: 'a1',
      edit: (lines) =>
        lines.map((line) => line.replace('Looking.', '\\u001b]0;pwned\\u0007Looking.')),
    });

    const { out } = await runReplay({ folder });

    expect(out).toContain('Looking.');
    expect(out).not.toContain('\u001b');
    expect(out).not.toContain('\u0007');
  });
});
