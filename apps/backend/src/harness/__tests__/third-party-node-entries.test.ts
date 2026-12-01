/**
 * Acceptance test: a third party contributes a node kind and an entry type, starts a node, sets its
 * title, status and data, and writes entries on its channel, through the scoped background-task
 * service and `context.emit` only, holding `task:start`, `task:read` and `task:cancel`. What it
 * did is read back from the stored channels a client is served, and checked with the protocol's
 * schemas. It reaches only exports a third party has.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { ExtensionEmit } from '@sheavly/extension/emit/emit.types';
import { ExtensionEmitError } from '@sheavly/extension/errors/emit.errors';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import type { BackgroundTaskScope } from '@sheavly/extension/run-services/run-services.types';
import { BACKGROUND_TASKS } from '@sheavly/extension/run-services/run-services.utils';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { NodeError } from '@sheavly/runtime/errors/nodes.errors';
import { ConversationOrder } from '@sheavly/runtime/nodes/conversation-order.service';
import { readChannel, shapeOf } from '@sheavly/runtime/testing/stored-channels.fake';
import { finiteWork } from '@sheavly/runtime/tasks/work.utils';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { useBackendRuns } from '../../testing/backend-run.fake.js';
import { manifestOf } from '../../testing/manifest.fake.js';

const open = useBackendRuns();
const shape = z.object({ done: z.number() });
const GRANTS = ['task:start', 'task:read', 'task:cancel'];

/** An extension called `name` that contributes `<name>.sync` and the entry type `<name>.progress`. */
function extensionNamed(name: string) {
  const held: { tasks?: BackgroundTaskScope; emit?: ExtensionEmit } = {};
  const extension = defineExtension({
    manifest: manifestOf({
      name,
      grants: GRANTS,
      workKinds: [`${name}.sync`],
      emits: { entries: [`${name}.progress`] },
      services: { requires: [BACKGROUND_TASKS.name] },
    }),
    activate: ({ services, emit }) => {
      held.tasks = services.get(BACKGROUND_TASKS);
      held.emit = emit;

      return {
        nodeKinds: [{ kind: `${name}.sync`, version: 2, schema: shape }],
        workKinds: [{ name: `${name}.sync`, description: 'Syncs', completion: 'finite' }],
        entries: [{ type: `${name}.progress`, version: 4, schema: shape }],
      };
    },
  });

  return {
    extension,
    kind: `${name}.sync` as const,
    entryType: `${name}.progress`,
    tasks: () => {
      if (!held.tasks) throw new Error(`${name} has not activated`);

      return held.tasks;
    },
    emit: () => {
      if (!held.emit) throw new Error(`${name} has not activated`);

      return held.emit;
    },
  };
}

/** A run of `notes` and `other` whose channels are stored, and a node `notes` started. */
async function running() {
  const store = new MemoryConversationStore();
  const id = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000e1');
  const notes = extensionNamed('notes');
  const other = extensionNamed('other');
  const harness = await open({
    extensions: [notes.extension, other.extension],
    channels: { order: new ConversationOrder(), log: (channel) => store.channel({ id, channel }) },
  });
  const task = notes.tasks().start({
    ...finiteWork({
      command: 'notes.sync',
      description: 'Syncs the notes',
      sessionId: harness.mainSession.id,
      run: ({ signal }) =>
        new Promise((resolve) => signal.addEventListener('abort', () => resolve({ exitCode: 1 }))),
    }),
    nodeKind: notes.kind,
  });
  const node = notes.tasks().nodeOf(task.id);

  if (node === undefined) throw new Error('the task has no node');

  const stored = async (channel: string) => {
    await harness.nodeChannels?.flush();
    await harness.treeChannel?.flush();

    return readChannel({ store, id, channel });
  };

  return { harness, notes, other, task, node, stored };
}

