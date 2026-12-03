import { describe, expect, it, vi } from 'vitest';
import type { AttachmentStore } from '@sheavly/core/attachment/attachment.types';
import { type MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { until } from '@sheavly/testing/wait/until.fake';
import {
  attachmentConversations,
  firstRef,
  pngInput,
} from '../../testing/attachment-conversations.fake.js';
import type { PromptFailure } from '../conversations.types.js';

describe('the files of a prompt sent with `send`', () => {
  it('are held by its message when its events are never read and it is stopped', async () => {
    const made = attachmentConversations();
    const { conversations } = made;
    const id = await conversations.start();
    const stop = new AbortController();

    await conversations.send({
      id,
      prompt: { text: 'look', attachments: [pngInput()] },
      signal: stop.signal,
    });
    // The caller drops `events`: the run is ended on its own, and its message joins the history.
    stop.abort();
    await until(() => conversations.get(id).conversation.state === 'idle');

    const held = firstRef(conversations.messages(id)[0]);

    await expect(made.attachmentsOf(id)?.store.info(held.attachment)).resolves.toBeDefined();
    expect((made.attachmentsOf(id)?.store as MemoryAttachments).size).toBe(1);
  });

  it('leave no live run and no file without a message when starting fails after the run began', async () => {
    const made = attachmentConversations();
    const { conversations } = made;
    const id = await conversations.start();
    const { sessions } = conversations.get(id).harness;

    // The run is announced on the agent's channel as it starts: a failure there is after `send`.
    vi.spyOn(sessions, 'nodeIdOf').mockImplementationOnce(() => {
      throw new Error('The channel failed.');
    });

    await expect(
      conversations.send({ id, prompt: { text: 'look', attachments: [pngInput()] } }),
    ).rejects.toThrow('The channel failed.');
    await until(() => conversations.get(id).conversation.state === 'idle');

    const store = made.attachmentsOf(id)?.store as MemoryAttachments;
    const named = conversations
      .messages(id)
      .flatMap((message) => (message.role === 'user' ? (message.attachments ?? []) : []));

    // Whatever the run left in history is what the store holds, no more.
    expect(store.size).toBe(named.length);
  });

  it('tell the app a file that could not be taken back when the prompt was stopped', async () => {
    const failures: PromptFailure[] = [];
    const stop = new AbortController();
    let puts = 0;
    const made = attachmentConversations({
      onPromptFailure: (failure) => failures.push(failure),
      storeFor: ({ kept }): AttachmentStore => ({
        put: async (params) => {
          puts += 1;

          const stored = await kept.put(params);

          if (puts === 2) stop.abort();

          return stored;
        },
        info: (ref) => kept.info(ref),
        read: (ref) => kept.read(ref),
        delete: async () => {
          throw new Error('Cannot delete.');
        },
      }),
    });
    const id = await made.conversations.start();

    await expect(
      made.conversations.send({
        id,
        prompt: { text: 'look', attachments: [pngInput(), pngInput()] },
        signal: stop.signal,
      }),
    ).rejects.toMatchObject({ reason: 'bad_request' });

    expect(failures).toHaveLength(1);
    expect(failures[0]?.error).toBeInstanceOf(AggregateError);
    expect((failures[0]?.error as Error).message).toContain('2 file(s)');
  });
});
