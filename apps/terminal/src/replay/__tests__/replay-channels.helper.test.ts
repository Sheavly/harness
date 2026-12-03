import { describe, expect, it } from 'vitest';
import { compareEntryOrder } from '@sheavly/protocol/channel/channel.utils';
import { storedChannelEntrySchema } from '@sheavly/storage/conversation-store/channel-entry.validator';
import { ReplayOptionError } from '../../errors/replay.errors.js';
import { stamped, treeEntry } from '@sheavly/client/testing/frames.fake';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import { childNode } from '../../testing/tree-feed.fake.js';
import {
  conversationChannels,
  writeChannelFile,
  writeConversation,
} from '../testing/conversation.fake.js';
import { liveText } from '../testing/live-attach.fake.js';
import { runReplay } from '../testing/replay-run.fake.js';

const temp = useTempFolders();

async function conversation(params: { open?: boolean } = {}): Promise<string> {
  const folder = await temp.make('replay');

  await writeConversation({ folder, ...params });

  return folder;
}

describe('replaying a conversation stored as channels', () => {
  it('draws the multi-node run exactly as the chat draws its own history', async () => {
    const folder = await conversation();
    const { out, warned } = await runReplay({ folder });
    // The real `attachChannels`, served the same entries (the tree whole before the agent's, not
    // as they were written), orders them and folds the tree as it goes.
    const live = await liveText({ channels: conversationChannels() });

    expect(out).toBe(live);
    expect(warned).toBe('');

    // The script is no empty one: both runs, a card, a failed tool, a result left out, a failure.
    for (const text of [
      'Looking.',
      'Helper',
      'permission denied',
      'too large',
      'model fell over',
      'Trying.',
    ]) {
      expect(out).toContain(text);
    }
  });

  it('draws a card for what a node says when an update changes it, though the tree later ends saying the same', async () => {
    const out = (await runReplay({ folder: await conversation() })).out;
    const live = await liveText({ channels: conversationChannels() });

    // The sub-agent's status changes twice and is closed with its last word; the extension's node
    // changes its text by an update and is closed with the same text. Each change is a card.
    for (const text of [out, live]) {
      expect(text).toContain('Searching the repo');
      expect(text.match(/Wrapping up/g)).toHaveLength(1);
      expect(text.match(/all synced/g)).toHaveLength(2);
    }
  });

  it('draws the first update of a node whose opening is not in the log as a change, as the live attach does', async () => {
    // A tree whose end state already says what the update says: a replay that folded the entries
    // on top of that end state would see no change, and draw no card for either node.
    const channels = conversationChannels();
    const tree = channels.tree ?? [];
    const update = (params: { node: object; k: number }) =>
      stamped({
        entry: treeEntry({
          n: tree.length + params.k,
          type: 'node_updated',
          fields: { node: params.node },
        }),
        order: 1_000 + params.k,
        at: 2_000 + params.k,
      });
    const extension = {
      id: 'x9',
      kind: 'someone.sync',
      parent: 'a1',
      title: 'Other',
      state: 'running',
      startedAt: 1,
      version: 1,
      data: {},
      text: 'half way',
    };

    channels.tree = [
      ...tree,
      update({
        node: childNode({ id: 'a9', kind: 'agent', parent: 'a1', status: 'Reading docs' }),
        k: 0,
      }),
      update({ node: extension, k: 1 }),
    ];

    const folder = await temp.make('replay');

    for (const [channel, entries] of Object.entries(channels)) {
      await writeChannelFile({ folder, channel, entries });
    }

    const { out } = await runReplay({ folder });
    const live = await liveText({ channels });

    expect(out).toBe(live);
    expect(out).toContain('status: Reading docs');
    expect(out).toContain('text: half way');
  });

  it('draws no "tools in parallel" line, since a stored item has no batch', async () => {
    const { out } = await runReplay({ folder: await conversation() });

    expect(out).not.toContain('in parallel');
  });

  it('draws only what the chat shows without --node: the tree and the main agent, not a sub-agent’s own words', async () => {
    const { out } = await runReplay({ folder: await conversation() });

    expect(out).not.toContain('Found a.ts.');
  });

  it('draws one node’s channel with --node, the way the chat draws a node’s entries', async () => {
    const folder = await conversation();
    const { out } = await runReplay({ folder, options: { node: 'a2' } });

    expect(out).toContain('Found a.ts.');
    expect(out).not.toContain('Looking.');
  });

  it('says so when the node has nothing to draw, instead of printing nothing', async () => {
    const folder = await conversation();
    const { out } = await runReplay({ folder, options: { node: 'usage' } });

    expect(out).toBe('');
    // The usage channel has no item, but it has entries: only a channel with none says it.
    const none = await runReplay({ folder, options: { node: 'a1', from: 's99' } });

    expect(none.out).toBe('No entries at or after s99.\n');
    expect((await runReplay({ folder, options: { node: 'usage', from: 's99' } })).out).toBe(
      'No entries at or after s99.\n',
    );
  });

  it('refuses a node the conversation does not have, listing the ones it does', async () => {
    const folder = await conversation();

    await expect(runReplay({ folder, options: { node: 'zz9' } })).rejects.toThrow(
      ReplayOptionError,
    );
    await expect(runReplay({ folder, options: { node: 'zz9' } })).rejects.toThrow(
      'No node "zz9" in this conversation: it has a1, a2, c3, x1, tree, usage',
    );
  });

  it('starts one channel at a cursor with --from, folding the tree that came before', async () => {
    const folder = await conversation();
    const whole = await runReplay({ folder, options: { node: 'a1' } });
    const { out } = await runReplay({ folder, options: { node: 'a1', from: 's3' } });

    expect(whole.out).toContain('Looking.');
    expect(out).not.toContain('Looking.');
    expect(out).toContain('$ step 2');
  });

  it('refuses --from without a node, a seq, and a cursor of the wrong kind', async () => {
    const folder = await conversation();

    await expect(runReplay({ folder, options: { from: 's3' } })).rejects.toThrow(
      '--from is a cursor of one channel',
    );
    await expect(runReplay({ folder, options: { node: 'a1', from: '3' } })).rejects.toThrow(
      'channel cursor such as s40',
    );
    await expect(runReplay({ folder, options: { node: 'c3', from: 's1' } })).rejects.toThrow(
      'whose cursors are bytes',
    );
  });

  it('starts a command’s channel at a byte cursor', async () => {
    const folder = await conversation();
    const { out } = await runReplay({ folder, options: { node: 'c3', from: 'b0', json: true } });

    expect(out.trim().split('\n')).toHaveLength(2);
  });

  it('refuses --session on a conversation of channels, saying to use --node', async () => {
    const folder = await conversation();

    await expect(runReplay({ folder, options: { session: 'main' } })).rejects.toThrow(
      'use --node <id>',
    );
  });
});

