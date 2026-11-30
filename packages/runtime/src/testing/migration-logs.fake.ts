import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import type { UnreadableChannel } from '../migration/migration.types.js';
import type { ChannelPosition as Position } from '../nodes/nodes.types.js';
import { agentLog, ev, turnEnd } from './channel-log.fake.js';
import { logIn, type storedState } from './earlier-conversation.fake.js';
import { loopBody } from './loop-events.fake.js';
import { conversationId } from './stored-conversation.fake.js';

/** Test-only: a readable agent log of three entries after `opened`: a start, a turn end (`s2`) and a result. */
export const readableLog = (params: { channel: string; spawnedAt?: Position }): ChannelEntry[] => {
  const { channel, spawnedAt } = params;

  return agentLog([
    ev(loopBody.toolStarted('a')),
    ev(turnEnd(1)),
    ev(loopBody.toolResult('a')),
  ]).map((entry, index) => ({
    ...entry,
    channel,
    ...(index === 0 && { node: { id: channel, kind: 'agent' } }),
    ...(index === 0 && spawnedAt && { spawnedAt }),
  }));
};

/** Test-only: an agent log that names its parent and is cut off at its turn end, so `s2` is that entry. */
export const childLog = (params: { channel: string; spawnedAt: Position }): ChannelEntry[] =>
  readableLog(params).slice(0, 3);

/** Test-only: a log the transform cannot read: it is numbered with bytes. */
export const damagedLog = (channel: string): ChannelEntry[] => [
  { channel, cursor: 'b0', at: 1, type: 'opened', node: { id: channel, kind: 'agent' } },
  { channel, cursor: 'b5', at: 2, type: 'closed' },
];

/** Test-only: a command's log of the earlier form that names its parent. */
export const commandLog = (params: { channel: string; spawnedAt: Position }): ChannelEntry[] => [
  {
    channel: params.channel,
    cursor: 'b0',
    at: 1,
    type: 'opened',
    node: { id: params.channel, kind: 'command' },
    spawnedAt: params.spawnedAt,
  },
];

/** Test-only: a memory store of the stored conversation holding each log of `logs`. */
export async function storeOf(logs: Record<string, ChannelEntry[]>) {
  const store = new MemoryConversationStore();

  for (const [channel, entries] of Object.entries(logs)) {
    for (const entry of entries) {
      await store.channel({ id: conversationId, channel }).append(entry);
    }
  }

  return store;
}

/**
 * Test-only: the logs of `channels` in a state `storedState` made, and which of them have an
 * original kept: equal before and after a run that left them alone.
 */
export const ofChannels = (params: {
  state: Awaited<ReturnType<typeof storedState>>;
  channels: readonly string[];
}) => ({
  logs: params.channels.map((channel) => logIn({ state: params.state, channel })),
  kept: params.state.originals.filter((channel) => params.channels.includes(channel)),
});

/** Test-only: the reports sorted by channel, so a test need not know the order they were made in. */
export const byChannel = (reports: UnreadableChannel[]) =>
  reports.toSorted((left, right) => left.channel.localeCompare(right.channel));

/** Test-only: a healthy tree of its own: a main agent and a child that names its turn end. */
export const healthySubtree = () => ({
  'main-1': readableLog({ channel: 'main-1' }),
  'kid-1': childLog({ channel: 'kid-1', spawnedAt: { channel: 'main-1', cursor: 's2' } }),
});
