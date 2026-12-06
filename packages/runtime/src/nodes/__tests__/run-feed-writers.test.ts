import { describe, expect, it } from 'vitest';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import type { FeedRecord } from '../../sessions/sessions.types.js';
import { completedEvent, toolItemOf, toolStarted } from '../../testing/item-events.fake.js';
import { publishItem } from '../../testing/item-world.fake.js';
import { entryLines, loopBody, loopEventsOf } from '../../testing/loop-events.fake.js';
import { shapeOf } from '../../testing/stored-channels.fake.js';
import { entriesOf } from '../../testing/stored-conversation.fake.js';
import { usageConversation, usageEntriesOf } from '../../testing/usage-conversation.fake.js';

useFixedClock();

type World = ReturnType<typeof usageConversation>;

/** What the main agent's channel holds once the writes so far have landed, as lines. */
const channelLines = async (world: World) =>
  entryLines(await entriesOf({ world, channel: world.nodeOf(world.main.id) }));

describe('the channel writers hear the run feed', () => {
  it('tells both writers an event published outside any run, before a run started', async () => {
    const world = usageConversation();

    loopEventsOf({ world })(loopBody.usage());

    expect(await channelLines(world)).toEqual(['opened', 'event usage']);
    expect(shapeOf(await usageEntriesOf(world))).toEqual(['opened s0', 'node_usage s1']);
  });

  it('tells the feed a storage_failed published under the main session, outside any run, and the writers leave it to the tree', async () => {
    const world = usageConversation();
    const heard: FeedRecord[] = [];

    world.sessions.subscribeRun((record) => heard.push(record));
    loopEventsOf({ world })({ type: 'storage_failed', error: 'disk full' });

    expect(heard).toMatchObject([
      { sessionId: world.main.id, event: { seq: 0, type: 'storage_failed', error: 'disk full' } },
    ]);
    expect(await channelLines(world)).toEqual(['opened']);
    expect(shapeOf(await usageEntriesOf(world))).toEqual(['opened s0']);
  });

  it('stores an event a listener published from inside the hearing of an item after that item', async () => {
    const world = usageConversation();
    const events = loopEventsOf({ world });
    let nested = false;

    world.sessions.subscribeRun((record) => {
      if (nested || !('item' in record) || record.item.type !== 'item_completed') return;

      nested = true;
      events(loopBody.usage());
    });
    publishItem({ world, event: toolStarted(1) });
    publishItem({ world, event: completedEvent(toolItemOf(1)) });

    expect(await channelLines(world)).toEqual(['opened', 'item tool_call #1', 'event usage']);
  });

  it.each(['the end of the session first', 'the done first'])(
    'closes the channel exactly once, with %s',
    async (order) => {
      const world = usageConversation();
      const events = loopEventsOf({ world });
      const end = () => world.sessions.end({ id: world.main.id, state: 'completed' });

      if (order === 'the done first') events(loopBody.done(world.main));

      end();

      if (order !== 'the done first') events(loopBody.done(world.main));

      const lines = await channelLines(world);

      expect(lines.filter((line) => line === 'closed')).toHaveLength(1);
      expect(lines).toEqual(['opened', 'event done', 'closed']);
    },
  );
});
