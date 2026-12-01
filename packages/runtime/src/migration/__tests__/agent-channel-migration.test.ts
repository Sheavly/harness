import { describe, expect, it } from 'vitest';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { ITEM_CHANNEL_FORMAT } from '@sheavly/protocol/channel/channel.constants';
import {
  earlierConversation,
  logIn,
  storedState,
} from '../../testing/earlier-conversation.fake.js';
import { ConversationOrder } from '../../nodes/conversation-order.service.js';
import { NodeChannelWriter } from '../../nodes/node-channel-writer.service.js';
import { transcriptOf } from '../../testing/transcript.fake.js';
import { AgentChannelMigration } from '../agent-channel-migration.service.js';
import { spawnedAtPositionSchema } from '../migration.validator.js';

const REPLACED_EVENTS = [
  'text_delta',
  'reasoning',
  'tool_call_started',
  'tool_batch',
  'tool_result',
  'task_running',
];

/** An earlier-form conversation, as stored, migrated, and what became of it. */
async function migrated() {
  const world = await earlierConversation();
  const before = await storedState({ store: world.store });
  const result = await new AgentChannelMigration({ store: world.store, id: world.id }).run();
  const after = await storedState({ store: world.store });

  return { ...world, before, after, result };
}

type Migrated = Awaited<ReturnType<typeof migrated>>;

const eventTypeOf = (entry: ChannelEntry | undefined) =>
  typeof entry?.event === 'object' && entry.event !== null && 'type' in entry.event
    ? entry.event.type
    : undefined;

/** The entry of `log` with `cursor`. */
const at = (params: { log: ChannelEntry[]; cursor: string }) =>
  params.log.find((entry) => entry.cursor === params.cursor);

/** The parent position a channel's `opened` entry names. */
const spawnedAtOf = (log: ChannelEntry[]) => spawnedAtPositionSchema.parse(log[0]?.spawnedAt);

async function originalOf(world: Migrated, channel: string): Promise<ChannelEntry[]> {
  const entries: ChannelEntry[] = [];

  for await (const entry of world.store.migrateChannels(world.id).readOriginal(channel)) {
    entries.push(entry);
  }

  return entries;
}

