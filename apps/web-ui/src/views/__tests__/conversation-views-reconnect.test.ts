// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { approvalRequestSchema } from '@sheavly/protocol/approval/approval.validator';
import { presentApproval } from '@sheavly/ui-runtime/presenters/present-approval.utils';
import { MergedViewFeed } from '../../conversation/merged-view-feed.service.js';
import { channelViewsFrames } from '../../testing/channel-views.fake.js';
import { installResizeObserver } from '../../testing/resize.fake.js';
import { SCRIPTED_ID, scriptedChannels } from '../../testing/scripted-channels.fake.js';
import { ConversationViews } from '../conversation-views.component.js';

afterEach(cleanup);

const request = approvalRequestSchema.parse({
  id: 'ask-old',
  callId: 'call-1',
  tool: 'run_command',
  command: 'rm -rf old',
  concerns: [],
  options: ['approve', 'skip'],
});

describe('a new session (Reconnect) drops the old one at once', () => {
  it('draws nothing of the old feed, and lets go of its watch, even before the new feed has a view', () => {
    const sizes = installResizeObserver();
    const { client } = scriptedChannels();
    const oldChannel = channelViewsFrames();
    const oldFeed = new MergedViewFeed(oldChannel.feed);
    const newChannel = channelViewsFrames();
    const newFeed = new MergedViewFeed(newChannel.feed);
    const element = (feed: MergedViewFeed) =>
      createElement(ConversationViews, { client, id: SCRIPTED_ID, feed });
    const page = render(element(oldFeed));
    const measure = () => {
      const box = page.container.firstElementChild;

      if (!(box instanceof HTMLElement)) throw new TypeError('the page drew no box');

      act(() => {
        sizes.resize({ element: box, width: 900 });
      });
    };

    measure();
    act(() => {
      oldFeed.place({ view: presentApproval(request), order: 1, at: 1 });
    });

    expect(screen.getByText('rm -rf old')).toBeTruthy();
    expect(oldChannel.subscribed()).toBe(1);

    // The new session has no views yet, as while it replays or when its replay is empty.
    page.rerender(element(newFeed));
    measure();

    expect(screen.queryByText('rm -rf old')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(oldChannel.subscribed()).toBe(0);
  });
});
