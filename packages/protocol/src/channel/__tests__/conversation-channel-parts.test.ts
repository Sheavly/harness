import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CONVERSATION_CHANNEL_NAMES } from '../../node/node.constants.js';
import { conversationEntrySchema } from '../../subscription/subscription.utils.js';
import { subscribeFrameSchema } from '../../subscription/subscription.validator.js';
import type { ConversationChannelName, ConversationChannelParts } from '../channel.types.js';
import { channelBoundarySchema } from '../channel.validator.js';
import { conversationChannelTable } from '../conversation-channels.validator.js';
import { problemsWithChannelParts } from '../testing/conversation-channel-check.fake.js';

const table = conversationChannelTable();

// The closing guardrail of the views channel: whichever channels `CONVERSATION_CHANNEL_NAMES` lists,
// each has an opened/closed pair, a snapshot schema and a fold rule. The table is typed
// `satisfies Record<ConversationChannelName, …>`, so a name added without them does not compile;
// this holds each part to its channel and to the places the wire reads them from.

describe('the parts of the conversation’s own channels', () => {
  it('are held for each name the list has, and for no other', () => {
    expect(Object.keys(table).toSorted()).toEqual([...CONVERSATION_CHANNEL_NAMES].toSorted());
  });

  describe.each(CONVERSATION_CHANNEL_NAMES)('the channel %s', (name) => {
    const parts: ConversationChannelParts = table[name];

    it('has an opened and a closed entry of its own, an entry schema, a snapshot of its own and a fold', () => {
      expect(problemsWithChannelParts({ name, parts })).toEqual([]);
    });

    it('is served with the schema the table holds, and its entries and snapshot are frames of a subscription', () => {
      expect(conversationEntrySchema(name)).toBe(parts.entry);
      expect(subscribeFrameSchema.options).toContain(parts.entry);
      expect(subscribeFrameSchema.options).toContain(parts.snapshot);
    });

    it('has its opened and closed entries among the boundary entries every channel starts and ends with', () => {
      expect(channelBoundarySchema.options).toContain(parts.opened);
      expect(channelBoundarySchema.options).toContain(parts.closed);
    });
  });
});

describe('the check of the parts', () => {
  const name: ConversationChannelName = 'views';
  const real = table[name];
  const anything = z.looseObject({ type: z.literal('opened') });

  it('says nothing of parts that are all there', () => {
    expect(problemsWithChannelParts({ name, parts: real })).toEqual([]);
  });

  it('finds a missing closed entry, a snapshot of another channel and a fold that is not one', () => {
    const broken = {
      opened: real.opened,
      closed: z.never(),
      entry: real.entry,
      snapshot: table.usage.snapshot,
    };

    expect(problemsWithChannelParts({ name, parts: broken })).toEqual([
      'its closed entry is refused',
      'its snapshot is not of its own channel',
      'it has no fold',
    ]);
  });

  it('finds a channel with no snapshot at all', () => {
    const { opened, closed, entry, fold } = real;

    expect(problemsWithChannelParts({ name, parts: { opened, closed, entry, fold } })).toEqual([
      'it has no snapshot',
    ]);
  });

  it('finds an entry schema that takes only the opened entry', () => {
    expect(problemsWithChannelParts({ name, parts: { ...real, entry: anything } })).toEqual([
      'its entry schema does not take its opened and closed entries',
    ]);
  });

  it('finds an opened entry that takes another channel’s, and a snapshot that is not typed', () => {
    const loose = {
      ...real,
      opened: anything,
      snapshot: z.object({ channel: z.literal('views'), cursor: z.string(), at: z.number() }),
    };

    expect(problemsWithChannelParts({ name, parts: loose })).toEqual([
      'its opened entry takes another channel’s',
      'its snapshot is not typed snapshot',
    ]);
  });
});
