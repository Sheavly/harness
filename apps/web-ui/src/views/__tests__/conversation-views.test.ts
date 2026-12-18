// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { coreSamples } from '@sheavly/ui-runtime/testing/core-samples.fake';
import { useConversationPage } from '../../testing/use-conversation-page.fake.js';
import { VIEWS_LOST_TEXT } from '../views.constants.js';

const open = useConversationPage();
const samples = coreSamples();

/** The width class the first key-value list on the page is drawn for. */
const drawnFor = (container: HTMLElement) =>
  container.querySelector('.sw-kv')?.getAttribute('data-width');

/** A page holding one view of `root`, measured at `width` px, once it is drawn for `expected`. */
async function pageAt(params: { width: number; expected: string; root?: unknown }) {
  const page = open();

  page.putRoot({ key: 'facts', rev: 1, root: params.root ?? samples.kv });
  await page.widthTo(params.width);
  await waitFor(() => expect(drawnFor(page.container)).toBe(params.expected));

  return page;
}

/** Waits for the page to be drawn for `expected` after it was resized. */
const drawnForEventually = (params: { page: { container: HTMLElement }; expected: string }) =>
  waitFor(() => expect(drawnFor(params.page.container)).toBe(params.expected));

describe('ConversationViews fits its container', () => {
  it('draws nothing and follows nothing until the browser has measured the box', async () => {
    const page = open();

    page.putRoot({ key: 'facts', rev: 1, root: samples.kv });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(page.container.querySelector('.sw-view')).toBeNull();
    expect(page.viewsConnections()).toHaveLength(0);
  });

  it('draws the views for the class of the width it is measured at', async () => {
    await pageAt({ width: 1200, expected: 'wide' });

    expect(screen.getByText('Branch')).toBeTruthy();
  });

  it('makes a new runtime when the class changes, and draws the narrow layout', async () => {
    const page = await pageAt({ width: 1200, expected: 'wide' });

    await page.widthTo(800);
    await drawnForEventually({ page, expected: 'medium' });
    await page.widthTo(400);
    await drawnForEventually({ page, expected: 'narrow' });

    // The first runtime opened the watch; each new one asked it for the snapshot again.
    expect(page.viewsConnections()).toHaveLength(3);
    // The views are drawn once, never twice, and the old runtimes are closed.
    expect(page.container.querySelectorAll('.sw-kv')).toHaveLength(1);
  });

  it('keeps the runtime while the width stays in one class', async () => {
    const page = await pageAt({ width: 1100, expected: 'wide' });

    await page.widthTo(1500);
    await page.widthTo(1024);

    expect(drawnFor(page.container)).toBe('wide');
    expect(page.viewsConnections()).toHaveLength(1);
  });

  it('keeps drawing the old runtime until the new one holds the views', async () => {
    const page = await pageAt({ width: 1200, expected: 'wide' });

    page.holdSnapshots();
    await page.widthTo(400);
    await waitFor(() => expect(page.viewsConnections()).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 20));

    // The new runtime is made and waiting for its snapshot: the page is not blank meanwhile.
    expect(drawnFor(page.container)).toBe('wide');
    page.releaseSnapshots();
    await drawnForEventually({ page, expected: 'narrow' });
  });

  it('follows what the views do after the class changed', async () => {
    const page = await pageAt({ width: 1200, expected: 'wide' });

    await page.widthTo(400);
    await drawnForEventually({ page, expected: 'narrow' });
    page.put({ key: 'later', rev: 1, content: 'a later view' });

    expect(await screen.findByText('a later view')).toBeTruthy();
  });

  it('loses what was typed into a form when the class changes, which the docs say', async () => {
    const page = open();

    page.putRoot({ key: 'rename', rev: 1, root: samples.form });
    await page.widthTo(1200);
    await userEvent.type(await screen.findByLabelText(/Title/), 'typed');
    expect(screen.getByLabelText<HTMLInputElement>(/Title/).value).toBe('typed');
    await page.widthTo(400);
    await waitFor(() => expect(page.viewsConnections()).toHaveLength(2));
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>(/Title/).value).toBe(''));
  });
});

describe('ConversationViews lets go of what it follows', () => {
  it('closes the runtime and aborts the views watch when it is taken away', async () => {
    const page = await pageAt({ width: 1200, expected: 'wide' });

    page.unmount();

    await waitFor(() => expect(page.viewsConnections().every(({ aborted }) => aborted)).toBe(true));
  });

  it('says in fixed words that the views are no longer followed, and keeps them', async () => {
    const page = await pageAt({ width: 1200, expected: 'wide' });

    page.failed();

    expect(await screen.findByText(VIEWS_LOST_TEXT)).toBeTruthy();
    expect(drawnFor(page.container)).toBe('wide');
  });
});
