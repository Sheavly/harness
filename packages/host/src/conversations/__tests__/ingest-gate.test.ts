import { describe, expect, it } from 'vitest';
import { type MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import {
  attachmentConversations,
  pngInput,
  runningAttachments,
} from '../../testing/attachment-conversations.fake.js';
import { idle } from '../../testing/held-conversations.fake.js';
import { MAX_CONCURRENT_INGESTS } from '../conversations.constants.js';
import { IngestGate } from '../ingest-gate.service.js';

const idOf = () => conversationIdSchema.parse(crypto.randomUUID());

/** Work that counts how many run at once, and ends when told to. */
function counted() {
  const started: number[] = [];
  const state = { active: 0, peak: 0, started };
  const work = (index: number) => async () => {
    state.started.push(index);
    state.active += 1;
    state.peak = Math.max(state.peak, state.active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    state.active -= 1;
  };

  return { state, work };
}

describe('IngestGate', () => {
  it('never runs more than the cap at once across conversations, and lets that many run', async () => {
    const gate = new IngestGate();
    const { state, work } = counted();

    await Promise.all(
      Array.from({ length: 12 }, (_unused, index) => gate.run({ id: idOf(), work: work(index) })),
    );

    expect(state.peak).toBe(MAX_CONCURRENT_INGESTS);
    expect(state.started).toEqual(Array.from({ length: 12 }, (_unused, index) => index));
  });

  it('runs one conversation’s work one at a time, in the order it was asked', async () => {
    const gate = new IngestGate();
    const id = idOf();
    const { state, work } = counted();

    await Promise.all(
      Array.from({ length: 6 }, (_unused, index) => gate.run({ id, work: work(index) })),
    );

    expect(state.peak).toBe(1);
    expect(state.started).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('stops waiting when the signal aborts, with its reason, and frees the place in the line', async () => {
    const gate = new IngestGate({ limit: 1 });
    const holder = Promise.withResolvers<undefined>();
    const first = gate.run({ id: idOf(), work: () => holder.promise });
    const abort = new AbortController();
    const waiting = gate.run({ id: idOf(), signal: abort.signal, work: async () => 'never' });
    const behind = gate.run({ id: idOf(), work: async () => 'behind' });

    abort.abort(new DOMException('stopped', 'AbortError'));
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    holder.resolve(undefined);
    await first;
    await expect(behind).resolves.toBe('behind');
  });

  it('leaves no entry for a conversation whose prompt arrived already aborted, or left the line', async () => {
    const gate = new IngestGate({ limit: 1 });
    const holder = Promise.withResolvers<undefined>();
    const first = gate.run({ id: idOf(), work: () => holder.promise });
    const aborted = idOf();
    const leaving = idOf();
    const abort = new AbortController();

    await expect(
      gate.run({ id: aborted, signal: AbortSignal.abort(), work: async () => 'never' }),
    ).rejects.toBeDefined();
    expect(gate.tracked).toBe(1);

    const waiting = gate.run({ id: leaving, signal: abort.signal, work: async () => 'never' });

    abort.abort(new DOMException('stopped', 'AbortError'));
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    holder.resolve(undefined);
    await first;
    expect(gate.tracked).toBe(0);
  });

  it('gives its place back when the work fails', async () => {
    const gate = new IngestGate({ limit: 1 });
    const id = idOf();

    await expect(
      gate.run({
        id,
        work: () => Promise.reject(new Error('the work failed')),
      }),
    ).rejects.toThrow('the work failed');
    await expect(gate.run({ id, work: async () => 'next' })).resolves.toBe('next');
  });
});

describe('prompts with attachments in many conversations', () => {
  it('never have more than the cap storing files at once', async () => {
    const state = { active: 0, peak: 0 };
    const made = attachmentConversations({
      storeFor: ({ kept }) => ({
        info: (ref) => kept.info(ref),
        read: (ref) => kept.read(ref),
        delete: (ref) => kept.delete(ref),
        put: async (params) => {
          state.active += 1;
          state.peak = Math.max(state.peak, state.active);
          await new Promise((resolve) => setTimeout(resolve, 5));

          try {
            return await kept.put(params);
          } finally {
            state.active -= 1;
          }
        },
      }),
    });
    const ids = await Promise.all(Array.from({ length: 10 }, () => made.conversations.start()));

    await Promise.all(
      ids.map((id) =>
        made.conversations.submit({
          id,
          prompt: { text: 'look', attachments: [pngInput(), pngInput()] },
        }),
      ),
    );
    await Promise.all(ids.map((id) => idle({ conversations: made.conversations, id })));

    expect(state.peak).toBeGreaterThan(1);
    expect(state.peak).toBeLessThanOrEqual(MAX_CONCURRENT_INGESTS);
  });

  it('keep the order of the queue when a client sends them all at once', async () => {
    const made = await runningAttachments();
    const { id } = made;

    await Promise.all(
      ['a', 'b', 'c', 'd', 'e'].map((text) =>
        made.conversations.submit({ id, prompt: { text, attachments: [pngInput()] } }),
      ),
    );

    expect(await made.conversations.queue(id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect((made.attachmentsOf(id)?.store as MemoryAttachments).size).toBe(5);
  });

  it('stop waiting for their turn when the request goes away, storing nothing', async () => {
    const made = await runningAttachments();
    const { id } = made;
    const gone = AbortSignal.abort();

    await expect(
      made.conversations.submit({
        id,
        prompt: { text: 'late', attachments: [pngInput()] },
        signal: gone,
      }),
    ).rejects.toBeDefined();
    expect((made.attachmentsOf(id)?.store as MemoryAttachments).size).toBe(0);
    expect(await made.conversations.queue(id)).toEqual([]);
  });
});
