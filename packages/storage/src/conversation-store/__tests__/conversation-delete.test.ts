import { chmod, mkdir, readdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import { CONVERSATION, READER, entry, indexOf } from '@sheavly/testing/store/store-contract.fake';
import { OTHER, firstRecord, openStore } from '../../testing/open-store.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileAttachmentStore } from '../../attachment-store/attachment-store.service.js';
import { FileOutputStore } from '../../output-store/output-store.service.js';
import type { FileConversationStore } from '../conversation-store.service.js';

const temp = useTempFolder('file-conversation-delete-');
/** Root ignores file modes, so a mode can't make a removal fail there. */
const canChmod = process.platform !== 'win32' && process.getuid?.() !== 0;
const open = () => openStore(temp.path());

/** Every file and folder under `root`, as paths relative to it, sorted. */
async function everythingUnder(root: string): Promise<string[]> {
  return (await readdir(root, { recursive: true })).sort();
}

/** Keeps every part a conversation has: index, stream, histories, a channel, a queue, an output. */
async function keepEverything(params: {
  store: FileConversationStore;
  id: typeof CONVERSATION;
}): Promise<void> {
  const { store, id } = params;

  await store.writeIndex(indexOf(id, 1));
  await store.entries(id).append(entry(0));
  await store.history({ id }).append([firstRecord()]);
  await store.history({ id, session: READER }).append([firstRecord()]);
  await store.channel({ id, channel: 'main' }).append({
    channel: 'main',
    type: 'opened',
    cursor: 's0',
    at: 1,
    node: { id: 'main', title: 'Chat' },
  });
  await store.shell(id).update(() => ({ cwd: '/work' }));
  await store.queue(id).update(() => ({ queued: ['later'] }));

  const output = await store.outputs(id).create();

  output.append('kept output');
  await output.close();

  await store.attachments(id).put({ bytes: Uint8Array.of(1, 2, 3), mediaType: 'text/plain' });
}

/**
 * Runs `work` while `id`'s outputs hold a folder that cannot be emptied (its file can't be
 * unlinked), then unlocks it so the temp folder can go, however `work` ends.
 */
async function whileLocked(params: {
  conversations: string;
  id: typeof CONVERSATION;
  work: () => Promise<void>;
}): Promise<void> {
  const locked = path.join(params.conversations, params.id, 'outputs', 'locked');

  await mkdir(locked, { recursive: true });
  await writeFile(path.join(locked, 'stuck.txt'), 'x');
  await chmod(locked, 0o500);

  try {
    await params.work();
  } finally {
    await chmod(locked, 0o700);
  }
}

describe('FileConversationStore.delete of a whole conversation', () => {
  it('leaves nothing of it on disk, and the listing no longer has it', async () => {
    const { store, conversations } = open();

    await keepEverything({ store, id: CONVERSATION });

    const before = await everythingUnder(conversations);

    // Every part is there: the folder, its agent history, channels and outputs.
    expect(before).toEqual(
      expect.arrayContaining([
        CONVERSATION,
        path.join(CONVERSATION, 'index.json'),
        path.join(CONVERSATION, 'agents'),
        path.join(CONVERSATION, 'channels'),
        path.join(CONVERSATION, 'outputs'),
        path.join(CONVERSATION, 'attachments'),
      ]),
    );
    expect((await store.list()).map((stored) => stored.id)).toEqual([CONVERSATION]);

    await store.delete(CONVERSATION);

    expect(await everythingUnder(conversations)).toEqual([]);
    expect(await store.list()).toEqual([]);
  });

  it.skipIf(!canChmod)(
    'stays listed when the removal stops partway, and a second delete finishes it',
    async () => {
      const { store, conversations } = open();

      await keepEverything({ store, id: CONVERSATION });

      await whileLocked({
        conversations,
        id: CONVERSATION,
        work: async () => {
          await expect(store.delete(CONVERSATION)).rejects.toBeInstanceOf(StoreError);
          expect(await readdir(path.join(conversations, CONVERSATION))).toContain('index.json');
          expect((await store.list()).map((stored) => stored.id)).toEqual([CONVERSATION]);
          // The conversation keeps working: its attachments are not left retired by the failed delete.
          await expect(
            store
              .attachments(CONVERSATION)
              .put({ bytes: Uint8Array.of(7), mediaType: 'text/plain' }),
          ).resolves.toMatchObject({ bytes: 1 });
        },
      });

      await store.delete(CONVERSATION);

      expect(await everythingUnder(conversations)).toEqual([]);
      expect(await store.list()).toEqual([]);
    },
  );

  it.skipIf(!canChmod)(
    'keeps a conversation deleted when a second delete of it fails, so its attachments stay retired',
    async () => {
      const { store, conversations } = open();

      await store.writeIndex(indexOf(CONVERSATION, 1));
      await store.delete(CONVERSATION);

      // Something came back under the deleted id, and cannot be removed.
      await whileLocked({
        conversations,
        id: CONVERSATION,
        work: async () => {
          await expect(store.delete(CONVERSATION)).rejects.toBeInstanceOf(StoreError);
          await expect(
            store
              .attachments(CONVERSATION)
              .put({ bytes: Uint8Array.of(1), mediaType: 'text/plain' }),
          ).rejects.toMatchObject({ reason: 'unavailable' });
        },
      });
    },
  );

  it.skipIf(!canChmod)(
    'resumes the attachments when the delete failed after retiring them',
    async () => {
      const { store, conversations } = open();
      const resume = vi.spyOn(FileAttachmentStore.prototype, 'resume');

      onTestFinished(() => resume.mockRestore());
      await keepEverything({ store, id: CONVERSATION });
      await whileLocked({
        conversations,
        id: CONVERSATION,
        work: () => expect(store.delete(CONVERSATION)).rejects.toBeInstanceOf(StoreError),
      });
      expect(resume).toHaveBeenCalledTimes(1);
    },
  );

  it('does not resume the attachments when the delete failed before retiring them', async () => {
    const { store } = open();
    const retireOutputs = vi
      .spyOn(FileOutputStore.prototype, 'retire')
      .mockRejectedValueOnce(new Error('the outputs would not retire'));
    const resume = vi.spyOn(FileAttachmentStore.prototype, 'resume');

    await store.writeIndex(indexOf(CONVERSATION, 1));

    try {
      await expect(store.delete(CONVERSATION)).rejects.toBeInstanceOf(StoreError);
      expect(resume).not.toHaveBeenCalled();
      // The conversation is not deleted: its attachments work.
      await expect(
        store.attachments(CONVERSATION).put({ bytes: Uint8Array.of(1), mediaType: 'text/plain' }),
      ).resolves.toMatchObject({ bytes: 1 });
    } finally {
      retireOutputs.mockRestore();
      resume.mockRestore();
    }
  });

  it.skipIf(process.platform === 'win32')(
    'removes a link inside it and never what the link points to',
    async () => {
      const { store, conversations } = open();
      const outside = path.join(temp.path(), 'outside');

      await keepEverything({ store, id: CONVERSATION });
      await mkdir(outside);
      await writeFile(path.join(outside, 'precious.txt'), 'keep me');
      await symlink(outside, path.join(conversations, CONVERSATION, 'link'), 'dir');

      await store.delete(CONVERSATION);

      expect(await everythingUnder(conversations)).toEqual([]);
      expect(await readdir(outside)).toEqual(['precious.txt']);
    },
  );

  it('deletes its attachments with it, and a late put cannot bring the folder back', async () => {
    const { store, conversations } = open();

    await store.writeIndex(indexOf(CONVERSATION, 1));

    const { attachment } = await store
      .attachments(CONVERSATION)
      .put({ bytes: Uint8Array.of(9), mediaType: 'text/plain' });

    await store.delete(CONVERSATION);

    expect(await everythingUnder(conversations)).toEqual([]);
    await expect(store.attachments(CONVERSATION).read(attachment)).rejects.toMatchObject({
      reason: 'not_found',
    });
    await expect(
      store.attachments(CONVERSATION).put({ bytes: Uint8Array.of(9), mediaType: 'text/plain' }),
    ).rejects.toMatchObject({ reason: 'unavailable' });
    expect(await everythingUnder(conversations)).toEqual([]);
  });

  it('refuses a put for a conversation that was never stored, and makes no folder for it', async () => {
    const { store, conversations } = open();

    await expect(
      store.attachments(CONVERSATION).put({ bytes: Uint8Array.of(9), mediaType: 'text/plain' }),
    ).rejects.toMatchObject({ reason: 'not_found' });
    await expect(readdir(conversations)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('keeps no retired attachment store for a deleted conversation, yet refuses its late puts', async () => {
    const { store } = open();

    await store.writeIndex(indexOf(CONVERSATION, 1));
    await store.attachments(CONVERSATION).put({ bytes: Uint8Array.of(9), mediaType: 'text/plain' });
    await store.delete(CONVERSATION);

    expect(store.attachments(CONVERSATION)).not.toBe(store.attachments(CONVERSATION));
    await expect(
      store.attachments(CONVERSATION).put({ bytes: Uint8Array.of(9), mediaType: 'text/plain' }),
    ).rejects.toMatchObject({ reason: 'unavailable' });
  });

  it('leaves another conversation as it was', async () => {
    const { store, conversations } = open();

    await keepEverything({ store, id: CONVERSATION });
    await keepEverything({ store, id: OTHER });

    const other = (await everythingUnder(conversations)).filter((each) => each.startsWith(OTHER));

    await store.delete(CONVERSATION);

    expect(await everythingUnder(conversations)).toEqual(other);
    expect((await store.list()).map((stored) => stored.id)).toEqual([OTHER]);
  });
});
