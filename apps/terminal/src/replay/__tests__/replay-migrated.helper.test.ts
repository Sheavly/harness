import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  agentClosed,
  agentItem,
  agentNode,
  agentOpened,
  agentRunStarted,
  stamped,
  treeEntry,
} from '@sheavly/client/testing/frames.fake';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import { lostAgent } from '../../testing/tree-feed.fake.js';
import { writeChannelFile } from '../testing/conversation.fake.js';
import { liveText } from '../testing/live-attach.fake.js';
import { runReplay } from '../testing/replay-run.fake.js';

const temp = useTempFolders();
/** Where a migration's stamps start: a conversation written over a long time counts up to about this. */
const BASE = 1_000_000_000_000;
const MESSAGE = '00000000-0000-4000-8000-000000000001';
const reply = (id: string, text: string) => ({
  kind: 'message',
  id: `00000000-0000-4000-8000-00000000000${id}`,
  text,
  reason: 'completed',
});

/** An agent's opening in the item form, which the migration writes. */
const openedInItemForm = (name: string) => ({ ...agentOpened(name), format: 1 });

/** Where each entry of a migrated conversation is in the one write order: `step` after the base. */
const at = (step: number) => ({ order: BASE + step, at: BASE + step });

/**
 * A conversation that was stored before channels and reopened once, as the migration leaves it:
 * ids `a1` and `a2` (the old main agent, which the reopen closed `lost`, and the new one), stamps
 * of about a trillion, a restart notice, and each agent's items in the item form.
 */
function migrated(): Record<string, object[]> {
  const note = (n: number, step: number, type: string, fields: object = {}) =>
    stamped({ entry: treeEntry({ n, type, fields }), ...at(step) });

  return {
    tree: [
      note(0, 1, 'opened'),
      note(1, 2, 'node_opened', { node: agentNode({ id: 'a1', state: 'running' }) }),
      note(2, 7, 'node_closed', { node: lostAgent('a1') }),
      note(3, 8, 'server_restarted', {
        lostNodes: [{ id: 'a1', kind: 'agent' }],
        lostNodeCount: 1,
        approvalsGivenUp: 0,
      }),
      note(4, 9, 'node_opened', { node: agentNode({ id: 'a2', state: 'running' }) }),
    ],
    a1: [
      { ...openedInItemForm('a1'), ...at(3) },
      stamped({
        entry: agentRunStarted({
          name: 'a1',
          n: 1,
          cause: 'prompt',
          messageId: MESSAGE,
          text: 'go',
        }),
        ...at(4),
      }),
      stamped({ entry: agentItem({ name: 'a1', n: 2, item: reply('1', 'First run.') }), ...at(5) }),
      stamped({ entry: agentClosed({ name: 'a1', n: 3, lost: true }), ...at(6) }),
    ],
    a2: [
      { ...openedInItemForm('a2'), ...at(10) },
      stamped({
        entry: agentItem({ name: 'a2', n: 1, item: reply('2', 'After reopen.') }),
        ...at(12),
      }),
    ],
  };
}

describe('replaying a conversation that was migrated to channels', () => {
  it('draws the old main agent and the new one in the order they were written, as the chat does', async () => {
    const folder = await temp.make('replay');
    const channels = migrated();

    for (const [channel, entries] of Object.entries(channels)) {
      await writeChannelFile({ folder, channel, entries });
    }

    const { out, warned } = await runReplay({ folder });

    expect(warned).toBe('');
    expect(out).toBe(await liveText({ channels, mains: ['a1', 'a2'] }));
    expect(out.indexOf('First run.')).toBeGreaterThan(-1);
    expect(out.indexOf('First run.')).toBeLessThan(out.indexOf('server restarted: 1 node lost'));
    expect(out.indexOf('server restarted: 1 node lost')).toBeLessThan(out.indexOf('After reopen.'));
  });

  it('replays from its channels, not refused, when it still holds its old stream and its index', async () => {
    const plain = await temp.make('replay');
    const folder = await temp.make('replay');
    const channels = migrated();

    for (const [channel, entries] of Object.entries(channels)) {
      await writeChannelFile({ folder: plain, channel, entries });
      await writeChannelFile({ folder, channel, entries });
    }

    await writeFile(path.join(folder, 'stream.jsonl'), 'not a stream entry\n{"kind":"update"\n');
    await writeFile(path.join(folder, 'index.json'), '{"id":"c-1","title":"Kept"}\n');

    const replayed = await runReplay({ folder });

    expect(replayed).toEqual(await runReplay({ folder: plain }));
    expect(replayed.out).toContain('After reopen.');
    expect(replayed.warned).toBe('');
  });

  it('replays a run folder from its log of channels, even an empty one, and does not refuse it', async () => {
    const folder = await temp.make('run');

    await writeFile(path.join(folder, 'run.json'), '{}\n');
    await writeFile(path.join(folder, 'channels.jsonl'), '');

    expect((await runReplay({ folder })).out).toBe('No entries to replay.\n');
  });

  it('summarizes the run of the old main agent, which the reopen cut off, since the new one has run nothing yet', async () => {
    const folder = await temp.make('replay');

    for (const [channel, entries] of Object.entries(migrated())) {
      await writeChannelFile({ folder, channel, entries });
    }

    const { out } = await runReplay({ folder, options: { summary: true, json: true } });

    expect(JSON.parse(out)).toMatchObject({ run: 'open', gaps: [], index: 'missing' });
  });

  it('lists the lost node among the ones --node can name', async () => {
    const folder = await temp.make('replay');

    for (const [channel, entries] of Object.entries(migrated())) {
      await writeChannelFile({ folder, channel, entries });
    }

    await expect(runReplay({ folder, options: { node: 'old' } })).rejects.toThrow(
      'it has a1, a2, tree',
    );
  });
});
