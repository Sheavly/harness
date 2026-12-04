import { rm } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { emptyTree } from '@sheavly/protocol/tree/tree.utils';
import { ReplayOptionError, ReplayReadError } from '../../errors/replay.errors.js';
import { describeFailure } from '../../render/terminal-text.utils.js';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import { chosenChannel } from '../channel-select.utils.js';
import { listChannelFiles } from '../channel-files.helper.js';
import { replayChannels } from '../replay-channels.helper.js';
import type { ReplayOptions } from '../replay.types.js';
import { editChannelLines, writeConversation } from '../testing/conversation.fake.js';
import { spyPool } from '../testing/many-channels.fake.js';
import { unstampSecondEntry } from '../testing/unstamp.fake.js';

const temp = useTempFolders();

/** What `replayChannels` does for `options` on a stored conversation, with what it wrote and said. */
async function run(params: {
  options?: Partial<ReplayOptions>;
  edit?: (folder: string) => Promise<void>;
  pool?: ReturnType<typeof spyPool>;
  /** Whether the reader has left, told how many entries it has been given. */
  gone?: (entries: number) => boolean;
}) {
  const folder = await temp.make('replay');

  await writeConversation({ folder });
  await params.edit?.(folder);

  let out = '';
  let warned = '';
  let entries = 0;
  const spy = params.pool ?? spyPool();
  const options: ReplayOptions = { target: folder, json: false, summary: false, ...params.options };
  const outcome = await replayChannels({
    options,
    files: await listChannelFiles(folder),
    write: (text) => void (out += text),
    warn: (text) => void (warned += text),
    // Awaited once per entry, as the loops do: a count of the entries given.
    drained: () => {
      entries += 1;

      return Promise.resolve();
    },
    gone: () => params.gone?.(entries) ?? false,
    pool: spy.pool,
  }).then(
    () => undefined,
    (caughtError: unknown) => caughtError,
  );

  return { out, warned, spy, outcome, entries };
}

describe('a replay that fails half-way', () => {
  it('still reports the damage found so far, and fails with one clean line that quotes nothing stored', async () => {
    const spy = spyPool({
      // `a1`'s first read has its entries and the next, which looks for the end, finds no file.
      beforeRead: async ({ file, before }) => {
        if (file.endsWith('/a1.jsonl') && before === 1) await rm(file);
      },
    });
    const { warned, outcome } = await run({
      pool: spy,
      edit: (folder) =>
        editChannelLines({
          folder,
          channel: 'tree',
          edit: ([first, ...rest]) => [first ?? '', 'not json: secret-token', ...rest],
        }),
    });

    expect(outcome).toBeInstanceOf(ReplayReadError);
    expect(warned).toContain('channels/tree.jsonl: 1 line(s) are not an entry');
    expect(warned).not.toContain('secret-token');

    const said = describeFailure(outcome);

    expect(said).toContain('Could not read channels/a1.jsonl');
    expect(said).not.toContain('\n');
    expect(said).not.toContain('secret-token');
    expect(said).not.toContain(' at ');
  });

  it('reports a channel that is out of order within itself on the same stream as the other damage', async () => {
    const { out, warned, outcome } = await run({
      edit: (folder) => unstampSecondEntry({ folder, channel: 'a1' }),
    });

    expect(outcome).toBeUndefined();
    expect(out).toContain('Looking.');
    expect(warned).toBe(
      '✗ channels/a1.jsonl: 1 entry out of order: the replay order may differ from the live one\n',
    );
  });

  it('says nothing about order for channels that are in order', async () => {
    expect((await run({})).warned).toBe('');
  });
});

describe('--from, checked before anything is read or written', () => {
  it.each([
    ['s', 'no digits'],
    ['s-1', 'a negative number'],
    ['s1.5', 'a fraction'],
    ['s1e3', 'an exponent'],
    ['x4', 'another prefix'],
    ['40', 'a seq'],
    ['s9007199254740993', 'more digits than a safe integer'],
    ['s1234567890123456', 'sixteen digits'],
  ])('refuses %s (%s) with the form it takes', async (from) => {
    const { outcome, out, spy } = await run({ options: { node: 'a1', from } });

    expect(outcome).toBeInstanceOf(ReplayOptionError);
    expect(outcome instanceof Error && outcome.message).toContain('--from takes a channel cursor');
    expect(out).toBe('');
    expect(spy.reads()).toBe(0);
  });

  it('refuses a cursor of the wrong kind for the channel without reading any channel but the tree', async () => {
    const wrongForAgent = await run({ options: { node: 'a1', from: 'b5' } });
    const wrongForCommand = await run({ options: { node: 'c3', from: 's5', json: true } });

    for (const { outcome, out, spy } of [wrongForAgent, wrongForCommand]) {
      expect(outcome).toBeInstanceOf(ReplayOptionError);
      expect(out).toBe('');
      // Only the tree is read, to learn what the node is.
      expect(spy.files().map((file) => file.split('/').at(-1))).toEqual(['tree.jsonl']);
    }

    expect(wrongForAgent.outcome instanceof Error && wrongForAgent.outcome.message).toContain(
      'whose cursors are entries, such as s40',
    );
    expect(wrongForCommand.outcome instanceof Error && wrongForCommand.outcome.message).toContain(
      'whose cursors are bytes, such as b120',
    );
  });

  it('takes a cursor past the end of the channel, and says there is nothing at or after it', async () => {
    const log = await run({ options: { node: 'a1', from: 's999999' } });
    const json = await run({ options: { node: 'c3', from: 'b999999', json: true } });

    expect(log.outcome).toBeUndefined();
    expect(log.out).toBe('No entries at or after s999999.\n');
    expect(json.out).toBe('');
    expect(json.warned).toBe('No entries at or after b999999.\n');
  });
});

describe('--node naming a channel with a hostile name', () => {
  it('lists the known channels with their escapes shown, not obeyed', () => {
    const files = [{ channel: 'a1\u001b[2J\u0007', file: '/x/a1.jsonl' }];

    expect(() =>
      chosenChannel({
        options: { target: 't', json: false, summary: false, node: 'zz' },
        tree: emptyTree(),
        files,
      }),
    ).toThrow('it has a1\\u001b[2J\\u0007');
  });
});

describe('a reader that leaves', () => {
  it.each([[false], [true]])('stops reading at the next entry, with json %s', async (json) => {
    const whole = await run({ options: { json } });
    // Gone once the third entry has gone out.
    const left = await run({ options: { json }, gone: (entries) => entries >= 3 });

    expect(left.outcome).toBeUndefined();
    expect(whole.entries).toBeGreaterThan(10);
    // It is asked after each entry: at most one more entry is pulled once the reader has left.
    expect(left.entries).toBeLessThanOrEqual(4);
    expect(left.out.length).toBeLessThan(whole.out.length);
    // The rest of every file was not read: the whole replay reads each file until it ends.
    expect(left.spy.reads()).toBeLessThan(whole.spy.reads());
  });
});
