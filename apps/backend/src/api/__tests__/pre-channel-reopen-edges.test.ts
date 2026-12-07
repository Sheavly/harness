import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { attachChannels } from '@sheavly/client/attach/attach-channels.helper';
import { ranPrompt, replyText } from '../../testing/channel-run.fake.js';
import { useReopenedPreChannel } from '../../testing/reopened-pre-channel.fake.js';
import { FRESH_ANSWER } from '../../testing/testing.constants.js';

// What a reopen does when the conversation cannot be given its channels, and that the transcript of
// a migrated conversation is read by the same client code as a conversation kept with channels.

const reopening = useReopenedPreChannel();

/** The text a stored history holds that must reach no log. */
const PRIVATE = 'PRIVATE-STORED-TEXT';

describe('reopening a conversation whose history cannot be read for the migration', () => {
  async function reopenedWithBrokenHistory() {
    return reopening.reopened({
      oldest: true,
      beforeReopen: async (folder) => {
        await writeFile(path.join(folder, 'history.json'), `${PRIVATE} [`);
      },
    });
  }

  it('reopens it as it was: no channel of the earlier life, a main agent that answers', async () => {
    const { backend, world, status, tree, nodes } = await reopenedWithBrokenHistory();

    expect(status).toBe(200);
    // What the stream held: the main agent, and the sub-agent it started, which has ended.
    expect(tree.nodes.map((node) => node.kind)).toEqual(['agent', 'agent']);
    expect(nodes.main).toMatchObject({ id: world.nodes.main, state: 'idle', title: 'Main' });
    expect(nodes.child).toMatchObject({
      id: world.nodes.child,
      parent: world.nodes.main,
      state: 'completed',
      title: 'Reader',
      sessionId: world.agentSession,
    });
    expect(await readdir(path.join(world.conversation, 'channels'))).not.toContain('a2');

    const answered = await ranPrompt({ client: backend.client, id: world.id, text: 'And now?' });

    expect(replyText(answered)).toBe(FRESH_ANSWER);
    expect(nodes.main).toBeDefined();
  });

  it('reports it as a kind, a reason and counts, never what the history holds', async () => {
    const { backend } = await reopenedWithBrokenHistory();

    await vi.waitFor(() => {
      expect(backend.logged.join('\n')).toContain('pre_channel_failed');
    });

    const logged = backend.logged.join('\n');

    expect(logged).toContain('history_unreadable');
    expect(logged).not.toContain(PRIVATE);
    expect(logged).not.toContain('history.json');
  });

  it('does not try it again at the next open: the failed reopen wrote channels of its own', async () => {
    const { backend, world } = await reopenedWithBrokenHistory();
    const logLines = (text: string) => backend.logged.filter((line) => line.includes(text));

    await vi.waitFor(() => expect(logLines('pre_channel_failed')).toHaveLength(1));
    await backend.conversations.close(world.id);

    const again = await backend.call(`/stored-conversations/${world.id}/reopen`, {
      method: 'POST',
    });
    const tree = await backend.client.call('getTree', { id: world.id });

    expect(again.status).toBe(200);
    expect(await readdir(path.join(world.conversation, 'channels'))).toContain('tree.jsonl');
    expect(tree.nodes.map((node) => node.kind)).toContain('agent');
    expect(logLines('pre_channel_failed')).toHaveLength(1);
    expect(logLines('conversation.migrating_pre_channel')).toHaveLength(1);
  });
});

describe('the transcript of a migrated conversation, read by the client', () => {
  /** What a client reads of the earlier main agent's channel: the entry types and what is drawn. */
  async function readEarlier(
    world:
      | Awaited<ReturnType<typeof reopening.reopened>>
      | Awaited<ReturnType<typeof reopening.reopenedNative>>,
  ) {
    const attached = await attachChannels({
      client: world.backend.client,
      id: world.world.id,
      signal: new AbortController().signal,
    });
    const earlier = world.nodes.earlierMain?.id;
    const entries = attached.replay
      .map(({ entry }) => entry)
      .filter((entry) => entry.channel === earlier);

    return {
      types: new Set(entries.map((entry) => entry.type)),
      opened: entries[0],
      prompts: entries.flatMap((entry) =>
        entry.type === 'run_started' && entry.cause === 'prompt' ? [entry.text] : [],
      ),
      itemKinds: new Set(
        entries.flatMap((entry) => (entry.type === 'item' ? [entry.item.kind] : [])),
      ),
      earlierMainAgents: attached.earlierMainAgents,
    };
  }

  it('has the entries, the item form and the run starts a conversation kept with channels has', async () => {
    const migrated = await readEarlier(await reopening.reopened({ oldest: false }));
    const native = await readEarlier(await reopening.reopenedNative());

    expect(migrated.opened).toMatchObject({ type: 'opened', format: 1 });
    expect(native.opened).toMatchObject({ type: 'opened', format: 1 });
    expect(migrated.prompts).toEqual(native.prompts);
    expect(migrated.itemKinds).toEqual(native.itemKinds);
    expect([...migrated.types].filter((type) => !native.types.has(type))).toEqual([]);
    expect(migrated.earlierMainAgents).toBe(native.earlierMainAgents);
  });
});
