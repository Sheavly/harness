// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConversationHeader } from '../conversation-header.component.js';
import { NOT_STARTED_STATUS } from '../../conversation/conversation.constants.js';
import type { SessionStatus } from '../../conversation/conversation.types.js';

afterEach(cleanup);

function mount(status: Partial<SessionStatus>) {
  const onReconnect = vi.fn();

  render(
    createElement(ConversationHeader, {
      title: 'a title',
      status: { ...NOT_STARTED_STATUS, phase: 'live', ...status },
      onBack: vi.fn(),
      onClose: vi.fn(),
      onReconnect,
    }),
  );

  return { onReconnect };
}

describe('the header offers Reconnect when the stream is lost', () => {
  it('has no Reconnect button while the conversation is live', () => {
    mount({});

    expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
  });

  it.each([{ phase: 'failed' as const }, { viewsLost: true }])(
    'shows a Reconnect button that asks to read the conversation again: %o',
    async (status) => {
      const { onReconnect } = mount(status);

      await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }));

      expect(onReconnect).toHaveBeenCalledTimes(1);
    },
  );

  it('has none for a conversation that ended: there is nothing to join again', () => {
    mount({ phase: 'ended', viewsLost: true });

    expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
  });
});
