import type { AttachmentStore } from '@sheavly/core/attachment/attachment.types';
import type { OutputStore } from '@sheavly/core/output/output.types';
import type {
  ChannelFrom,
  ChannelLog,
  ChannelMigrations,
  DocumentStore,
  HistoryLog,
  LegacyStream,
} from '@sheavly/core/store/store.types';

/**
 * What every call on a handle waits for first: until the conversation is current, or nothing when
 * it already is. Calls that began during an upgrade resume in the order they began.
 */
type Ensure = () => Promise<void> | undefined;

/**
 * The handles a store gives out for one conversation (a history log, a channel, a document, the
 * outputs, the attachments, the old stream, the channel migrations) are made when asked and used
 * later, so each is wrapped: every method waits for `ensure` before it reads or writes, as
 * `PlacedConversationStore` waits for its home. The raw handle is made at once, so a name that is
 * not safe fails when it is asked for, not at its first use.
 */
export function upgradingHistory(params: { log: HistoryLog; ensure: Ensure }): HistoryLog {
  const { log, ensure } = params;

  return {
    append: async (records) => {
      await ensure();
      await log.append(records);
    },
    read: (from?: number) => readAfter({ ensure, read: () => log.read(from) }),
  };
}

export function upgradingChannel(params: { log: ChannelLog; ensure: Ensure }): ChannelLog {
  const { log, ensure } = params;

  return {
    append: async (entry) => {
      await ensure();
      await log.append(entry);
    },
    head: async () => {
      await ensure();

      return log.head();
    },
    read: (from?: ChannelFrom) => readAfter({ ensure, read: () => log.read(from) }),
  };
}

export function upgradingDocument(params: {
  document: DocumentStore;
  ensure: Ensure;
}): DocumentStore {
  const { document, ensure } = params;

  return {
    load: async () => {
      await ensure();

      return document.load();
    },
    update: async (change) => {
      await ensure();
      await document.update(change);
    },
  };
}

export function upgradingOutputs(params: { outputs: OutputStore; ensure: Ensure }): OutputStore {
  const { outputs, ensure } = params;

  return {
    create: async () => {
      await ensure();

      return outputs.create();
    },
    log: async (ref) => {
      await ensure();

      return outputs.log(ref);
    },
    read: async (read) => {
      await ensure();

      return outputs.read(read);
    },
    search: async (search) => {
      await ensure();

      return outputs.search(search);
    },
  };
}

export function upgradingAttachments(params: {
  attachments: AttachmentStore;
  ensure: Ensure;
}): AttachmentStore {
  const { attachments, ensure } = params;

  return {
    put: async (put) => {
      await ensure();

      return attachments.put(put);
    },
    info: async (ref) => {
      await ensure();

      return attachments.info(ref);
    },
    read: async (ref) => {
      await ensure();

      return attachments.read(ref);
    },
    delete: async (ref) => {
      await ensure();
      await attachments.delete(ref);
    },
  };
}

export function upgradingLegacyStream(params: {
  stream: LegacyStream;
  ensure: Ensure;
}): LegacyStream {
  const { stream, ensure } = params;

  return { read: (from?: number) => readAfter({ ensure, read: () => stream.read(from) }) };
}

export function upgradingMigrations(params: {
  migrations: ChannelMigrations;
  ensure: Ensure;
}): ChannelMigrations {
  const { migrations, ensure } = params;

  return {
    unfinished: async () => {
      await ensure();

      return migrations.unfinished();
    },
    pending: async () => {
      await ensure();

      return migrations.pending();
    },
    originals: async () => {
      await ensure();

      return migrations.originals();
    },
    readOriginal: (channel) => readAfter({ ensure, read: () => migrations.readOriginal(channel) }),
    replace: async (replacement) => {
      await ensure();
      await migrations.replace(replacement);
    },
    statChannels: async () => {
      await ensure();

      return migrations.statChannels();
    },
    unreadable: async () => {
      await ensure();

      return migrations.unreadable();
    },
    noteUnreadable: async (record) => {
      await ensure();
      await migrations.noteUnreadable(record);
    },
  };
}

/**
 * A read that starts only once the conversation is current. A hand-driven generator is not needed:
 * `yield*` hands every value on and passes a rejection, and a consumer that stops early closes the
 * inner read.
 */
export async function* readAfter<TItem>(params: {
  ensure: Ensure;
  read: () => AsyncIterable<TItem>;
}): AsyncGenerator<TItem> {
  await params.ensure();
  yield* params.read();
}
