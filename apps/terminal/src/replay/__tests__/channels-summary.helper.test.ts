import { rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ReplayOptionError } from '../../errors/replay.errors.js';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import {
  conversationChannels,
  editChannelLines,
  writeConversation,
} from '../testing/conversation.fake.js';
import { runReplay } from '../testing/replay-run.fake.js';
import { unstampSecondEntry } from '../testing/unstamp.fake.js';

const temp = useTempFolders();

async function conversation(params: { open?: boolean; title?: string } = {}): Promise<string> {
  const folder = await temp.make('replay');

  await writeConversation({ folder, ...params });

  return folder;
}

/** The summary as JSON: what a script reads. */
async function summaryOf(params: { folder: string }): Promise<Record<string, unknown>> {
  const { out } = await runReplay({
    folder: params.folder,
    options: { summary: true, json: true },
  });
  const summary: unknown = JSON.parse(out);

  if (typeof summary !== 'object' || summary === null) throw new Error('not an object');

  return { ...summary };
}

describe('--summary of a conversation stored as channels', () => {
  it('says the title of index.json, the nodes and tasks, the entries per type and channel, and the usage', async () => {
    const folder = await conversation();
    const { out } = await runReplay({ folder, options: { summary: true } });

    expect(out).toContain('Renamed by hand');
    expect(out).toContain('a1  agent  idle · failed  a1');
    expect(out).toContain('a2  agent (of a1)  completed · completed  Helper');
    expect(out).toContain('c3  completed · exit 0  make');
    expect(out).toMatch(/\n {2}a1 +14 entries · s0–s13\n/);
    expect(out).toMatch(/\n {2}c3 +2 entries · b0–b12 · closed\n/);
    expect(out).toContain('3 model calls · 300 input and 30 output tokens');
    expect(out).toContain("the main agent's newest run ended failed");
    expect(out).toContain('Findings:\n  none');
  });

  it('prints the same as JSON with --json: the old keys that still fit, and the shape of the new ones', async () => {
    const summary = await summaryOf({ folder: await conversation() });
    const channels = conversationChannels();
    const total = Object.values(channels).flat().length;

    expect(summary).toMatchObject({
      source: 'channels',
      title: 'Renamed by hand',
      index: 'read',
      entries: total,
      gaps: [],
      truncatedLastLine: [],
      invalidLines: [],
      run: 'ended',
      outcome: 'failed',
      usage: { calls: 3 },
    });
    expect(summary.kinds).toMatchObject({ item: 9, run_started: 3, closed: 2, node_usage: 3 });
    expect(summary.nodes).toEqual([
      { id: 'a1', kind: 'agent', state: 'idle', title: 'a1', lastOutcome: 'failed' },
      {
        id: 'a2',
        kind: 'agent',
        parent: 'a1',
        state: 'completed',
        title: 'Helper',
        lastOutcome: 'completed',
      },
      { id: 'c3', kind: 'command', parent: 'a1', state: 'completed', title: 'c3' },
      { id: 'x1', kind: 'someone.sync', parent: 'a1', state: 'completed', title: 'Syncing' },
    ]);
    expect(summary.tasks).toEqual([
      { id: 'c3', command: 'make', status: 'completed', exitCode: 0 },
    ]);
    expect(summary.channels).toHaveLength(5);
  });

  it('takes the title from index.json, not from the channels: a rename shows', async () => {
    const folder = await conversation({ title: 'Before' });

    await writeFile(path.join(folder, 'index.json'), '{"title":"After the rename"}');

    const summary = await summaryOf({ folder });

    expect(summary.title).toBe('After the rename');
    expect(JSON.stringify(summary.nodes)).not.toContain('After the rename');
  });

  it('says so when index.json is missing or holds no title, instead of showing a stale one', async () => {
    const folder = await conversation();

    await writeFile(path.join(folder, 'index.json'), '{"id":"x"}');

    expect(await summaryOf({ folder })).toMatchObject({ index: 'unreadable' });
    expect((await runReplay({ folder, options: { summary: true } })).out).toContain(
      '✗ index.json holds no conversation title',
    );

    await rm(path.join(folder, 'index.json'));

    expect(await summaryOf({ folder })).toMatchObject({ index: 'missing' });
  });

  it('does not read an index.json that is a link or over 1 MiB, and says so instead of throwing', async () => {
    const folder = await conversation();
    const index = path.join(folder, 'index.json');

    await rm(index);
    await writeFile(path.join(folder, 'elsewhere.json'), '{"title":"Not mine"}');
    await symlink('elsewhere.json', index);

    const linked = await summaryOf({ folder });

    expect(linked).toMatchObject({ index: 'unreadable' });
    expect(linked.title).toBeUndefined();

    await rm(index);
    await writeFile(index, JSON.stringify({ title: 'x'.repeat(1024 * 1024) }));

    const big = await summaryOf({ folder });

    expect(big).toMatchObject({ index: 'too large' });
    expect(big.title).toBeUndefined();
    expect((await runReplay({ folder, options: { summary: true } })).out).toContain(
      '✗ index.json is larger than replay reads',
    );
  });

  it('counts, per channel, the entries that came before the one before them, and says so in the findings', async () => {
    const folder = await conversation();
    const { out: before } = await runReplay({ folder, options: { summary: true } });

    // `a1`'s second entry loses its stamp: older than any stamped one, it follows a stamped entry.
    await unstampSecondEntry({ folder, channel: 'a1' });

    const summary = await summaryOf({ folder });
    const { out } = await runReplay({ folder, options: { summary: true } });

    expect(summary.channels).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ channel: 'a1', outOfOrder: 1 }),
        expect.objectContaining({ channel: 'a2', outOfOrder: 0 }),
      ]),
    );
    expect(before).toContain('Findings:\n  none');
    expect(out).toContain(
      '✗ channels/a1.jsonl: 1 entry out of order: the replay order may differ from the live one',
    );
  });

  it('finds a cursor that does not follow the one before it, in the channel it is in', async () => {
    const folder = await conversation();

    await editChannelLines({
      folder,
      channel: 'a1',
      edit: (lines) => lines.filter((_, index) => index !== 3),
    });

    const summary = await summaryOf({ folder });
    const { out } = await runReplay({ folder, options: { summary: true } });

    expect(summary.gaps).toEqual([{ channel: 'a1', after: 's2', next: 's4' }]);
    expect(out).toContain('✗ channels/a1.jsonl: the cursor s4 follows s2');
  });

  it('finds a channel that does not start at its opening', async () => {
    const folder = await conversation();

    await editChannelLines({ folder, channel: 'a2', edit: (lines) => lines.slice(1) });

    expect((await runReplay({ folder, options: { summary: true } })).out).toContain(
      '✗ channels/a2.jsonl starts at s1, not at its opening',
    );
  });

  it('finds a run that never ended: a run started and no done or run_failed after it', async () => {
    const folder = await conversation({ open: true });
    const summary = await summaryOf({ folder });
    const { out } = await runReplay({ folder, options: { summary: true } });

    expect(summary).toMatchObject({ run: 'open', outcome: 'completed' });
    expect(out).toContain("✗ the main agent's newest run has no end");
  });

  it('counts a cut-off last line and lines that are not an entry, per file, without quoting them', async () => {
    const folder = await conversation();

    await editChannelLines({
      folder,
      channel: 'a1',
      edit: ([first, ...rest]) => [first ?? '', 'not json: secret-token', ...rest],
      tail: '{"channel":"a1","cursor":"s2',
    });

    const summary = await summaryOf({ folder });
    const { out } = await runReplay({ folder, options: { summary: true } });

    expect(summary.truncatedLastLine).toEqual(['a1']);
    expect(summary.invalidLines).toEqual([{ channel: 'a1', lines: [2], count: 1 }]);
    expect(out).toContain('✗ channels/a1.jsonl: the last line is cut off');
    expect(out).toContain('✗ channels/a1.jsonl: 1 line(s) are not an entry');
    expect(out).not.toContain('secret-token');
  });

  it('covers the whole conversation whatever --node and --from say, and refuses --session', async () => {
    const folder = await conversation();
    const whole = await runReplay({ folder, options: { summary: true } });
    const narrowed = await runReplay({
      folder,
      options: { summary: true, node: 'a2', from: 's2' },
    });

    expect(narrowed.out).toBe(whole.out);
    await expect(
      runReplay({ folder, options: { summary: true, session: 'main' } }),
    ).rejects.toThrow(ReplayOptionError);
  });

  it('does not let a title in the files write terminal escapes', async () => {
    const folder = await conversation({ title: 'Hi\u001b]0;pwned\u0007there' });

    await editChannelLines({
      folder,
      channel: 'tree',
      edit: (lines) => lines.map((line) => line.replace('"Helper"', '"\\u001b[2JHelper"')),
    });

    const { out } = await runReplay({ folder, options: { summary: true } });

    expect(out).toContain('there');
    expect(out).not.toContain('\u001b');
    expect(out).not.toContain('\u0007');
  });
});
