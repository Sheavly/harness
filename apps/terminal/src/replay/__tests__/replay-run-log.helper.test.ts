import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ReplayOptionError } from '../../errors/replay.errors.js';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import { RUN_FILES } from '../../workbook/workbook.constants.js';
import { conversationChannels } from '../testing/conversation.fake.js';
import { liveText } from '../testing/live-attach.fake.js';
import { runReplay } from '../testing/replay-run.fake.js';
import { runLogEntries, writeRunLog } from '../testing/run-log.fake.js';
import { RUN_LOG_FILE } from '../replay.constants.js';

const temp = useTempFolders();
const cursorLine = z.object({ cursor: z.string() });
const summaryOf = z.object({
  source: z.string(),
  index: z.string(),
  run: z.string(),
  channels: z.array(z.object({ channel: z.string() })),
  gaps: z.array(z.unknown()),
});

/** A workbook run's folder: the log of its channels, and nothing of a conversation's own. */
async function runFolder(): Promise<{ folder: string; file: string }> {
  const folder = await temp.make('run');

  return { folder, file: await writeRunLog({ folder }) };
}

describe('replaying a workbook run from its log of channels', () => {
  it('is the file the workbook names', () => {
    expect(RUN_LOG_FILE).toBe(RUN_FILES.channels);
  });

  it('draws the multi-node run exactly as the chat draws its own history', async () => {
    const { folder } = await runFolder();
    const replayed = await runReplay({ folder });
    const live = await liveText({ channels: conversationChannels() });
    const drawn = ['Looking.', 'Helper', 'permission denied', 'model fell over', 'Trying.'];

    expect([replayed.out, replayed.warned]).toEqual([live, '']);
    expect(drawn.filter((text) => !replayed.out.includes(text))).toEqual([]);
  });

  it('draws what the chat shows: not a sub-agent’s own words, unless --node names it', async () => {
    const { folder } = await runFolder();
    const chat = await runReplay({ folder });
    const helper = await runReplay({ folder, options: { node: 'a2' } });
    const said = (text: string) => [chat.out.includes(text), helper.out.includes(text)];

    expect(said('Found a.ts.')).toEqual([false, true]);
    expect(said('Looking.')).toEqual([true, false]);
  });

  it('writes with --json each entry as the log holds it, in the order they arrived', async () => {
    const { folder, file } = await runFolder();
    const { out } = await runReplay({ folder, options: { json: true } });
    const held = (await readFile(file, 'utf8')).split('\n').filter(Boolean);

    // Each line is the entry, whatever order the schema writes its fields in.
    const entries = (lines: string[]) => lines.map((line): unknown => JSON.parse(line));

    expect(entries(out.split('\n').filter(Boolean))).toEqual(entries(held));
    expect(held).toHaveLength(runLogEntries().length);
  });

  it('starts a node’s channel at a cursor with --from, and refuses a cursor that does not fit it', async () => {
    const { folder } = await runFolder();
    const { out } = await runReplay({ folder, options: { node: 'a1', from: 's5', json: true } });
    const cursors = out
      .split('\n')
      .filter(Boolean)
      .map((line) => Number(cursorLine.parse(JSON.parse(line)).cursor.slice(1)));

    expect(Math.min(...cursors)).toBe(5);
    await expect(runReplay({ folder, options: { node: 'a1', from: 'b5' } })).rejects.toBeInstanceOf(
      ReplayOptionError,
    );
  });

  it('refuses a node the run does not have, listing the ones it has', async () => {
    const { folder } = await runFolder();

    await expect(runReplay({ folder, options: { node: 'zz' } })).rejects.toThrow(/a1, a2/);
    await expect(runReplay({ folder, options: { session: 'x' } })).rejects.toBeInstanceOf(
      ReplayOptionError,
    );
  });

  it('summarizes the run as a conversation stored as channels is: its channels, nodes and how it ended', async () => {
    const { folder } = await runFolder();
    const { out } = await runReplay({ folder, options: { summary: true, json: true } });
    const summary = summaryOf.parse(JSON.parse(out));
    const names = summary.channels.map(({ channel }) => channel);

    expect(summary).toMatchObject({ source: 'channels', index: 'missing', run: 'ended' });
    expect(names).toEqual(expect.arrayContaining(['tree', 'a1', 'a2', 'c3']));
    expect(names).not.toContain('usage');
    expect(summary.gaps).toEqual([]);
  });

  it('skips a line that is not an entry and says so, naming the file and never its text', async () => {
    const { folder, file } = await runFolder();

    await appendFile(file, 'this is not json\n{"channel":"a1","cursor":"s9"}\n');

    const { out, warned } = await runReplay({ folder });

    expect(out).toBe(await liveText({ channels: conversationChannels() }));
    expect(warned).toContain('channels.jsonl');
    expect(warned).toContain('2 line(s) are not an entry');
    expect(warned).not.toContain('this is not json');
  });

  it.each([
    ['a terminal sequence', 'a1\u001b]0;pwned\u0007\u001b[2J'],
    ['__proto__', '__proto__'],
    ['a name of 10 KB', 'a'.repeat(10_240)],
    ['a path', '../../etc/passwd'],
    ['a line break', 'a1\nc9'],
  ])(
    'counts a line whose channel is %s as not an entry, and shows neither it nor the name',
    async (_what, channel) => {
      const { folder, file } = await runFolder();
      const [entry] = runLogEntries();

      await appendFile(file, `${JSON.stringify({ ...entry, channel })}\n`);

      const replayed = await runReplay({ folder });
      const summary = await runReplay({ folder, options: { summary: true, json: true } });

      expect(replayed.out).toBe(await liveText({ channels: conversationChannels() }));
      expect(replayed.warned).toContain('1 line(s) are not an entry');
      expect(summaryOf.parse(JSON.parse(summary.out)).channels.map((one) => one.channel)).toEqual(
        expect.not.arrayContaining([channel]),
      );

      for (const text of [replayed.out, replayed.warned, summary.out, summary.warned]) {
        expect(text).not.toContain('\u001b');
        expect(text).not.toContain('__proto__');
        expect(text).not.toContain('passwd');
        expect(text).not.toContain('a'.repeat(200));
      }

      expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
    },
  );

  it('takes a node named like an inherited property for the node it is, and pollutes nothing', async () => {
    const { folder, file } = await runFolder();
    const item = runLogEntries().find((entry) => 'type' in entry && entry.type === 'item');
    const lines = ['constructor', 'tostring', 'valueof'].map(
      (channel) => `${JSON.stringify({ ...item, channel })}\n`,
    );

    await appendFile(file, lines.join(''));

    const { out, warned } = await runReplay({ folder, options: { summary: true, json: true } });
    const names = summaryOf.parse(JSON.parse(out)).channels.map(({ channel }) => channel);

    expect(warned).toBe('');
    expect(names).toEqual(expect.arrayContaining(['constructor', 'tostring', 'valueof']));
    expect(Object.hasOwn(Object.prototype, 'tostring')).toBe(false);
  });

  it('does not read the last line of a run that was cut off, and says so', async () => {
    const { folder, file } = await runFolder();

    await appendFile(file, '{"channel":"a1","cur');

    const { out, warned } = await runReplay({ folder });

    expect(out).toBe(await liveText({ channels: conversationChannels() }));
    expect(warned).toContain('channels.jsonl: the last line is cut off');
  });

  it('reads the log, not the old stream, of a folder that has both, with no deprecation line', async () => {
    const { folder } = await runFolder();

    await writeFile(`${folder}/sessions.sse`, 'event: entry\nid: 0\ndata: {"seq":0}\n\n');

    const { out, warned } = await runReplay({ folder });

    expect(out).toBe(await liveText({ channels: conversationChannels() }));
    expect(warned).toBe('');
  });

  it('says there was nothing to replay for a log with no entry', async () => {
    const folder = await temp.make('run');

    await writeFile(`${folder}/channels.jsonl`, '');

    expect((await runReplay({ folder })).out).toBe('No entries to replay.\n');
  });
});
