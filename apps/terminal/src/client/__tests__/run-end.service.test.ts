import { describe, expect, it } from 'vitest';
import type { AttachedSource } from '@sheavly/client/attach/attach.types';
import {
  agentClosed as agentClosedFrame,
  agentEvent,
  agentItem,
  agentRunStarted,
  treeEntry,
} from '@sheavly/client/testing/frames.fake';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { PROMPT_MESSAGE } from '../../chat/testing/prompt-answers.fake.js';
import { itemIdOf } from '../../testing/item-feed.fake.js';
import { CHANNEL_CLOSED_BEFORE_DONE } from '../client.constants.js';
import { RunEndWatch } from '../run-end.service.js';

const OTHER_MESSAGE = messageIdSchema.parse('00000000-0000-4000-8000-0000000000ee');
const SESSION = { id: 'a1', rootId: 'a1', depth: 1 };
const never = () => new AbortController().signal;

const started = (params: {
  channel?: string;
  cause?: 'prompt' | 'wake';
  messageId?: typeof PROMPT_MESSAGE;
}): AttachedSource => {
  const { channel = 'a1', cause = 'prompt', messageId = PROMPT_MESSAGE } = params;

  return channelEntrySchema.parse(
    agentRunStarted({
      name: channel,
      n: 1,
      cause,
      messageId,
      ...(cause === 'prompt' && { text: 'go' }),
    }),
  );
};

const eventEntry = (params: { channel?: string; event: object }): AttachedSource =>
  channelEntrySchema.parse(agentEvent({ name: params.channel ?? 'a1', n: 2, event: params.event }));

const done = (params: { channel?: string; reason?: 'completed' | 'failed' | 'interrupted' } = {}) =>
  eventEntry({
    ...(params.channel !== undefined && { channel: params.channel }),
    event: { seq: 5, type: 'done', reason: params.reason ?? 'completed', session: SESSION },
  });

const agentClosed = (params: { name: string; n: number; lost?: boolean }): AttachedSource =>
  channelEntrySchema.parse(agentClosedFrame(params));

const failed = (error: string) =>
  eventEntry({ event: { seq: 4, type: 'run_failed', error, session: SESSION } });

