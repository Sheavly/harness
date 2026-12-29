// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { commandOpened, outputText } from '@sheavly/client/testing/frames.fake';
import type { FakeCall, FakeRefusal } from '@sheavly/client/testing/testing.types';
import type { JsonValue } from '@sheavly/protocol/extension/extension.types';
import { bytesOfKind } from '../../testing/image-bytes.fake.js';
import { everyComponentRoot } from '../../testing/every-component-view.fake.js';
import { unsafeMarkupIn } from '../../testing/safe-dom.fake.js';
import { useConversationPage } from '../../testing/use-conversation-page.fake.js';
import { useObjectUrls } from '../../testing/use-object-urls.fake.js';

const open = useConversationPage();
const urls = useObjectUrls();
const SECRET = 'a path of the server, /srv/secret/key';

/** The page with the view of every component, the calls the extension got, and how it answers them. */
async function openEverything(
  answer: (call: FakeCall) => JsonValue | FakeRefusal = () => ({ ok: true }),
) {
  const calls: FakeCall[] = [];
  const page = open({
    handlers: {
      callExtensionAction: (call) => {
        calls.push(call);

        return answer(call);
      },
      getAttachment: () => ({
        bytes: bytesOfKind({ kind: 'png', length: 32 }),
        mediaType: 'image/png',
        name: 'shot.png',
      }),
    },
    onOpen: (connection) => {
      if (connection.channel !== 'svc') return;

      connection.push(commandOpened('svc'));
      connection.push(outputText({ name: 'svc', offset: 0, text: 'followed line\n' }));
    },
  });

  page.putRoot({ key: 'every', rev: 1, root: everyComponentRoot() });
  await page.widthTo(1200);
  await screen.findAllByRole('button', { name: 'Go' });

  return { page, calls };
}

describe('ConversationViews with a view that holds every core component', () => {
  it('draws all of them and nothing unsafe, with the bound log and the image from the client', async () => {
    const { page } = await openEverything();

    await screen.findByText(/followed line/);
    await waitFor(() => expect(page.container.querySelector('img')).not.toBeNull());

    expect(page.container.querySelector('img')?.getAttribute('src')).toMatch(/^blob:/);
    expect(urls.created[0]?.blob.type).toBe('image/png');
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Docs/ })).toBeTruthy();
    expect(screen.getByRole('progressbar')).toBeTruthy();
    expect(screen.getByRole('group', { name: /Delete the branch/ })).toBeTruthy();
    expect(screen.getByRole('radio', { name: /Option A/ })).toBeTruthy();
    expect(screen.getByText('compiled 12 files')).toBeTruthy();
    expect(unsafeMarkupIn(document.documentElement)).toEqual([]);
  });

  it('sends the invocation of a pressed button to its extension through the client', async () => {
    const { calls } = await openEverything();

    await userEvent.click(screen.getAllByRole('button', { name: 'Go' })[0]!);

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.params).toMatchObject({ extension: 'build', action: 'go' });
    expect(calls[0]?.body).toEqual({
      view: 'every',
      component: 'plain-go',
      payload: { scope: 'all' },
    });
  });

  it('sends a submitted form with its values, and says nothing for a field left empty', async () => {
    const { calls } = await openEverything();
    const form = within(screen.getByRole('form', { name: /Rename/ }));

    await userEvent.click(form.getByRole('button', { name: 'Save' }));
    expect(calls).toHaveLength(0);
    expect(form.getByText('required')).toBeTruthy();

    await userEvent.type(form.getByLabelText(/Title/), 'new name');
    await userEvent.click(form.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toMatchObject({ component: 'rename', values: { title: 'new name' } });
  });

  it('shows the fixed words for a refusal and never the text the server sent', async () => {
    const { page } = await openEverything(() => ({
      refuse: { status: 400, code: 'bad_request', message: `values.title: ${SECRET}` },
    }));
    const form = within(screen.getByRole('form', { name: /Rename/ }));

    await userEvent.type(form.getByLabelText(/Title/), 'x');
    await userEvent.click(form.getByRole('button', { name: 'Save' }));

    await screen.findByText('invalid input');
    expect(page.container.textContent).not.toContain('secret');
    expect(page.container.textContent).not.toContain('/srv');
  });

  it('says the action failed, and no more, when the server fails', async () => {
    const { page } = await openEverything(() => ({
      refuse: { status: 500, code: 'internal', message: SECRET },
    }));

    await userEvent.click(screen.getAllByRole('button', { name: 'Go' })[0]!);

    await screen.findByText('action failed');
    expect(page.container.textContent).not.toContain('secret');
  });
  it('draws a view the extension puts again, with what changed and what the user typed kept', async () => {
    const { page } = await openEverything();
    const form = within(screen.getByRole('form', { name: /Rename/ }));

    await userEvent.type(form.getByLabelText(/Title/), 'half a name');
    expect(screen.getByText('compiled 12 files')).toBeTruthy();

    const changed: unknown = JSON.parse(
      JSON.stringify(everyComponentRoot()).replace('compiled 12 files', 'compiled 13 files'),
    );

    page.putRoot({ key: 'every', rev: 2, root: changed });

    await screen.findByText('compiled 13 files');
    expect(screen.queryByText('compiled 12 files')).toBeNull();
    expect(
      within(screen.getByRole('form', { name: /Rename/ })).getByLabelText<HTMLInputElement>(/Title/)
        .value,
    ).toBe('half a name');
  });
});
