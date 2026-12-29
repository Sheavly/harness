// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usageSnapshot } from '@sheavly/client/testing/frames.fake';
import { approvalRequestSchema } from '@sheavly/protocol/approval/approval.validator';
import { usageSnapshotSchema } from '@sheavly/protocol/usage/usage-channel.validator';
import { presentApproval } from '@sheavly/ui-runtime/presenters/present-approval.utils';
import { presentMessage } from '@sheavly/ui-runtime/presenters/present-message.utils';
import { messageItem } from '@sheavly/ui-runtime/testing/presenter-items.fake';
import { presentNotice } from '../../conversation/page-views.utils.js';
import { presentUsageBar } from '../../conversation/usage-bar.utils.js';
import { MergedViewFeed } from '../../conversation/merged-view-feed.service.js';
import { channelViewsFrames } from '../../testing/channel-views.fake.js';
import { installResizeObserver } from '../../testing/resize.fake.js';
import { SCRIPTED_ID, scriptedChannels } from '../../testing/scripted-channels.fake.js';
import { uuidOf } from '../../testing/transcript-events.fake.js';
import type { ApprovalsAccess } from '../views.types.js';
import { ConversationViews } from '../conversation-views.component.js';

const request = approvalRequestSchema.parse({
  id: 'ask-1',
  callId: 'call-1',
  tool: 'run_command',
  command: 'git push origin main',
  concerns: [],
  options: ['approve', 'skip'],
});

afterEach(cleanup);

/** The conversation page over a feed the test writes to, at `width`, with a header and a prompt box. */
function mount(width: number, approvals?: ApprovalsAccess) {
  const sizes = installResizeObserver();
  const channel = channelViewsFrames();
  const feed = new MergedViewFeed(channel.feed);
  const dismissed: string[] = [];
  const { client } = scriptedChannels();
  const page = render(
    createElement(ConversationViews, {
      client,
      id: SCRIPTED_ID,
      feed,
      header: createElement('p', null, 'THE HEADER'),
      composer: createElement('p', null, 'THE PROMPT BOX'),
      onDismiss: (key: string) => dismissed.push(key),
      ...(approvals && { approvals }),
    }),
  );
  const box = page.container.firstElementChild;

  if (!(box instanceof HTMLElement)) throw new TypeError('the page drew no box');

  act(() => {
    sizes.resize({ element: box, width });
  });

  return { feed, dismissed, container: page.container };
}

const say = (n: number, text: string) =>
  presentMessage(messageItem({ kind: 'message', id: uuidOf(n), text, reason: 'completed' }));

