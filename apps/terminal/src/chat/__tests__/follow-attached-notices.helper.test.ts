import { stamped, treeEntry } from '@sheavly/client/testing/frames.fake';
import { describe, expect, it } from 'vitest';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import type { HistoryRow } from '../../testing/testing.types.js';
import { until } from '../../testing/tree-feed.fake.js';
import { followAttached } from '../follow-attached.helper.js';
import { attachableOver, historyFrames } from '../testing/attached-history.fake.js';
import { recordingChat } from '../testing/chat-session.fake.js';
import { messageIdOf } from '../testing/feed-items.fake.js';

const NOTICE = "⚠ The model can't see shot.png: it reached it as a placeholder. /model to switch.";

/** A `prompt_started` of the tree whose model did not see `shot.png`, as a row of the history. */
function startedRow(params: { order: number; n: number; id: number }): HistoryRow {
  const { order, n, id } = params;
  const fields = {
    text: 'look',
    messageId: messageIdOf(id),
    queued: [],
    attachmentNotices: [
      {
        attachment: attachmentRefSchema.parse('00000000-0000-4000-8000-0000000000ac'),
        name: 'shot.png',
        reason: 'not_seen_by_model',
      },
    ],
  };

  return {
    order,
    channel: 'tree',
    n,
    frame: stamped({ entry: treeEntry({ n, type: 'prompt_started', fields }), order }),
    items: [],
  };
}

describe('followAttached, the notice of files a model did not see', () => {
  it('is not printed again for a prompt of the replayed history, and is for a live one', async () => {
    const chat = recordingChat();
    const { conversation } = attachableOver(
      historyFrames({
        replayed: [startedRow({ order: 1, n: 1, id: 1 })],
        live: [startedRow({ order: 2, n: 2, id: 2 })],
      }),
    );

    await followAttached({
      conversation,
      session: chat.session,
      notice: () => undefined,
      signal: new AbortController().signal,
    });

    // Drawn in one go before `followAttached` resolves: the replayed prompt said nothing.
    expect(chat.output()).not.toContain(NOTICE);

    await until(() => chat.output().includes(NOTICE));

    expect(chat.output().match(/can't see shot\.png/g)).toHaveLength(1);
  });
});
