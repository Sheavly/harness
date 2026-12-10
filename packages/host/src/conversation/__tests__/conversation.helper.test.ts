import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { describe, expect, it, vi } from 'vitest';
import type { Hook } from '@sheavly/core/hook/hook.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { StreamEvent } from '@sheavly/core/message/message.types';
import type { Provider } from '@sheavly/core/provider/provider.types';
import { defineHook } from '@sheavly/core/hook/hook.utils';
import { streamAgent } from '@sheavly/loop/stream-agent/stream-agent.helper';
import { startTaskTool } from '@sheavly/runtime/testing/start-task.fake';
import { blockTool } from '@sheavly/runtime/testing/block-tool.fake';
import { scriptedProvider } from '@sheavly/testing/provider/scripted-provider.fake';
import { toolCall } from '@sheavly/testing/provider/routed-provider.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import type { Message } from '@sheavly/protocol/message/message.types';
import type { SessionUpdate } from '@sheavly/runtime/sessions/sessions.types';
import { createHarness } from '../../host/host.helper.js';
import { CLOSE_SETTLE_MS } from '../conversation.constants.js';
import { createConversation } from '../conversation.helper.js';

const say = (text: string): StreamEvent[] => [
  { type: 'text_delta', text },
  { type: 'done', stopReason: 'end_turn' },
];
const callTool = (id: string, name: string, input: Record<string, unknown> = {}): StreamEvent[] => [
  toolCall({ id, name, input }),
  { type: 'done', stopReason: 'tool_use' },
];

/** A conversation on a scripted model, recording every session update as `type:state`. */
function setup(responses: StreamEvent[][], history: Message[] = [], hooks: Hook[] = []) {
  const seen: string[] = [];
  const requests: string[][] = [];
  const scripted = scriptedProvider(responses);
  const provider: Provider = {
    stream: (request) => {
      requests.push(request.messages.map((m) => `${m.role}:${m.role === 'tool' ? '' : m.content}`));

      return scripted.stream(request);
    },
  };
  const harness = createHarness({ provider, title: 'Chat' });

  harness.sessions.subscribe((u: SessionUpdate) => seen.push(`${u.type}:${u.session.state}`));

  const conversation = createConversation({
    harness,
    run: streamAgent,
    tools: [blockTool, startTaskTool(harness.tasks)],
    hooks,
    messages: history,
  });

  return { harness, conversation, seen, requests };
}

/** A conversation whose first prompt started a service that is still running. */
async function withRunningService() {
  const world = setup([
    callTool('t1', 'start_task', { ms: 60_000, backgroundKind: 'service' }),
    say('started'),
  ]);

  await collect(world.conversation.send('start'));

  return world;
}

/** Asks the user to approve a command for the main session; the returned check settles once it is refused for a close. */
function askApprovalRefusedAtClose(params: {
  harness: ReturnType<typeof setup>['harness'];
  callId: string;
}): Promise<void> {
  const { harness, callId } = params;

  harness.approvals.subscribe(() => undefined);

  const asked = harness.approvals.request({
    callId: callIdSchema.parse(callId),
    sessionId: harness.mainSession.id,
    tool: 'run_command',
    command: 'git push',
    concerns: [],
    signal: new AbortController().signal,
  });

  return expect(asked).rejects.toMatchObject({ reason: 'session_ended' });
}

/**
 * After a prompt stopped mid-tool-call: history holds the call and its placeholder result, and the
 * next prompt continues from it.
 */
