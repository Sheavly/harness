import { describe, expect, it } from 'vitest';
import type { AttachmentStore } from '@sheavly/core/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import {
  firstRef,
  queuedFile,
  queueLine,
  runningAttachments,
  setLines,
} from '../../testing/attachment-conversations.fake.js';
import { idle } from '../../testing/held-conversations.fake.js';
import { QueueOwnership } from '../queue-ownership.service.js';

type Made = Awaited<ReturnType<typeof runningAttachments>>;

/**
 * `kept` as a store whose `info` can be held: after `arm(n)` the call after the next `n` ones
 * waits until `open()`, and `hit` resolves when it is waiting. Everything else goes straight through.
 */
function gatedInfo(kept: AttachmentStore) {
  let skip = -1;
  const hit = Promise.withResolvers<undefined>();
  const open = Promise.withResolvers<undefined>();
  const store: AttachmentStore = {
    put: (params) => kept.put(params),
    read: (ref) => kept.read(ref),
    delete: (ref) => kept.delete(ref),
    info: async (ref) => {
      if (skip > 0) skip -= 1;
      else if (skip === 0) {
        skip = -1;
        hit.resolve(undefined);
        await open.promise;
      }

      return kept.info(ref);
    },
  };

  return {
    store,
    arm: (calls: number) => {
      skip = calls;
    },
    hit: hit.promise,
    open: () => open.resolve(undefined),
  };
}

/** The file as the conversation's store still has it; rejects when it was deleted. */
const stillStored = async (made: Made, file: StoredAttachment) =>
  (await made.attachmentsOf(made.id)?.store.info(file.attachment))?.attachment;

/** A conversation with the held first run, whose store `info` can be held, kept as `store` says. */
async function raceSetup(store: MemoryConversationStore | undefined) {
  let gate: ReturnType<typeof gatedInfo> | undefined;
  const made = await runningAttachments({
    ...(store && { store }),
    storeFor: ({ kept }) => (gate = gatedInfo(kept)).store,
  });

  if (!gate) throw new Error('The conversation made no store');

  return { made, gate };
}

describe.each([
  ['a conversation kept in a store', () => new MemoryConversationStore()],
  ['a conversation kept in memory', () => undefined],
])('a file a queued line stored, in %s', (_name, makeStore) => {
  it('is not deleted when another edit’s new line names it and the first line is removed meanwhile', async () => {
    const { made, gate } = await raceSetup(makeStore());
    const file = queuedFile({ answer: await queueLine(made, 'l1') });

    // The edit that adds `l2` has looked the file up (the second `info` is its check inside the
    // ingest) and is held there: the lookup has ended the queue's claim on the file already.
    gate.arm(1);

    const adding = setLines(made, [['l2', [file]]]);

    await gate.hit;
    // Another edit removes the line that stored it, before the first is applied.
    await setLines(made, []);
    expect(await stillStored(made, file)).toBe(file.attachment);
    gate.open();
    await adding;

    expect(await made.conversations.queue(made.id)).toEqual(['l2']);
    expect(await stillStored(made, file)).toBe(file.attachment);

    // Lines put while a prompt runs outside the queue are parked: the next line sent starts them.
    // It starts with the file, which the message then holds.
    made.release(1);
    await idle({ conversations: made.conversations, id: made.id });
    await queueLine(made, 'l3', []);
    await until(() => made.prompts.includes('l3'));
    await idle({ conversations: made.conversations, id: made.id });

    const held = firstRef(
      made.conversations.messages(made.id).find((m) => m.role === 'user' && m.content === 'l2'),
    );

    expect(held.attachment).toBe(file.attachment);
    expect(await stillStored(made, held)).toBe(held.attachment);
  });

  it('is not deleted when a second line is queued naming it and the first line is removed meanwhile', async () => {
    const { made, gate } = await raceSetup(makeStore());
    const file = queuedFile({ answer: await queueLine(made, 'l1') });

    gate.arm(1);

    const second = queueLine(made, 'l2', [{ attachment: file.attachment }]);

    await gate.hit;
    await setLines(made, []);
    expect(await stillStored(made, file)).toBe(file.attachment);
    gate.open();

    const answer = await second;

    expect(answer).toMatchObject({ status: 'queued' });
    expect(await made.conversations.queue(made.id)).toEqual(['l2']);
    expect(await stillStored(made, file)).toBe(file.attachment);
  });

  it('is refused, not dangling, for a line that names it while its own line’s removal deletes it', async () => {
    const { made, gate } = await raceSetup(makeStore());
    const file = queuedFile({ answer: await queueLine(made, 'l1') });

    // The removal is held in its delete: the file is going, and a lookup meanwhile still finds it.
    const removal = made.attachmentsOf(made.id);

    if (!removal) throw new Error('No attachments');

    const deleting = Promise.withResolvers<undefined>();
    const hitDelete = Promise.withResolvers<undefined>();
    const realDelete = removal.store.delete.bind(removal.store);

    removal.store.delete = async (ref) => {
      hitDelete.resolve(undefined);
      await deleting.promise;
      await realDelete(ref);
    };

    gate.arm(0);

    const removing = setLines(made, []);

    await hitDelete.promise;

    const naming = queueLine(made, 'l2', [{ attachment: file.attachment }]);

    await gate.hit;
    gate.open();
    // The lookup found the file, but it is being deleted: the line is refused, never queued.
    await expect(naming).rejects.toMatchObject({ reason: 'not_found' });
    deleting.resolve(undefined);
    await removing;
    expect(await made.conversations.queue(made.id)).toEqual([]);
  });
});

describe('QueueOwnership', () => {
  const ref = () => attachmentRefSchema.parse(crypto.randomUUID());

  it('hands an owned file out once, and never after it was released', () => {
    const ownership = new QueueOwnership();
    const [kept, released] = [ref(), ref()];

    ownership.own([kept, released]);
    ownership.release([released]);

    expect(ownership.takeOrphans([])).toEqual([kept]);
    expect(ownership.takeOrphans([])).toEqual([]);
  });

  it('refuses to release a file that is being deleted until its delete is reported', () => {
    const ownership = new QueueOwnership();
    const file = ref();

    ownership.own([file]);
    expect(ownership.takeOrphans([])).toEqual([file]);
    expect(() => ownership.release([file])).toThrow(/removed with the queued line/);
    ownership.deleted([file]);
    expect(() => ownership.release([file])).not.toThrow();
  });
});
