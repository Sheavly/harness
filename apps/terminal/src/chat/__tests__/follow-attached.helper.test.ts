import { describe, expect, it } from 'vitest';
import type { Attached } from '@sheavly/client/attach/attach.types';
import { RefusedError } from '@sheavly/client/errors/client.errors';
import { emptyTree } from '@sheavly/protocol/tree/tree.utils';
import { until } from '../../testing/tree-feed.fake.js';
import { followAttached } from '../follow-attached.helper.js';
import { earlierNotices } from '../replay-notices.utils.js';
import { HISTORY, attachableOver, historyFrames } from '../testing/attached-history.fake.js';
import { recordingChat } from '../testing/chat-session.fake.js';

const notFound = () => new RefusedError({ status: 404, code: 'not_found', message: 'gone' });

async function* ended(): AsyncGenerator<never> {
  yield* [];
}

/** An attach with nothing to replay and nothing after it, which says what it leaves out. */
function attachedLeaving(params: { notShown?: number; earlierMainAgents?: number }): Attached {
  const { notShown, earlierMainAgents = 0 } = params;
  const base = {
    replay: [],
    tree: emptyTree(),
    earlierMainAgents,
    earlier: new Map<string, string>(),
    // A generator that ends at once: the chat's feed is lost, which these tests do not look at.
    live: ended(),
  };

  return notShown === undefined
    ? { ...base, truncated: false }
    : { ...base, truncated: true, notShown };
}

/** Follows `attached` as the one conversation answers it, and what the chat was told as notices. */
async function followedNotices(attached: Attached): Promise<string[]> {
  const chat = recordingChat();
  const told: string[] = [];

  await followAttached({
    conversation: {
      attachChannels: () => Promise.resolve(attached),
      reopenStored: () => Promise.resolve(),
    },
    session: chat.session,
    notice: (text) => told.push(text),
    signal: new AbortController().signal,
  });

  return told;
}

/**
 * Follows a conversation whose n-th read is `attach(n)`, counting the reads and the reopens it was
 * asked for. `followed` settles with the follow.
 */
function followCounting(attach: (attempt: number) => Promise<Attached>) {
  let attempts = 0;
  let reopened = 0;
  const followed = followAttached({
    conversation: {
      attachChannels: () => {
        attempts += 1;

        return attach(attempts);
      },
      reopenStored: () => {
        reopened += 1;

        return Promise.resolve();
      },
    },
    session: recordingChat().session,
    notice: () => undefined,
    signal: new AbortController().signal,
  });

  return { followed, attempts: () => attempts, reopened: () => reopened };
}

describe('followAttached, what it leaves out', () => {
  it('says how many earlier items are not shown, once, before the replay', async () => {
    expect(await followedNotices(attachedLeaving({ notShown: 120 }))).toEqual([
      '120 earlier items not shown',
    ]);
  });

  it('says it for one item in the singular', async () => {
    expect(await followedNotices(attachedLeaving({ notShown: 1 }))).toEqual([
      '1 earlier item not shown',
    ]);
  });

  it('says how many earlier sessions are not shown, and both when both are cut', async () => {
    expect(await followedNotices(attachedLeaving({ earlierMainAgents: 3 }))).toEqual([
      '3 earlier sessions not shown',
    ]);
    expect(await followedNotices(attachedLeaving({ notShown: 5, earlierMainAgents: 1 }))).toEqual([
      '5 earlier items not shown',
      '1 earlier session not shown',
    ]);
  });

  it('says nothing for a whole history', async () => {
    expect(await followedNotices(attachedLeaving({}))).toEqual([]);
    expect(earlierNotices({ notShown: undefined, earlierMainAgents: 0 })).toEqual([]);
  });

  it('says nothing when a replay read from the host is whole, and draws it', async () => {
    const chat = recordingChat();
    const lines: string[] = [];
    const { conversation } = attachableOver(historyFrames({ replayed: HISTORY }));

    await followAttached({
      conversation,
      session: chat.session,
      notice: (text) => lines.push(text),
      signal: new AbortController().signal,
    });

    expect(lines).toEqual([]);
    expect(chat.output()).toContain('Looking.');
  });
});

describe('followAttached, a conversation that closed before it was read', () => {
  it('reopens it once and reads it again', async () => {
    const run = followCounting((attempt) =>
      attempt === 1 ? Promise.reject(notFound()) : Promise.resolve(attachedLeaving({})),
    );

    await run.followed;

    expect([run.attempts(), run.reopened()]).toEqual([2, 1]);
  });

  it('gives up when it is refused again after the reopen, and reopens no second time', async () => {
    const run = followCounting(() => Promise.reject(notFound()));

    await expect(run.followed).rejects.toBeInstanceOf(RefusedError);
    expect(run.reopened()).toBe(1);
  });

  it('does not reopen for any other failure', async () => {
    const run = followCounting(() => Promise.reject(new Error('the network')));

    await expect(run.followed).rejects.toThrow('the network');
    expect(run.reopened()).toBe(0);
  });
});

describe('followAttached, a conversation with nothing in it yet', () => {
  it('attaches with nothing to draw, and draws what it then does as it happens', async () => {
    const chat = recordingChat();
    const { conversation, asked } = attachableOver(historyFrames({ replayed: [], live: HISTORY }));

    await followAttached({
      conversation,
      session: chat.session,
      notice: () => undefined,
      signal: new AbortController().signal,
    });

    expect(chat.output()).toBe('');

    await until(() => chat.output().includes('lost the live feed'));

    expect(chat.output()).toContain('Looking.');
    expect(chat.output()).toContain('Done.');
    expect(chat.told).toContain('send first');
    // Read, never answered or reopened: the second request is the subscription.
    expect(asked()).toHaveLength(2);
  });
});
