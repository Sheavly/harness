// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { action, button, stack } from '@sheavly/ui-runtime/testing/interaction-build.fake';
import { useConversationPage } from '../../testing/use-conversation-page.fake.js';

const open = useConversationPage();
const HARNESS = { by: 'harness' };

/** A button that asks for the dangerous thing: the runtime gates it, not its name. */
const danger = (id: string, name: string, payload: object) => ({
  ...button(id, action(name, payload)),
  style: 'danger',
});
/** A confirm around such a button, which sends only when its own confirm button is pressed. */
const confirming = (params: { id: string; label: string; child: object }) => ({
  type: 'confirm',
  id: params.id,
  title: `Sure ${params.label}?`,
  message: 'It cannot be undone.',
  confirmLabel: params.label,
  tone: 'danger',
  child: params.child,
});

/**
 * The page with a view the harness owns: a bare danger button and a confirm around one, for
 * `cancel-node` and for `answer-approval`, over a client that writes down what reaches its routes.
 */
async function harnessPage() {
  const cancelled: string[] = [];
  const approved: string[] = [];
  const sent = { cancelled, approved };
  const page = open({
    handlers: {
      cancelNode: (call) => {
        sent.cancelled.push(call.params.node ?? '');

        return { ended: true };
      },
      answerApproval: (call) => {
        sent.approved.push(call.params.approval ?? '');

        return undefined;
      },
    },
  });
  const approve = { approval: 'ap-1', response: { decision: 'approve' } };
  const approveLater = { approval: 'ap-2', response: { decision: 'approve' } };

  page.putRoot({
    key: 'presenter',
    rev: 1,
    owner: HARNESS,
    root: stack(
      danger('bare-cancel', 'cancel-node', { node: 'agent-1' }),
      danger('bare-approve', 'answer-approval', approve),
      confirming({
        id: 'ask-cancel',
        label: 'Yes cancel',
        child: danger('inner-cancel', 'cancel-node', { node: 'agent-2' }),
      }),
      confirming({
        id: 'ask-approve',
        label: 'Yes approve',
        child: danger('inner-approve', 'answer-approval', approveLater),
      }),
    ),
  });
  await page.widthTo(1200);
  await screen.findByRole('button', { name: 'bare-cancel' });

  return { page, sent };
}

const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const quiet = () => new Promise((resolve) => setTimeout(resolve, 60));

describe('a view the harness owns, through ConversationViews and the client', () => {
  it('is drawn under the harness name, not an extension’s', async () => {
    const { page } = await harnessPage();

    expect(page.container.querySelector('.sw-view')?.getAttribute('data-owner-kind')).toBe(
      'harness',
    );
  });

  it('sends nothing for a bare danger button, and shows no text of the refusal', async () => {
    const { page, sent } = await harnessPage();

    await press('bare-cancel');
    await press('bare-approve');
    await quiet();

    expect(sent).toEqual({ cancelled: [], approved: [] });
    expect(page.container.querySelector('[role="alert"]')).toBeNull();
  });

  it('sends nothing when the button a confirm holds is pressed itself', async () => {
    const { sent } = await harnessPage();

    await press('inner-cancel');
    await press('inner-approve');
    await quiet();

    expect(sent).toEqual({ cancelled: [], approved: [] });
  });

  it('sends exactly one call, to the node or approval the view names, when the confirm is pressed', async () => {
    const { sent } = await harnessPage();

    await press('Yes cancel');
    await waitFor(() => expect(sent.cancelled).toEqual(['agent-2']));
    await press('Yes approve');
    await waitFor(() => expect(sent.approved).toEqual(['ap-2']));
    await quiet();

    expect(sent).toEqual({ cancelled: ['agent-2'], approved: ['ap-2'] });
  });
});