describe('replaying channels as JSON', () => {
  /** Every line of `out`, read with the one reader of a channel's line. */
  const entriesIn = (out: string) =>
    out
      .trim()
      .split('\n')
      .map((line) => storedChannelEntrySchema.parse(JSON.parse(line)));

  it('prints one entry per line, each holding its channel, in the order they were written', async () => {
    const folder = await conversation();
    const { out } = await runReplay({ folder, options: { json: true } });
    const entries = entriesIn(out);
    const expected = Object.values(conversationChannels()).flat().length;

    expect(entries).toHaveLength(expected);
    expect(new Set(entries.map(({ channel }) => channel))).toEqual(
      new Set(['tree', 'usage', 'a1', 'a2', 'c3']),
    );
    entries.slice(1).forEach((entry, index) => {
      const before = entries[index];

      expect(before && compareEntryOrder({ a: before, b: entry })).toBeLessThanOrEqual(0);
    });
  });

  it('prints the entries of one channel with --node and from a cursor with --from', async () => {
    const folder = await conversation();
    const all = await runReplay({ folder, options: { json: true, node: 'a1' } });
    const from = await runReplay({ folder, options: { json: true, node: 'a1', from: 's5' } });

    expect(new Set(entriesIn(all.out).map(({ channel }) => channel))).toEqual(new Set(['a1']));
    expect(entriesIn(from.out).map(({ cursor }) => cursor)[0]).toBe('s5');
  });

  it('prints nothing for a channel with no entries, not a sentence that would break a pipe into jq', async () => {
    const folder = await conversation();
    const { out } = await runReplay({
      folder,
      options: { json: true, node: 'a1', from: 's99' },
    });

    expect(out).toBe('');
  });
});
