import { createElement } from 'react';
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
  type RenderResult,
} from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, vi } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { Chat } from '../chat/chat.component.js';
import { ConversationScreen } from '../chat/conversation-screen.component.js';
import type { WebClient } from '../ports/ports.types.js';
import { pageClientOf } from '../shell/page-client.helper.js';
import type { PageDriver, PageControl } from './conversation-page.types.js';

/** How wide every box measures in the page under test: a wide page, as a desktop browser's. */
const PAGE_WIDTH = 1100;

/**
 * Test-only, for the launcher's end-to-end test: the web UI's own page code run under jsdom against a
 * real gateway. It trades the gateway's launch code for the session cookie as a browser would,
 * and gives a client whose `fetch` is a browser's for that origin: the cookie, `Origin` and
 * `Sec-Fetch-Site`, and no token. Call `installPageEnvironment` first (jsdom has no layout, so
 * every box is measured as `PAGE_WIDTH` wide at once), and `restore` it after the test.
 */
export async function startPageSession(params: {
  origin: string;
  launchCode: string;
}): Promise<WebClient> {
  const { origin, launchCode } = params;
  const exchanged = await fetch(`${origin}/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify({ code: launchCode }),
  });
  const cookie = (exchanged.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

  return pageClientOf({
    location: { origin },
    takeLaunchCode: () => undefined,
    fetch: (input, init) => {
      const headers = new Headers(init?.headers);

      headers.set('cookie', cookie);
      headers.set('origin', origin);
      headers.set('sec-fetch-site', 'same-origin');

      return fetch(input, { ...init, headers });
    },
  });
}

/** Gives jsdom what the page needs of a browser; returns what puts it back. */
export function installPageEnvironment(): () => void {
  const windowBytes = globalThis.Uint8Array;

  class MeasuringObserver implements ResizeObserver {
    constructor(private readonly callback: ResizeObserverCallback) {}

    observe(target: Element): void {
      queueMicrotask(() => {
        const entry: ResizeObserverEntry = {
          target,
          contentRect: new DOMRect(0, 0, PAGE_WIDTH, 0),
          borderBoxSize: [],
          contentBoxSize: [],
          devicePixelContentBoxSize: [],
        };

        this.callback([entry], this);
      });
    }

    unobserve(): void {
      // Nothing is watched after the first measure.
    }

    disconnect(): void {
      // Nothing is watched after the first measure.
    }
  }

  vi.stubGlobal('ResizeObserver', MeasuringObserver);
  // Under jsdom `Uint8Array` is the window's and the bytes the source port makes are Node's.
  globalThis.Uint8Array = new TextEncoder().encode('').constructor as Uint8ArrayConstructor;

  return () => {
    vi.unstubAllGlobals();
    globalThis.Uint8Array = windowBytes;
  };
}

const LONG = { timeout: 60_000 };

/** The driver of what one mount drew: its queries are scoped to it, so two tabs do not mix. */
function driverOf(page: RenderResult): PageDriver {
  const scope = within(page.container);
  const matching = ({ role, name }: PageControl) => scope.queryAllByRole(role, { name });

  return {
    click: async (target) => {
      await userEvent.click(await scope.findByRole(target.role, { name: target.name }, LONG));
    },
    say: async (text) => {
      const box = await scope.findByRole<HTMLTextAreaElement>('textbox', { name: 'Prompt' }, LONG);

      await waitFor(() => {
        expect(box.disabled).toBe(false);
      }, LONG);
      await userEvent.type(box, text);
    },
    see: async (text) => {
      await scope.findByText(text, undefined, LONG);
    },
    shows: (text) => scope.queryAllByText(text).length > 0,
    textOf: (region) => scope.getByRole('region', { name: region }).textContent ?? '',
    seeIn: async ({ region, text }) => {
      await within(await scope.findByRole('region', { name: region }, LONG)).findByText(
        text,
        undefined,
        LONG,
      );
    },
    has: (target) => matching(target).length > 0,
    waitUntilGone: async (target) => {
      await waitFor(() => {
        expect(matching(target)).toHaveLength(0);
      }, LONG);
    },
    unmount: () => {
      page.unmount();
    },
  };
}

/** The whole page at the address the window is at: the list, or the conversation it names. */
export function mountChat(params: { client: WebClient }): PageDriver {
  return driverOf(render(createElement(Chat, { client: params.client })));
}

/** One conversation's screen, whatever the address is: a second tab on the same window. */
export function mountConversation(params: { client: WebClient; id: string }): PageDriver {
  return driverOf(
    render(
      createElement(ConversationScreen, {
        client: params.client,
        id: conversationIdSchema.parse(params.id),
        go: () => undefined,
      }),
    ),
  );
}

/** How many times the text is on the screen across every mounted page: two tabs say it twice. */
export function countOnScreen(text: string): number {
  return screen.queryAllByText(text).length;
}

/** Whether any prompt box on the screen would take a prompt now. */
export function anyPromptBoxEnabled(): boolean {
  return screen.queryAllByRole<HTMLTextAreaElement>('textbox').some((box) => !box.disabled);
}

/** Tears every mounted page down (call after each test). */
export function leaveEveryPage(): void {
  cleanup();
}

/** Where the window is: what the address says, and with `next` going there. */
export function windowHash(next?: string): string {
  if (next !== undefined) window.location.hash = next;

  return window.location.hash;
}
