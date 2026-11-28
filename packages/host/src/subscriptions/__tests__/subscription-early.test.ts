import { describe, expect, it } from 'vitest';
import { agentEventSchema } from '@sheavly/protocol/event/event.validator';
import { pausedStart, plain, rest } from '../../testing/subscription-world.fake.js';
import { MAX_EARLY_BYTES } from '../subscriptions.constants.js';

/** The size of the content of each tool result: an entry that fits, and not by much. */
const RESULT_CHARS = 60_000;

type Started = Awaited<ReturnType<typeof pausedStart>>;

/** Stores `count` tool results, each close to the most an entry holds, while the read waits. */
async function storeResults(params: { world: Started['world']; count: number }) {
  const { world, count } = params;

  for (let seq = 0; seq < count; seq += 1) {
    world.sessions.publish({
      sessionId: world.main.id,
      event: agentEventSchema.parse({
        seq,
        type: 'tool_result',
        call: { id: 'call_1', name: 'read_file', input: { path: 'a.ts' } },
        description: 'reading a.ts',
        message: {
          role: 'tool',
          toolCallId: 'call_1',
          content: 'x'.repeat(RESULT_CHARS),
          isError: false,
        },
        durationMs: 3,
      }),
    });
  }

  await world.writer.flush();
}

/**
 * The frames of a subscription whose read waits while `count` results are stored (and the node
 * ends, so its `closed` entry is among what was kept), once the read goes on and they are read.
 */
async function framesWhileRead(count: number) {
  const { store, world, opening } = await pausedStart('before');

  await storeResults({ world, count });
  world.sessions.end({ id: world.main.id, state: 'completed' });
  await world.writer.flush();
  store.release();

  return plain(await rest((await opening).frames()));
}

describe('what is stored while the history is read, in bytes as well as in frames', () => {
  it('is sent after the history when it is under the most a channel keeps', async () => {
    const count = Math.floor(MAX_EARLY_BYTES / (RESULT_CHARS * 2));

    expect(await framesWhileRead(count)).toEqual([
      'opened s0',
      ...Array.from({ length: count }, (_unused, index) => `event s${String(index + 1)}`),
      `closed s${String(count + 1)}`,
      `end:completed s${String(count + 1)}`,
    ]);
  });

  it('cuts the channel off when joined, at what was sent, once past the bytes the channel keeps', async () => {
    // Far fewer entries than the frame cap: only their size is too much.
    const count = Math.ceil(MAX_EARLY_BYTES / RESULT_CHARS) + 1;

    expect(await framesWhileRead(count)).toEqual(['opened s0', 'end:cut_off s0']);
  });
});
