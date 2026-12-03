import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { MAX_OMITTED_CALL_CHARS } from '@sheavly/protocol/channel/channel.constants';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import type { CallId, MessageId } from '@sheavly/protocol/message/message.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { eventEntry, head } from '../../nodes/node-channel-entries.utils.js';
import type { TaskNodeLookup } from './pre-channel-agent.types.js';

/**
 * The call an event too large to store names, for its `event_omitted` stub: the id of the call and
 * its tool name, each cut to `MAX_OMITTED_CALL_CHARS`. None for an event of no call, and for a
 * call whose id is empty, too long to name exactly or not well formed: a cut id would match
 * another call.
 */
function omittedCallOf(event: EntryEvent): { id: CallId; name: string } | undefined {
  const named =
    event.type === 'tool_call_started' ||
    event.type === 'tool_result' ||
    event.type === 'task_running';

  if (!named) return undefined;

  const { id, name } = event.call;
  const nameable = id.length > 0 && id.length <= MAX_OMITTED_CALL_CHARS && id.isWellFormed();

  return nameable ? { id, name: head({ text: name, length: MAX_OMITTED_CALL_CHARS }) } : undefined;
}

/**
 * The event as the new layout names the node it launched: the old node id a `task_running` event
 * carries (or none, in a stream older than the field) is replaced by the id the plan minted for
 * that task's node, or taken out when the plan has none, so the card that joins the call to the
 * child's channel never names a channel that does not exist.
 */
export function eventWithNodeId(params: {
  event: EntryEvent;
  nodeOf: TaskNodeLookup;
  launcher: NodeId;
}): {
  event: EntryEvent;
  unmapped: boolean;
} {
  const { event, nodeOf, launcher } = params;

  if (event.type !== 'task_running') return { event, unmapped: false };

  const { nodeId: _old, ...rest } = event;
  const nodeId = nodeOf({ task: event.task, launcher });

  return nodeId === undefined
    ? { event: rest, unmapped: true }
    : { event: { ...rest, nodeId }, unmapped: false };
}

/**
 * The entry of the earlier form that stores `event` on its agent's channel: the event as the stream
 * carried it, or, when it does not fit an entry, the stub that says there was one and names its
 * call, as the releases before items wrote it.
 */
export function earlierEventEntry(params: {
  channel: string;
  cursor: string;
  at: number;
  event: EntryEvent;
  messageId: MessageId | undefined;
}): ChannelEntry {
  const stored = eventEntry(params);

  if (stored.type !== 'event_omitted') return stored;

  const call = omittedCallOf(params.event);

  return call ? { ...stored, call } : stored;
}