async function expectContinuesAfterStop(
  params: Pick<ReturnType<typeof setup>, 'conversation' | 'requests'>,
) {
  const { conversation, requests } = params;

  expect(conversation.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool']);
  await collect(conversation.send('go on'));
  expect(requests[1]).toEqual(['user:wait', 'assistant:', 'tool:', 'user:go on']);
}

describe('a conversation', () => {
  it('runs two prompts in one session, the second on the first one’s history', async () => {
    const { harness, conversation, seen, requests } = setup([say('hello'), say('again')]);

    const first = await collect(conversation.send('hi'));
    const second = await collect(conversation.send('and now?'));

    expect(requests[1]).toEqual(['user:hi', 'assistant:hello', 'user:and now?']);
    expect(first.at(-1)).toMatchObject({ type: 'done', session: harness.mainSession });
    expect(second.at(-1)).toMatchObject({ type: 'done', session: harness.mainSession });
    expect(conversation.messages.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
    expect(seen).toEqual(['session_idle:idle', 'session_resumed:running', 'session_idle:idle']);
    expect(harness.sessions.list()).toHaveLength(1);
  });

  it('continues from saved history in a new session, and keeps its history after closing', async () => {
    const saved: Message[] = [
      { role: 'user', content: 'earlier' },
      { role: 'assistant', content: 'noted', toolCalls: [] },
    ];
    const { conversation, requests } = setup([say('welcome back')], saved);

    await collect(conversation.send('remember?'));
    await conversation.close();

    expect(requests[0]).toEqual(['user:earlier', 'assistant:noted', 'user:remember?']);
    expect(conversation.messages).toHaveLength(4);
  });

  it('marks the prompts a person sends as theirs, and nothing a hook adds', async () => {
    const addsContext = defineHook({
      name: 'adds-context',
      sessionStart: async ({ addContext }) => addContext('see #265'),
    });
    const { conversation } = setup([say('hello')], [], [addsContext]);

    await collect(conversation.send('hi'));

    const users = conversation.messages.filter((message) => message.role === 'user');

    expect(users).toMatchObject([{ content: 'hi', origin: 'user' }, { content: 'see #265' }]);
    expect(users[1]).not.toHaveProperty('origin');
  });

  it('refuses a prompt while one runs, and once closed', async () => {
    const { conversation } = setup([say('slow'), say('later')]);
    const first = conversation.send('first');

    expect(conversation.running).toBe(true);
    expect(() => conversation.send('too soon')).toThrow(
      expect.objectContaining({ reason: 'session_running' }),
    );
    await collect(first);
    await conversation.close();
    expect(() => conversation.send('after')).toThrow(
      expect.objectContaining({ reason: 'session_ended' }),
    );
  });

  it('stops an aborted prompt with valid history, and the next prompt continues from it', async () => {
    const { conversation, requests } = setup([callTool('b1', 'block'), say('carried on')]);
    const stop = new AbortController();

    await collect(
      (async function* () {
        for await (const event of conversation.send('wait', { signal: stop.signal })) {
          if (event.type === 'tool_call_started') stop.abort();
          yield event;
        }
      })(),
    );
    await expectContinuesAfterStop({ conversation, requests });
  });

  it('stops a prompt the caller breaks off, keeps its history, and takes the next one', async () => {
    const { conversation, requests } = setup([callTool('b1', 'block'), say('next')]);

    for await (const event of conversation.send('wait')) {
      if (event.type === 'tool_call_started') break;
    }

    expect(conversation.running).toBe(false);
    await expectContinuesAfterStop({ conversation, requests });
  });

  it('runs sessionStart hooks once for the conversation, not on every prompt', async () => {
    const rules = defineHook({
      name: 'rules',
      sessionStart: async ({ addContext }) => addContext('house rules'),
    });
    const { conversation } = setup([say('one'), say('two')], [], [rules]);

    await collect(conversation.send('hi'));
    await collect(conversation.send('again'));

    expect(
      conversation.messages.filter((m) => 'content' in m && m.content === 'house rules'),
    ).toHaveLength(1);
  });

  it('reports a background task from one prompt in the next', async () => {
    const { harness, conversation, requests } = setup([
      callTool('t1', 'start_task', { ms: 20, output: 'built', backgroundKind: 'service' }),
      say('started it'),
      say('it finished'),
    ]);

    await collect(conversation.send('start the build'));
    await until(() => harness.tasks.hasUnreported);
    const next = await collect(conversation.send('how did it go?'));

    expect(next.some((event) => event.type === 'task_completed')).toBe(true);
    expect(requests[2]?.some((line) => line.includes('built'))).toBe(true);
  });

  it('makes every close() wait for the same cleanup', async () => {
    const { harness, conversation } = await withRunningService();
    const first = conversation.close();
    const second = conversation.close();

    await second;
    expect(harness.tasks.runningCount).toBe(0);
    // Not ended: a kept conversation goes on under the same session and node when it is reopened.
    expect(harness.sessions.get(harness.mainSession.id)).toMatchObject({
      state: 'idle',
      lastOutcome: 'completed',
    });
    await first;
  });

  it('gives up what the main session still asked of the user when it closes: its approvals are cancelled', async () => {
    const { harness, conversation } = setup([say('hi')]);

    const refused = askApprovalRefusedAtClose({ harness, callId: 'call_1' });

    await conversation.close();
    await refused;
  });

  it('cancels a pending approval at once on close, before the run settles, so it cannot hold the settle', async () => {
    const { harness, conversation } = setup([callTool('b1', 'block')]);
    const running = collect(conversation.send('block'));

    const refused = askApprovalRefusedAtClose({ harness, callId: 'call_2' });

    await until(() => harness.approvals.pending().length === 1);

    const closing = conversation.close();

    // Nothing has awaited yet: the run is still settling, and the approval is already given up.
    expect(conversation.running).toBe(true);
    expect(harness.approvals.pending()).toEqual([]);
    await closing;
    await refused;
    await running;
  });

  it('still cancels the tasks when cancelling the approvals throws, and throws that first error', async () => {
    const { harness, conversation } = await withRunningService();

    expect(harness.tasks.runningCount).toBe(1);
    vi.spyOn(harness.approvals, 'cancelSession').mockImplementation(() => {
      throw new Error('cancel failed');
    });

    await expect(conversation.close()).rejects.toThrow('cancel failed');
    expect(harness.tasks.runningCount).toBe(0);
  });

  it('closing stops the running prompt and its tasks, and leaves the session idle, interrupted', async () => {
    const { harness, conversation, seen } = setup([
      callTool('t1', 'start_task', { ms: 60_000, backgroundKind: 'service' }),
      say('started'),
      callTool('b1', 'block'),
    ]);

    await collect(conversation.send('start'));
    expect(harness.tasks.runningCount).toBe(1);
    const running = collect(conversation.send('block'));

    await until(() => seen.includes('session_resumed:running'));
    await conversation.close();

    const events = await running;

    expect(events.at(-1)).toMatchObject({ type: 'done', reason: 'interrupted' });
    expect(harness.tasks.runningCount).toBe(0);
    // The run ended with its `done` and left the session idle: closing waited for it.
    expect(harness.sessions.get(harness.mainSession.id)).toMatchObject({
      state: 'idle',
      lastOutcome: 'interrupted',
    });
    expect(seen.at(-1)).toBe('session_idle:idle');
    expect(seen.some((update) => update.startsWith('session_ended'))).toBe(false);
  });

  it('stops waiting for a run nobody reads once CLOSE_SETTLE_MS has passed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    try {
      const { conversation } = setup([callTool('b1', 'block')]);
      const events = conversation.send('block')[Symbol.asyncIterator]();

      // Read up to the tool, then stop pulling: the run cannot end until someone reads on.
      for (let next = await events.next(); !next.done; next = await events.next()) {
        if (next.value.type === 'tool_call_started') break;
      }

      let closed = false;
      const closing = conversation.close().then(() => (closed = true));

      await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS - 1);
      expect(closed).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await closing;
      expect(closed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a long conversation's run feed", () => {
  /** What the run feed carried (JSON characters) over `prompts` prompts of 1,000 characters. */
  async function feedSize(prompts: number): Promise<number> {
    const text = 'x'.repeat(1000);
    const harness = createHarness({
      provider: scriptedProvider(Array.from({ length: prompts }, () => say(text))),
      title: 'Chat',
    });
    const conversation = createConversation({ harness, run: streamAgent, tools: [] });
    let size = 0;

    harness.sessions.subscribeRun((record) => (size += JSON.stringify(record).length));

    for (let index = 0; index < prompts; index++) await collect(conversation.send(text));

    await conversation.close();

    return size;
  }

  it('grows with the conversation, not with its square: no done keeps the history', async () => {
    const [ten, twenty] = [await feedSize(10), await feedSize(20)];

    // Twice the prompts, about twice the feed. With each done holding the history so far,
    // it would be about four times.
    expect(twenty / ten).toBeLessThan(2.5);
  });
});
