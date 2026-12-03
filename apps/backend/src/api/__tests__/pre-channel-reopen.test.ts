import { describe, expect, it, vi } from 'vitest';
import { attachChannels } from '@sheavly/client/attach/attach-channels.helper';
import { promptEntries } from '@sheavly/client/prompt/prompt.helper';
import type { AttachedEntry } from '@sheavly/client/attach/attach.types';
import { refusalOf, useReopenedPreChannel } from '../../testing/reopened-pre-channel.fake.js';
import { FRESH_ANSWER } from '../../testing/testing.constants.js';

// A conversation stored before the channel layout is given its channels when it is reopened, so
// the transcript a client draws from the tree and the main agent's channel is its history. Run for
// both forms the releases before the layout wrote.

const reopening = useReopenedPreChannel();

const FORMS = [
  { form: 'the release before the channel layout', oldest: false },
  { form: 'the oldest release (history.json, kindless tasks)', oldest: true },
];

/** The entries of `node`'s channel among a replay, in the order the replay has them. */
const channelOf = (replay: AttachedEntry[], node: string) =>
  replay.map(({ entry }) => entry).filter((entry) => entry.channel === node);

/** What a transcript would draw of an entry: a run's start with its prompt, or an item with its text; none for the rest. */
function shapeOf(entry: ReturnType<typeof channelOf>[number]): string[] {
  if (entry.type === 'run_started') return [`run ${entry.cause} ${entry.text ?? ''}`];

  if (entry.type !== 'item') return [];

  return [`${entry.item.kind} ${entry.item.kind === 'message' ? entry.item.text : ''}`.trim()];
}

describe.each(FORMS)('reopening a conversation stored by $form', ({ oldest }) => {
  it('gives it a tree with both lives, the sub-agent and the command, and a new main agent', async () => {
    const { status, tree, nodes } = await reopening.reopened({ oldest });

    expect(status).toBe(200);
    expect(tree.nodes.map((node) => node.kind).toSorted()).toEqual([
      'agent',
      'agent',
      'agent',
      'command',
    ]);
    expect(nodes.earlierMain).toBeDefined();
    expect(nodes.child?.parent).toBe(nodes.earlierMain?.id);
    expect(nodes.commands).toHaveLength(1);
    expect(nodes.commands[0]?.parent).toBe(nodes.earlierMain?.id);
    // The reopen's own agent comes after every migrated node.
    expect(Number(nodes.main?.id.slice(1))).toBeGreaterThan(
      Math.max(
        ...tree.nodes
          .filter((node) => node.id !== nodes.main?.id)
          .map((n) => Number(n.id.slice(1))),
      ),
    );
  });

  it('shows the history on the main agent’s channel: the prompt, the reply and the call that started the sub-agent', async () => {
    const { backend, world, nodes } = await reopening.reopened({ oldest });
    const earlier = nodes.earlierMain?.id ?? '';
    const attached = await attachChannels({
      client: backend.client,
      id: world.id,
      signal: new AbortController().signal,
    });
    const entries = channelOf(attached.replay, earlier);
    const shapes = entries.flatMap(shapeOf);
    const launch = entries.flatMap((entry) =>
      entry.type === 'item' && entry.item.kind === 'tool_call' && entry.item.task
        ? [entry.item.task.nodeId]
        : [],
    );

    expect(entries[0]).toMatchObject({ type: 'opened', format: 1 });
    expect(shapes[0]).toBe('run prompt Inspect the project');
    expect(shapes).toContain('message Reading the notes.');
    expect(shapes.indexOf('message Reading the notes.')).toBeGreaterThan(0);
    // The call that started the sub-agent is linked to the sub-agent's node, not a command's.
    expect(launch).toEqual([nodes.child?.id]);
    expect(attached.earlierMainAgents).toBe(0);
    expect(attached.tree.nodes).toHaveLength(4);
  });

  it('answers a prompt on the new main agent, takes a message for it, and refuses the earlier nodes as ended', async () => {
    const { backend, world, nodes } = await reopening.reopened({ oldest });
    const answered = [];

    for await (const entry of promptEntries({
      client: backend.client,
      id: world.id,
      prompt: { text: 'And now?' },
    })) {
      answered.push(entry);
    }

    const text = answered.flatMap(({ kind, ...entry }) =>
      kind === 'event' && 'event' in entry && entry.event.type === 'text_delta'
        ? [entry.event.text]
        : [],
    );
    const message = await backend.call(
      `/conversations/${world.id}/nodes/${nodes.main?.id}/messages`,
      {
        method: 'POST',
        body: { text: 'hi' },
      },
    );

    expect(text.join('')).toBe(FRESH_ANSWER);
    expect(message.status).toBe(204);

    for (const node of [nodes.earlierMain, nodes.child, ...nodes.commands]) {
      const cancel = await backend.call(`/conversations/${world.id}/nodes/${node?.id}/cancel`, {
        method: 'POST',
      });

      expect(await refusalOf(cancel)).toEqual({ status: 409, code: 'node_ended' });
    }
  });

  it('logs that it migrated, with counts only, once', async () => {
    const { backend } = await reopening.reopened({ oldest });

    await vi.waitFor(() => {
      const lines = backend.logged.filter((line) => line.includes('conversation.'));

      expect(lines.some((line) => line.includes('conversation.migrating_pre_channel'))).toBe(true);
      expect(
        lines.filter((line) => line.includes('conversation.pre_channel_migrated')),
      ).toHaveLength(1);
    });
    // Only the oldest form's runs name no message, so only there is a prompt joined by its time.
    expect(backend.logged.join('\n')).toContain(`window_joined:${oldest ? '1' : '0'}`);
    expect(backend.logged.join('\n')).not.toContain('Inspect the project');
  });
});
