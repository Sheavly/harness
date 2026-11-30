import { StoreError } from '@sheavly/core/errors/store.errors';
import type {
  ChannelEntry,
  ChannelMigrations,
  ChannelReplacement,
  ConversationStore,
} from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';

type MigrationStore = Pick<ConversationStore, 'channel' | 'channels' | 'migrateChannels'>;

/** Reads a stream to its end, as a store does with a new log it is given. */
async function drain(entries: AsyncIterable<ChannelEntry>): Promise<void> {
  for await (const _entry of entries) continue;
}

/**
 * Test-only: `store`, counting what a migration reads of it: for each channel, how many times it
 * was read and how many entries were pulled in all, and how many times it was asked to replace.
 */
export function countingStore(params: { store: MemoryConversationStore }) {
  const { store } = params;
  const counts: {
    reads: Record<string, number>;
    pulled: Record<string, number>;
    replaced: number;
  } = { reads: {}, pulled: {}, replaced: 0 };
  const migrate: MigrationStore['migrateChannels'] = (id) =>
    withReplace({
      real: store.migrateChannels(id),
      replace: async (channels) => {
        counts.replaced += 1;
        await store.migrateChannels(id).replace({ channels });
      },
    });

  return {
    counts,
    channel: (each: { id: ConversationId; channel: string }) => ({
      ...store.channel(each),
      async *read(from?: Parameters<ReturnType<typeof store.channel>['read']>[0]) {
        counts.reads[each.channel] = (counts.reads[each.channel] ?? 0) + 1;

        for await (const entry of store.channel(each).read(from)) {
          counts.pulled[each.channel] = (counts.pulled[each.channel] ?? 0) + 1;
          yield entry;
        }
      },
    }),
    channels: (id: ConversationId) => store.channels(id),
    migrateChannels: migrate,
  };
}

/**
 * Test-only: a conversation with one agent channel of `entries` entries after its `opened`, made as
 * it is read and never held, and a replacement that checks each new log as a store does (it opens,
 * its cursors have no gap) and says how long it was. Memory is not measured: a log this long that
 * was held would still fit, so this shows the migration finishes, and every entry goes through
 * one at a time.
 */
export function generatedStore(params: { channel: string; entries: number }) {
  const { channel, entries } = params;
  const received: { channel: string; count: number; lastCursor: string }[] = [];

  async function* generated(): AsyncGenerator<ChannelEntry> {
    yield { channel, cursor: 's0', at: 1, type: 'opened', node: { id: channel, kind: 'agent' } };

    for (let index = 1; index <= entries; index += 1) {
      yield {
        channel,
        cursor: `s${String(index)}`,
        at: 1 + index,
        type: 'event',
        event: { seq: index, type: 'usage', usage: { tokens: null } },
      };
    }
  }

  const refused = () => new StoreError({ reason: 'failed', message: 'This store only reads' });
  const store: MigrationStore = {
    channel: () => ({
      append: () => Promise.reject(refused()),
      head: () => Promise.reject(refused()),
      read: generated,
    }),
    channels: () => Promise.resolve([channel]),
    migrateChannels: () => ({
      unfinished: () => Promise.resolve(false),
      pending: () => Promise.resolve([]),
      originals: () => Promise.resolve([]),
      readOriginal: () => generated(),
      statChannels: () => Promise.resolve([]),
      unreadable: () => Promise.resolve(undefined),
      noteUnreadable: () => Promise.resolve(),
      replace: async ({ channels }) => {
        for (const each of channels) {
          let count = 0;
          let lastCursor = '';

          for await (const entry of each.entries) {
            if (entry.cursor !== `s${String(count)}`) throw refused();

            count += 1;
            lastCursor = entry.cursor;
          }

          received.push({ channel: each.channel, count, lastCursor });
        }
      },
    }),
  };

  return { store, received };
}