describe('the conversation page puts each surface where it belongs', () => {
  it('draws the header and the prompt box around the views, and a reply in the transcript', () => {
    const { feed } = mount(900);

    act(() => {
      feed.place({ view: say(1, 'a reply'), order: 1, at: 1 });
    });

    expect(screen.getByText('THE HEADER')).toBeTruthy();
    expect(screen.getByText('THE PROMPT BOX')).toBeTruthy();
    expect(
      within(screen.getByRole('region', { name: 'Conversation' })).getByText('a reply'),
    ).toBeTruthy();
  });

  it('makes the transcript the one focusable region that scrolls, so the keyboard can read it', () => {
    mount(900);

    expect(screen.getByRole('region', { name: 'Conversation' }).getAttribute('tabindex')).toBe('0');
  });

  it('docks an approval above the prompt box with an alert, and not inside the transcript', () => {
    const { feed } = mount(900);

    act(() => {
      feed.place({ view: say(1, 'a reply'), order: 1, at: 1 });
      feed.place({ view: presentApproval(request), order: 2, at: 2 });
    });

    const dock = screen.getByRole('region', { name: 'Waiting for your answer' });

    expect(within(dock).getByText(/1 waiting for your answer/)).toBeTruthy();
    expect(within(dock).getByText('git push origin main')).toBeTruthy();
    expect(within(dock).getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(
      within(screen.getByRole('region', { name: 'Conversation' })).queryByText(
        'git push origin main',
      ),
    ).toBeNull();
  });

  it('takes the dock away when the approval is withdrawn', () => {
    const { feed } = mount(900);

    act(() => {
      feed.place({ view: presentApproval(request), order: 1, at: 1 });
    });
    act(() => {
      feed.withdraw({ key: presentApproval(request).key, at: 2 });
    });

    expect(screen.queryByRole('region', { name: 'Waiting for your answer' })).toBeNull();
  });

  it('draws the usage as one line on the status bar, with its detail folded behind a toggle and no node id', async () => {
    const { feed } = mount(900);
    const { total, nodes } = usageSnapshotSchema.parse(
      usageSnapshot({ n: 1, total: 2, nodes: [{ node: 'main', calls: 2 }] }),
    );
    const { summary, details } = presentUsageBar({ total, nodes });

    act(() => {
      feed.place({ view: summary, order: 1, at: 1 });
      feed.place({ view: details, order: 1, at: 1 });
    });

    const bar = screen.getByRole('region', { name: 'Status' });

    expect(within(bar).getByText(/ tokens · \$/)).toBeTruthy();
    expect(bar.querySelector('details')?.open).toBe(false);
    expect(bar.textContent).not.toContain('main');
    expect(bar.querySelector('progress')).toBeNull();
    expect(
      within(screen.getByRole('region', { name: 'Conversation' })).queryByText(/Model calls/),
    ).toBeNull();

    await userEvent.click(within(bar).getByText('Details'));

    expect(within(bar).getByText(/Model calls: 2/)).toBeTruthy();
  });

  it('draws a notice with a button that tells the page it was dismissed', async () => {
    const { feed, dismissed } = mount(900);
    const notice = presentNotice({ kind: 'storage-failed', about: 'conversation' });

    act(() => {
      feed.place({ view: notice, order: 1, at: 1 });
    });
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(dismissed).toEqual([notice.key]);
  });
});

describe('the panels do not crowd the chat', () => {
  const panel = () => {
    const view = say(9, 'a panel');

    return { ...view, key: 'tasks', surface: 'panel' as const, title: 'Tasks' };
  };

  it.each([
    [900, false],
    [1200, true],
  ])('at %s px they are open: %s', (width, open) => {
    const { feed } = mount(width);

    act(() => {
      feed.place({ view: panel(), order: 1, at: 1 });
    });

    const aside = screen.getByRole('complementary', { name: 'Panels' });

    expect(aside.querySelector('details')?.open).toBe(open);
    expect(screen.getByText('Panels (1)')).toBeTruthy();
  });
});

describe('the approvals the page cannot answer, or cannot draw', () => {
  const key = presentApproval(request).key;
  const waiting = [{ id: request.id, key }];
  const access = (lockedReason: string | undefined, onSkip = vi.fn()): ApprovalsAccess => ({
    waiting,
    lockedReason,
    onSkip,
  });

  it('answers while the conversation is live: Approve is enabled', () => {
    const { feed } = mount(900, access(undefined));

    act(() => {
      feed.place({ view: presentApproval(request), order: 1, at: 1 });
    });

    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Approve' }).disabled).toBe(false);
  });

  it.each(['This conversation has ended.', 'The connection was lost. Reconnect first.'])(
    'disables every answer and says why: %s',
    (reason) => {
      const { feed } = mount(900, access(reason));

      act(() => {
        feed.place({ view: presentApproval(request), order: 1, at: 1 });
      });

      const dock = screen.getByRole('region', { name: 'Waiting for your answer' });

      expect(within(dock).getByRole('status').textContent).toBe(reason);

      for (const button of within(dock).getAllByRole('button')) {
        // A disabled fieldset disables its buttons: `:disabled` sees it, the property does not.
        expect(button.matches(':disabled')).toBe(true);
      }
    },
  );

  it('counts an approval the runtime had no room for, and skips it', async () => {
    const onSkip = vi.fn();
    const { feed } = mount(900, access(undefined, onSkip));

    // 256 views fill the runtime: the approval is refused room, though it still waits.
    act(() => {
      for (let n = 1; n <= 256; n += 1) {
        feed.place({ view: say(n, `reply ${String(n)}`), order: n, at: n });
      }

      feed.place({ view: presentApproval(request), order: 300, at: 300 });
    });

    const dock = screen.getByRole('region', { name: 'Waiting for your answer' });

    expect(within(dock).getByText(/1 waiting for your answer/)).toBeTruthy();
    expect(within(dock).getByText(/1 more are waiting/)).toBeTruthy();

    await userEvent.click(within(dock).getByRole('button', { name: 'Skip those not shown' }));

    expect(onSkip).toHaveBeenCalledWith([request.id]);
  });
});