describe('migrating an earlier-form conversation', () => {
  it('moves every agent channel to the item form and leaves no replaced event in it', async () => {
    const { channels, after, result } = await migrated();

    expect(result.migrated.toSorted()).toEqual(
      [channels.main, channels.reader, channels.writer].toSorted(),
    );
    expect(result.redone).toBe(false);

    for (const channel of result.migrated) {
      const log = logIn({ state: after, channel });

      expect(log[0]).toMatchObject({ type: 'opened', format: ITEM_CHANNEL_FORMAT });
      expect(log.map((entry) => entry.cursor)).toEqual(
        log.map((_entry, index) => `s${String(index)}`),
      );
      expect(log.map(eventTypeOf).filter((type) => REPLACED_EVENTS.includes(String(type)))).toEqual(
        [],
      );
    }
  });

  it('keeps what each agent said and did: the same transcript, however the log is made', async () => {
    const { channels, before, after } = await migrated();

    for (const channel of [channels.main, channels.reader, channels.writer]) {
      const transcript = transcriptOf(logIn({ state: before, channel }));

      expect(transcript.length).toBeGreaterThan(0);
      expect(transcriptOf(logIn({ state: after, channel }))).toEqual(transcript);
    }
  });

  it('tells a stopped call and a result too large to keep as the item form does', async () => {
    const { channels, after } = await migrated();
    const tools = transcriptOf(logIn({ state: after, channel: channels.main })).flatMap((line) =>
      line.kind === 'tool' ? [line] : [],
    );

    expect(tools.map((tool) => [tool.name, tool.outcome, tool.reason, tool.turn])).toEqual([
      ['read_file', 'result:ok', 'completed', 1],
      ['read_file', 'result:ok', 'completed', 2],
      ['read_file', 'result:ok', 'completed', 2],
      ['read_file', 'omitted', 'completed', 3],
      ['read_file', 'none', 'interrupted', 4],
    ]);
  });

  it('moves each child’s link to the entry of its parent it named, or the first that stays after it', async () => {
    const { channels, before, after, result } = await migrated();
    const oldMain = logIn({ state: before, channel: channels.main });
    const newMain = logIn({ state: after, channel: channels.main });
    const links = {
      reader: spawnedAtOf(logIn({ state: before, channel: channels.reader })),
      writer: spawnedAtOf(logIn({ state: before, channel: channels.writer })),
      command: spawnedAtOf(logIn({ state: before, channel: channels.command })),
    };
    const movedOf = (channel: string) => {
      const moved = spawnedAtOf(logIn({ state: after, channel }));

      expect(moved.channel).toBe(channels.main);

      return at({ log: newMain, cursor: moved.cursor });
    };

    // An event that is kept stays the same event.
    expect(at({ log: oldMain, cursor: links.reader.cursor })).toMatchObject({ type: 'event' });
    expect(eventTypeOf(at({ log: oldMain, cursor: links.reader.cursor }))).toBe('usage');
    expect(movedOf(channels.reader)).toMatchObject({ type: 'event', event: { type: 'usage' } });

    // A call's start is dropped: the next entry that stays stands in for it.
    expect(eventTypeOf(at({ log: oldMain, cursor: links.writer.cursor }))).toBe(
      'tool_call_started',
    );
    expect(eventTypeOf(movedOf(channels.writer))).toBe('turn_end');

    // A result too large to keep is the item of that call.
    expect(at({ log: oldMain, cursor: links.command.cursor })).toMatchObject({
      type: 'event_omitted',
    });
    expect(movedOf(channels.command)).toMatchObject({
      type: 'item',
      item: { kind: 'tool_call', callId: 'big' },
    });

    expect(result.rewritten.toSorted()).toEqual(
      [channels.reader, channels.writer, channels.command].toSorted(),
    );
  });

  it('changes a command’s channel in its first entry only, and leaves the conversation’s own channels as they were', async () => {
    const { channels, before, after } = await migrated();
    const [openedBefore, ...restBefore] = logIn({ state: before, channel: channels.command });
    const [openedAfter, ...restAfter] = logIn({ state: after, channel: channels.command });

    expect(restAfter).toEqual(restBefore);
    expect({ ...openedAfter, spawnedAt: undefined }).toEqual({
      ...openedBefore,
      spawnedAt: undefined,
    });
    expect(openedAfter).not.toHaveProperty('format');
    expect(logIn({ state: after, channel: 'tree' })).toEqual(
      logIn({ state: before, channel: 'tree' }),
    );
    expect(logIn({ state: after, channel: 'usage' })).toEqual(
      logIn({ state: before, channel: 'usage' }),
    );
  });

  it('keeps each original, readable, and counts nothing dropped or unmapped', async () => {
    const world = await migrated();
    const { channels, before, after, result } = world;

    expect((await world.store.migrateChannels(world.id).originals()).toSorted()).toEqual(
      [channels.main, channels.reader, channels.writer, channels.command].toSorted(),
    );

    for (const channel of [channels.main, channels.reader, channels.writer, channels.command]) {
      expect(await originalOf(world, channel)).toEqual(logIn({ state: before, channel }));
    }

    expect(before.originals).toEqual([]);
    expect(after.originals).toEqual(
      [channels.main, channels.reader, channels.writer, channels.command].toSorted(),
    );
    expect(Object.values(result.dropped).reduce((sum, count) => sum + count, 0)).toBe(0);
    expect(Object.values(result.unmapped).reduce((sum, count) => sum + count, 0)).toBe(0);
    expect(result.unreadable).toEqual([]);
  });

  it('leaves the channels still open to the repair, which closes them as lost in the item form', async () => {
    const { store, id, channels, after } = await migrated();
    const repair = await NodeChannelWriter.closeLost({
      store,
      id,
      at: 99,
      order: await ConversationOrder.readStored({ store, id }),
    });
    const main = logIn({ state: await storedState({ store, id }), channel: channels.main });

    expect(repair.closed.toSorted()).toEqual([channels.main, channels.writer].toSorted());
    expect(main[0]).toMatchObject({ format: ITEM_CHANNEL_FORMAT });
    expect(main.at(-1)).toMatchObject({
      type: 'closed',
      state: 'lost',
      cursor: `s${String(logIn({ state: after, channel: channels.main }).length)}`,
    });
  });
});
