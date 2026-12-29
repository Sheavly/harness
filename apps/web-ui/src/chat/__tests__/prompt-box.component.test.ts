// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NOT_STARTED_STATUS } from '../../conversation/conversation.constants.js';
import type { SessionStatus } from '../../conversation/conversation.types.js';
import { PromptBox } from '../prompt-box.component.js';

afterEach(cleanup);

const live: SessionStatus = { ...NOT_STARTED_STATUS, phase: 'live' };

function mount(params: { status?: SessionStatus; taken?: boolean }) {
  const { status = live, taken = true } = params;
  const onSend = vi.fn(() => Promise.resolve(taken));
  const onStop = vi.fn();

  render(createElement(PromptBox, { status, onSend, onStop }));

  return { onSend, onStop };
}

const box = () => screen.getByRole('textbox', { name: 'Prompt' });

describe('the prompt box', () => {
  it('sends what was typed with Enter and empties itself once the server took it', async () => {
    const { onSend } = mount({});

    await userEvent.type(box(), 'hello{Enter}');

    expect(onSend).toHaveBeenCalledWith('hello');
    await vi.waitFor(() => {
      expect((box() as HTMLTextAreaElement).value).toBe('');
    });
  });

  it('sends a prompt once for two quick Enters, and for Enter and a click, while the first is in flight', async () => {
    let release: (taken: boolean) => void = () => undefined;
    const onSend = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          release = resolve;
        }),
    );

    render(createElement(PromptBox, { status: live, onSend, onStop: vi.fn() }));
    await userEvent.type(box(), 'once');
    await userEvent.keyboard('{Enter}{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(onSend).toHaveBeenCalledTimes(1);

    release(true);
    await vi.waitFor(() => {
      expect((box() as HTMLTextAreaElement).value).toBe('');
    });
  });

  it('keeps the text when the server did not take it', async () => {
    const { onSend } = mount({ taken: false });

    await userEvent.type(box(), 'hello{Enter}');

    expect(onSend).toHaveBeenCalledTimes(1);
    expect((box() as HTMLTextAreaElement).value).toBe('hello');
  });

  it('adds a line with Shift+Enter and sends nothing', async () => {
    const { onSend } = mount({});

    await userEvent.type(box(), 'one{Shift>}{Enter}{/Shift}two');

    expect(onSend).not.toHaveBeenCalled();
    expect((box() as HTMLTextAreaElement).value).toBe('one\ntwo');
  });

  it('sends nothing for a blank prompt, and its Send button is off', async () => {
    const { onSend } = mount({});

    await userEvent.type(box(), '   {Enter}');

    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true);
  });

  it('shows Stop only while a prompt runs, and Stop stops it', async () => {
    const idle = mount({});

    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    cleanup();

    const running = mount({ status: { ...live, busy: true } });

    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));

    expect(running.onStop).toHaveBeenCalledTimes(1);
    expect(idle.onStop).not.toHaveBeenCalled();
  });

  it.each(['connecting', 'ended', 'failed'] as const)(
    'takes no prompt while the conversation is %s',
    (phase) => {
      mount({ status: { ...live, phase } });

      expect((box() as HTMLTextAreaElement).disabled).toBe(true);
    },
  );

  it('says how many prompts wait behind the running one, and what went wrong', () => {
    mount({ status: { ...live, queued: 2, problem: 'The prompt could not be sent.' } });

    expect(screen.getByText(/2 waiting behind the running prompt/)).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('The prompt could not be sent.');
  });
});
