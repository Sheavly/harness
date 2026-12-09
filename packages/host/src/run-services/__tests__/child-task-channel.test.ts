import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { StreamEvent } from '@sheavly/core/message/message.types';
import type { Provider, ProviderRequest } from '@sheavly/core/provider/provider.types';
import { CHILD_SESSIONS } from '@sheavly/extension/run-services/run-services.utils';
import { runSession } from '@sheavly/loop/stream-agent/stream-agent.helper';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { callIdSchema, messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { MAX_QUEUED_LINE_CHARS } from '@sheavly/protocol/server/server.constants';
import type { SessionId, SessionRef } from '@sheavly/protocol/session/session.types';
import { ConversationOrder } from '@sheavly/runtime/nodes/conversation-order.service';
import { conversationId } from '@sheavly/runtime/testing/stored-conversation.fake';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { scriptedProvider } from '@sheavly/testing/provider/scripted-provider.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { say } from '../../testing/conversations.fake.js';
import { outlineOf } from '../../testing/main-channel.fake.js';
import { scopeRun } from '../../testing/scope-run.fake.js';

const TASK = 'review the parser and say what is wrong with it';
const seed = (content: string, id = messageIdSchema.parse(randomUUID())): HistoryMessage[] => [
  { role: 'user', id, content, at: 1 },
];

/** A real host over a store, with one extension `a` holding the child-sessions scope. */
async function world(replies: StreamEvent[][]) {
  const store = new MemoryConversationStore();
  const run = scopeRun({
    runSession,
    channels: {
      order: new ConversationOrder(),
      log: (channel) => store.channel({ id: conversationId, channel }),
    },
  });
  const scripted = scriptedProvider(replies);
  const sent: ProviderRequest['messages'][] = [];
  const provider: Provider = {
    stream: (request) => {
      sent.push(request.messages);

      return scripted.stream(request);
    },
  };

  await run.activate([
    { name: 'a', requires: [CHILD_SESSIONS.name], grants: ['sub-agent:create'] },
  ]);

  const scope = run.servicesOf('a').get(CHILD_SESSIONS);
  const start = (parentId: SessionId, id: string): SessionRef =>
    scope.startChild({ parentId, startedByCall: callIdSchema.parse(id), title: id });
  const runChild = (child: SessionRef, messages: HistoryMessage[]) =>
    scope.runChild({
      child,
      provider,
      tools: [],
      hooks: [],
      instructions: 'be brief',
      messages,
      signal: new AbortController().signal,
    });
  const channelOf = async (child: SessionRef) => {
    const node = run.harness.sessions.nodeIdOf(child.id) ?? '';

    await run.harness.nodeChannels?.flush();

    return (await readChannel({ store, id: conversationId, channel: node })).map((entry) =>
      channelEntrySchema.parse(entry),
    );
  };

  return { run, sent, start, runChild, channelOf, main: run.harness.mainSession };
}

describe('the channel of a sub-agent', () => {
  it('says what it was asked right after it opened, before anything it says or does', async () => {
    const { start, runChild, channelOf, main } = await world([say('found a bug')]);
    const messages = seed(TASK);
    const child = start(main.id, 'c1');

    await runChild(child, messages);

    const entries = await channelOf(child);

    expect(outlineOf(entries).slice(0, 3)).toEqual([
      'opened',
      'run_started:prompt',
      'item:message',
    ]);
    expect(entries[1]).toMatchObject({
      type: 'run_started',
      cause: 'prompt',
      text: TASK,
      messageId: messages[0]?.role === 'user' ? messages[0].id : undefined,
      cursor: 's1',
    });
    expect(entries.map((entry) => entry.cursor)).toEqual(
      entries.map((_entry, index) => `s${String(index)}`),
    );
    // The run ends the channel's story with its `done`; the child is idle, not closed, so its
    // channel stays open for the next run.
    expect(entries.at(-1)).toMatchObject({ type: 'event' });
    expect(entries.some((entry) => entry.type === 'closed')).toBe(false);
  });

  it('cuts a task longer than a prompt line as the main agent’s prompt is cut', async () => {
    const { start, runChild, channelOf, main } = await world([say('ok')]);
    const long = 'x'.repeat(MAX_QUEUED_LINE_CHARS + 500);
    const child = start(main.id, 'c1');

    await runChild(child, seed(long));

    expect((await channelOf(child))[1]).toMatchObject({
      type: 'run_started',
      text: long.slice(0, MAX_QUEUED_LINE_CHARS),
    });
  });

  it('sends the model the task once: the channel records it and is never read back', async () => {
    const { sent, start, runChild, main } = await world([say('done')]);

    await runChild(start(main.id, 'c1'), seed(TASK));

    expect(sent).toHaveLength(1);
    expect(sent[0]?.filter((message) => message.role === 'user')).toMatchObject([
      { content: TASK },
    ]);
  });

  it('starts a sub-agent’s own sub-agent’s channel with its own task', async () => {
    const { start, runChild, channelOf, main } = await world([say('inner'), say('outer')]);
    const outer = start(main.id, 'outer');
    const inner = start(outer.id, 'inner');

    await runChild(inner, seed('inner task'));
    await runChild(outer, seed('outer task'));

    expect((await channelOf(inner))[1]).toMatchObject({ type: 'run_started', text: 'inner task' });
    expect((await channelOf(outer))[1]).toMatchObject({ type: 'run_started', text: 'outer task' });
  });

  it('has its task and its end when it ends at once, with no reply', async () => {
    const { start, runChild, channelOf, main } = await world([
      [{ type: 'done', stopReason: 'end_turn' }],
    ]);
    const child = start(main.id, 'c1');

    await runChild(child, seed(TASK));

    const outline = outlineOf(await channelOf(child));

    expect(outline.slice(0, 2)).toEqual(['opened', 'run_started:prompt']);
    expect(outline.at(-1)).toBe('event:done');
    expect(outline).not.toContain('closed');
    expect(outline).not.toContain('item:message');
  });

  it('writes no task for a seed that is not a user message with an id, and reads as before', async () => {
    const { start, runChild, channelOf, main } = await world([say('ok')]);
    const child = start(main.id, 'c1');

    await runChild(child, [{ role: 'user', content: TASK, at: 1 }]);

    const outline = outlineOf(await channelOf(child));

    expect(outline[0]).toBe('opened');
    expect(outline).not.toContain('run_started:prompt');
    expect(outline.at(-1)).toBe('event:done');
    expect(outline).not.toContain('closed');
  });
});
