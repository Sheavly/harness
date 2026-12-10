import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { NodeChannelWriter } from '@sheavly/runtime/nodes/node-channel-writer.service';
import type { ResumedAgentChannel } from '@sheavly/runtime/nodes/nodes.types';
import type { StoredLog } from '@sheavly/runtime/sessions/sessions.types';
import { tellProblem } from './conversations.utils.js';
import type { StoredChannelsProblem } from './conversations.types.js';
import {
  closeLostStoredChannels,
  migrateStoredChannels,
  requireStore,
} from './lifecycle.helper.js';
import { withoutUnder } from './restored-agents.helper.js';
import { readStoredConversation, readStoredHead } from './stored-conversation.helper.js';

/**
 * Reads stored conversation `id` and repairs its agent channels before this process has a node or
 * a writer of its own. The order matters: the candidates (`StoredLog.openNodes`) are read first;
 * the channels are moved to the item form; the candidates' channels are read where they stand
 * (`NodeChannelWriter.readStoredAgents`, one small read each); every candidate, the main agent
 * included, whose channel cannot be gone on from, and every session under it, is dropped from
 * `resume.openNodes` and told as `agent_channel_unreadable`, before any history is read, so an
 * agent that is dropped anyway costs no read; the histories of the candidates left are read, and
 * one that fails there is dropped with what is under it; only then is every other open node
 * channel closed as lost, keeping the final set, so a dropped agent is lost in its channel and the
 * tree and ends as a session, and a dropped main agent gets a new node and channel. A migration
 * that failed leaves channels in the old form, which read as unreadable here. The repair is best
 * effort, since the stream is the record: what could not be done is in `repaired`, for the caller
 * to announce, and does not stop the reopen. Throws `not_found` when the host keeps no store.
 */
export async function readAndRepairStored(params: {
  store: ConversationStore | undefined;
  id: ConversationId;
  onProblem: ((problem: StoredChannelsProblem) => void) | undefined;
}) {
  const { id, onProblem } = params;
  const store = requireStore({ store: params.store, id });
  const head = await readStoredHead({ store, id, onProblem });
  const migration = await migrateStoredChannels({ store, id, onProblem });
  const channels = await NodeChannelWriter.readStoredAgents({
    store,
    id,
    nodes: head.restoredLog.openNodes?.values() ?? [],
  });
  const read = await readStoredConversation({
    store,
    id,
    head,
    resume: withoutUnreadableChannels({ id, resume: head.restoredLog, channels, onProblem }),
    onProblem,
  });
  // The final set: what the channel and history checks both left.
  const keep = new Set(read.resume.openNodes?.values());
  const { repairs, unsupported } = await closeLostStoredChannels({
    store,
    id,
    order: read.order,
    keep,
  });
  const agents = new Map([...channels].filter(([node]) => keep.has(node)));

  return {
    read: { ...read, resumed: { ...read.resumed, agents } },
    repaired: { migration, repairs, unsupported },
  };
}

/**
 * `resume` without every candidate in `openNodes` whose channel is a failure in `channels` (the
 * main agent too: it then comes back under a new node with a new channel, and nothing under it
 * goes on), and every session started under one (`withoutUnder`), each failed one told to
 * `onProblem` by session.
 */
function withoutUnreadableChannels(params: {
  id: ConversationId;
  resume: StoredLog;
  channels: ReadonlyMap<NodeId, ResumedAgentChannel>;
  onProblem: ((problem: StoredChannelsProblem) => void) | undefined;
}): StoredLog {
  const { id, resume, channels, onProblem } = params;
  const { openNodes } = resume;

  if (!openNodes) return resume;

  const unreadable = new Set<SessionId>();

  for (const [session, node] of openNodes) {
    const channel = channels.get(node);

    if (channel && 'failure' in channel) {
      unreadable.add(session);
      tellProblem({ onProblem, problem: { id, kind: 'agent_channel_unreadable', session } });
    }
  }

  if (unreadable.size === 0) return resume;

  return {
    ...resume,
    openNodes: withoutUnder({ openNodes, sessions: resume.sessions, unreadable }),
  };
}
