import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { describe, expect, it } from 'vitest';
import { ConversationsError } from '../../errors/conversations.errors.js';
import { frameOf, taken } from '../../testing/live-world.fake.js';
import { ranOnePrompt } from '../../testing/stored-conversation.fake.js';
import { followLiveFrames } from '../live-frames.helper.js';

const STREAM = 'cam.view';

/** A kept conversation that ran a prompt, with `STREAM` open as an extension's host tells its hub. */
async function withOpenStream() {
  const { id, conversations } = await ranOnePrompt(new MemoryConversationStore());
  const { live } = conversations.get(id).harness;

  live.sink.open(STREAM);

  const follow = (signal?: AbortSignal) =>
    followLiveFrames({ live: conversations.get(id), streams: [STREAM], signal });

  return { id, conversations, live, follow };
}

describe('followLiveFrames', () => {
  it('gives the frames pushed after the call, the newest one when the reader is slow', async () => {
    const { live, follow } = await withOpenStream();
    const reader = follow();

    for (let seq = 0; seq < 10; seq += 1) live.sink.frame(frameOf({ stream: STREAM, seq }));

    expect(await taken({ reader, count: 1 })).toEqual([9]);
    await reader.return?.();
  });

  it('ends when its signal aborts', async () => {
    const { follow } = await withOpenStream();
    const controller = new AbortController();
    const reading = follow(controller.signal).next();

    controller.abort();

    expect(await reading).toEqual({ done: true, value: undefined });
  });

  it('ends when the conversation closes, and a closed one is not_found', async () => {
    const { id, conversations, follow } = await withOpenStream();
    const reading = follow().next();

    await conversations.close(id);

    expect(await reading).toEqual({ done: true, value: undefined });
    expect(() => follow()).toThrow(ConversationsError);
  });
});
