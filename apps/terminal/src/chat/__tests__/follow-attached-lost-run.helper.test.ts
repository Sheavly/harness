import { describe, expect, it } from 'vitest';
import { until } from '../../testing/tree-feed.fake.js';
import { followAttached } from '../follow-attached.helper.js';
import { after, attachableNamed, before, historyFrames } from '../testing/attached-history.fake.js';
import { recordingChat, settle } from '../testing/chat-session.fake.js';
import { lostRunHistory } from '../testing/lost-run-history.fake.js';

/** Follows `world` into a recording chat and returns it once the replay is drawn. */
async function followedLost(params: { later: boolean }) {
  const chat = recordingChat();
  const { frames, nodes } = lostRunHistory(params);
  const { conversation } = attachableNamed({ frames, nodes });

  await followAttached({
    conversation,
    session: chat.session,
    notice: () => undefined,
    signal: new AbortController().signal,
  });

  return chat;
}

describe('followAttached, a turn the server’s restart cut off', () => {
  it('ends the run failed where its channel closed, so the chat is idle after the replay', async () => {
    const chat = await followedLost({ later: false });

    expect(chat.told).toEqual(['send first', 'busy', 'end failed', 'ready']);
    expect(chat.output().indexOf('Working.')).toBeLessThan(
      chat.output().indexOf('server restarted'),
    );
    await chat.session.idle();
  });

  it('sends a prompt typed after it as a normal send', async () => {
    const chat = await followedLost({ later: false });

    chat.session.submit('next');
    await settle();

    expect(chat.fake.submitted).toEqual(['next']);
  });

  it('ends the earlier run failed at its place and completes a later one on the new main agent', async () => {
    const chat = await followedLost({ later: true });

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

    const out = chat.output();

    expect(out.indexOf('Working.')).toBeLessThan(out.indexOf('server restarted'));
    expect(out.indexOf('server restarted')).toBeLessThan(out.indexOf('Again.'));
  });
});

describe('followAttached, a turn still going', () => {
  it('stays busy after the replay and ends normally on the live done', async () => {
    const chat = recordingChat();
    const { conversation } = attachableNamed({
      frames: historyFrames({ replayed: before(10), live: after(10) }),
      nodes: [{ kind: 'agent', id: 'main', title: 'main', state: 'running', startedAt: 1 }],
    });

    let toldAfterReplay: string[] = [];

    await followAttached({
      conversation,
      session: chat.session,
      notice: () => undefined,
      // Runs before the live frames are heard: what the replay alone left.
      afterReplay: () => {
        toldAfterReplay = [...chat.told];

        return Promise.resolve();
      },
      signal: new AbortController().signal,
    });

    expect(toldAfterReplay).toEqual(['send first', 'busy']);

    await until(() => chat.told.includes('ready'));

    expect(chat.told).toEqual(['send first', 'busy', 'reply', 'end completed', 'ready']);
  });
});
