import type { ChannelEntry, ConversationStore } from '@sheavly/core/store/store.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { SessionRegistry } from '../sessions/sessions.service.js';
import { TaskRegistry } from '../tasks/tasks.service.js';
import { startControlledTask } from './controlled-task.fake.js';
import { EarlierFormWriter } from './earlier-form-writer.fake.js';
import { loopBody, loopEventsOf } from './loop-events.fake.js';
import { conversationId } from './stored-conversation.fake.js';

const CALL = callIdSchema.parse('call_1');
const HUGE = 'x'.repeat(100_000);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Test-only: a conversation stored in the earlier form, by an `EarlierFormWriter` that stores the
 * loop's events: the main agent said something, called a tool, called two in parallel, got a
 * result too large to store (a stub) and stopped with a call unfinished; a sub-agent named a
 * position of its channel after a kept event, another after a call's start (which the item form
 * drops) and was cut off; a command named a position after the stub; and the tree and usage
 * channels, which are the conversation's own.
 */
export async function earlierConversation() {
  const store = new MemoryConversationStore();
  const sessions = new SessionRegistry();
  const tasks = new TaskRegistry(sessions.nodeOwners);
  const main = sessions.startMain({ title: 'Main', id: sessionIdSchema.parse('main') });
  const earlier = new EarlierFormWriter({ store, id: conversationId });

  earlier.attach({ nodes: sessions.nodes, tasks, events: sessions });

  const nodeOf = (session: typeof main.id) => {
    const node = sessions.nodeIdOf(session);

    if (!node) throw new Error('no node');

    return node;
  };
  const world = { store, sessions, tasks, main, nodeOf };
  const say = loopEventsOf({ world });
  const stored = () => earlier.flush();

  say(loopBody.text('Hello '));
  say(loopBody.text('there.'));
  say(loopBody.toolStarted('a'));
  say({ ...loopBody.turnEnd(), turn: 1 });
  say(loopBody.toolResult('a'));
  say(loopBody.usage());
  await stored();

  // Named after `usage`: an entry the item form keeps.
  const reader = world.sessions.startChild({
    parentId: world.main.id,
    startedByCall: CALL,
    title: 'Reader',
  });
  const readerSay = loopEventsOf({ world, session: reader.id });

  readerSay(loopBody.text('Child text.'));
  readerSay(loopBody.toolStarted('c1'));
  readerSay({ ...loopBody.turnEnd(), turn: 1 });
  readerSay(loopBody.toolResult('c1'));
  world.sessions.end({ id: reader.id, state: 'completed' });

  say(loopBody.toolStarted('p1'));
  await stored();

  // Named after the start of a call: an entry the item form drops, so the next one stands in.
  const writer = world.sessions.startChild({
    parentId: world.main.id,
    startedByCall: CALL,
    title: 'Writer',
  });

  loopEventsOf({ world, session: writer.id })(loopBody.toolStarted('w1'));

  say(loopBody.toolStarted('p2'));
  say({ ...loopBody.turnEnd(), turn: 2 });
  say(loopBody.toolBatch(['p1', 'p2']));
  say(loopBody.toolResult('p2'));
  say(loopBody.toolResult('p1'));
  say(loopBody.toolStarted('big'));
  say({ ...loopBody.turnEnd(), turn: 3 });
  say({
    ...loopBody.toolResult('big'),
    message: { role: 'tool', toolCallId: 'big', content: HUGE, isError: false, at: 1 },
  });
  await stored();

  const { finish } = startControlledTask({
    tasks: world.tasks,
    sessionId: world.main.id,
    callId: CALL,
    command: 'npm test',
  });

  finish(0);
  // The task settles a few ticks after `finish`.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  say(loopBody.text('Running it.'));
  say(loopBody.toolStarted('cut'));
  say({ ...loopBody.turnEnd(), turn: 4 });
  await stored();

  const command = world.tasks.nodes.list().find((node) => node.kind === 'command')?.id ?? '';

  for (const channel of ['tree', 'usage']) {
    await world.store
      .channel({ id: conversationId, channel })
      .append({ channel, cursor: 's0', at: 1, type: 'opened' });
  }

  return {
    store: world.store,
    id: conversationId,
    channels: {
      main: world.nodeOf(main.id),
      reader: world.nodeOf(reader.id),
      writer: world.nodeOf(writer.id),
      command,
    },
  };
}

/** Test-only: what a conversation's channels hold, each in order, and which have an original kept. */
export async function storedState(params: {
  store: Pick<ConversationStore, 'channel' | 'channels' | 'migrateChannels'>;
  id?: ConversationId;
}): Promise<{ logs: Record<string, ChannelEntry[]>; originals: string[] }> {
  const { store, id = conversationId } = params;
  const logs: Record<string, ChannelEntry[]> = {};

  for (const channel of (await store.channels(id)).toSorted()) {
    const entries: ChannelEntry[] = [];

    for await (const entry of store.channel({ id, channel }).read()) entries.push(entry);

    logs[channel] = entries;
  }

  return { logs, originals: (await store.migrateChannels(id).originals()).toSorted() };
}

/** Test-only: the log of `channel` in a state `storedState` made; a test that names none has a mistake. */
export function logIn(params: {
  state: Awaited<ReturnType<typeof storedState>>;
  channel: string;
}): ChannelEntry[] {
  const log = params.state.logs[params.channel];

  if (!log) throw new Error(`No channel ${params.channel} stored`);

  return log;
}

/** Test-only: appends every channel `from` holds to `to`, entry for entry. */
export async function copyChannels(params: {
  from: Pick<ConversationStore, 'channel' | 'channels' | 'migrateChannels'>;
  to: Pick<ConversationStore, 'channel'>;
}): Promise<void> {
  const { logs } = await storedState({ store: params.from });

  for (const [channel, entries] of Object.entries(logs)) {
    for (const entry of entries) {
      await params.to.channel({ id: conversationId, channel }).append(entry);
    }
  }
}

/** Test-only: a new memory store holding every channel `from` holds, entry for entry. */
export async function copyOf(from: MemoryConversationStore): Promise<MemoryConversationStore> {
  const copy = new MemoryConversationStore();

  await copyChannels({ from, to: copy });

  return copy;
}

/**
 * Test-only: a state `storedState` made, with the ids of its items taken out, so the states two
 * runs made over the same logs (or two stores made) are equal when the runs did the same.
 */
export function normalizedState(state: Awaited<ReturnType<typeof storedState>>) {
  return {
    originals: state.originals,
    logs: Object.fromEntries(
      Object.entries(state.logs).map(([channel, log]) => [channel, withoutItemIds(log)]),
    ),
  };
}

/**
 * Test-only: `entries` with the id of each item taken out: a migration mints ids at random, so
 * two runs over the same log are the same but for them.
 */
function withoutItemIds(entries: readonly ChannelEntry[]): ChannelEntry[] {
  return entries.map((entry) => {
    if (!isRecord(entry.item)) return entry;

    const { id: _id, ...item } = entry.item;

    return { ...entry, item };
  });
}
