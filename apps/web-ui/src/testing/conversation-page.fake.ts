import { createElement } from 'react';
import { render, type RenderResult } from '@testing-library/react';
import { vi } from 'vitest';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { Chat } from '../chat/chat.component.js';
import { ConversationScreen } from '../chat/conversation-screen.component.js';
import type { WebClient } from '../ports/ports.types.js';
import { pageClientOf } from '../shell/page-client.helper.js';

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

/** The whole page, at the address the window is at: the list, or the conversation it names. */
export function mountChat(params: { client: WebClient }): RenderResult {
  return render(createElement(Chat, { client: params.client }));
}

/** One conversation's screen, whatever the address is: for a second tab on the same window. */
export function mountConversation(params: { client: WebClient; id: ConversationId }): RenderResult {
  return render(
    createElement(ConversationScreen, {
      client: params.client,
      id: params.id,
      go: () => undefined,
    }),
  );
}
