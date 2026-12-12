import type { ConversationStore } from '@sheavly/core/store/store.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { outputRefSchema } from '@sheavly/protocol/output/output.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { entryOf } from '@sheavly/testing/store/channel-entries.fake';
import { logOf, newChannel } from '@sheavly/testing/store/channel-set-contract.fake';
import { READER, indexOf } from '@sheavly/testing/store/store-contract.fake';
import { collect } from './collect.fake.js';
import { firstRecord } from './open-store.fake.js';

type Call = (params: { store: ConversationStore; id: ConversationId }) => Promise<unknown>;

/** Test-only: reads an async iterable to its end, or until it rejects. */
async function drain(items: AsyncIterable<unknown>): Promise<void> {
  await collect(items);
}

const ref = outputRefSchema.parse('00000000-0000-4000-8000-0000000000aa');
const attachment = attachmentRefSchema.parse('00000000-0000-4000-8000-0000000000ab');

/**
 * Test-only: one call of every method of a `ConversationStore` that reads or writes a
 * conversation, by the name a test reports it under: each of a handle's methods, each of
 * `migrateChannels`' and each reader, on conversation `id`. A call may fail for what it is asked
 * (an entry out of order, a reference that is not there): what a test looks at is whether it
 * made the conversation current first, or was refused for its form, so each is settled, not
 * awaited for a result. `list`, `get` and `logSink` are not here: they touch no conversation.
 */
export function interceptedCalls(): [string, Call][] {
  return [
    ['history.read', ({ store, id }) => drain(store.history({ id }).read())],
    ['history.append', async ({ store, id }) => store.history({ id }).append([firstRecord()])],
    [
      'history of a sub-agent .read',
      ({ store, id }) => drain(store.history({ id, session: READER }).read()),
    ],
    ['channel.read', ({ store, id }) => drain(store.channel({ id, channel: 'main' }).read())],
    ['channel.head', async ({ store, id }) => store.channel({ id, channel: 'main' }).head()],
    [
      'channel.append',
      async ({ store, id }) =>
        store
          .channel({ id, channel: 'tree' })
          .append(entryOf({ channel: 'tree', type: 'opened', cursor: 's0' })),
    ],
    ['channels', async ({ store, id }) => store.channels(id)],
    ['migrateChannels.unfinished', async ({ store, id }) => store.migrateChannels(id).unfinished()],
    ['migrateChannels.pending', async ({ store, id }) => store.migrateChannels(id).pending()],
    ['migrateChannels.originals', async ({ store, id }) => store.migrateChannels(id).originals()],
    [
      'migrateChannels.readOriginal',
      ({ store, id }) => drain(store.migrateChannels(id).readOriginal('main')),
    ],
    [
      'migrateChannels.replace',
      async ({ store, id }) => store.migrateChannels(id).replace({ channels: [] }),
    ],
    [
      'migrateChannels.statChannels',
      async ({ store, id }) => store.migrateChannels(id).statChannels(),
    ],
    ['migrateChannels.unreadable', async ({ store, id }) => store.migrateChannels(id).unreadable()],
    [
      'migrateChannels.noteUnreadable',
      async ({ store, id }) =>
        store.migrateChannels(id).noteUnreadable({ revision: 1, channels: [] }),
    ],
    [
      'createChannels',
      async ({ store, id }) =>
        store.createChannels({
          id,
          channels: [
            newChannel({ channel: 'main', entries: logOf({ channel: 'main', count: 1 }) }),
          ],
        }),
    ],
    [
      'addChannel',
      async ({ store, id }) =>
        store.addChannel({
          id,
          channel: newChannel({ channel: 'tree', entries: logOf({ channel: 'tree', count: 1 }) }),
        }),
    ],
    ['shell.load', async ({ store, id }) => store.shell(id).load()],
    ['shell.update', async ({ store, id }) => store.shell(id).update(() => ({ cwd: '/work' }))],
    ['queue.load', async ({ store, id }) => store.queue(id).load()],
    ['queue.update', async ({ store, id }) => store.queue(id).update(() => ({ queued: [] }))],
    [
      'outputs.create',
      async ({ store, id }) => {
        const writer = await store.outputs(id).create();

        return writer.close();
      },
    ],
    ['outputs.log', async ({ store, id }) => store.outputs(id).log(ref)],
    [
      'outputs.read',
      async ({ store, id }) => store.outputs(id).read({ ref, offset: 0, maxBytes: 10 }),
    ],
    [
      'outputs.search',
      async ({ store, id }) =>
        store.outputs(id).search({ ref, query: 'x', fromOffset: 0, maxMatches: 1 }),
    ],
    [
      'attachments.put',
      async ({ store, id }) =>
        store.attachments(id).put({ bytes: Uint8Array.of(1), mediaType: 'text/plain' }),
    ],
    ['attachments.info', async ({ store, id }) => store.attachments(id).info(attachment)],
    ['attachments.read', async ({ store, id }) => store.attachments(id).read(attachment)],
    ['attachments.delete', async ({ store, id }) => store.attachments(id).delete(attachment)],
    ['legacyStream.read', ({ store, id }) => drain(store.legacyStream(id).read())],
    ['streamForMigration', ({ store, id }) => drain(store.streamForMigration({ id }))],
    ['userMessagesForMigration', ({ store, id }) => drain(store.userMessagesForMigration(id))],
    ['makeCurrent', async ({ store, id }) => store.makeCurrent(id)],
    ['writeIndex', async ({ store, id }) => store.writeIndex(indexOf(id, 1))],
    ['rename', async ({ store, id }) => store.rename({ id, title: 'Renamed' })],
  ];
}
