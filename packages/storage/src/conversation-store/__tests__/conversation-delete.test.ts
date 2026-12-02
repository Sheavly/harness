import { chmod, mkdir, readdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import { CONVERSATION, READER, entry, indexOf } from '@sheavly/testing/store/store-contract.fake';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileConversationStore } from '../conversation-store.service.js';

const temp = useTempFolder('file-conversation-delete-');
/** Root ignores file modes, so a mode can't make a removal fail there. */
const canChmod = process.platform !== 'win32' && process.getuid?.() !== 0;
const OTHER = conversationIdSchema.parse('00000000-0000-4000-8000-000000000002');
const RECORD = { seq: 0, entry: { role: 'user' as const, content: 'hi' } };

/** A store on the temp folder, and the folder its conversations are kept in. */
function open() {
  const store = new FileConversationStore({ folder: temp.path(), onProblem: () => undefined });

  return { store, conversations: path.join(temp.path(), 'conversations') };
}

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
  await store.history({ id }).append([RECORD]);
  await store.history({ id, session: READER }).append([RECORD]);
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
      const locked = path.join(conversations, CONVERSATION, 'outputs', 'locked');

      await keepEverything({ store, id: CONVERSATION });
      await mkdir(locked, { recursive: true });
      await writeFile(path.join(locked, 'stuck.txt'), 'x');
      // A folder that can't be emptied: its file can't be unlinked.
      await chmod(locked, 0o500);

      try {
        await expect(store.delete(CONVERSATION)).rejects.toBeInstanceOf(StoreError);
        expect(await readdir(path.join(conversations, CONVERSATION))).toContain('index.json');
        expect((await store.list()).map((stored) => stored.id)).toEqual([CONVERSATION]);
      } finally {
        await chmod(locked, 0o700);
      }

      await store.delete(CONVERSATION);

      expect(await everythingUnder(conversations)).toEqual([]);
      expect(await store.list()).toEqual([]);
    },
  );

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
