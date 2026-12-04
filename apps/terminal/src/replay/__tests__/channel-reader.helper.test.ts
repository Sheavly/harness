import { describe, expect, it } from 'vitest';
import { agentOpened, agentUpdated } from '@sheavly/client/testing/frames.fake';
import { ReplayReadError } from '../../errors/replay.errors.js';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import { openChannel } from '../channel-reader.helper.js';
import { readFileLines } from '../channel-lines.helper.js';
import { FilePool } from '../file-pool.service.js';
import {
  conversationChannels,
  editChannelLines,
  writeChannelFile,
} from '../testing/conversation.fake.js';
import { fixtureFolder, insertAfterOpening, readAll } from '../testing/read-channel.fake.js';

const temp = useTempFolders();

const folderWithFixture = () => fixtureFolder(temp);

describe('openChannel', () => {
  it('reads every line of every channel of the fixture as an entry of its channel, with no damage', async () => {
    const folder = await folderWithFixture();

    for (const [channel, lines] of Object.entries(conversationChannels())) {
      const { entries, damage } = await readAll({ folder, channel });

      expect(entries).toHaveLength(lines.length);
      expect(entries.every((entry) => entry.channel === channel)).toBe(true);
      expect(damage).toEqual({
        truncatedLastLine: false,
        invalidLines: [],
        invalidLineCount: 0,
        outOfOrder: 0,
      });
    }
  });

  it('reads nothing until the first entry is asked for', async () => {
    const open = openChannel({
      channel: { channel: 'a1', file: '/does/not/exist.jsonl' },
      pool: new FilePool(),
    });

    expect(open.damage.invalidLineCount).toBe(0);
    await expect(open.entries.next()).rejects.toThrow(ReplayReadError);
    await expect(
      openChannel({
        channel: { channel: 'a1', file: '/does/not/exist.jsonl' },
        pool: new FilePool(),
      }).entries.next(),
    ).rejects.toThrow('Could not read channels/a1.jsonl: ENOENT');
  });

  it('does not read a last line that a crash cut off, and says so', async () => {
    const folder = await folderWithFixture();

    await editChannelLines({ folder, channel: 'a1', tail: '{"channel":"a1","cursor":"s20","at":' });

    const { entries, damage } = await readAll({ folder, channel: 'a1' });

    expect(entries).toHaveLength(conversationChannels().a1?.length ?? 0);
    expect(damage.truncatedLastLine).toBe(true);
  });

  it('does not take a whole last line with no newline for an entry: the store reads it the same way', async () => {
    const folder = await folderWithFixture();
    const whole = JSON.stringify(agentUpdated({ name: 'a2', n: 9 }));

    await editChannelLines({ folder, channel: 'a2', tail: whole });

    expect((await readAll({ folder, channel: 'a2' })).damage.truncatedLastLine).toBe(true);
  });

  it('skips and counts a line that is not an entry, goes on, and never keeps its text', async () => {
    const folder = await folderWithFixture();
    const other = JSON.stringify(agentOpened('a2'));

    await insertAfterOpening({
      folder,
      channel: 'a1',
      lines: ['not json: secret-token', '', '{"channel":"a1"}', other],
    });

    const { entries, damage } = await readAll({ folder, channel: 'a1' });

    expect(entries).toHaveLength(conversationChannels().a1?.length ?? 0);
    expect(damage.invalidLines).toEqual([2, 4, 5]);
    expect(damage.invalidLineCount).toBe(3);
    expect(JSON.stringify(damage)).not.toContain('secret-token');
  });

  it('keeps the numbers of the first hundred invalid lines and counts them all', async () => {
    const folder = await folderWithFixture();

    await editChannelLines({
      folder,
      channel: 'a1',
      edit: (lines) => [...lines, ...Array.from({ length: 130 }, () => 'bad')],
    });

    const { damage } = await readAll({ folder, channel: 'a1' });

    expect(damage.invalidLineCount).toBe(130);
    expect(damage.invalidLines).toHaveLength(100);
  });
});

describe('readFileLines', () => {
  it('reads a file in chunks without cutting a line or a character that a chunk splits', async () => {
    const folder = await temp.make('replay');
    const long = 'é€😀'.repeat(40_000);

    await writeChannelFile({ folder, channel: 'a1', entries: [{ text: long }, { text: 'x' }] });

    const lines = [];

    for await (const line of readFileLines({
      file: `${folder}/channels/a1.jsonl`,
      pool: new FilePool(),
    })) {
      lines.push(line);
    }

    expect(lines.map(({ number, terminated }) => [number, terminated])).toEqual([
      [1, true],
      [2, true],
    ]);
    expect(lines[0]?.text).toBe(JSON.stringify({ text: long }));
  });
});
