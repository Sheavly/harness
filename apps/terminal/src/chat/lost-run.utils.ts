import type { AttachedSource } from '@sheavly/client/attach/attach.types';
import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';

/**
 * Whether `entry` closes a main agent's channel: after it nothing more is written to that
 * channel, so a run the channel still held open (no `done` before it) was cut off, as when the
 * server died mid-turn and the next reopen closed the channel as `lost`. A main agent that is
 * running has no such entry.
 */
export function closesAgentChannel(entry: AttachedSource): boolean {
  return entry.channel !== TREE_CHANNEL_NAME && entry.type === 'closed';
}
