import type { Provider } from '@sheavly/core/provider/provider.types';
import { ApprovalRegistry } from '@sheavly/runtime/approvals/approvals.service';
import { ConversationChannels } from '@sheavly/runtime/nodes/conversation-channels.service';
import { NodeChannelWriter } from '@sheavly/runtime/nodes/node-channel-writer.service';
import { NodeRegistry } from '@sheavly/runtime/nodes/node-registry.service';
import { TreeChannelWriter } from '@sheavly/runtime/nodes/tree-channel-writer.service';
import { UsageChannelWriter } from '@sheavly/runtime/nodes/usage-channel-writer.service';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { ViewsRegistry } from '@sheavly/runtime/views/views-registry.service';
import type { ConversationChannel } from '@sheavly/runtime/nodes/nodes.types';
import type { Harness, HarnessOptions } from './host.types.js';
import { SystemPrompt } from '../instructions/system-prompt.service.js';
import { LiveFramesHub } from '../live/live-frames-hub.service.js';
import { PresenceRegistry } from '../presence/presence-registry.service.js';

/** The channels of the conversation itself that exist, held together by name. */
function held(channels: readonly (ConversationChannel | undefined)[]): ConversationChannels {
  const conversationChannels = new ConversationChannels();

  for (const channel of channels) {
    if (channel) conversationChannels.add(channel);
  }

  return conversationChannels;
}

/**
 * The services one run shares, for any LLM project: the provider the UI picked (seen by
 * `onModelCall` on every call, main session and sub-agents alike) and the session, task and
 * approval registries. It adds no tools and no hooks: the UI composes those from the packages'
 * factories (`createAwaitTasksTool`, `createSubAgentTool`, a coding UI's file tools) on these services.
 */
export function createHarness(options: HarnessOptions): Harness {
  const { title, onModelCall } = options;
  const systemPrompt = new SystemPrompt({
    baseInstructions: options.baseInstructions,
    instructions: options.instructions,
    omitInstructionSections: options.omitInstructionSections,
  });
  const provider: Provider = onModelCall
    ? {
        stream: (request) => {
          onModelCall(request);

          return options.provider.stream(request);
        },
        // Read through on every call: a switch answers for whichever model is active.
        get contextWindow() {
          return options.provider.contextWindow;
        },
        get native() {
          return options.provider.native;
        },
        get nativeLimits() {
          return options.provider.nativeLimits;
        },
      }
    : options.provider;
  const sessions = new SessionRegistry({
    ...(options.resume && { resume: options.resume }),
    // A reopened conversation's counter starts past the ids its earlier life stored.
    nodes: new NodeRegistry({ ...(options.channels?.ids && { ids: options.channels.ids }) }),
  });
  const restoredMain = sessions.restoredMain();
  const mainSession = restoredMain ?? sessions.startMain({ title: title.slice(0, 60) });

  // A reopen that restored no main session (the conversation has no tree to restore from) goes on
  // from its history: the new main session is idle for the next prompt, as a restored one is.
  if (options.resume && !restoredMain) {
    sessions.idle({ id: mainSession.id, outcome: 'interrupted' });
  }

  const approvals = options.approvals ?? new ApprovalRegistry();
  const tasks = options.tasks ?? new TaskRegistry(sessions.nodeOwners);
  // Now that the main session exists, and a reopened conversation's nodes are back, so the writer
  // sees every node that is open. The sessions are its run source: the loop's events and items of
  // each agent go to that agent's channel in the order the loop made them, so a channel it begins
  // is in the item form: one entry for each completed item, in place of the events the items
  // replace.
  const nodeChannels = options.channels
    ? NodeChannelWriter.attach({
        nodes: sessions.nodes,
        tasks,
        run: sessions,
        storage: options.channels,
      })
    : undefined;
  // The tree channel is told what the registries do from here on, so it is attached before
  // anything else can start a node or ask for an approval.
  const treeChannel = options.channels
    ? TreeChannelWriter.attach({
        nodes: sessions.nodes,
        tasks,
        approvals,
        sessions,
        nodeIdOf: (session) => sessions.nodeIdOf(session),
        storage: options.channels,
      })
    : undefined;
  // Usage is counted from the loop's events as the sessions publish them, so it needs no more than
  // they do: every session that is a node reports to the node's own record.
  const usageChannel = options.channels
    ? UsageChannelWriter.attach({
        nodes: sessions.nodes,
        run: sessions,
        storage: options.channels,
        // The provider's own window, read live: it is the one the backend's override is on.
        windowOf: () => options.provider.contextWindow,
      })
    : undefined;
  // Views are put by whoever is given the registry, not counted from anything the sessions do, so
  // it needs nothing from them: one per conversation, holding each view's state.
  const viewsChannel = options.channels
    ? ViewsRegistry.attach({ storage: options.channels })
    : undefined;
  // The host serves, waits for and stops the conversation's own channels through this, by name.
  const conversationChannels = held([treeChannel, usageChannel, viewsChannel]);

  // An ended session can no longer be asked for anything: its open approvals end with it. Cancelled
  // here, not at release, while they are still kept under it, so each cancel reaches the tree channel.
  // The main session does not end when a conversation closes, so `close()` cancels its approvals itself.
  sessions.subscribe((update) => {
    if (update.type === 'session_ended') approvals.cancelSession(update.session.id);
  });

  return {
    provider,
    // Read at use: the extensions contribute after this harness exists.
    get instructions() {
      return systemPrompt.text;
    },
    systemPrompt,
    sessions,
    mainSession,
    tasks,
    nodes: sessions.nodes,
    ...(nodeChannels && { nodeChannels }),
    ...(treeChannel && { treeChannel }),
    ...(usageChannel && { usageChannel }),
    ...(viewsChannel && { viewsChannel }),
    ...(options.channels && { conversationChannels }),
    approvals,
    presence: new PresenceRegistry(),
    live: new LiveFramesHub(),
  };
}