describe('a third party writes the channel of its own node', () => {
  it('sets the node’s fields and entries through its scope, and a client reads them as the protocol says', async () => {
    const { notes, task, node, stored } = await running();

    notes.tasks().setNode({
      node,
      title: 'Syncing notes',
      status: 'half way',
      data: { done: 5 },
      text: 'Half done',
    });
    notes.emit().entry({ node, type: notes.entryType, data: { done: 1 }, text: 'one done' });
    notes.emit().entry({ node, type: notes.entryType, data: { done: 2 }, text: 'two done' });
    await notes.tasks().cancel(task.id);

    const channel = await stored(node);
    const tree = await stored('tree');

    expect(shapeOf(channel)).toEqual([
      'opened s0',
      'notes.progress s1',
      'notes.progress s2',
      'closed s3',
    ]);
    expect(channel.every((entry) => channelEntrySchema.safeParse(entry).success)).toBe(true);
    expect(channel[0]).toMatchObject({
      node: { kind: 'notes.sync', version: 2, data: {}, text: 'Syncs the notes' },
    });
    expect(channel[2]).toMatchObject({ version: 4, data: { done: 2 }, text: 'two done' });
    expect(channel[3]).toMatchObject({ state: 'cancelled' });
    expect(tree.every((entry) => treeChannelEntrySchema.safeParse(entry).success)).toBe(true);

    const onTree = tree
      .map((entry) => treeChannelEntrySchema.parse(entry))
      .filter(
        (entry) =>
          (entry.type === 'node_opened' ||
            entry.type === 'node_updated' ||
            entry.type === 'node_closed') &&
          entry.node.id === node,
      );

    expect(onTree.map((entry) => `${entry.type} ${entry.cursor}`)).toEqual([
      'node_opened s2',
      'node_updated s3',
      'node_closed s4',
    ]);
    expect(onTree[1]).toMatchObject({
      node: {
        title: 'Syncing notes',
        status: 'half way',
        version: 2,
        data: { done: 5 },
        text: 'Half done',
      },
    });
  });

  it('carries nothing the extension did not set through the checked paths', async () => {
    const { notes, node, stored } = await running();

    notes.emit().entry({ node, type: notes.entryType, data: { done: 1 }, text: 'one' });

    const [opened, entry] = await stored(node);

    expect(Object.keys(opened?.node ?? {}).sort()).toEqual(
      ['data', 'id', 'kind', 'parent', 'startedAt', 'state', 'text', 'title', 'version'].sort(),
    );
    expect(Object.keys(entry ?? {}).sort()).toEqual(
      ['at', 'channel', 'cursor', 'data', 'order', 'text', 'type', 'version'].sort(),
    );
  });

  it('refuses another extension’s entry for the node, as it refuses an unknown node, and writes nothing', async () => {
    const { other, notes, node, stored } = await running();
    const forged = () =>
      other.emit().entry({ node, type: other.entryType, data: { done: 1 }, text: 'forged' });

    expect(forged).toThrow(NodeError);
    expect(forged).toThrow(/No node/);
    expect(() =>
      notes.emit().entry({ node, type: other.entryType, data: { done: 1 }, text: 'x' }),
    ).toThrow(/Extension notes/);
    expect(shapeOf(await stored(node))).toEqual(['opened s0']);
  });

  it('refuses an entry after the node ended, and leaves the channel closed once', async () => {
    const { notes, task, node, stored } = await running();

    await notes.tasks().cancel(task.id);

    expect(() =>
      notes.emit().entry({ node, type: notes.entryType, data: { done: 1 }, text: 'late' }),
    ).toThrow(/takes no more/);
    expect(shapeOf(await stored(node))).toEqual(['opened s0', 'closed s1']);
  });

  it('is refused once the host stops the extension, and the node keeps running', async () => {
    const { harness, notes, node, stored } = await running();

    harness.sessions.end({ id: harness.mainSession.id, state: 'completed' });
    await Promise.resolve();

    const refused = (() => {
      try {
        notes.emit().entry({ node, type: notes.entryType, data: { done: 1 }, text: 'late' });
      } catch (caughtError) {
        return caughtError;
      }

      return undefined;
    })();

    expect(refused).toBeInstanceOf(ExtensionEmitError);
    expect(refused).toMatchObject({ failure: 'deactivated' });
    expect(harness.nodes.get(node)).toMatchObject({ state: 'running' });
    expect(shapeOf(await stored(node))).toEqual(['opened s0']);
  });
});
