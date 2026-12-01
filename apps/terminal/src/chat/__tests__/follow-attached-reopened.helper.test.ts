import { describe, expect, it } from 'vitest';
import { endedAs } from '@sheavly/client/testing/frames.fake';
import type { SentFrames } from '@sheavly/client/testing/testing.types';
import { until } from '../../testing/tree-feed.fake.js';
import { followAttached } from '../follow-attached.helper.js';
import { attachableNamed } from '../testing/attached-history.fake.js';
import { recordingChat } from '../testing/chat-session.fake.js';
import { reopenedFeed, saidAfter } from '../testing/lost-run-history.fake.js';

const LOST = 'lost the live feed';

/** Follows a reopened conversation and waits until the chat says the feed is lost. */
async function followedUntilLost(params: { oldEnd: 'in-replay' | 'live'; tail: SentFrames }) {
  const chat = recordingChat();
  const { frames, nodes } = reopenedFeed(params);
  const { conversation } = attachableNamed({ frames, nodes });

  await followAttached({
    conversation,
    session: chat.session,
    notice: () => undefined,
    signal: new AbortController().signal,
  });
  await until(() => chat.output().includes(LOST));

  return chat;
}

const lostRows = (output: string) => output.split(LOST).length - 1;

describe('followAttached, the end of an earlier main agent', () => {
  it.each(['in-replay', 'live'] as const)(
    'is skipped when it comes %s: the new main agent is heard and a done ends its run',
    async (oldEnd) => {
      const chat = await followedUntilLost({
        oldEnd,
        tail: [endedAs({ name: 'tree', reason: 'completed' })],
      });
      const out = chat.output();

      expect(out).toContain('Again.');
      // The one lost row is the tree's end, after what the new main agent said.
      expect(lostRows(out)).toBe(1);
      expect(out.indexOf('Again.')).toBeLessThan(out.indexOf(LOST));
      // The old run ends where its channel closed; the new one completes on the live done.
      expect(chat.told).toEqual([
        'send first',
        'busy',
        'end failed',
        'ready',
        'send second',
        'busy',
        'reply',
        'end completed',
        'ready',
      ]);
    },
  );
});

describe('followAttached, an end the chat depends on', () => {
  it.each([
    ['the current main agent', 'main2'],
    ['the tree', 'tree'],
  ])('stops the feed when %s ends, and nothing after it is heard', async (_label, name) => {
    const chat = await followedUntilLost({
      oldEnd: 'in-replay',
      tail: [endedAs({ name, reason: 'completed' }), saidAfter('Too late.')],
    });

    expect(chat.output()).toContain('Again.');
    expect(chat.output()).not.toContain('Too late.');
    expect(lostRows(chat.output())).toBe(1);
  });
});
