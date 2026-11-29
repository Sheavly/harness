import { describe, expect, it } from 'vitest';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { CardPlacer } from '../card-placer.service.js';
import { feedItems } from '../testing/feed-items.fake.js';

const { messageStarted, delta, messageDone, reasoningDone, toolStarted, toolDone } = itemFeed;
const CALLED = { n: 1, callId: 'c1', description: 'Start a helper' };

/** A placer holding the card of a sub-agent that the main agent starts with the call c1. */
function holdingACard() {
  const items = feedItems();
  const placer = new CardPlacer();
  const card = items.card('started', { spawnedBy: 'c1' });

  placer.place(card);

  return { items, placer, card };
}

describe('CardPlacer: a card waits for the call of a tool item', () => {
  it.each([
    ['starts', toolStarted(CALLED)],
    ['completes', toolDone(CALLED)],
  ])('lets the card go right after the item of its call %s', (_name, item) => {
    const { placer, card } = holdingACard();

    expect(placer.place(item)).toEqual([item, card]);
  });

  it('draws a card whose call a tool item showed before the card came at once', () => {
    const placer = new CardPlacer();
    const card = feedItems().card('started', { spawnedBy: 'c1' });

    placer.place(toolStarted(CALLED));

    expect(placer.place(card)).toEqual([card]);
  });

  it('keeps the card held for an item with no call id, and for the other call’s item', () => {
    const { placer } = holdingACard();
    const unnamed = toolDone({ n: 2, description: 'No id' });
    const other = toolDone({ n: 3, callId: 'c9' });

    expect(placer.place(toolStarted({ n: 2 }))).toHaveLength(1);
    expect(placer.place(unnamed)).toEqual([unnamed]);
    expect(placer.place(other)).toEqual([other]);
  });

  it.each([
    ['a message starting', messageStarted(1)],
    ['a message’s delta', delta({ n: 1, offset: 0, text: 'hi' })],
    ['a completed message', messageDone({ n: 1, text: 'hi' })],
    ['a completed reasoning item', reasoningDone(1)],
  ])('names no call for %s', (_name, item) => {
    const { placer } = holdingACard();

    expect(placer.place(item)).toEqual([item]);
  });

  it('lets the card of an item with no call id go before the run’s done', () => {
    const { items, placer, card } = holdingACard();
    const done = items.done();

    placer.place(toolStarted({ n: 2 }));

    expect(placer.place(done)).toEqual([card, done]);
  });
});
