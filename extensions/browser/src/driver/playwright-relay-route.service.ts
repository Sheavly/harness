import type { Page, WebSocketRoute } from 'playwright-core';
import type { RelayRoute } from './websocket.types.js';

/**
 * Gives the relay the route of the library as it uses it, with the one thing the library lacks: a
 * way to know the page has taken what was sent. What is sent to a page runs in the frame that
 * opened the socket, in order, so a call that runs in every frame of the page afterwards does not
 * return before it.
 */
export class PlaywrightRelayRoutes {
  adapt(params: { page: Page; route: WebSocketRoute }): RelayRoute {
    const { page, route } = params;

    return {
      url: () => route.url(),
      protocols: () => route.protocols(),
      send: (message) => route.send(message),
      close: (options) => route.close(options),
      onMessage: (handler) => route.onMessage(handler),
      onClose: (handler) => route.onClose(handler),
      // A frame that cannot run the call (it was navigated away, so its context is gone) has
      // nothing left to take what was sent: its failure is not a page that stalls, which is a
      // call that does not return. Only a call that does not return in time loses the socket.
      flush: async () => {
        await Promise.allSettled(page.frames().map((frame) => frame.evaluate('0')));
      },
    };
  }
}
