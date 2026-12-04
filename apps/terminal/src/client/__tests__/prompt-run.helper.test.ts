import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AttachedSource } from '@sheavly/client/attach/attach.types';
import { agentClosed, agentEvent, agentRunStarted } from '@sheavly/client/testing/frames.fake';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import { PROMPT_MESSAGE, startedAnswer } from '../../chat/testing/prompt-answers.fake.js';
import { openOnFake } from '../../testing/remote-conversation.fake.js';
import { CHANNEL_CLOSED_BEFORE_DONE, PROMPT_STOP_WAIT_MS } from '../client.constants.js';
import { sendPrompt } from '../prompt-run.helper.js';
import { RunEndWatch } from '../run-end.service.js';

const SESSION = { id: 'agent-1', rootId: 'agent-1', depth: 1 };
const CHANNEL = 'agent-1';

afterEach(() => vi.useRealTimers());

const runStarted = (): AttachedSource =>
  channelEntrySchema.parse(
    agentRunStarted({
      name: CHANNEL,
      n: 1,
      cause: 'prompt',
      messageId: PROMPT_MESSAGE,
      text: 'hi',
    }),
  );

const event = (body: object): AttachedSource =>
  channelEntrySchema.parse(agentEvent({ name: CHANNEL, n: 2, event: body }));

const done = (reason: 'completed' | 'failed' | 'interrupted'): AttachedSource =>
  event({ seq: 3, type: 'done', reason, session: SESSION });

/** A conversation on a fake backend whose answer to a prompt runs `script` against a watch. */
async function conversationRunning(script: (watch: RunEndWatch) => void) {
  const watch = new RunEndWatch();
  const opened = await openOnFake({
    handlers: {
      sendPrompt: () => {
        script(watch);

        return startedAnswer();
      },
      stopPrompt: () => undefined,
    },
  });

  return { ...opened, watch };
}

/** A prompt sent to a backend whose run starts and never ends, once the backend has it. */
async function sendingARunThatNeverEnds(signal: AbortSignal) {
  const { conversation, watch, server } = await conversationRunning((heard) => {
    heard.hear(runStarted());
  });
  const sending = sendPrompt({ conversation, watch, text: 'hi', signal });

  await vi.waitFor(() => expect(server.calls.map(({ name }) => name)).toContain('sendPrompt'));

  return { watch, server, sending };
}

describe('sending a prompt and waiting for its run to end', () => {
  it('resolves with the node that carries the run and how the run ended', async () => {
    const { conversation, watch } = await conversationRunning((heard) => {
      setTimeout(() => {
        heard.hear(runStarted());
        heard.hear(done('completed'));
      }, 0);
    });
    const sent = await sendPrompt({
      conversation,
      watch,
      text: 'hi',
      signal: new AbortController().signal,
    });

    expect(sent).toEqual({
      node: 'agent-1',
      ended: { outcome: 'completed', error: undefined },
    });
  });

  it('finds a run that ended before the backend answered the prompt', async () => {
    const { conversation, watch } = await conversationRunning((heard) => {
      heard.hear(runStarted());
      heard.hear(done('completed'));
    });

    expect(
      (await sendPrompt({ conversation, watch, text: 'hi', signal: new AbortController().signal }))
        .ended,
    ).toMatchObject({ outcome: 'completed' });
  });

  it('throws a failed run with the message it answers and the reason the loop gave', async () => {
    const { conversation, watch } = await conversationRunning((heard) => {
      heard.hear(runStarted());
      heard.hear(event({ seq: 2, type: 'run_failed', error: 'boom', session: SESSION }));
      heard.hear(done('failed'));
    });

    await expect(
      sendPrompt({ conversation, watch, text: 'hi', signal: new AbortController().signal }),
    ).rejects.toThrow(`[message ${PROMPT_MESSAGE}] boom`);
  });

  it('throws a failed run that gave no reason with a message that points at the backend log', async () => {
    const { conversation, watch } = await conversationRunning((heard) => {
      heard.hear(runStarted());
      heard.hear(done('failed'));
    });

    await expect(
      sendPrompt({ conversation, watch, text: 'hi', signal: new AbortController().signal }),
    ).rejects.toThrow('The model run failed before completing');
  });

  it('throws when the main agent’s channel closes before the run’s done, instead of waiting for ever', async () => {
    const { conversation, watch } = await conversationRunning((heard) => {
      heard.hear(runStarted());
      heard.hear(channelEntrySchema.parse(agentClosed({ name: CHANNEL, n: 3, lost: true })));
    });

    await expect(
      sendPrompt({ conversation, watch, text: 'hi', signal: new AbortController().signal }),
    ).rejects.toThrow(`[message ${PROMPT_MESSAGE}] ${CHANNEL_CLOSED_BEFORE_DONE}`);
  });

  it('throws the backend’s refusal of the send, with its code', async () => {
    const { conversation } = await openOnFake({
      handlers: { sendPrompt: () => ({ refuse: { status: 409, code: 'cannot_queue' } }) },
    });

    await expect(
      sendPrompt({
        conversation,
        watch: new RunEndWatch(),
        text: 'hi',
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ name: 'RefusedError', code: 'cannot_queue' });
  });

  it('asks the backend to stop the prompt when its signal aborts, and still gets the run’s own end', async () => {
    const stop = new AbortController();
    const { watch, server, sending } = await sendingARunThatNeverEnds(stop.signal);

    stop.abort();
    await vi.waitFor(() => expect(server.calls.map(({ name }) => name)).toContain('stopPrompt'));
    // The backend answers the stop with the run's `done`, as the real one does.
    watch.hear(done('interrupted'));

    expect((await sending).ended).toEqual({ outcome: 'interrupted', error: undefined });
  });

  it('gives up waiting for the end of a stopped prompt after PROMPT_STOP_WAIT_MS', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    const stop = new AbortController();
    const { sending } = await sendingARunThatNeverEnds(stop.signal);

    stop.abort();
    await vi.advanceTimersByTimeAsync(PROMPT_STOP_WAIT_MS);

    expect(await sending).toEqual({ node: 'agent-1', ended: undefined });
  });

  it('sends nothing when its signal has already aborted', async () => {
    const left = new AbortController();
    const { conversation, watch, server } = await conversationRunning(() => undefined);

    left.abort(new Error('left'));
    server.calls.length = 0;

    await expect(
      sendPrompt({ conversation, watch, text: 'hi', signal: left.signal }),
    ).rejects.toThrow('left');
    expect(server.calls).toEqual([]);
  });
});
