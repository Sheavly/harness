import { describe, expect, it } from 'vitest';
import { feedItems } from '../../chat/testing/feed-items.fake.js';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { itemRenderer } from '../../testing/item-renderer.fake.js';
import { createChatLook } from '../chat-look.utils.js';
import { logLook } from '../log-look.utils.js';

const { messageStarted, delta, messageDone, reasoningDone } = itemFeed;

describe('Renderer.item: a reply as a message item', () => {
  const setup = () => itemRenderer(createChatLook());

  it('draws the text as its deltas arrive, and the completed item adds nothing more', () => {
    const { hear, out } = setup();

    hear(messageStarted(1), delta({ n: 1, offset: 0, text: 'Hel' }));
    expect(out()).toBe('Hel');
    hear(delta({ n: 1, offset: 3, text: 'lo' }));
    expect(out()).toBe('Hello');
    hear(messageDone({ n: 1, text: 'Hello' }));
    expect(out()).toBe('Hello');
  });

  it('draws the whole text of a completed item that no delta announced: a stored reader', () => {
    const { hear, out } = setup();

    hear(messageDone({ n: 1, text: 'Hello, world' }));

    expect(out()).toBe('Hello, world');
  });

  it('draws what a completed item adds past the deltas it saw', () => {
    const { hear, out } = setup();

    hear(
      messageStarted(1),
      delta({ n: 1, offset: 0, text: 'Hel' }),
      messageDone({ n: 1, text: 'Hello' }),
    );

    expect(out()).toBe('Hello');
  });

  it('draws nothing for a delta that starts past what was drawn, and the completed item fills the gap', () => {
    const { hear, out } = setup();

    hear(delta({ n: 1, offset: 0, text: 'ab' }), delta({ n: 1, offset: 5, text: 'fg' }));
    expect(out()).toBe('ab');
    hear(messageDone({ n: 1, text: 'abcdefg' }));
    expect(out()).toBe('abcdefg');
  });

  it('draws nothing for a delta, a start or a completion told after the item completed', () => {
    const { hear, out } = setup();

    hear(
      messageStarted(1),
      delta({ n: 1, offset: 0, text: 'Hello' }),
      messageDone({ n: 1, text: 'Hello' }),
    );
    hear(
      messageStarted(1),
      delta({ n: 1, offset: 0, text: 'Hello' }),
      messageDone({ n: 1, text: 'Hello' }),
    );

    expect(out()).toBe('Hello');
  });

  it('draws only the part of a delta past what was drawn: a repeated delta and an overlapping one', () => {
    const { hear, out } = setup();

    hear(delta({ n: 1, offset: 0, text: 'abc' }), delta({ n: 1, offset: 0, text: 'abc' }));
    expect(out()).toBe('abc');
    hear(delta({ n: 1, offset: 2, text: 'cde' }), delta({ n: 1, offset: 1, text: 'bcde' }));
    expect(out()).toBe('abcde');
  });

  it('reads a snapshot as a start and one delta at offset 0, and goes on from it', () => {
    const { hear, out } = setup();

    hear(
      messageStarted(1),
      delta({ n: 1, offset: 0, text: 'Hello wor' }),
      delta({ n: 1, offset: 9, text: 'ld' }),
      messageDone({ n: 1, text: 'Hello world' }),
    );

    expect(out()).toBe('Hello world');
  });

  it('keeps a surrogate pair whole across deltas and the completed item', () => {
    const { hear, out } = setup();

    hear(
      delta({ n: 1, offset: 0, text: 'a😀' }),
      delta({ n: 1, offset: 3, text: '😀b' }),
      messageDone({ n: 1, text: 'a😀😀bc😀' }),
    );

    expect(out()).toBe('a😀😀bc😀');
    expect(out().isWellFormed()).toBe(true);
  });

  it('draws a long reply that is two message items as one text', () => {
    const { hear, out } = setup();

    hear(
      delta({ n: 1, offset: 0, text: 'The first part, ' }),
      messageDone({ n: 1, text: 'The first part, ' }),
      messageStarted(2),
      delta({ n: 2, offset: 0, text: 'and the ' }),
      messageDone({ n: 2, text: 'and the second' }),
    );

    expect(out()).toBe('The first part, and the second');
  });

  it('keeps each message’s count apart', () => {
    const { hear, out } = setup();

    hear(delta({ n: 1, offset: 0, text: 'one ' }), delta({ n: 2, offset: 0, text: 'two ' }));
    hear(messageDone({ n: 2, text: 'two three ' }), messageDone({ n: 1, text: 'one four' }));

    expect(out()).toBe('one two three four');
  });

  it('escapes terminal controls in a delta and in a completed item before writing them', () => {
    const { hear, out } = setup();

    hear(
      delta({ n: 1, offset: 0, text: 'a\u001b[2Jb' }),
      messageDone({ n: 1, text: 'a\u001b[2Jb\u001b]0;t' }),
    );

    expect(out()).not.toContain('\u001b');
    expect(out()).toContain('a\\u001b[2Jb');
    expect(out()).toContain('\\u001b]0;t');
  });

  it('forgets what it drew of an open message when the run ends, so a later item is drawn whole', () => {
    const { hear, out } = setup();
    const { done } = feedItems();

    hear(delta({ n: 1, offset: 0, text: 'abc' }), done());
    hear(messageDone({ n: 1, text: 'abcdef' }));

    expect(out()).toBe('abcabcdef');
  });

  it('draws the reply the same in the plain log', () => {
    const { hear, out } = itemRenderer(logLook);

    hear(delta({ n: 1, offset: 0, text: 'Hel' }), messageDone({ n: 1, text: 'Hello' }));

    expect(out()).toBe('Hello');
  });
});

describe('Renderer.item: a reasoning item', () => {
  it('counts for the done line as a reasoning event does, and draws nothing itself', () => {
    const { hear, out } = itemRenderer(logLook);
    const { done } = feedItems();

    hear(reasoningDone(1), reasoningDone(2));
    expect(out()).toBe('');
    hear(done());

    expect(out()).toContain('reasoning items kept: 2');
  });

  it('starts the count again for the next run', () => {
    const { hear, out } = itemRenderer(logLook);
    const { done } = feedItems();

    hear(reasoningDone(1), done(), done());

    expect(out()).toContain('reasoning items kept: 1');
    expect(out()).toContain('reasoning items kept: 0');
  });
});
