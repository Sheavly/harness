import type { StreamEvent } from '@sheavly/core/message/message.types';
import type { Provider } from '@sheavly/core/provider/provider.types';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { Tool } from '@sheavly/core/tool/tool.types';
import { streamAgent } from '@sheavly/loop/stream-agent/stream-agent.helper';
import { blockTool } from '@sheavly/runtime/testing/block-tool.fake';
import { toolCall } from '@sheavly/testing/provider/routed-provider.fake';
import { scriptedProvider } from '@sheavly/testing/provider/scripted-provider.fake';
import type { ProviderMessage } from '@sheavly/core/attachment/attachment.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { createConversation } from '../conversation/conversation.helper.js';
import { Conversations } from '../conversations/conversations.service.js';
import type {
  ConversationSkills,
  CreateConversation,
  LiveConversation,
  StoredChannelsProblem,
} from '../conversations/conversations.types.js';
import { createHarness } from '../host/host.helper.js';
import type { Harness } from '../host/host.types.js';
import { keepAnnouncedFailures } from './announced-failures.fake.js';
import { recordLegacyStreamOf } from './legacy-stream-recording.fake.js';
import { twoModelRun } from './run.fake.js';
import { reviewSkill } from './skills.fake.js';
import { harnessStorageOptions } from './storage-options.fake.js';

/** Test-only: a model turn that says `text` and ends. */
export const say = (text: string): StreamEvent[] => [
  { type: 'text_delta', text },
  { type: 'done', stopReason: 'end_turn' },
];

/**
 * Test-only: the replies of a model that calls the `block` tool, which waits until the prompt is
 * stopped, and answers `next` to the prompt after it.
 */
export const blockedThenNext = (): StreamEvent[][] => [
  [toolCall({ id: 'b1', name: 'block', input: {} }), { type: 'done', stopReason: 'tool_use' }],
  say('next'),
];

/**
 * Test-only: sends a prompt to a conversation whose model blocks (`blockedThenNext`), calls `stop`
 * once its tool call has started, and returns the type of the last event the run gave and the
 * roles of the history it left: a stopped prompt ends `done` with its tool call answered.
 */
export async function stopWhenBlocked(params: {
  conversations: Conversations;
  id: ConversationId;
  stop: () => Promise<void> | void;
}): Promise<{ last: string | undefined; roles: string[] }> {
  const { conversations, id } = params;
  const { events } = await conversations.send({ id, prompt: { text: 'wait' } });
  let last: string | undefined;

  for await (const event of events) {
    last = event.type;

    if (event.type === 'tool_call_started') await params.stop();
  }

  return { last, roles: conversations.messages(id).map((message) => message.role) };
}

/**
 * Test-only: a host on `store` whose model answers `again`, and the problems it tells the app: what
 * a reopen or a migration of a stored conversation says.
 */
export function hostTellingProblems(store: ConversationStore) {
  const problems: StoredChannelsProblem[] = [];
  const { conversations } = scriptedConversations({
    store,
    replies: [say('again')],
    onStoredChannelsProblem: (problem) => problems.push(problem),
  });

  return { conversations, problems };
}

/**
 * Test-only: `Conversations` on a scripted model, each conversation built as a backend builds
 * one. With a `store`, it wires the `storage` the host hands `create` the way an app must: the
 * stored log to `resume`, the nodes' channels to `channels`, and `keepHistory`
 * into the conversation, which is
 * `resumed` when reopened. `sent` is the history each model call was sent.
 */
export function scriptedConversations(params: {
  replies: StreamEvent[][];
  /** A model of its own, for a test that controls when a reply goes on: `replies` is then unused. */
  provider?: Provider;
  withSkills?: boolean;
  /** The title the app gives each conversation's main session (default `Chat`). */
  title?: string;
  /** Skills of its own, for a test that controls when a prompt is prepared. */
  skills?: ConversationSkills;
  store?: ConversationStore;
  /** The tools of each conversation, built on its harness (default: only the `block` tool). */
  tools?: (harness: Harness) => Tool[];
  /** What a reopen finds wrong with the stored agent channels. */
  onStoredChannelsProblem?: (problem: StoredChannelsProblem) => void;
  /** The actions each conversation's extensions serve (default: none). */
  actions?: LiveConversation['actions'];
}) {
  const sent: ProviderMessage[][] = [];
  const disposed: string[] = [];
  const created: Parameters<CreateConversation>[0][] = [];
  const conversations = new Conversations({
    ...(params.store && { store: params.store }),
    ...(params.onStoredChannelsProblem && {
      onStoredChannelsProblem: params.onStoredChannelsProblem,
    }),
    create: async (asked) => {
      created.push(asked);

      const { messages, storage } = asked;
      const scripted = params.provider ?? scriptedProvider(params.replies);
      const harness = createHarness({
        provider: {
          stream: (request) => {
            sent.push(request.messages);

            return scripted.stream(request);
          },
        },
        title: params.title ?? 'Chat',
        ...harnessStorageOptions(storage),
      });

      keepAnnouncedFailures({ conversations, id: asked.id, harness });

      if (params.store) {
        recordLegacyStreamOf({
          store: params.store,
          id: asked.id,
          harness,
          reopened: storage?.resume !== undefined,
        });
      }

      return {
        harness,
        conversation: createConversation({
          harness,
          run: streamAgent,
          tools: params.tools?.(harness) ?? [blockTool],
          messages: messages ?? [],
          ...(storage && {
            keepHistory: storage.keepHistory,
            resumed: storage.resume !== undefined,
          }),
        }),
        ...((params.skills ?? params.withSkills) && {
          skills: params.skills ?? reviewSkill,
        }),
        ...(params.actions && { actions: params.actions }),
        run: twoModelRun(),
        dispose: async () => {
          disposed.push('disposed');
        },
      };
    },
  });

  return { conversations, sent, disposed, created };
}
