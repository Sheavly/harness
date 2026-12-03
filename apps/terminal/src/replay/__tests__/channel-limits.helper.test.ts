import { writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { agentUpdated, stamped } from '@sheavly/client/testing/frames.fake';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import { LineSplitter } from '../line-splitter.service.js';
import { MAX_CHANNEL_LINE_CHARS } from '../replay.constants.js';
import {
  conversationChannels,
  editChannelLines,
  writeChannelFile,
} from '../testing/conversation.fake.js';
import { fixtureFolder, insertAfterOpening, readAll } from '../testing/read-channel.fake.js';

const temp = useTempFolders();

const folderWithFixture = () => fixtureFolder(temp);

describe('a line longer than a channel line can be', () => {
  it('is skipped and counted with its number, never quoted, and the lines after it are read', async () => {
    const folder = await folderWithFixture();

    await insertAfterOpening({
      folder,
      channel: 'a1',
      lines: [`secret-${'x'.repeat(MAX_CHANNEL_LINE_CHARS)}`],
    });

    const { entries, damage } = await readAll({ folder, channel: 'a1' });
    const written = conversationChannels().a1 ?? [];

    // Every line of the channel was read but the long one: the last entry is there.
    expect(entries.at(-1)?.cursor).toBe(`s${String(written.length - 1)}`);
    expect(damage).toMatchObject({ invalidLines: [2], invalidLineCount: 1 });
    expect(JSON.stringify(damage)).not.toContain('secret');
  });

  it('is a cut-off last line when no newline ends it, not an invalid one', async () => {
    const folder = await folderWithFixture();

    await editChannelLines({ folder, channel: 'a1', tail: 'x'.repeat(MAX_CHANNEL_LINE_CHARS + 5) });

    const { damage } = await readAll({ folder, channel: 'a1' });

    expect(damage.truncatedLastLine).toBe(true);
    expect(damage.invalidLineCount).toBe(0);
  });

  it('is read in time that follows its length: 20 MB on one line, then a good line', async () => {
    const folder = await folderWithFixture();
    const [first] = conversationChannels().a1 ?? [];
    const file = `${folder}/channels/a1.jsonl`;
    const started = performance.now();

    await writeFile(file, `${'x'.repeat(20 * 1024 * 1024)}\n${JSON.stringify(first)}\n`);

    const { entries, damage } = await readAll({ folder, channel: 'a1' });

    // Looking for the newline again from the start of what was held, at each chunk, takes minutes
    // here; a generous bound keeps a loaded machine from failing it.
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(entries).toHaveLength(1);
    expect(damage.invalidLines).toEqual([1]);
  });
});

describe('LineSplitter', () => {
  it('cuts pieces into lines, holding a line over the cap as none and the rest as the next', () => {
    const splitter = new LineSplitter(5);
    const lines = [
      ...splitter.push('abc\nde'),
      ...splitter.push('f\ntoolong'),
      ...splitter.push('line\nok'),
    ];

    expect(lines).toEqual([
      { number: 1, text: 'abc', terminated: true, tooLong: false },
      { number: 2, text: 'def', terminated: true, tooLong: false },
      { number: 3, text: '', terminated: true, tooLong: true },
    ]);
    expect(splitter.finish()).toEqual({ number: 4, text: 'ok', terminated: false, tooLong: false });
  });

  it('counts a line of exactly the cap as a line', () => {
    const splitter = new LineSplitter(5);

    expect([...splitter.push('12345\n')]).toEqual([
      { number: 1, text: '12345', terminated: true, tooLong: false },
    ]);
  });
});

describe('a channel that is not in order within itself', () => {
  const entry = (params: { n: number; order?: number; at: number }) =>
    stamped({ entry: agentUpdated({ name: 'a3', n: params.n }), ...params });

  it('counts an entry that compares before the one before it, and still gives it where it is', async () => {
    const folder = await temp.make('replay');

    await writeChannelFile({
      folder,
      channel: 'a3',
      // An entry with no stamp is older than any stamped one: after a stamped one it is out of order.
      entries: [
        entry({ n: 1, order: 5, at: 5 }),
        entry({ n: 2, at: 1 }),
        entry({ n: 3, order: 6, at: 6 }),
        entry({ n: 4, order: 2, at: 7 }),
      ],
    });

    const { entries, damage } = await readAll({ folder, channel: 'a3' });

    expect(entries.map(({ cursor }) => cursor)).toEqual(['s1', 's2', 's3', 's4']);
    expect(damage.outOfOrder).toBe(2);
  });

  it('counts nothing for a channel in order', async () => {
    const folder = await temp.make('replay');

    await writeChannelFile({
      folder,
      channel: 'a3',
      entries: [
        entry({ n: 1, order: 1, at: 1 }),
        entry({ n: 2, order: 2, at: 2 }),
        entry({ n: 3, order: 2, at: 2 }),
      ],
    });

    expect((await readAll({ folder, channel: 'a3' })).damage.outOfOrder).toBe(0);
  });
});
