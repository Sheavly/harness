// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { coreSamples } from '@sheavly/ui-runtime/testing/core-samples.fake';
import { bytesOfKind } from '../../testing/image-bytes.fake.js';
import { SCRIPTED_ID } from '../../testing/scripted-channels.fake.js';
import { scriptedViews } from '../../testing/scripted-views.fake.js';
import { useConversationPage } from '../../testing/use-conversation-page.fake.js';
import { useObjectUrls } from '../../testing/use-object-urls.fake.js';

const open = useConversationPage();
const urls = useObjectUrls();
const OTHER_ID = conversationIdSchema.parse('00000000-0000-4000-8000-000000000002');
const A = 'VIEW OF CONVERSATION A';
const B = 'VIEW OF CONVERSATION B';
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

/** A backend that answers every attachment with a small PNG and counts the asks. */
function pictureShop() {
  const asked = { count: 0 };
  const handlers = {
    getAttachment: () => {
      asked.count += 1;

      return {
        bytes: bytesOfKind({ kind: 'png', length: 32 }),
        mediaType: 'image/png',
        name: undefined,
      };
    },
  };

  return { asked, handlers };
}

/** A page for the first conversation, drawn at 1200 px with its one view on it. */
async function pageShowingA() {
  const page = open();

  page.put({ key: 'build', rev: 1, content: A });
  await page.widthTo(1200);
  await screen.findByText(A);

  return page;
}

describe('ConversationViews given another conversation', () => {
  it.each([
    ['another id', OTHER_ID],
    ['a new client with the same id', SCRIPTED_ID],
  ])('draws nothing of the old one with %s, and aborts its watch', async (_name, id) => {
    const page = await pageShowingA();
    const other = scriptedViews();

    page.switchTo({ client: other.client, id });

    // The new conversation has no view yet: the old one's must not stay until it has.
    await waitFor(() => expect(screen.queryByText(A)).toBeNull());
    await waitFor(() => expect(page.viewsConnections().every(({ aborted }) => aborted)).toBe(true));
    await page.widthTo(1200);
    await waitFor(() => expect(other.viewsConnections()).toHaveLength(1));
    await settle();
    expect(screen.queryByText(A)).toBeNull();

    other.put({ key: 'build', rev: 1, content: B });
    expect(await screen.findByText(B)).toBeTruthy();
    expect(screen.queryByText(A)).toBeNull();
    expect(page.viewsConnections()).toHaveLength(1);
  });

  it('never fetches an image of the old conversation after the change, nor under the new id', async () => {
    const first = pictureShop();
    const second = pictureShop();
    const page = open({ handlers: first.handlers });

    page.putRoot({ key: 'pic', rev: 1, root: coreSamples().image });
    await page.widthTo(1200);
    await waitFor(() => expect(page.container.querySelector('img')).not.toBeNull());
    // StrictMode starts the effect twice, so the picture was asked for more than once already.
    const askedBefore = first.asked.count;

    expect(askedBefore).toBeGreaterThan(0);
    expect(urls.live()).toHaveLength(1);

    page.switchTo({ client: scriptedViews({ handlers: second.handlers }).client, id: OTHER_ID });
    await waitFor(() => expect(page.container.querySelector('img')).toBeNull());
    // The old picture's address is let go, and a view put on the old conversation now goes nowhere.
    expect(urls.live()).toEqual([]);
    page.putRoot({ key: 'late', rev: 1, root: coreSamples().image });
    await page.widthTo(1200);
    await settle();

    expect(first.asked.count).toBe(askedBefore);
    expect(second.asked.count).toBe(0);
    expect(page.container.querySelector('img')).toBeNull();
  });

  it('closes both conversations when it is taken away after a change', async () => {
    const page = await pageShowingA();
    const other = scriptedViews();

    page.switchTo({ client: other.client, id: OTHER_ID });
    await page.widthTo(1200);
    await waitFor(() => expect(other.viewsConnections()).toHaveLength(1));
    page.unmount();

    await waitFor(() =>
      expect(other.viewsConnections().every(({ aborted }) => aborted)).toBe(true),
    );
    expect(page.viewsConnections().every(({ aborted }) => aborted)).toBe(true);
  });
});
