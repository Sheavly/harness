// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { presentMessage } from '@sheavly/ui-runtime/presenters/present-message.utils';
import { messageItem } from '@sheavly/ui-runtime/testing/presenter-items.fake';
import { MergedViewFeed } from '../../conversation/merged-view-feed.service.js';
import { channelViewsFrames } from '../../testing/channel-views.fake.js';
import { installResizeObserver } from '../../testing/resize.fake.js';
import { SCRIPTED_ID, scriptedChannels } from '../../testing/scripted-channels.fake.js';
import { uuidOf } from '../../testing/transcript-events.fake.js';
import { ConversationViews } from '../conversation-views.component.js';
import type * as RowKind from '../row-kind.utils.js';
import { rowKindOf } from '../row-kind.utils.js';

// A row calls `rowKindOf` each time it is drawn, so the calls are the rows drawn.
vi.mock('../row-kind.utils.js', async (original) => {
  const real = await original<typeof RowKind>();

  return { rowKindOf: vi.fn(real.rowKindOf) };
});

afterEach(cleanup);

const TRANSCRIPT_ITEMS = 190;
const TOKENS = 300;

const say = (n: number, text: string) =>
  presentMessage(messageItem({ kind: 'message', id: uuidOf(n), text, reason: 'completed' }));

describe('a reply that grows draws its own row and no other', () => {
  it(`draws ${String(TOKENS)} growths of one reply under ${String(TRANSCRIPT_ITEMS)} others as ${String(TOKENS)} rows, not ${String(TOKENS * TRANSCRIPT_ITEMS)}`, () => {
    const sizes = installResizeObserver();
    const feed = new MergedViewFeed(channelViewsFrames().feed);
    const { client } = scriptedChannels();
    const page = render(createElement(ConversationViews, { client, id: SCRIPTED_ID, feed }));
    const box = page.container.firstElementChild;

    if (!(box instanceof HTMLElement)) throw new TypeError('the page drew no box');

    act(() => {
      sizes.resize({ element: box, width: 900 });
    });

    act(() => {
      for (let n = 1; n <= TRANSCRIPT_ITEMS; n += 1) {
        feed.place({ view: say(n, `reply number ${String(n)}`), order: n, at: n });
      }
    });

    const drawnBefore = vi.mocked(rowKindOf).mock.calls.length;
    let text = '';

    for (let token = 0; token < TOKENS; token += 1) {
      text += 'word ';
      act(() => {
        feed.place({ view: say(TRANSCRIPT_ITEMS + 1, text), order: TRANSCRIPT_ITEMS + 1, at: 1 });
      });
    }

    const rowsDrawn = vi.mocked(rowKindOf).mock.calls.length - drawnBefore;

    // The one new row, once, and then that row again for each growth: 1 + TOKENS - 1.
    expect(rowsDrawn).toBeLessThanOrEqual(TOKENS + 1);
    expect(page.container.querySelectorAll('.sw-row')).toHaveLength(TRANSCRIPT_ITEMS + 1);
  });
});
