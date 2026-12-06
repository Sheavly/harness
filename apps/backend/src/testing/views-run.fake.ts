import type { Extension } from '@sheavly/extension/extension/extension.types';
import type { BackgroundTaskScope } from '@sheavly/extension/run-services/run-services.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { ConversationOrder } from '@sheavly/runtime/nodes/conversation-order.service';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { finiteWork } from '@sheavly/runtime/tasks/work.utils';
import { ViewsRegistry } from '@sheavly/runtime/views/views-registry.service';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import type { useBackendRuns } from './backend-run.fake.js';

const VIEWS_RUN_ID = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000e2');

/**
 * Test-only: a backend run of `extensions` whose channels are stored in memory, and a reader of
 * the stored views channel, the entries a client of the conversation is served.
 */
export async function openWithViews(params: {
  open: ReturnType<typeof useBackendRuns>;
  extensions: readonly Extension[];
  /**
   * The store a first run left: the conversation is then reopened from it (after a crash, when
   * nothing deactivated that run's extensions), with `extensions` installed, which may be none.
   */
  store?: MemoryConversationStore;
}) {
  const store = params.store ?? new MemoryConversationStore();
  const resumedViews = params.store
    ? await ViewsRegistry.readStored({ store, id: VIEWS_RUN_ID })
    : undefined;
  const order = params.store
    ? await ConversationOrder.readStored({ store, id: VIEWS_RUN_ID })
    : new ConversationOrder();
  const harness = await params.open({
    extensions: params.extensions,
    channels: {
      order,
      log: (channel) => store.channel({ id: VIEWS_RUN_ID, channel }),
      resumedViews,
    },
  });
  // What a view is owed is written when its window ends, or when a snapshot asks for it.
  const storedViews = async () => {
    await harness.viewsChannel?.snapshot();
    await harness.viewsChannel?.flush();

    return readChannel({ store, id: VIEWS_RUN_ID, channel: 'views' });
  };

  return { harness, storedViews, store };
}

/** Work that runs until it is cancelled. */
function untilCancelled(params: { signal: AbortSignal }) {
  return new Promise<{ exitCode: number }>((settle) => {
    params.signal.addEventListener('abort', () => settle({ exitCode: 1 }));
  });
}

/**
 * Test-only: starts a node of the extension kind `kind` through the extension's own task scope,
 * which stays open until cancelled, and answers its id.
 */
export function startNodeOfKind(params: {
  tasks: BackgroundTaskScope;
  sessionId: SessionId;
  kind: string;
}): NodeId {
  const task = params.tasks.start({
    ...finiteWork({
      command: params.kind,
      description: 'Holds a node open',
      sessionId: params.sessionId,
      run: untilCancelled,
    }),
    nodeKind: params.kind,
  });
  const node = params.tasks.nodeOf(task.id);

  if (node === undefined) throw new Error('the task has no node');

  return node;
}
