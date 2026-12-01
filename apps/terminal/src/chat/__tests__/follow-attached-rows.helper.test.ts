import { describe, expect, it } from 'vitest';
import { TranscriptEndedError } from '../../errors/transcript.errors.js';
import { createChatLook } from '../../render/chat-look.utils.js';
import { until } from '../../testing/tree-feed.fake.js';
import type { Look } from '../../render/render.types.js';
import { followAttached } from '../follow-attached.helper.js';
import {
  HISTORY,
  after,
  attachableOver,
  before,
  historyFrames,
  itemsOf,
} from '../testing/attached-history.fake.js';
import { hearAll, recordingChat } from '../testing/chat-session.fake.js';
import type { HistoryRow } from '../../testing/testing.types.js';

/** What the chat wrote for `rows` heard live, as the transcript feed tells them, then its feed ended. */
function liveRows(params: { rows: readonly HistoryRow[]; look?: Look }): string {
  const chat = recordingChat(params.look ? { look: params.look } : {});

  hearAll({ session: chat.session, items: itemsOf(params.rows) });
  chat.session.lostFeed(new TranscriptEndedError());

  return chat.output();
}

/** What the chat wrote when `replayed` came as the replay and `live` after it, then its feed ended. */
async function replayedRows(params: {
  replayed: readonly HistoryRow[];
  live?: readonly HistoryRow[];
  look?: Look;
}): Promise<string> {
  const chat = recordingChat(params.look ? { look: params.look } : {});
  const { conversation } = attachableOver(historyFrames(params));

  await followAttached({
    conversation,
    session: chat.session,
    notice: () => undefined,
    signal: new AbortController().signal,
  });
  // The stream ends after the last frame, which is how the chat learns the conversation ended.
  await until(() => chat.output().includes('lost the live feed'));

  return chat.output();
}

describe.each([
  { name: 'plain log', look: undefined },
  { name: 'chat', look: createChatLook() },
])('followAttached draws the same rows as the live feed ($name look)', ({ look }) => {
  it('draws the whole history, as a chat that was there for all of it', async () => {
    const replayed = await replayedRows({ replayed: HISTORY, ...(look && { look }) });

    expect(replayed.split('\n')).toEqual(
      liveRows({ rows: HISTORY, ...(look && { look }) }).split('\n'),
    );
    expect(replayed).toContain('Looking.');
    expect(replayed).toContain('server restarted: 2 nodes lost, 1 approval given up');
  });

  it('draws what a terminal saw before it went away and then what happened while it was away, with no gap and no repeat', async () => {
    const all = liveRows({ rows: HISTORY, ...(look && { look }) });
    const split = await replayedRows({
      replayed: before(9),
      live: after(9),
      ...(look && { look }),
    });

    expect(split.split('\n')).toEqual(all.split('\n'));
  });

  it('draws the same whichever way the history is cut between the replay and what follows', async () => {
    const all = liveRows({ rows: HISTORY, ...(look && { look }) });

    for (const cut of [1, 4, 6, 12, 14]) {
      const split = await replayedRows({
        replayed: before(cut),
        live: after(cut),
        ...(look && { look }),
      });

      expect(split.split('\n')).toEqual(all.split('\n'));
    }
  });
});

describe('followAttached, what the history holds', () => {
  it('draws a sub-agent’s card where the main agent called the tool that started it, not where its node opened', async () => {
    const out = await replayedRows({ replayed: HISTORY });

    // The node opened (order 5) before the call was told (order 6): its card waited for the call.
    expect(out.indexOf('Start worker')).toBeGreaterThan(out.indexOf('Looking.'));
    expect(out.indexOf('sub-agent "worker"')).toBeGreaterThan(out.indexOf('Start worker'));
  });

  it('draws nothing for an approval, asked and answered, and a refusal as the line it was', async () => {
    const out = await replayedRows({ replayed: HISTORY });

    expect(out).not.toContain('git push');
    expect(out).not.toContain('a-1');
    expect(out).toContain('✗ rm: no skill');
  });

  it('draws the restart once', async () => {
    const out = await replayedRows({ replayed: HISTORY });

    expect(out.match(/server restarted/g)).toHaveLength(1);
  });

  it('draws a finished task and what it printed', async () => {
    const out = await replayedRows({ replayed: HISTORY });

    expect(out).toContain('✓ t1 completed');
  });
});