describe('RunEndWatch', () => {
  it('resolves with how the run that answers a prompt ended, once its done is heard', async () => {
    const watch = new RunEndWatch();
    const ended = watch.ended({ messageId: PROMPT_MESSAGE, node: 'a1', signal: never() });

    watch.hear(started({}));
    watch.hear(done());

    expect(await ended).toEqual({ outcome: 'completed', error: undefined });
  });

  it('knows a run that ended before anyone asked for it', async () => {
    const watch = new RunEndWatch();

    watch.hear(started({}));
    watch.hear(done({ reason: 'interrupted' }));

    expect(await watch.ended({ messageId: PROMPT_MESSAGE, node: 'a1', signal: never() })).toEqual({
      outcome: 'interrupted',
      error: undefined,
    });
  });

  it('gives a failed run’s reason, which its run_failed said before its one done', async () => {
    const watch = new RunEndWatch();

    watch.hear(started({}));
    watch.hear(failed('model fell over'));
    watch.hear(done({ reason: 'failed' }));

    expect(await watch.ended({ messageId: PROMPT_MESSAGE, node: 'a1', signal: never() })).toEqual({
      outcome: 'failed',
      error: 'model fell over',
    });
  });

  it('does not end a run at its run_failed: the done that follows is its end', async () => {
    const watch = new RunEndWatch();
    const ended = watch.ended({ messageId: PROMPT_MESSAGE, node: 'a1', signal: never() });
    let settled = false;

    void ended.then(() => (settled = true));
    watch.hear(started({}));
    watch.hear(failed('boom'));
    await Promise.resolve();
    expect(settled).toBe(false);

    watch.hear(done({ reason: 'failed' }));
    expect(await ended).toMatchObject({ outcome: 'failed' });
  });

  it('finds each run by the message it answers, not by the order of the dones', async () => {
    const watch = new RunEndWatch();

    watch.hear(started({}));
    watch.hear(done());
    watch.hear(started({ messageId: OTHER_MESSAGE }));
    watch.hear(failed('second'));
    watch.hear(done({ reason: 'failed' }));

    expect(
      await watch.ended({ messageId: PROMPT_MESSAGE, node: 'a1', signal: never() }),
    ).toMatchObject({
      outcome: 'completed',
    });
    expect(
      await watch.ended({ messageId: OTHER_MESSAGE, node: 'a1', signal: never() }),
    ).toMatchObject({
      outcome: 'failed',
      error: 'second',
    });
  });

  it('takes the run that delivers background work for no prompt’s, though it names the same message', async () => {
    const watch = new RunEndWatch();
    const ended = watch.ended({ messageId: PROMPT_MESSAGE, node: 'a1', signal: never() });

    watch.hear(started({ cause: 'wake' }));
    watch.hear(done({ reason: 'failed' }));

    expect(watch.lastOutcome('a1')).toBe('failed');

    watch.hear(started({}));
    watch.hear(done());
    expect(await ended).toMatchObject({ outcome: 'completed' });
  });

  it('keeps the last outcome of each agent’s channel apart', () => {
    const watch = new RunEndWatch();

    watch.hear(started({ channel: 'a2', messageId: OTHER_MESSAGE }));
    watch.hear(done({ channel: 'a2', reason: 'failed' }));
    watch.hear(started({}));
    watch.hear(done());

    expect(watch.lastOutcome('a1')).toBe('completed');
    expect(watch.lastOutcome('a2')).toBe('failed');
    expect(watch.lastOutcome('a3')).toBeUndefined();
  });

  it('resolves with nothing when the signal aborts first, and at once when it already has', async () => {
    const watch = new RunEndWatch();
    const leave = new AbortController();
    const waiting = watch.ended({ messageId: PROMPT_MESSAGE, node: 'a1', signal: leave.signal });

    leave.abort();
    expect(await waiting).toBeUndefined();
    expect(
      await watch.ended({ messageId: OTHER_MESSAGE, node: 'a1', signal: leave.signal }),
    ).toBeUndefined();
  });

  it('ends a run as failed, saying why, when its agent’s channel closes before its done', async () => {
    const watch = new RunEndWatch();

    watch.hear(started({}));

    const waiting = watch.ended({ messageId: PROMPT_MESSAGE, node: 'a1', signal: never() });

    watch.hear(agentClosed({ name: 'a1', n: 3, lost: true }));

    expect(await waiting).toEqual({ outcome: 'failed', error: CHANNEL_CLOSED_BEFORE_DONE });
  });

  it('keeps the end of a run whose done came before its channel closed', async () => {
    const watch = new RunEndWatch();

    watch.hear(started({}));
    watch.hear(done());
    watch.hear(agentClosed({ name: 'a1', n: 4 }));

    expect(await watch.ended({ messageId: PROMPT_MESSAGE, node: 'a1', signal: never() })).toEqual({
      outcome: 'completed',
      error: undefined,
    });
  });

  it('ends a prompt whose run never started when its agent’s channel closes, even before it is asked for', async () => {
    const watch = new RunEndWatch();
    const waiting = watch.ended({ messageId: PROMPT_MESSAGE, node: 'a1', signal: never() });

    watch.hear(agentClosed({ name: 'a1', n: 1 }));
    expect(await waiting).toMatchObject({ outcome: 'failed', error: CHANNEL_CLOSED_BEFORE_DONE });

    const late = new RunEndWatch();

    late.hear(agentClosed({ name: 'a1', n: 1 }));
    expect(
      await late.ended({ messageId: OTHER_MESSAGE, node: 'a1', signal: never() }),
    ).toMatchObject({ outcome: 'failed', error: CHANNEL_CLOSED_BEFORE_DONE });
  });

  it('does not end a run when another node’s channel closes', async () => {
    const watch = new RunEndWatch();
    const leave = new AbortController();
    const waiting = watch.ended({ messageId: PROMPT_MESSAGE, node: 'a1', signal: leave.signal });

    watch.hear(agentClosed({ name: 'a2', n: 3 }));
    leave.abort();

    expect(await waiting).toBeUndefined();
  });

  it('reads only an agent’s channel entries', async () => {
    const watch = new RunEndWatch();
    const item = channelEntrySchema.parse(
      agentItem({
        name: 'a1',
        n: 3,
        item: { kind: 'message', id: itemIdOf(1), text: 'Hi', reason: 'completed' },
      }),
    );
    const notice = treeChannelEntrySchema.parse(
      treeEntry({ n: 4, type: 'storage_failed', fields: { error: 'disk' } }),
    );

    watch.hear(item);
    watch.hear(notice);
    watch.hear(done());

    expect(watch.lastOutcome('a1')).toBe('completed');
    expect(watch.lastOutcome('tree')).toBeUndefined();
  });
});
