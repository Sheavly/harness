import type { RunAttachments } from '@sheavly/core/attachment/attachment.types';
import type { OutputStore } from '@sheavly/core/output/output.types';
import type { Contributions, Services } from '@sheavly/extension/extension/extension.types';
import { ExtensionHost } from '@sheavly/extension/host/extension-host.service';
import { fakeExtension, fakeTool } from '@sheavly/extension/testing/extension.fake';
import { ConversationOrder } from '@sheavly/runtime/nodes/conversation-order.service';
import type { NodeIds } from '@sheavly/runtime/nodes/node-ids.service';
import type { NodeChannelStorage } from '@sheavly/runtime/nodes/nodes.types';
import { conversationId } from '@sheavly/runtime/testing/stored-conversation.fake';
import type { StoredLog } from '@sheavly/runtime/sessions/sessions.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { routedProvider, say } from '@sheavly/testing/provider/routed-provider.fake';
import { createHarness } from '../host/host.helper.js';
import { runServices } from '../run-services/run-services.helper.js';
import type {
  AttachmentAccess,
  HistoryAccess,
  RunLoop,
} from '../run-services/run-services.types.js';
import { noSubAgentRuns } from './run-loop.fake.js';

/**
 * What a fake extension of a `scopeRun` declares: the services it reads, the grants it holds and
 * the tools its manifest names (declared, and contributed only when `contributes` lists them).
 */
type ScopedExtension = {
  name: string;
  requires: string[];
  optional?: string[];
  grants: string[];
  tools?: string[];
  /** Tools it contributes (and so declares): trivial tools of these names. */
  contributes?: string[];
  /** Node kinds and work kinds it contributes (and so declares in `workKinds`). */
  kinds?: Pick<Contributions, 'nodeKinds' | 'workKinds'>;
  /** Runs inside `activate`, with the services the extension was given. */
  during?: (services: Services) => Promise<void>;
};

/**
 * Test-only: a real harness (real session and task registries) whose run services are built as
 * an app builds them. `activate` runs fake extensions over them; `servicesOf(name)` is the view
 * of the services one of them was given, so a test calls the scopes the way an extension would,
 * and the `deactivate` it returns stops them as the host does at the end of a session.
 */
export function scopeRun(
  options: {
    outputs?: OutputStore;
    runSession?: RunLoop;
    channels?: NodeChannelStorage;
    attachments?: RunAttachments;
    attachmentAccess?: AttachmentAccess;
    historyAccess?: HistoryAccess;
    /** The most idle sub-agents an owner keeps (`runServices`); none, no cap. */
    maxIdleSubAgents?: number;
    /** The time an idle sub-agent may stay idle, in milliseconds, and the signal that stops its timer. */
    idleSubAgentTimeoutMs?: number;
    signal?: AbortSignal;
    /** A reopened conversation: the stored log to carry on from, and the counter its store left. */
    reopened?: { resume: StoredLog; ids: NodeIds };
  } = {},
) {
  const { reopened } = options;
  const store = new MemoryConversationStore();
  const harness = createHarness({
    provider: routedProvider({ go: [say('ok')] }),
    title: 'go',
    ...(reopened && {
      resume: reopened.resume,
      channels: {
        order: new ConversationOrder(),
        log: (channel: string) => store.channel({ id: conversationId, channel }),
        reopened: true as const,
        ids: reopened.ids,
      },
    }),
    ...(options.channels && { channels: options.channels }),
  });
  const seen = new Map<string, Services>();

  return {
    harness,
    async activate(extensions: ScopedExtension[]) {
      const host = new ExtensionHost({
        extensions: extensions.map(({ contributes = [], kinds = {}, during, ...fields }) => {
          const contributed = { tools: contributes.map((name) => fakeTool(name)), ...kinds };

          return fakeExtension({
            ...fields,
            contributes: contributed,
            activate: async ({ services }) => {
              seen.set(fields.name, services);
              await during?.(services);

              return contributed;
            },
          });
        }),
        services: runServices({
          harness,
          outputs: options.outputs,
          runSession: options.runSession ?? noSubAgentRuns,
          attachments: options.attachments,
          attachmentAccess: options.attachmentAccess,
          historyAccess: options.historyAccess,
          maxIdleSubAgents: options.maxIdleSubAgents,
          idleSubAgentTimeoutMs: options.idleSubAgentTimeoutMs,
          signal: options.signal,
        }),
      });
      const result = await host.activate({ signal: new AbortController().signal });

      return { result, deactivate: () => host.deactivate() };
    },
    servicesOf(name: string): Services {
      const services = seen.get(name);

      if (!services) throw new Error(`${name} did not activate`);

      return services;
    },
  };
}
