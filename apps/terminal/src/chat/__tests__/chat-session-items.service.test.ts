import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createChatLook } from '../../render/chat-look.utils.js';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { batchOf, step } from '../../testing/steps.fake.js';
import type { ChatItem } from '../../transcript/transcript.types.js';
import { hearAll, recordingChat } from '../testing/chat-session.fake.js';
import { messageIdOf } from '../testing/feed-items.fake.js';

const { messageStarted, delta, messageDone, toolStarted, toolDone } = itemFeed;

/** A chat in the chat look, and the run of the line `go`, which both forms start the same way. */
function scene() {
  const chat = recordingChat({ look: createChatLook() });
  const { items } = chat;
  const hear = (...heard: ChatItem[]) => hearAll({ session: chat.session, items: heard });
  const [started, result] = step('c1', 'Build');

  return {
    ...chat,
    hear,
    screen: () => stripVTControlCharacters(chat.output()),
    run: items.prompt({ messageId: messageIdOf(1), text: 'go' }),
    turnEnd: items.event({ seq: 0, type: 'turn_end', turn: 0, stopReason: 'end_turn' }),
    /** The step `c1` as events: its start, the turn's batch, and its result. */
    stepEvents: [items.event(started), items.event(batchOf(started)), items.event(result)],
  };
}

describe('ChatSession: a run in the item form shows what the same run shows as events', () => {
  it('shows a single text reply, streamed or stored, as the event form shows it', () => {
    const events = scene();
    const streamed = scene();
    const stored = scene();

    events.hear(events.run, events.items.text('Hello'), events.items.done());
    streamed.hear(
      streamed.run,
      messageStarted(1),
      delta({ n: 1, offset: 0, text: 'Hel' }),
      delta({ n: 1, offset: 3, text: 'lo' }),
      messageDone({ n: 1, text: 'Hello' }),
      streamed.items.done(),
    );
    stored.hear(stored.run, messageDone({ n: 1, text: 'Hello' }), stored.items.done());

    expect(events.screen()).toBe('Hello\n');
    expect(streamed.screen()).toBe('Hello\n');
    expect(stored.screen()).toBe('Hello\n');
  });

  it('shows a text and a tool call as the event form does, when the tool settles after the text', () => {
    const events = scene();
    const items = scene();

    events.hear(
      events.run,
      events.items.text('Let me build.'),
      ...events.stepEvents.slice(0, 1),
      events.turnEnd,
      ...events.stepEvents.slice(1),
      events.items.done(),
    );
    items.hear(
      items.run,
      messageStarted(1),
      delta({ n: 1, offset: 0, text: 'Let me build.' }),
      messageDone({ n: 1, text: 'Let me build.' }),
      toolStarted({ n: 2, callId: 'c1', description: 'Build' }),
      items.turnEnd,
      toolDone({ n: 2, callId: 'c1', description: 'Build' }),
      items.items.done(),
    );

    expect(events.screen()).toBe(
      'Let me build.\n\n⏺ Build  $ c1\n  ⎿ ✓ 2 chars · 0.3s\n    ok\n\n',
    );
    expect(items.screen()).toBe(events.screen());
  });

  it('draws a tool where it settles: between the texts of a reply when it settles while the model streams', () => {
    const { run, hear, items, screen, turnEnd } = scene();

    hear(
      run,
      messageDone({ n: 1, text: 'Building. ' }),
      toolStarted({ n: 2, callId: 'c1', description: 'Build' }),
      toolDone({ n: 2, callId: 'c1', description: 'Build' }),
      messageDone({ n: 3, text: 'Built.' }),
      turnEnd,
      items.done(),
    );

    expect(screen()).toBe('Building. \n\n⏺ Build  $ c1\n  ⎿ ✓ 2 chars · 0.3s\n    ok\n\nBuilt.\n');
  });

  it('tells the UI the tools running from the items, and never starts or ends a run itself', () => {
    const { hear, tools, told } = scene();

    hear(
      toolStarted({ n: 1, callId: 'c1', description: 'Build' }),
      toolDone({ n: 1, callId: 'c1', description: 'Build' }),
    );

    expect(tools).toEqual([['Build'], []]);
    expect(told).toEqual([]);
  });

  it('tells the UI the tools running and thinking as the run goes, and what the done event ends', () => {
    const { hear, run, items, tools, thinking, told } = scene();

    hear(
      run,
      items.thinking(true),
      toolStarted({ n: 1, callId: 'c1', description: 'Build' }),
      items.done(),
    );

    expect(thinking).toEqual([true, false]);
    // The run's end forgets what never completed.
    expect(tools).toEqual([['Build'], []]);
    expect(told).toEqual(['send go', 'busy', 'reply', 'end completed', 'ready']);
  });
});

describe('ChatSession: a sub-agent’s card held for a tool item’s call', () => {
  const helper = (items: ReturnType<typeof scene>['items']) =>
    items.card('started', { node: 'worker', title: 'Helper', spawnedBy: 'c1' });

  it('is let go when the item of its call completes without a task', () => {
    const { hear, run, items, output } = scene();

    hear(run, helper(items));
    expect(output()).not.toContain('Helper');

    hear(toolDone({ n: 1, callId: 'c1', description: 'Start a helper' }));

    expect(output()).toContain('Helper');
  });

  it('is kept by the chat look past the start of its call, which may launch the sub-agent’s task', () => {
    const { hear, run, items, output } = scene();

    hear(run, helper(items), toolStarted({ n: 1, callId: 'c1', description: 'Start a helper' }));

    expect(output()).not.toContain('Helper');
  });

  it('draws the card after the tool the item drew', () => {
    const { hear, run, items, screen } = scene();

    hear(run, helper(items), toolDone({ n: 1, callId: 'c1', description: 'Start a helper' }));

    expect(screen().indexOf('Start a helper')).toBeGreaterThanOrEqual(0);
    expect(screen().indexOf('Helper')).toBeGreaterThan(screen().indexOf('Start a helper'));
  });

  it('is held by an item with no call id until the run’s done lets it go', () => {
    const { hear, run, items, output } = scene();

    hear(run, helper(items), toolStarted({ n: 1, description: 'Start a helper' }));
    hear(toolDone({ n: 1, description: 'Start a helper' }));
    expect(output()).not.toContain('Helper');

    hear(items.done());

    expect(output()).toContain('Helper');
  });
});