/** Test-only: what a store needs of a conversation's migrations, with `replace` changed. */
export function withReplace(params: {
  real: ChannelMigrations;
  replace: (channels: readonly ChannelReplacement[]) => Promise<void>;
}): ChannelMigrations {
  const { real, replace } = params;

  return withMigrations({ real, changed: { replace: ({ channels }) => replace(channels) } });
}

/**
 * Test-only: the migrations of `real` with the methods in `changed` in place of its own (a method
 * of a store's migrations lives on its prototype, so spreading it would lose it).
 */
export function withMigrations(params: {
  real: ChannelMigrations;
  changed: Partial<ChannelMigrations>;
}): ChannelMigrations {
  const { real, changed } = params;

  return {
    unfinished: changed.unfinished ?? (() => real.unfinished()),
    pending: changed.pending ?? (() => real.pending()),
    originals: changed.originals ?? (() => real.originals()),
    readOriginal: changed.readOriginal ?? ((channel) => real.readOriginal(channel)),
    replace: changed.replace ?? ((replacement) => real.replace(replacement)),
    statChannels: changed.statChannels ?? (() => real.statChannels()),
    unreadable: changed.unreadable ?? (() => real.unreadable()),
    noteUnreadable: changed.noteUnreadable ?? ((record) => real.noteUnreadable(record)),
  };
}

/**
 * Test-only: `store` whose replacement of channels reads every new log it is given, as a real one
 * does, and then fails with `error` before anything is changed: a quota, a disk that failed.
 */
export function refusingStore(params: {
  store: MemoryConversationStore;
  error: StoreError;
}): MigrationStore {
  const { store, error } = params;

  return {
    channel: (each) => store.channel(each),
    channels: (id) => store.channels(id),
    migrateChannels: (id) =>
      withReplace({
        real: store.migrateChannels(id),
        replace: async (channels) => {
          for (const { entries } of channels) await drain(entries);

          throw error;
        },
      }),
  };
}

/**
 * Test-only: `store` whose first replacement of channels is cut short after the first channel's
 * original was moved and its new log is in place: the others are read and left as they were, and
 * it fails. The conversation is then `unfinished` with every channel it was given held as an
 * original (the kept log of the first, the live one of the others), as the file store leaves it
 * when a process stops there; the next replacement finishes it. `cut` says how many times it was.
 */
export function cutShortStore(params: {
  store: MemoryConversationStore;
}): MigrationStore & { state: { cut: number } } {
  const { store } = params;
  const pending = new Set<string>();
  const state = { cut: 0 };

  const migrateChannels = (id: ConversationId): ChannelMigrations => {
    const real = store.migrateChannels(id);

    return {
      unfinished: async () => pending.size > 0,
      pending: async () => [...pending],
      statChannels: () => real.statChannels(),
      unreadable: () => real.unreadable(),
      noteUnreadable: (record) => real.noteUnreadable(record),
      originals: async () => [...new Set([...(await real.originals()), ...pending])],
      async *readOriginal(channel) {
        const kept = (await real.originals()).includes(channel);

        yield* kept ? real.readOriginal(channel) : store.channel({ id, channel }).read();
      },
      replace: async ({ channels }) => {
        const [first, ...rest] = channels;
        const moved = new Set(await real.originals());

        if (state.cut > 0) {
          // As a store holds a redo: to the channels it began with and no others.
          const same =
            channels.length === pending.size && channels.every((each) => pending.has(each.channel));

          if (!same) throw new StoreError({ reason: 'failed', message: 'Not the begun channels' });

          const left = channels.filter((each) => !moved.has(each.channel));

          if (left.length > 0) await real.replace({ channels: left });
          pending.clear();

          return;
        }

        state.cut += 1;

        for (const { channel } of channels) pending.add(channel);

        if (first) await real.replace({ channels: [first] });

        for (const { entries } of rest) await drain(entries);

        throw new StoreError({ reason: 'failed', message: 'The disk failed halfway' });
      },
    };
  };

  return {
    channel: (each) => store.channel(each),
    channels: (id) => store.channels(id),
    migrateChannels,
    state,
  };
}
