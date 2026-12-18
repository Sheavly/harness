import { createElement, StrictMode } from 'react';
import { act, render } from '@testing-library/react';
import { afterEach } from 'vitest';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { WebClient } from '../ports/ports.types.js';
import { ConversationViews } from '../views/conversation-views.component.js';
import { installResizeObserver } from './resize.fake.js';
import { SCRIPTED_ID } from './scripted-channels.fake.js';
import { scriptedViews } from './scripted-views.fake.js';
import type { ResizeStandIn } from './dom-mount.types.js';

/**
 * Mounts `ConversationViews` over a fake backend for the tests of a file, in `StrictMode`, and takes
 * it down after each test. `open` returns the scripted conversation (`put`, `putRoot`, `failed`,
 * the connections) and `widthTo(px)`, which resizes the page's box as a browser would. Call it once,
 * at the top of the test file, which runs under jsdom.
 */
export function useConversationPage() {
  let teardown: (() => void) | undefined;

  afterEach(() => {
    teardown?.();
    teardown = undefined;
  });

  return (params: Parameters<typeof scriptedViews>[0] = {}) => {
    const sizes: ResizeStandIn = installResizeObserver();
    // Under jsdom `Uint8Array` is the window's, and the bytes the source port makes with the
    // `TextEncoder` are Node's: the runtime would take them for something else. A browser has one.
    const windowBytes = globalThis.Uint8Array;

    globalThis.Uint8Array = new TextEncoder().encode('').constructor as Uint8ArrayConstructor;

    const world = scriptedViews(params);
    const elementFor = (conversation: { client: WebClient; id: ConversationId }) =>
      createElement(StrictMode, null, createElement(ConversationViews, conversation));
    const page = render(elementFor({ client: world.client, id: SCRIPTED_ID }));
    // The box is a new element when the conversation changes, so it is found when it is needed.
    const boxNow = () => {
      const box = page.container.firstElementChild;

      if (!(box instanceof HTMLElement)) throw new Error('the page drew no box');

      return box;
    };

    boxNow();

    teardown = () => {
      page.unmount();
      page.container.remove();
      sizes.restore();
      globalThis.Uint8Array = windowBytes;
    };

    return {
      ...world,
      container: page.container,
      unmount: () => {
        page.unmount();
      },
      /**
       * Gives the mounted component another conversation: a client and an id, as the page would
       * when its user opens another. Its box is new, so it is measured again with `widthTo`.
       */
      switchTo: (conversation: { client: WebClient; id: ConversationId }) => {
        page.rerender(elementFor(conversation));
      },
      widthTo: async (width: number) => {
        await act(async () => {
          sizes.resize({ element: boxNow(), width });
          await Promise.resolve();
        });
      },
    };
  };
}
