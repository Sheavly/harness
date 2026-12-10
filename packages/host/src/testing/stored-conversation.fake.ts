import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { RunOutcome } from '@sheavly/protocol/session/session.types';
import type { SessionUpdate } from '@sheavly/runtime/sessions/sessions.types';
import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import type { Conversations } from '../conversations/conversations.service.js';
import { say, scriptedConversations } from './conversations.fake.js';

const MAIN = sessionIdSchema.parse('main');

/**
 * Test-only: a conversation on `store` that ran one prompt (the model said "one") and was left
 * open, as a process that ended without closing it leaves it. `conversations` is the host that ran
 * it, to close it or to ask for what it kept.
 */
export async function ranOnePrompt(store: ConversationStore) {
  const { conversations } = scriptedConversations({ store, replies: [say('one')] });
  const id = await conversations.start();

  await collect((await conversations.send({ id, prompt: { text: 'first' } })).events);

  return { id, conversations };
}

/**
 * Test-only: a new host on `store`, as a restarted server has, that reopens conversation `id`,
 * runs one more prompt (the model says `reply`) and waits for its node channels to be written.
 */
export async function reopenedAndRan(params: {
  store: ConversationStore;
  id: ConversationId;
  reply: string;
}) {
  const host = scriptedConversations({ store: params.store, replies: [say(params.reply)] });

  await host.conversations.reopen(params.id);
  await collect(
    (await host.conversations.send({ id: params.id, prompt: { text: 'again' } })).events,
  );
  await host.conversations.get(params.id).harness.nodeChannels?.flush();

  return host;
}

/** Test-only: a conversation on `store` that ran one prompt and was closed; its id. */
export async function closedConversation(store: MemoryConversationStore): Promise<ConversationId> {
  const { id, conversations } = await ranOnePrompt(store);

  await conversations.close(id);

  return id;
}

/**
 * Test-only: a closed conversation on `store` and a host on the same store,
 * which has not run it, as a host after a restart has not.
 */
export async function keptConversation<TStore extends MemoryConversationStore>(store: TStore) {
  const id = await closedConversation(store);

  return { store, id, conversations: scriptedConversations({ store, replies: [] }).conversations };
}

/** Test-only: a host whose store keeps nothing, and a host that keeps no store at all. */
export function hostsKeepingNothing() {
  return [
    scriptedConversations({ store: new MemoryConversationStore(), replies: [] }).conversations,
    scriptedConversations({ replies: [] }).conversations,
  ];
}

/**
 * Test-only: writes the first stream entry of a stored conversation, its main session started in
 * `state`: `idle` for one that ended well (it takes the next prompt), `running` for one the
 * process left mid-run.
 */
export async function seedMainSession(params: {
  store: MemoryConversationStore;
  id: ConversationId;
  state: 'idle' | 'running';
  /** The session's title in the stream (default `Chat`). */
  title?: string;
}): Promise<void> {
  const { store, id, state, title = 'Chat' } = params;

  await keepSeeding({
    store,
    id,
    entries: [
      {
        seq: 0,
        at: 1,
        sessionId: MAIN,
        kind: 'update',
        update: {
          type: 'session_started',
          session: { id: MAIN, rootId: MAIN, depth: 1, title, state, startedAt: 1 },
        },
      },
    ],
  });
}

/** Test-only: adds `entries` to the stream of the earlier form (`seedStream` replaces it). */
export async function keepSeeding(params: {
  store: MemoryConversationStore;
  id: ConversationId;
  entries: readonly LegacyStreamEntry[];
}): Promise<void> {
  const { store, id, entries } = params;
  const seeded: LegacyStreamEntry[] = [];

  for await (const entry of store.legacyStream(id).read()) seeded.push(entry);

  store.seedStream({ id, entries: [...seeded, ...entries] });
}

/**
 * Test-only: writes the stream entries of a sub-agent of the stored main session, from `firstSeq`
 * (after `seedMainSession`), and returns the next free `seq`: started, and ended with `outcome` unless it is left `running`, as a
 * process that ended mid-run leaves it. Its own history is `messages`.
 */
export async function seedAgentSession(params: {
  store: MemoryConversationStore;
  id: ConversationId;
  agent: string;
  outcome: RunOutcome | 'running';
  messages?: readonly HistoryMessage[];
  /** The stream `seq` its first entry gets (default 1, after the main session's). */
  firstSeq?: number;
}): Promise<number> {
  const { store, id, agent, outcome, messages = [], firstSeq = 1 } = params;
  const session = sessionIdSchema.parse(agent);
  const info = {
    id: session,
    parentId: MAIN,
    startedByCall: callIdSchema.parse(`call-${agent}`),
    rootId: MAIN,
    depth: 2,
    title: `Agent ${agent}`,
    startedAt: 2,
  };
  const entry = (seq: number, update: SessionUpdate): LegacyStreamEntry => ({
    seq,
    at: 2,
    sessionId: session,
    kind: 'update',
    update,
  });

  const started = entry(firstSeq, {
    type: 'session_started',
    session: { ...info, state: 'running' },
  });

  await store
    .history({ id, session })
    .append(messages.map((message, index) => ({ seq: index, entry: message })));

  if (outcome === 'running') {
    await keepSeeding({ store, id, entries: [started] });

    return firstSeq + 1;
  }

  const ended = entry(firstSeq + 1, {
    type: 'session_ended',
    session: { ...info, state: outcome, lastOutcome: outcome, endedAt: 3 },
  });

  await keepSeeding({ store, id, entries: [started, ended] });

  return firstSeq + 2;
}

/**
 * Test-only: lets what conversation `id` was told be written, as an app waits for its disk: its
 * channels are flushed as a close does, then the host's own queued writes get their turn.
 */
export async function settledOf(params: {
  conversations: Conversations;
  id: ConversationId;
}): Promise<void> {
  const { harness } = params.conversations.get(params.id);

  await harness.nodeChannels?.flush();
  await harness.treeChannel?.flush();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** Test-only: the `seq` of every record in conversation `id`'s main history log, in order. */
export async function loggedSeqs(params: {
  store: MemoryConversationStore;
  id: ConversationId;
}): Promise<number[]> {
  const seqs: number[] = [];

  for await (const record of params.store.history({ id: params.id }).read()) seqs.push(record.seq);

  return seqs;
}
