import { describe, expect, it } from 'vitest';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import type {
  AttachmentInput,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import {
  attachmentConversations,
  firstRef,
  pngInput,
  queuedFile,
  runningAttachments,
  storeAfterPut,
} from '../../testing/attachment-conversations.fake.js';
import { follow, idle } from '../../testing/held-conversations.fake.js';

type Made = Awaited<ReturnType<typeof runningAttachments>>;

/** Queues a line of `text` with `attachments` (one fresh pixel unless told otherwise). */
const queueLine = (made: Made, text: string, attachments: AttachmentInput[] = [pngInput()]) =>
  made.conversations.submit({ id: made.id, prompt: { text, attachments } });

/** Replaces the queue with these lines, each with the files it names. */
const setLines = (made: Made, lines: [string, StoredAttachment[]][]) =>
  made.conversations.setQueue({
    id: made.id,
    queued: lines.map(([text]) => text),
    queuedAttachments: lines.map(([, files]) => files),
  });

/** How many files the conversation's store holds. */
const stored = (made: Made) => (made.attachmentsOf(made.id)?.store as MemoryAttachments).size;

/** The reference of `file` as the conversation's store still has it; throws when it has not. */
const stillStored = async (made: Made, file: StoredAttachment) =>
  (await made.attachmentsOf(made.id)?.store.info(file.attachment))?.attachment;

/** The `prompt_refused` updates on a stream. */
const refusals = (entries: ReturnType<typeof follow>) =>
  entries.flatMap((entry) =>
    entry.kind === 'queue' && entry.update.type === 'prompt_refused' ? [entry.update] : [],
  );

describe('the files a queued line stored', () => {
  it('are deleted when an edit drops the line or its files, and kept while a line still names them', async () => {
    const made = await runningAttachments();
    const answer = await queueLine(made, 'second', [pngInput('a.png'), pngInput('b.png')]);
    const first = queuedFile({ answer });
    // The edits in turn: one file kept, the same again (nothing changes), none.
    const edits: [StoredAttachment[], number][] = [
      [[first], 1],
      [[first], 1],
      [[], 0],
    ];

    expect(stored(made)).toBe(2);

    for (const [files, left] of edits) {
      await setLines(made, [['second', files]]);
      expect(stored(made)).toBe(left);
    }
  });

  it('are deleted when the queue is cleared, and only those of the lines that left', async () => {
    const made = await runningAttachments();
    const kept = queuedFile({ answer: await queueLine(made, 'one') });

    await queueLine(made, 'two');
    expect(stored(made)).toBe(2);
    await setLines(made, [['one', [kept]]]);
    expect(stored(made)).toBe(1);
    await setLines(made, []);
    expect(stored(made)).toBe(0);
  });

  it('are not deleted for a line that only named a file a message already holds', async () => {
    const busy = attachmentConversations({ held: [2] });
    const { conversations } = busy;
    const id = await conversations.start();
    const made = { ...busy, id };

    await conversations.submit({ id, prompt: { text: 'one', attachments: [pngInput()] } });
    await idle({ conversations, id });

    const held = firstRef(conversations.messages(id)[0]);

    await conversations.submit({ id, prompt: { text: 'busy' } });
    await until(() => busy.prompts.length === 2);
    await queueLine(made, 'names', [{ attachment: held.attachment }]);
    await setLines(made, []);

    expect(stored(made)).toBe(1);
    expect(await stillStored(made, held)).toBe(held.attachment);
    busy.release(2);
  });

  it('are deleted only after the last line that names them is gone', async () => {
    const made = await runningAttachments();
    const shared = queuedFile({ answer: await queueLine(made, 'owner') });

    await queueLine(made, 'borrower', [{ attachment: shared.attachment }]);
    // The line that stored it goes first: the other still names it.
    await setLines(made, [['borrower', [shared]]]);
    expect(stored(made)).toBe(1);
    await setLines(made, []);
    expect(stored(made)).toBe(0);
  });

  it('become the user message’s when the line starts, and stay', async () => {
    const made = await runningAttachments();
    const { conversations, id } = made;

    await queueLine(made, 'second');
    made.release(1);
    await until(() => made.prompts.length === 2);
    await idle({ conversations, id });

    const held = firstRef(conversations.messages(id)[2]);

    // A later edit of the queue cannot take a file from a message.
    await setLines(made, []);
    expect(stored(made)).toBe(1);
    expect(await stillStored(made, held)).toBe(held.attachment);
  });

  it('are deleted when the line is refused as it starts, and the refusal says why', async () => {
    const made = await runningAttachments();
    const entries = follow({ conversations: made.conversations, id: made.id });
    const answer = await queueLine(made, 'second', [pngInput('a.png'), pngInput('b.png')]);

    // One of its files is gone from the store before the line starts.
    (made.attachmentsOf(made.id)?.store as MemoryAttachments).forget(
      queuedFile({ answer }).attachment,
    );
    made.release(1);
    await until(() => stored(made) === 0);

    expect(refusals(entries)).toMatchObject([{ text: 'second' }]);
    expect(refusals(entries)[0]?.error).toContain('no longer in this conversation');
    expect(made.prompts).toEqual(['first']);
  });

  it('are deleted when the queue cannot take the line after its files were stored', async () => {
    const made = await runningAttachments();
    const twenty = () => Array.from({ length: 20 }, () => pngInput());
    const settled = await Promise.allSettled(
      Array.from({ length: 6 }, (_unused, index) =>
        queueLine(made, `line ${String(index)}`, twenty()),
      ),
    );

    // Each passed the check while the queue was empty; the queue holds 100 files, not 120.
    expect(settled.filter((result) => result.status === 'rejected')).toMatchObject([
      { reason: { reason: 'cannot_queue' } },
    ]);
    expect((await made.conversations.queue(made.id)).length).toBe(5);
    expect(stored(made)).toBe(100);
  });

  it('are deleted when the conversation closes while they are stored, and nothing is queued or written', async () => {
    const store = new MemoryConversationStore();
    const kept = new MemoryAttachments();
    let closing: () => Promise<void> = async () => undefined;
    const made = await runningAttachments({
      store,
      storeFor: () => storeAfterPut(kept, () => closing()),
    });
    const before = await store.queue(made.id).load();

    closing = () => made.conversations.close(made.id);

    await expect(queueLine(made, 'late')).rejects.toMatchObject({
      name: 'ConversationsError',
      reason: 'not_found',
    });
    expect(kept.size).toBe(0);
    expect(await store.queue(made.id).load()).toEqual(before);
  });
});

describe('the files of a queue read back after a restart', () => {
  it('are not deleted when their line is removed: nothing says a message does not hold them', async () => {
    const store = new MemoryConversationStore();
    const first = await runningAttachments({ store });
    const file = queuedFile({ answer: await queueLine(first, 'later') });

    await first.conversations.close(first.id);

    const second = attachmentConversations({ store });

    await second.conversations.reopen(first.id);
    await second.conversations.setQueue({ id: first.id, queued: [] });

    expect(await second.conversations.queue(first.id)).toEqual([]);
    await expect(store.attachments(first.id).info(file.attachment)).resolves.toBeDefined();
  });

  it('refuse a line that names another conversation’s file, which a hand-edited queue.json could', async () => {
    const store = new MemoryConversationStore();
    const first = attachmentConversations({ store });
    const mine = await first.conversations.start();
    const theirs = await first.conversations.start();

    await first.conversations.submit({
      id: theirs,
      prompt: { text: 'theirs', attachments: [pngInput()] },
    });
    await idle({ conversations: first.conversations, id: theirs });

    const stolen = firstRef(first.conversations.messages(theirs)[0]);

    await first.conversations.close(mine);
    await store.queue(mine).update(() => ({ queued: ['hacked'], queuedAttachments: [[stolen]] }));

    const second = attachmentConversations({ store });

    await second.conversations.reopen(mine);

    const entries = follow({ conversations: second.conversations, id: mine });

    await second.conversations.submit({ id: mine, prompt: { text: 'next' } });
    await until(() => second.prompts.includes('next'));
    await idle({ conversations: second.conversations, id: mine });

    expect(refusals(entries)).toMatchObject([{ text: 'hacked' }]);
    expect(second.prompts).toEqual(['next']);
    expect(JSON.stringify(second.conversations.messages(mine))).not.toContain(stolen.attachment);
    // The other conversation's file is untouched.
    await expect(store.attachments(theirs).info(stolen.attachment)).resolves.toBeDefined();
  });
});
